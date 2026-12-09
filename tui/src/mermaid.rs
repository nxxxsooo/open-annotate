//! A source map for reviewable Mermaid flowcharts and sequences. The renderer
//! (Mermaid itself) is separate; unfamiliar statements stay available as source.

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::io::Write;
use std::ops::Range;
use std::process::{Command, Stdio};
use std::sync::LazyLock;

use anyhow::{Context, Result};
use regex::Regex;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(crate) enum Item {
    Node { id: String },
    Edge { from: String, to: String },
    Subgraph { id: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Target {
    pub(crate) block: usize,
    pub(crate) line: usize,
    pub(crate) label: String,
    #[serde(flatten)]
    pub(crate) item: Item,
    #[serde(skip)]
    pub(crate) range: Range<usize>,
}

impl Target {
    pub(crate) fn identity(&self) -> String {
        match &self.item {
            Item::Node { id } => format!("node {id}"),
            Item::Edge { from, to } => format!("edge {from} → {to}"),
            Item::Subgraph { id } => format!("subgraph {id}"),
        }
    }

    pub(crate) fn feedback(&self) -> String {
        let label = if self.label.is_empty() { String::new() } else { format!(" (“{}”)", self.label) };
        format!("Mermaid block {} · {}{label} · source line {}", self.block, self.identity(), self.line)
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Diagram {
    pub(crate) block: usize,
    pub(crate) line: usize,
    pub(crate) source: String,
    pub(crate) targets: Vec<Target>,
    pub(crate) offsets: Vec<usize>,
    sequence: bool,
    scopes: HashMap<String, Vec<String>>,
}

impl Diagram {
    pub(crate) fn title(&self) -> &'static str {
        if self.sequence { "Sequence diagram" } else { "Flowchart" }
    }

    pub(crate) fn outline(&self, index: usize, message: &mut usize) -> Option<String> {
        let target = self.targets.get(index)?;
        let label = &target.label;
        let text = match &target.item {
            Item::Subgraph { id } if label == id => format!("  subgraph {id}"),
            Item::Subgraph { id } => format!("  subgraph {id} [{label}]"),
            Item::Node { id } if label == id => format!("  {id}"),
            Item::Node { id } => format!("  {id} [{label}]"),
            Item::Edge { from, to } if self.sequence => {
                *message += 1;
                format!("  {message}. {from} → {to}: {label}")
            }
            Item::Edge { from, to } if label.is_empty() => format!("    {from} → {to}"),
            Item::Edge { from, to } => format!("    {from} → {to}: {label}"),
        };
        let id = match &target.item {
            Item::Node { id } | Item::Subgraph { id } | Item::Edge { from: id, .. } => id,
        };
        Some(format!("{}{text}", "  ".repeat(self.scope(id).len())))
    }

    fn scope(&self, id: &str) -> &[String] {
        self.scopes.get(id).map_or(&[], Vec::as_slice)
    }

    pub(crate) fn context(&self, target: &Target) -> Vec<String> {
        if self.sequence {
            return Vec::new();
        }
        let mut lines = Vec::new();
        let scope = match &target.item {
            Item::Node { id } => self.scope(id),
            Item::Edge { from, to } => {
                let scope = self.scope(from);
                let shared = scope.iter().zip(self.scope(to)).take_while(|(a, b)| a == b).count();
                scope.split_at(shared).0
            }
            Item::Subgraph { .. } => return lines,
        };
        if !scope.is_empty() {
            let mut path: Vec<_> = scope.iter().take(16).map(|id| compact(id)).collect();
            if scope.len() > path.len() {
                path.push(format!("+{} more", scope.len() - path.len()));
            }
            lines.push(format!("Subgraph: {}", path.join(" / ")));
        }
        if let Item::Node { id } = &target.item {
            for direction in ["Incoming", "Outgoing"] {
                let endpoints = self.targets.iter().filter_map(|link| {
                    let Item::Edge { from, to } = &link.item else { return None };
                    let endpoint = match direction {
                        "Incoming" if to == id => from,
                        "Outgoing" if from == id => to,
                        _ => return None,
                    };
                    Some((endpoint.as_str(), link.label.as_str()))
                });
                if let Some(line) = link_context(direction, endpoints) {
                    lines.push(line);
                }
            }
        }
        lines
    }

    pub(crate) fn parse(block: usize, line: usize, offsets: Vec<usize>, source: String) -> Self {
        let mut lines = source
            .split_inclusive('\n')
            .zip(&offsets)
            .enumerate()
            .map(|(index, (raw, offset))| (line + index, *offset, raw.trim_end_matches(['\r', '\n'])));
        let mut frontmatter = false;
        let header = lines.find(|(_, _, raw)| {
            let raw = raw.trim();
            if raw == "---" {
                frontmatter = !frontmatter;
                return false;
            }
            !frontmatter && !raw.is_empty() && !raw.starts_with("%%")
        });
        let kind = header.and_then(|(_, _, raw)| {
            raw.split(|c: char| c.is_whitespace() || c == ';').find(|s| !s.is_empty())
        });
        let sequence = kind == Some("sequenceDiagram");
        let mut targets = Targets::default();
        let mut scopes = HashMap::new();
        let mut groups = Vec::new();
        let mut subgraphs = HashSet::new();
        if sequence || matches!(kind, Some("flowchart" | "graph")) {
            let inline = header.and_then(|(line, offset, raw)| {
                let (declaration, remainder) = raw.split_once(';')?;
                Some((line, offset + declaration.len() + 1, remainder))
            });
            for (line, offset, raw) in inline.into_iter().chain(lines) {
                let text = raw.trim();
                if text.is_empty() || text.starts_with("%%") {
                    continue;
                }
                let start = offset + raw.len() - raw.trim_start().len();
                let mut add = |item, label: &str, range| {
                    targets.add(Target { block, line, label: unquote(label).into(), item, range });
                };
                if sequence {
                    sequence_targets(text, start, add);
                    continue;
                }
                for (relative, statement) in flow_statements(text) {
                    let start = start + relative + statement.len() - statement.trim_start().len();
                    let statement = statement.trim();
                    let range = start..start + statement.len();
                    if statement == "end" {
                        groups.pop();
                    } else if let Some((id, label)) = subgraph(statement) {
                        if subgraphs.insert(id.to_owned()) {
                            if groups.is_empty() {
                                scopes.remove(id);
                            } else {
                                scopes.insert(id.into(), groups.clone());
                            }
                            add(Item::Subgraph { id: id.into() }, label, range);
                        }
                        groups.push(id.to_owned());
                    } else if let Some((first, links)) = flow_chain(statement) {
                        let grouped = first.len() > 1 || links.iter().any(|link| link.to.len() > 1);
                        for node in first.iter().chain(links.iter().flat_map(|link| &link.to)) {
                            if !groups.is_empty() && !subgraphs.contains(node.id) {
                                scopes
                                    .entry(node.id.into())
                                    .and_modify(|scope| {
                                        // A nested group closes and claims its members before its parent.
                                        if groups.len() > scope.len() && groups.starts_with(scope) {
                                            scope.clone_from(&groups);
                                        }
                                    })
                                    .or_insert_with(|| groups.clone());
                            }
                            add(
                                Item::Node { id: node.id.into() },
                                node.label,
                                start + node.range.start..start + node.range.end,
                            );
                        }
                        let mut previous = first;
                        for link in links {
                            let range = if grouped {
                                range.clone()
                            } else {
                                start + link.range.start..start + link.range.end
                            };
                            for from in &previous {
                                for to in &link.to {
                                    add(
                                        Item::Edge { from: from.id.into(), to: to.id.into() },
                                        link.label,
                                        range.clone(),
                                    );
                                }
                            }
                            previous = link.to;
                        }
                    }
                }
            }
        }
        if !sequence {
            targets.sort_flow(&scopes, &subgraphs);
        }
        Self { block, line, source, targets: targets.items, offsets, sequence, scopes }
    }
}

#[derive(Default)]
struct Targets {
    items: Vec<Target>,
    nodes: HashMap<String, usize>,
}

impl Targets {
    fn add(&mut self, target: Target) {
        if let Item::Node { id } = &target.item {
            if let Some(index) = self.nodes.get(id) {
                if let Some(existing) = self.items.get_mut(*index)
                    && existing.label == *id
                    && target.label != *id
                    && !target.label.is_empty()
                {
                    *existing = target;
                }
                return;
            }
            self.nodes.insert(id.clone(), self.items.len());
        }
        self.items.push(target);
    }

    fn sort_flow(&mut self, scopes: &HashMap<String, Vec<String>>, subgraphs: &HashSet<String>) {
        self.items.retain(|target| !matches!(&target.item, Item::Node { id } if subgraphs.contains(id)));
        let positions: HashMap<_, _> = self
            .items
            .iter()
            .enumerate()
            .filter_map(|(index, target)| match &target.item {
                Item::Node { id } | Item::Subgraph { id } => Some((id.clone(), index)),
                Item::Edge { .. } => None,
            })
            .collect();
        // Nested members and outgoing links follow their group and originating node.
        self.items.sort_by_cached_key(|target| {
            let (id, edge) = match &target.item {
                Item::Node { id } | Item::Subgraph { id } => (id, false),
                Item::Edge { from, .. } => (from, true),
            };
            let path: Vec<_> = scopes
                .get(id)
                .into_iter()
                .flatten()
                .chain(std::iter::once(id))
                .filter_map(|id| positions.get(id).copied())
                .collect();
            (path, edge)
        });
    }
}

fn compact(text: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if let Some(prefix) = text.char_indices().nth(80).and_then(|(at, _)| text.get(..at)) {
        format!("{prefix}…")
    } else {
        text
    }
}

fn link_context<'a>(direction: &str, mut links: impl Iterator<Item = (&'a str, &'a str)>) -> Option<String> {
    let mut shown: Vec<_> = links
        .by_ref()
        .take(6)
        .map(|(endpoint, label)| {
            let mut text = compact(endpoint);
            if !label.is_empty() {
                let _ = write!(text, " (“{}”)", compact(label));
            }
            text
        })
        .collect();
    if shown.is_empty() {
        return None;
    }
    let remaining = links.count();
    if remaining > 0 {
        shown.push(format!("+{remaining} more"));
    }
    Some(format!("{direction}: {}", shown.join(", ")))
}

// Mermaid's full grammar lives in Mermaid. Here we conservatively map ordinary
// declarations and links, ignoring directives and any syntax we cannot identify.
#[allow(clippy::expect_used, reason = "fixed regex literals")]
mod patterns {
    use super::{LazyLock, Regex};
    pub(super) static ID: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\s*([\p{L}\p{N}_][\p{L}\p{N}_-]*?)($|[^\p{L}\p{N}_-]|--|-\.)").expect("node id")
    });
    pub(super) static ARROW: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\s*(?:(?:[<ox])?(?:-\.+-+[>ox]?|-{2,}[>ox]|-{3,}|={2,}[>ox]|={3,}|~{3,}))\s*(?:\|([^|]*)\|\s*)?")
            .expect("flowchart arrow")
    });
    pub(super) static LABELED_ARROW: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"^\s*(?:--\s+("[^"]*"|[^"|]+?)\s+(?:-{2,}[>ox]|-{3,})|==\s+("[^"]*"|[^"|]+?)\s+(?:={2,}[>ox]|={3,})|-\.\s+("[^"]*"|[^"|]+?)\s+\.+-+[>ox]?)\s*"#)
            .expect("flowchart label")
    });
    pub(super) static PARTICIPANT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:participant|actor)\s+([^\s:]+)(?:\s+as\s+(.+))?$").expect("participant")
    });
    pub(super) static MESSAGE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^([^\s:]+?)\s*(?:<<)?--?(?:>>?|x|\))\+?-?\s*([^\s:]+)\s*:\s*(.*)$")
            .expect("sequence message")
    });
}
use patterns::{ARROW, ID, LABELED_ARROW, MESSAGE, PARTICIPANT};

fn sequence_targets<'a>(text: &'a str, start: usize, mut add: impl FnMut(Item, &'a str, Range<usize>)) {
    if let Some(caps) = PARTICIPANT.captures(text)
        && let Some(id) = caps.get(1)
    {
        add(
            Item::Node { id: id.as_str().into() },
            caps.get(2).map_or(id.as_str(), |c| c.as_str()),
            start..start + text.len(),
        );
    } else if let Some(caps) = MESSAGE.captures(text)
        && let (Some(from), Some(to), Some(label)) = (caps.get(1), caps.get(2), caps.get(3))
    {
        for endpoint in [from, to] {
            add(
                Item::Node { id: endpoint.as_str().into() },
                endpoint.as_str(),
                start + endpoint.start()..start + endpoint.end(),
            );
        }
        add(
            Item::Edge { from: from.as_str().into(), to: to.as_str().into() },
            label.as_str(),
            start..start + text.len(),
        );
    }
}

fn arrow(text: &str) -> Option<(usize, &str)> {
    for pattern in [&*LABELED_ARROW, &*ARROW] {
        if let Some(caps) = pattern.captures(text) {
            return Some((
                caps.get(0)?.end(),
                caps.iter().skip(1).flatten().next().map_or("", |label| label.as_str()),
            ));
        }
    }
    None
}

fn unquote(text: &str) -> &str {
    text.trim().trim_matches('"')
}

fn subgraph(text: &str) -> Option<(&str, &str)> {
    let title = text.strip_prefix("subgraph")?;
    if !title.starts_with(char::is_whitespace) {
        return None;
    }
    let title = title.trim();
    if let Some(id) = ID.captures(title).and_then(|caps| caps.get(1))
        && let Some(inner) = title.get(id.end()..)?.trim_start().strip_prefix('[')
    {
        let end = unquoted_find(inner, "]")?;
        return (end + 1 == inner.len()).then_some((id.as_str(), inner.get(..end)?));
    }
    let title = unquote(title);
    (!title.is_empty() && !title.contains(['[', ']', '"'])).then_some((title, title))
}

struct Endpoint<'a> {
    id: &'a str,
    label: &'a str,
    range: Range<usize>,
}

fn endpoint(text: &str, offset: usize) -> Option<Endpoint<'_>> {
    let text = text.get(offset..)?;
    let id = ID.captures(text)?.get(1)?;
    if matches!(
        id.as_str(),
        "end" | "subgraph" | "style" | "class" | "classDef" | "linkStyle" | "click" | "direction"
    ) {
        return None;
    }
    let tail = text.get(id.end()..)?;
    let mut end = id.end();
    let mut label = id.as_str();
    for (open, close) in [
        ("[[", "]]"),
        ("((", "))"),
        ("([", "])"),
        ("[(", ")]"),
        ("{{", "}}"),
        ("[", "]"),
        ("(", ")"),
        ("{", "}"),
        (">", "]"),
    ] {
        if let Some(inner) = tail.strip_prefix(open) {
            let close_at = unquoted_find(inner, close)?;
            label = inner.get(..close_at)?;
            end += open.len() + close_at + close.len();
            break;
        }
    }
    if let Some(class) = text.get(end..)?.strip_prefix(":::") {
        end += 3 + ID.captures(class)?.get(1)?.end();
    }
    Some(Endpoint { id: id.as_str(), label, range: offset + id.start()..offset + end })
}

fn endpoint_group<'a>(text: &'a str, cursor: &mut usize) -> Option<Vec<Endpoint<'a>>> {
    let mut endpoints = Vec::new();
    loop {
        let node = endpoint(text, *cursor)?;
        *cursor = node.range.end;
        endpoints.push(node);
        let tail = text.get(*cursor..)?;
        let rest = tail.trim_start();
        if !rest.starts_with('&') {
            return Some(endpoints);
        }
        *cursor += tail.len() - rest.len() + 1;
    }
}

struct Link<'a> {
    label: &'a str,
    range: Range<usize>,
    to: Vec<Endpoint<'a>>,
}

fn flow_chain(text: &str) -> Option<(Vec<Endpoint<'_>>, Vec<Link<'_>>)> {
    let mut cursor = 0;
    let first = endpoint_group(text, &mut cursor)?;
    let mut links = Vec::new();
    while let Some((len, label)) = arrow(text.get(cursor..)?) {
        let start = cursor;
        cursor += len;
        let to = endpoint_group(text, &mut cursor)?;
        links.push(Link { label, range: start..cursor, to });
    }
    text.get(cursor..)?.trim().is_empty().then_some((first, links))
}

fn unquoted_find(text: &str, token: &str) -> Option<usize> {
    let mut quoted = false;
    for (offset, ch) in text.char_indices() {
        if ch == '"' {
            quoted = !quoted;
        }
        if !quoted && text.get(offset..).is_some_and(|tail| tail.starts_with(token)) {
            return Some(offset);
        }
    }
    None
}

fn flow_statements(mut text: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut offset = 0;
    std::iter::from_fn(move || {
        if text.is_empty() {
            return None;
        }
        let end = unquoted_find(text, ";").unwrap_or(text.len());
        let (statement, rest) = text.split_at(end);
        text = rest.strip_prefix(';').unwrap_or_default();
        let start = offset;
        offset += end + 1;
        Some((start, statement))
    })
}

pub(crate) fn preview<'a>(title: &str, diagrams: impl Iterator<Item = &'a Diagram>) -> Result<String> {
    let executable = std::env::current_exe()?;
    let script = executable
        .ancestors()
        .chain(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).ancestors())
        .map(|dir| dir.join("scripts/mermaid-preview.mjs"))
        .find(|path| path.is_file())
        .context("Mermaid preview needs the Open Annotate npm installation or source checkout")?;
    let mut child = Command::new("node")
        .arg(script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("starting the Mermaid preview (Node.js is required)")?;
    if let Some(mut stdin) = child.stdin.take() {
        #[derive(Serialize)]
        struct PreviewTarget<'a> {
            #[serde(flatten)]
            target: &'a Target,
            #[serde(skip_serializing_if = "Vec::is_empty")]
            context: Vec<String>,
        }
        let diagrams: Vec<_> = diagrams.map(|diagram| {
            let targets: Vec<_> = diagram.targets.iter()
                .map(|target| PreviewTarget { target, context: diagram.context(target) }).collect();
            serde_json::json!({ "block": diagram.block, "line": diagram.line, "source": diagram.source, "targets": targets })
        }).collect();
        let payload = serde_json::json!({ "title": title,
            "diagrams": diagrams
        });
        stdin.write_all(&serde_json::to_vec(&payload)?)?;
    }
    let output = child.wait_with_output()?;
    anyhow::ensure!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr).trim());
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

#[cfg(test)]
#[allow(clippy::expect_used, reason = "test assertions")]
mod tests {
    use super::*;

    fn parse(block: usize, line: usize, source: &str) -> Diagram {
        let offsets = std::iter::once(0).chain(source.match_indices('\n').map(|(at, _)| at + 1)).collect();
        Diagram::parse(block, line, offsets, source.into())
    }

    #[test]
    fn flowchart_maps_node_labels_and_each_edge_to_its_source() {
        let source =
            "flowchart TD\n  API[\"Public API\"] -->|read| DB[(Store)] -.-> Q{Queue}\n  DB -->|write| API\n";
        let diagram = parse(2, 8, source);
        let labels: Vec<_> = diagram.targets.iter().map(Target::feedback).collect();
        assert!(labels.contains(&"Mermaid block 2 · node API (“Public API”) · source line 9".into()));
        assert!(labels.contains(&"Mermaid block 2 · node DB (“Store”) · source line 9".into()));
        assert!(labels.contains(&"Mermaid block 2 · edge API → DB (“read”) · source line 9".into()));
        assert!(labels.contains(&"Mermaid block 2 · edge DB → Q · source line 9".into()));
        assert!(labels.contains(&"Mermaid block 2 · edge DB → API (“write”) · source line 10".into()));
        let edge = diagram.targets.iter().find(|item| item.label == "read").expect("edge");
        assert_eq!(source.get(edge.range.clone()), Some(" -->|read| DB[(Store)]"));
    }

    #[test]
    fn nested_subgraphs_have_headers_scopes_and_indented_members() {
        let source = "graph LR\nsubgraph backend [Backend]\n  A[API] -->|read| B\n  subgraph storage[\"Storage\"]\n    B --> C\n  end\n  subgraph Shared tools\n    D\n  end\nend\nD --> E";
        let diagram = parse(1, 2, source);
        let mut number = 0;
        let outline: Vec<_> =
            (0..diagram.targets.len()).filter_map(|index| diagram.outline(index, &mut number)).collect();
        assert_eq!(
            outline,
            [
                "  subgraph backend [Backend]",
                "    A [API]",
                "      A → B: read",
                "    subgraph storage [Storage]",
                "      B",
                "        B → C",
                "      C",
                "    subgraph Shared tools",
                "      D",
                "        D → E",
                "  E",
            ]
        );
        let subgraph = diagram.targets.first().expect("subgraph");
        assert_eq!(subgraph.feedback(), "Mermaid block 1 · subgraph backend (“Backend”) · source line 3");
        assert_eq!(source.get(subgraph.range.clone()), Some("subgraph backend [Backend]"));
        let b = diagram.targets.iter().find(|target| target.identity() == "node B").expect("B");
        assert_eq!(
            diagram.context(b),
            ["Subgraph: backend / storage", "Incoming: A (“read”)", "Outgoing: C"]
        );
        let a_to_b = diagram.targets.iter().find(|target| target.label == "read").expect("edge");
        assert_eq!(diagram.context(a_to_b), ["Subgraph: backend"]);
        let d_to_e = diagram.targets.iter().find(|target| target.identity() == "edge D → E").expect("edge");
        assert_eq!(diagram.context(d_to_e), Vec::<String>::new());
    }

    #[test]
    fn fanout_chains_expand_all_pairs_and_map_the_whole_statement() {
        let statement = "A[API]&B -->|first| C & D --> E & F";
        let source = format!("flowchart TD\n  {statement}; Z");
        let diagram = parse(1, 2, &source);
        let nodes: Vec<_> = diagram
            .targets
            .iter()
            .filter_map(|target| match &target.item {
                Item::Node { id } => Some(id.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(nodes, ["A", "B", "C", "D", "E", "F", "Z"]);
        let edges: Vec<_> = diagram
            .targets
            .iter()
            .filter(|target| matches!(target.item, Item::Edge { .. }))
            .map(|target| {
                assert_eq!(target.line, 3);
                assert_eq!(source.get(target.range.clone()), Some(statement));
                (target.identity(), target.label.as_str())
            })
            .collect();
        assert_eq!(
            edges,
            [
                ("edge A → C".into(), "first"),
                ("edge A → D".into(), "first"),
                ("edge B → C".into(), "first"),
                ("edge B → D".into(), "first"),
                ("edge C → E".into(), ""),
                ("edge C → F".into(), ""),
                ("edge D → E".into(), ""),
                ("edge D → F".into(), ""),
            ]
        );
    }

    #[test]
    fn open_and_marked_links_keep_their_labels_and_endpoints() {
        let source = "flowchart LR\nA -- plain --- B\nA == thick === C\nA -. dotted .- D\n\
            A---|pipe|E\nA<-->F\nA o--o G\nA x--x H\nA == \"with === text\" === I";
        let diagram = parse(1, 1, source);
        let edges: Vec<_> = diagram
            .targets
            .iter()
            .filter_map(|target| match &target.item {
                Item::Edge { from, to } => Some((from.as_str(), to.as_str(), target.label.as_str())),
                _ => None,
            })
            .collect();
        assert_eq!(
            edges,
            [
                ("A", "B", "plain"),
                ("A", "C", "thick"),
                ("A", "D", "dotted"),
                ("A", "E", "pipe"),
                ("A", "F", ""),
                ("A", "G", ""),
                ("A", "H", ""),
                ("A", "I", "with === text"),
            ]
        );
    }

    #[test]
    fn node_context_caps_each_direction_and_old_anchors_still_deserialize() {
        let mut source = "flowchart LR\nA[API] -->|queue| B & C & D & E & F & G & H\n".to_owned();
        source.push_str("I & J & K & L & M & N & O & P -->|read| A");
        let diagram = parse(1, 1, &source);
        let saved: Target = serde_json::from_value(serde_json::json!({
            "kind": "node", "block": 1, "line": 2, "id": "A", "label": "API"
        }))
        .expect("saved node");
        assert_eq!(saved.feedback(), "Mermaid block 1 · node A (“API”) · source line 2");
        assert_eq!(
            diagram.context(&saved),
            [
                "Incoming: I (“read”), J (“read”), K (“read”), L (“read”), M (“read”), N (“read”), +2 more",
                "Outgoing: B (“queue”), C (“queue”), D (“queue”), E (“queue”), F (“queue”), G (“queue”), +1 more",
            ]
        );
        let edge: Target = serde_json::from_value(serde_json::json!({
            "kind": "edge", "block": 1, "line": 2, "from": "A", "to": "B", "label": "queue"
        }))
        .expect("saved edge");
        assert_eq!(edge.feedback(), "Mermaid block 1 · edge A → B (“queue”) · source line 2");
        assert!(serde_json::to_value(&saved).expect("stored target").get("context").is_none());
    }

    #[test]
    fn malformed_flow_statements_remain_in_source_without_partial_targets() {
        let source = "flowchart TD\nend\nsubgraph abc [\"unfinished]\nÄ[\"missing\nZ -->|broken X\n\
            F & --> G\nA --> B -->\nD --> E; &\n%% comment";
        let diagram = parse(1, 1, source);
        assert_eq!(diagram.source, source);
        let targets: Vec<_> = diagram.targets.iter().map(Target::identity).collect();
        assert_eq!(targets, ["node D", "edge D → E", "node E"]);
    }

    #[test]
    fn sequence_maps_actors_aliases_and_repeated_messages_individually() {
        let source = "sequenceDiagram\r\n  participant A as API\r\n  A->>B: read: first\r\n  B-->>A: ok\r\n  A->>B: read: first";
        let diagram = parse(1, 3, source);
        let lines: Vec<_> =
            diagram.targets.iter().filter(|item| item.label == "read: first").map(|item| item.line).collect();
        assert_eq!(lines, [5, 7]);
        let actor = diagram.targets.first().expect("actor");
        assert_eq!(actor.feedback(), "Mermaid block 1 · node A (“API”) · source line 4");
        let mut number = 0;
        let outline: Vec<_> =
            (0..diagram.targets.len()).filter_map(|index| diagram.outline(index, &mut number)).collect();
        assert!(outline.contains(&"  3. A → B: read: first".to_owned()));
    }

    #[test]
    fn unsupported_diagram_leaves_its_original_source() {
        let diagram = parse(1, 1, "pie\n\"Slice\": 10");
        assert!(diagram.targets.is_empty());
        assert_eq!(diagram.source, "pie\n\"Slice\": 10");
    }
}
