//! A source map for reviewable Mermaid flowcharts and sequences. The renderer
//! (Mermaid itself) is separate; unfamiliar statements stay available as source.

use std::collections::HashMap;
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
        }
    }

    pub(crate) fn feedback(&self) -> String {
        let label = if self.label.is_empty() { String::new() } else { format!(" (“{}”)", self.label) };
        format!("Mermaid block {} · {}{label} · source line {}", self.block, self.identity(), self.line)
    }
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct Diagram {
    pub(crate) block: usize,
    pub(crate) line: usize,
    pub(crate) source: String,
    pub(crate) targets: Vec<Target>,
    #[serde(skip)]
    pub(crate) offsets: Vec<usize>,
    #[serde(skip)]
    sequence: bool,
}

impl Diagram {
    pub(crate) fn title(&self) -> &'static str {
        if self.sequence { "Sequence diagram" } else { "Flowchart" }
    }

    pub(crate) fn outline(&self, index: usize, message: &mut usize) -> Option<String> {
        let target = self.targets.get(index)?;
        let label = &target.label;
        let text = match &target.item {
            Item::Node { id } if label == id => format!("  {id}"),
            Item::Node { id } => format!("  {id} [{label}]"),
            Item::Edge { from, to } if self.sequence => {
                *message += 1;
                format!("  {message}. {from} → {to}: {label}")
            }
            Item::Edge { from, to } if label.is_empty() => format!("    {from} → {to}"),
            Item::Edge { from, to } => format!("    {from} → {to}: {label}"),
        };
        Some(text)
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
        let mut targets: Vec<Target> = Vec::new();
        let mut nodes = HashMap::<String, usize>::new();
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
                let mut add = |item: Item, label: &str, range: Range<usize>| {
                    let label = label.trim().trim_matches('"').to_owned();
                    if let Item::Node { id } = &item {
                        if let Some(index) = nodes.get(id) {
                            if let Some(existing) = targets.get_mut(*index)
                                && existing.label == *id
                                && label != *id
                                && !label.is_empty()
                            {
                                *existing = Target { block, line, label, item, range };
                            }
                            return;
                        }
                        nodes.insert(id.clone(), targets.len());
                    }
                    targets.push(Target { block, line, label, item, range });
                };
                if sequence {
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
                } else {
                    for (relative, statement) in flow_statements(text) {
                        let Some((mut from, mut previous_end, label)) = endpoint(statement) else { continue };
                        let start = start + relative;
                        add(Item::Node { id: from.into() }, label, start..start + previous_end);
                        while let Some((edge_end, edge_label)) =
                            arrow(statement.get(previous_end..).unwrap_or_default())
                        {
                            let next = previous_end + edge_end;
                            let rest = statement.get(next..).unwrap_or_default();
                            let Some((to, len, label)) = endpoint(rest) else { break };
                            add(Item::Node { id: to.into() }, label, start + next..start + next + len);
                            add(
                                Item::Edge { from: from.into(), to: to.into() },
                                edge_label,
                                start + previous_end..start + next + len,
                            );
                            from = to;
                            previous_end = next + len;
                        }
                    }
                }
            }
        }
        if !sequence {
            // Keep outgoing links immediately below their originating node.
            targets.sort_by_key(|target| match &target.item {
                Item::Node { id } => (nodes.get(id).copied(), false),
                Item::Edge { from, .. } => (nodes.get(from).copied(), true),
            });
        }
        Self { block, line, source, targets, offsets, sequence }
    }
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
        Regex::new(r"^\s*(?:<)?(?:-\.+->?|-+[-=>ox]|=+>|~~~)\s*(?:\|([^|]*)\|\s*)?").expect("flowchart arrow")
    });
    pub(super) static LABELED_ARROW: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\s*(?:--|==|-\.)\s+(.+?)\s+(?:-+>|=+>|\.+->)\s*").expect("flowchart label")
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

fn arrow(text: &str) -> Option<(usize, &str)> {
    for pattern in [&*LABELED_ARROW, &*ARROW] {
        if let Some(caps) = pattern.captures(text) {
            return Some((caps.get(0)?.end(), caps.get(1).map_or("", |label| label.as_str())));
        }
    }
    None
}

fn endpoint(text: &str) -> Option<(&str, usize, &str)> {
    let id = ID.captures(text)?.get(1)?;
    if matches!(
        id.as_str(),
        "end" | "subgraph" | "style" | "class" | "classDef" | "linkStyle" | "click" | "direction"
    ) {
        return None;
    }
    let tail = text.get(id.end()..)?;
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
        if let Some(inner) = tail.strip_prefix(open)
            && let Some(end) = unquoted_find(inner, close)
        {
            return Some((id.as_str(), id.end() + open.len() + end + close.len(), inner.get(..end)?));
        }
    }
    if tail.trim().is_empty() || tail.starts_with(":::") || arrow(tail).is_some() {
        return Some((id.as_str(), id.end(), id.as_str()));
    }
    None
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
        let diagrams: Vec<_> = diagrams.collect();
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
