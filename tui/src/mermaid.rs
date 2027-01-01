//! A source map for reviewable Mermaid diagrams. The renderer (Mermaid itself) is
//! separate; flowcharts, sequences and state diagrams map their nodes and links, and every
//! other statement stays reviewable as a source line.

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
    Source,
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
            Item::Source => "source".into(),
        }
    }

    pub(crate) fn feedback(&self) -> String {
        if self.item == Item::Source {
            return format!("Mermaid block {} · source line {}", self.block, self.line);
        }
        let label = if self.label.is_empty() { String::new() } else { format!(" (“{}”)", self.label) };
        format!("Mermaid block {} · {}{label} · source line {}", self.block, self.identity(), self.line)
    }
}

/// A target as `--targets` lists it: its position in the document's targets and its
/// source range in bytes.
#[derive(Serialize)]
pub(crate) struct Listed<'a> {
    index: usize,
    #[serde(flatten)]
    target: &'a Target,
    start: usize,
    end: usize,
}

pub(crate) fn listing<'a>(targets: impl IntoIterator<Item = &'a Target>) -> Vec<Listed<'a>> {
    targets
        .into_iter()
        .enumerate()
        .map(|(index, target)| Listed { index, target, start: target.range.start, end: target.range.end })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DiagramKind {
    Flow,
    Sequence,
    State,
    Class,
    Er,
    Gantt,
    Git,
    Timeline,
    Other,
}

impl DiagramKind {
    fn of(header: &str) -> Self {
        let token = header.split(|c: char| c.is_whitespace() || c == ';').find(|s| !s.is_empty());
        match token.map(|token| token.trim_end_matches(':')) {
            Some("flowchart" | "graph") => Self::Flow,
            Some("sequenceDiagram") => Self::Sequence,
            Some("stateDiagram" | "stateDiagram-v2") => Self::State,
            Some("classDiagram" | "classDiagram-v2") => Self::Class,
            Some("erDiagram") => Self::Er,
            Some("gantt") => Self::Gantt,
            Some("gitGraph" | "gitgraph") => Self::Git,
            Some("timeline") => Self::Timeline,
            _ => Self::Other,
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Diagram {
    pub(crate) block: usize,
    pub(crate) line: usize,
    pub(crate) source: String,
    pub(crate) targets: Vec<Target>,
    pub(crate) offsets: Vec<usize>,
    kind: DiagramKind,
    scopes: HashMap<String, Vec<String>>,
    /// Indent of the least-indented body line; a source row shows its nesting beyond it.
    indent: usize,
}

/// A source line: its number, the byte offset where it starts, and its text.
type Row<'a> = (usize, usize, &'a str);

impl Diagram {
    pub(crate) fn title(&self) -> &'static str {
        match self.kind {
            DiagramKind::Flow => "Flowchart",
            DiagramKind::Sequence => "Sequence diagram",
            DiagramKind::State => "State diagram",
            DiagramKind::Class => "Class diagram",
            DiagramKind::Er => "ER diagram",
            DiagramKind::Gantt => "Gantt chart",
            DiagramKind::Git => "Git graph",
            DiagramKind::Timeline => "Timeline",
            DiagramKind::Other => "Diagram",
        }
    }

    pub(crate) fn outline(&self, index: usize, message: &mut usize) -> Option<String> {
        let target = self.targets.get(index)?;
        let label = &target.label;
        let text = match &target.item {
            Item::Subgraph { id } if label == id => format!("  subgraph {id}"),
            Item::Subgraph { id } => format!("  subgraph {id} [{label}]"),
            Item::Node { id } if label == id => format!("  {id}"),
            Item::Node { id } => format!("  {id} [{label}]"),
            Item::Edge { from, to } if self.kind == DiagramKind::Sequence => {
                *message += 1;
                format!("  {message}. {from} → {to}: {label}")
            }
            Item::Edge { from, to } if label.is_empty() => format!("    {from} → {to}"),
            Item::Edge { from, to } => format!("    {from} → {to}: {label}"),
            Item::Source => format!(
                "  {}{}",
                " ".repeat(self.nesting(&target.range)),
                self.statement(&target.range, " ⏎ ").0
            ),
        };
        let depth = match &target.item {
            Item::Node { id } | Item::Subgraph { id } => self.scope(id).len(),
            Item::Edge { from, to } => self.scope(if from == START { to } else { from }).len(),
            Item::Source => 0,
        };
        Some(format!("{}{text}", "  ".repeat(depth)))
    }

    /// Source offset of each char of the row `outline` gives `target`: a source line's text
    /// carries its true offsets, so selecting inside it still annotates the source.
    pub(crate) fn outline_offsets(&self, target: &Target, row: &str) -> Vec<Option<usize>> {
        if target.item == Item::Source {
            let (_, offsets) = self.statement(&target.range, " ⏎ ");
            let padding = 2 + self.nesting(&target.range);
            return std::iter::repeat_n(Some(target.range.start), padding).chain(offsets).collect();
        }
        vec![Some(target.range.start); row.chars().count()]
    }

    /// How far the statement at `range` is indented past the diagram's least-indented line.
    fn nesting(&self, range: &Range<usize>) -> usize {
        let line = self
            .source
            .lines()
            .zip(&self.offsets)
            .find(|(line, start)| **start <= range.start && range.start < **start + line.len());
        line.and_then(|(line, start)| line.get(..range.start - start))
            .map_or(0, |prefix| indentation(prefix).saturating_sub(self.indent))
    }

    /// The text of the source lines under `range`, trimmed and joined by `joiner`, with
    /// the source offset of each char.
    fn statement(&self, range: &Range<usize>, joiner: &str) -> (String, Vec<Option<usize>>) {
        let mut text = String::new();
        let mut offsets = Vec::new();
        for (line, start) in self.source.lines().zip(&self.offsets) {
            let from = range.start.max(*start);
            let to = range.end.min(start + line.len());
            let Some(piece) = (from < to).then(|| line.get(from - start..to - start)).flatten() else {
                continue;
            };
            let lead = piece.len() - piece.trim_start().len();
            let piece = piece.trim();
            if piece.is_empty() {
                continue;
            }
            if !text.is_empty() {
                text.push_str(joiner);
                offsets.extend(joiner.chars().map(|_| Some(from + lead)));
            }
            for (at, ch) in piece.char_indices() {
                text.push(ch);
                offsets.push(Some(from + lead + at));
            }
        }
        (text, offsets)
    }

    fn scope(&self, id: &str) -> &[String] {
        self.scopes.get(id).map_or(&[], Vec::as_slice)
    }

    pub(crate) fn context(&self, target: &Target) -> Vec<String> {
        if self.kind == DiagramKind::Sequence {
            return Vec::new();
        }
        let mut lines = Vec::new();
        let scope = match &target.item {
            Item::Node { id } => self.scope(id),
            // A state diagram's start and end belong to the composite their link sits in.
            Item::Edge { from, to } if from == START => self.scope(to),
            Item::Edge { from, to } if to == START => self.scope(from),
            Item::Edge { from, to } => {
                let scope = self.scope(from);
                let shared = scope.iter().zip(self.scope(to)).take_while(|(a, b)| a == b).count();
                scope.split_at(shared).0
            }
            Item::Subgraph { .. } | Item::Source => return lines,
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
        let rows = source
            .split_inclusive('\n')
            .zip(&offsets)
            .enumerate()
            .map(|(index, (raw, offset))| (line + index, *offset, raw.trim_end_matches(['\r', '\n'])));
        let mut frontmatter = false;
        let mut header = None;
        let mut body = Vec::new();
        for row in rows {
            let text = row.2.trim();
            if header.is_none() && text == "---" {
                frontmatter = !frontmatter;
            } else if !(frontmatter || text.is_empty() || text.starts_with("%%")) {
                if header.is_none() {
                    header = Some(row);
                } else {
                    body.push(row);
                }
            }
        }
        let kind = header.map_or(DiagramKind::Other, |(_, _, raw)| DiagramKind::of(raw));
        let inline = header.filter(|_| matches!(kind, DiagramKind::Flow | DiagramKind::Sequence)).and_then(
            |(line, offset, raw)| {
                let (declaration, remainder) = raw.split_once(';')?;
                Some((line, offset + declaration.len() + 1, remainder))
            },
        );
        let mut targets = Targets::default();
        let mut scopes = HashMap::new();
        let mut subgraphs = HashSet::new();
        let mut covered: HashSet<usize> = header.iter().map(|row| row.0).collect();
        match kind {
            DiagramKind::Flow | DiagramKind::Sequence => flow_targets(
                block,
                kind == DiagramKind::Sequence,
                inline.into_iter().chain(body.iter().copied()),
                &mut targets,
                (&mut scopes, &mut subgraphs),
            ),
            DiagramKind::State => {
                state_targets(block, &body, &mut targets, (&mut scopes, &mut subgraphs), &mut covered);
            }
            _ => {}
        }
        if kind == DiagramKind::Flow {
            targets.sort_flow(&scopes, &subgraphs);
        }
        covered.extend(targets.items.iter().map(|target| target.line));
        // Every other statement is reviewable as its own source line.
        let head = header.map(|(line, offset, raw)| {
            let declaration =
                if inline.is_some() { raw.split_once(';').map_or(raw, |(left, _)| left) } else { raw };
            source_target(block, kind, (line, offset, declaration))
        });
        let sources = body
            .iter()
            .filter(|(line, _, raw)| !covered.contains(line) && !closer(raw.trim()))
            .map(|row| source_target(block, kind, *row));
        let sources = head.into_iter().chain(sources);
        let items = if kind == DiagramKind::Flow {
            let mut sources = sources;
            sources.next().into_iter().chain(targets.items).chain(sources).collect()
        } else {
            let mut items: Vec<_> = sources.chain(targets.items).collect();
            items.sort_by_key(|target| target.line);
            items
        };
        let indent = body.iter().map(|(_, _, raw)| indentation(raw)).min().unwrap_or(0);
        Self { block, line, source, targets: items, offsets, kind, scopes, indent }
    }
}

fn indentation(text: &str) -> usize {
    text.chars().take_while(|ch| ch.is_whitespace()).count()
}

const START: &str = "[*]";

fn closer(text: &str) -> bool {
    matches!(text.trim_end_matches(';').trim_end(), "end" | "}" | "end note")
}

fn source_target(block: usize, kind: DiagramKind, (line, offset, raw): Row<'_>) -> Target {
    let text = raw.trim();
    let start = offset + raw.len() - raw.trim_start().len();
    Target {
        block,
        line,
        label: label_text(&source_label(kind, text)),
        item: Item::Source,
        range: start..start + text.len(),
    }
}

type Scopes<'a> = (&'a mut HashMap<String, Vec<String>>, &'a mut HashSet<String>);

fn flow_targets<'a>(
    block: usize,
    sequence: bool,
    rows: impl Iterator<Item = Row<'a>>,
    targets: &mut Targets,
    (scopes, subgraphs): Scopes<'_>,
) {
    let mut groups = Vec::new();
    for (line, offset, raw) in rows {
        let text = raw.trim();
        if text.is_empty() || text.starts_with("%%") {
            continue;
        }
        let start = offset + raw.len() - raw.trim_start().len();
        let mut add = |item, label: &str, range| {
            targets.add(Target { block, line, label: label_text(label), item, range });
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

/// States, transitions and composites; a note is one source target for the whole block.
fn state_targets(
    block: usize,
    rows: &[Row<'_>],
    targets: &mut Targets,
    (scopes, subgraphs): Scopes<'_>,
    covered: &mut HashSet<usize>,
) {
    let mut groups: Vec<String> = Vec::new();
    let mut next = 0;
    while let Some(&(line, offset, raw)) = rows.get(next) {
        next += 1;
        let text = raw.trim();
        let start = offset + raw.len() - raw.trim_start().len();
        let range = start..start + text.len();
        let mut add = |item, label: &str, range| {
            targets.add(Target { block, line, label: label_text(label), item, range });
        };
        let mut member = |id: &str| {
            if !groups.is_empty() && !subgraphs.contains(id) {
                scopes.entry(id.into()).or_insert_with(|| groups.clone());
            }
        };
        if text == "}" {
            groups.pop();
        } else if let Some(caps) = patterns::STATE_COMPOSITE.captures(text)
            && let Some(id) = caps.get(2)
        {
            let id = id.as_str();
            if subgraphs.insert(id.to_owned()) {
                if groups.is_empty() {
                    scopes.remove(id);
                } else {
                    scopes.insert(id.into(), groups.clone());
                }
                add(Item::Subgraph { id: id.into() }, caps.get(1).map_or(id, |label| label.as_str()), range);
            }
            groups.push(id.to_owned());
        } else if let Some(caps) = patterns::STATE_TRANSITION.captures(text)
            && let (Some(from), Some(to)) = (caps.get(1), caps.get(2))
        {
            for endpoint in [from, to].into_iter().filter(|endpoint| endpoint.as_str() != START) {
                member(endpoint.as_str());
                add(
                    Item::Node { id: endpoint.as_str().into() },
                    endpoint.as_str(),
                    start + endpoint.start()..start + endpoint.end(),
                );
            }
            add(
                Item::Edge { from: from.as_str().into(), to: to.as_str().into() },
                caps.get(3).map_or("", |label| label.as_str()),
                range,
            );
        } else if let Some(caps) =
            patterns::STATE_DECLARATION.captures(text).or_else(|| patterns::STATE_CHOICE.captures(text))
            && let Some(id) = caps.get(2).or_else(|| caps.get(1))
        {
            member(id.as_str());
            let label = caps.get(2).and(caps.get(1)).map_or(id.as_str(), |label| label.as_str());
            add(Item::Node { id: id.as_str().into() }, label, range);
        } else if let Some(caps) = patterns::STATE_DESCRIPTION.captures(text)
            && let (Some(id), Some(label)) = (caps.get(1), caps.get(2))
            && !matches!(id.as_str(), START | "accTitle" | "accDescr")
        {
            member(id.as_str());
            add(Item::Node { id: id.as_str().into() }, label.as_str(), range);
        } else if let Some(caps) = patterns::STATE_NOTE.captures(text) {
            // `end note` closes a note with no inline text.
            let closing = if caps.get(1).is_some() {
                None
            } else {
                rows.get(next..).and_then(|rest| rest.iter().position(|row| row.2.trim() == "end note"))
            };
            let mut range = range;
            if let Some(span) = closing
                && let Some(last) = rows.get(next + span)
            {
                range.end = last.1 + last.2.trim_end().len();
                covered.extend(rows.iter().skip(next).take(span + 1).map(|row| row.0));
                next += span + 1;
            }
            targets.add(Target { block, line, label: String::new(), item: Item::Source, range });
        }
    }
    targets.items.retain(|target| !matches!(&target.item, Item::Node { id } if subgraphs.contains(id)));
}

// What a drawing shows for a line, where it is simple to derive, so text search can find it.
fn source_label(kind: DiagramKind, text: &str) -> String {
    let word = text.split_whitespace().next().unwrap_or_default();
    let after = |keyword: &str| {
        text.strip_prefix(keyword).filter(|rest| rest.starts_with(char::is_whitespace)).map(str::trim)
    };
    let label = match kind {
        DiagramKind::Gantt | DiagramKind::Timeline => {
            after("title").or_else(|| after("section")).or_else(|| {
                let (name, rest) = text.split_once(':')?;
                let keyword = kind == DiagramKind::Gantt
                    && matches!(
                        word,
                        "dateFormat"
                            | "axisFormat"
                            | "tickInterval"
                            | "excludes"
                            | "includes"
                            | "todayMarker"
                            | "weekday"
                            | "weekend"
                            | "click"
                            | "accTitle"
                            | "accDescr"
                    );
                let name = if name.is_empty() { rest } else { name };
                (!keyword).then_some(name.trim())
            })
        }
        DiagramKind::Git => after("branch").or_else(|| {
            let commit = matches!(word, "commit" | "cherry-pick");
            let quoted = |key: &str| {
                let rest = text.split_once(key)?.1.trim_start();
                rest.strip_prefix('"')?.split('"').next()
            };
            commit.then(|| quoted("id:").or_else(|| quoted("tag:"))).flatten()
        }),
        _ => None,
    };
    label.unwrap_or_default().to_owned()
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
                Item::Edge { .. } | Item::Source => None,
            })
            .collect();
        // Nested members and outgoing links follow their group and originating node.
        self.items.sort_by_cached_key(|target| {
            let (id, edge) = match &target.item {
                Item::Node { id } | Item::Subgraph { id } => (id, false),
                Item::Edge { from, .. } => (from, true),
                Item::Source => return (Vec::new(), true),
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
    pub(super) static STATE_COMPOSITE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"^state\s+(?:"([^"]*)"\s+as\s+)?([^\s{"]+)\s*\{$"#).expect("state composite")
    });
    pub(super) static STATE_TRANSITION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(\[\*\]|[^\s:]+?)\s*-->\s*(\[\*\]|[^\s:]+?)\s*(?::\s*(.*))?$")
            .expect("state transition")
    });
    pub(super) static STATE_DECLARATION: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"^state\s+"([^"]*)"\s+as\s+(\S+)$"#).expect("state declaration"));
    pub(super) static STATE_CHOICE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^state\s+(\S+)\s+<<\s*\w+\s*>>$").expect("state pseudo-state"));
    pub(super) static STATE_DESCRIPTION: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^([^\s:]+)\s*:\s*(.*)$").expect("state description"));
    pub(super) static STATE_NOTE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^note\s+(?:left|right)\s+of\s+[^\s:]+\s*(:.*)?$").expect("state note"));
    pub(super) static LINE_BREAK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\s*<br\s*/?>\s*").expect("label line break"));
}
use patterns::{ARROW, ID, LABELED_ARROW, LINE_BREAK, MESSAGE, PARTICIPANT};

// Outlines and feedback are single-line, so Mermaid's `<br>` breaks become separators.
fn label_text(text: &str) -> String {
    LINE_BREAK.replace_all(unquote(text), " / ").into_owned()
}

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

/// A diagram drawn by `OpenCode`'s own terminal renderer: styled rows and their plain text.
#[derive(Debug, Clone)]
pub(crate) struct Drawing {
    pub(crate) lines: Vec<ratatui::text::Line<'static>>,
    pub(crate) text: Vec<String>,
    pub(crate) regions: Vec<Region>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum RegionKind {
    Node,
    Subgraph,
    Edge,
    Note,
    Fragment,
    #[serde(other)]
    Other,
}

/// Where the renderer drew one diagram element, by the ids written in the source.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Region {
    pub(crate) kind: RegionKind,
    #[serde(default)]
    pub(crate) id: Option<String>,
    #[serde(default)]
    pub(crate) from: Option<String>,
    #[serde(default)]
    pub(crate) to: Option<String>,
    #[serde(default)]
    pub(crate) label: String,
    #[serde(default)]
    pub(crate) keyword: String,
    /// Picture row, first display column, and column after the last.
    #[serde(default)]
    pub(crate) cells: Vec<(usize, usize, usize)>,
}

type DrawingCache = HashMap<(String, usize), Option<Drawing>>;
static DRAWINGS: LazyLock<std::sync::Mutex<DrawingCache>> = LazyLock::new(Default::default);

/// Draw each source no wider than `width` with the vendored `OpenCode` renderer
/// (`scripts/mermaid-render.mjs`, run by Node). `None` for a source it cannot draw, or
/// whose drawing is still wider than `width`; every result is `None` without Node.
pub(crate) fn drawings(sources: &[&str], width: usize) -> Vec<Option<Drawing>> {
    let width = width.max(1);
    let cache = cached(sources, width);
    sources.iter().map(|source| cache.get(&((*source).to_owned(), width)).cloned().flatten()).collect()
}

/// How many of `sources` draw within `width`, without copying the drawings.
pub(crate) fn drawable(sources: &[&str], width: usize) -> usize {
    let width = width.max(1);
    let cache = cached(sources, width);
    sources
        .iter()
        .filter(|source| cache.get(&((**source).to_owned(), width)).is_some_and(Option::is_some))
        .count()
}

/// The drawing cache with every source rendered at `width`.
fn cached(sources: &[&str], width: usize) -> std::sync::MutexGuard<'static, DrawingCache> {
    let mut cache = DRAWINGS.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let missing: Vec<&str> = sources
        .iter()
        .copied()
        .filter(|source| !cache.contains_key(&((*source).to_owned(), width)))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if !missing.is_empty() {
        let drawn = render(&missing, width).unwrap_or_else(|_| vec![None; missing.len()]);
        for (source, drawing) in missing.iter().zip(drawn) {
            cache.insert(((*source).to_owned(), width), drawing);
        }
    }
    cache
}

fn render(sources: &[&str], width: usize) -> Result<Vec<Option<Drawing>>> {
    use ratatui::style::{Color, Modifier, Style};
    use ratatui::text::{Line, Span};
    #[derive(Deserialize)]
    struct Run {
        text: String,
        fg: Option<String>,
        bg: Option<String>,
        #[serde(default)]
        bold: bool,
        #[serde(default)]
        italic: bool,
    }
    #[derive(Deserialize)]
    struct Output {
        lines: Option<Vec<Vec<Run>>>,
        regions: Option<Vec<Region>>,
    }
    let color = |hex: &Option<String>| hex.as_deref().and_then(|hex| hex.parse::<Color>().ok());
    let mut child = Command::new("node")
        .arg(script("mermaid-render.mjs")?)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("starting the Mermaid renderer (Node.js is required)")?;
    if let Some(mut stdin) = child.stdin.take() {
        let payload = serde_json::json!({ "width": width, "colors": diagram_colors(), "diagrams": sources });
        stdin.write_all(&serde_json::to_vec(&payload)?)?;
    }
    let output = child.wait_with_output()?;
    anyhow::ensure!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr).trim());
    let results: Vec<Output> = serde_json::from_slice(&output.stdout)?;
    Ok(results
        .into_iter()
        .map(|result| {
            let rows = result.lines?;
            let regions = result.regions.unwrap_or_default();
            let text: Vec<String> =
                rows.iter().map(|row| row.iter().map(|run| run.text.as_str()).collect()).collect();
            let fits = text.iter().all(|line| unicode_width::UnicodeWidthStr::width(line.as_str()) <= width);
            let lines = rows
                .into_iter()
                .map(|row| {
                    Line::from(
                        row.into_iter()
                            .map(|run| {
                                let mut style = Style::new();
                                if let Some(fg) = color(&run.fg) {
                                    style = style.fg(fg);
                                }
                                if let Some(bg) = color(&run.bg) {
                                    style = style.bg(bg);
                                }
                                if run.bold {
                                    style = style.add_modifier(Modifier::BOLD);
                                }
                                if run.italic {
                                    style = style.add_modifier(Modifier::ITALIC);
                                }
                                Span::styled(run.text, style)
                            })
                            .collect::<Vec<_>>(),
                    )
                })
                .collect();
            (fits && !text.is_empty()).then_some(Drawing { lines, text, regions })
        })
        .collect())
}

/// The host colours `OpenCode` derives its diagram palette from, when the host supplied
/// them all; otherwise the renderer keeps its own palette.
fn diagram_colors() -> Option<serde_json::Value> {
    use ratatui::style::Color;
    let palette = crate::theme::palette();
    let surface = &palette.surface;
    let hex = |color: Option<Color>| match color? {
        Color::Rgb(r, g, b) => Some(format!("#{r:02x}{g:02x}{b:02x}")),
        _ => None,
    };
    Some(serde_json::json!({
        "text": hex(Some(surface.foreground))?,
        "subdued": hex(surface.muted)?,
        "info": hex(surface.info)?,
        "success": hex(Some(palette.looks_good))?,
        "warning": hex(Some(palette.comment))?,
        "background": hex(Some(surface.background))?,
        "accent": hex(surface.diagram_accent)?,
        "accentText": hex(surface.diagram_accent_text)?,
    }))
}

fn script(name: &str) -> Result<std::path::PathBuf> {
    let executable = std::env::current_exe()?;
    executable
        .ancestors()
        .chain(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).ancestors())
        .map(|dir| dir.join("scripts").join(name))
        .find(|path| path.is_file())
        .context("Mermaid diagrams need the Open Annotate npm installation or source checkout")
}

/// Where a target shows in a drawing: picture line, display columns, target index.
pub(crate) type Hit = (usize, Range<usize>, usize);

/// A region matched to a target: hit priority (lower wins an overlap), target, region.
type Assigned = (u8, usize, usize);

/// Find each target in a drawing. The renderer's regions place a target exactly: nodes by
/// id, links by endpoints (the nth parallel link is the nth target with that pair), notes
/// and fragments by the text of their source statement, groups by id or label. Where cells
/// overlap the higher priority keeps them: node, link, note, fragment, group. A target
/// with no region is found by its label as drawn; unlabelled ones stay in the outline.
pub(crate) fn locate(picture: &[String], regions: &[Region], diagram: &Diagram) -> Vec<Hit> {
    let assigned = assign(regions, diagram);
    let mut hits = Vec::new();
    let mut claimed: Vec<(usize, Range<usize>)> = Vec::new();
    for priority in 0..=4 {
        let mut group = Vec::new();
        for &(_, index, region) in assigned.iter().filter(|assigned| assigned.0 == priority) {
            let Some(region) = regions.get(region) else { continue };
            for &(row, start, end) in &region.cells {
                for cols in unclaimed(row, start..end, &claimed) {
                    hits.push((row, cols.clone(), index));
                    group.push((row, cols));
                }
            }
        }
        claimed.extend(group);
    }
    let regional: HashSet<usize> = assigned.iter().map(|assigned| assigned.1).collect();
    find_labels(picture, &diagram.targets, &regional, &mut hits, &mut claimed);
    hits
}

fn assign(regions: &[Region], diagram: &Diagram) -> Vec<Assigned> {
    let targets = &diagram.targets;
    let of = |kind| regions.iter().enumerate().filter(move |(_, region)| region.kind == kind);
    let mut assigned = Vec::new();
    let mut pairs: HashMap<(&str, &str), usize> = HashMap::new();
    for (index, target) in targets.iter().enumerate() {
        match &target.item {
            Item::Node { id } => assigned.extend(
                of(RegionKind::Node)
                    .filter(|(_, region)| region.id.as_deref() == Some(id.as_str()))
                    .map(|(at, _)| (0, index, at)),
            ),
            Item::Edge { from, to } => {
                let nth = pairs.entry((from.as_str(), to.as_str())).or_default();
                let found = of(RegionKind::Edge)
                    .filter(|(_, region)| {
                        region.from.as_deref() == Some(from.as_str())
                            && region.to.as_deref() == Some(to.as_str())
                    })
                    .nth(*nth);
                assigned.extend(found.map(|(at, _)| (1, index, at)));
                *nth += 1;
            }
            Item::Subgraph { .. } | Item::Source => {}
        }
    }
    let mut taken = HashSet::new();
    for by_id in [true, false] {
        for (index, target) in targets.iter().enumerate() {
            let Item::Subgraph { id } = &target.item else { continue };
            if assigned.iter().any(|assigned| assigned.1 == index) {
                continue;
            }
            let found = of(RegionKind::Subgraph).find(|(at, region)| {
                !taken.contains(at)
                    && if by_id {
                        region.id.as_deref() == Some(id.as_str())
                    } else {
                        region.label == target.label
                    }
            });
            if let Some((at, _)) = found {
                taken.insert(at);
                assigned.push((4, index, at));
            }
        }
    }
    // Notes and fragments each take the next source statement that names them.
    let statements: Vec<_> = targets
        .iter()
        .map(|target| {
            (target.item == Item::Source).then(|| collapse(&diagram.statement(&target.range, " ").0))
        })
        .collect();
    let mut used = HashSet::new();
    for (kind, priority) in [(RegionKind::Note, 2), (RegionKind::Fragment, 3)] {
        let mut after = 0;
        for (at, region) in of(kind) {
            let label = collapse(&region.label);
            let found = statements.iter().enumerate().skip(after).find(|(index, statement)| {
                !used.contains(index)
                    && statement.as_deref().is_some_and(|statement| {
                        if label.is_empty() {
                            !region.keyword.is_empty() && statement.starts_with(&region.keyword)
                        } else {
                            statement.contains(&label) && statement.starts_with(&region.keyword)
                        }
                    })
            });
            if let Some((index, _)) = found {
                used.insert(index);
                after = index + 1;
                assigned.push((priority, index, at));
            }
        }
    }
    assigned
}

// Compare statements and renderer text alike: `<br>` and runs of whitespace are one space.
fn collapse(text: &str) -> String {
    LINE_BREAK.replace_all(text, " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

fn overlaps(claimed: &[(usize, Range<usize>)], row: usize, cols: &Range<usize>) -> bool {
    claimed.iter().any(|(r, taken)| *r == row && taken.start < cols.end && cols.start < taken.end)
}

/// The parts of `cols` on `row` that no earlier hit claimed.
fn unclaimed(row: usize, cols: Range<usize>, claimed: &[(usize, Range<usize>)]) -> Vec<Range<usize>> {
    let mut parts = vec![cols];
    for (_, taken) in claimed.iter().filter(|(r, _)| *r == row) {
        parts = parts
            .into_iter()
            .flat_map(|part| {
                if taken.start >= part.end || taken.end <= part.start {
                    return vec![part];
                }
                let before = (part.start < taken.start).then_some(part.start..taken.start);
                let after = (taken.end < part.end).then_some(taken.end..part.end);
                before.into_iter().chain(after).collect()
            })
            .collect();
    }
    parts.retain(|part| part.start < part.end);
    parts
}

/// Find the targets without a region by their labels: nodes and participants claim the
/// box that holds their label, other targets claim their label text, and repeated labels
/// are claimed in drawing order.
fn find_labels(
    picture: &[String],
    targets: &[Target],
    skip: &HashSet<usize>,
    hits: &mut Vec<Hit>,
    claimed: &mut Vec<(usize, Range<usize>)>,
) {
    use unicode_width::UnicodeWidthChar;
    // One cell per display column; the trailing half of a wide char is `None`.
    let grid: Vec<Vec<Option<char>>> = picture
        .iter()
        .map(|line| {
            line.chars()
                .flat_map(|ch| {
                    let width = ch.width().unwrap_or(0).max(1);
                    std::iter::once(Some(ch)).chain(std::iter::repeat_n(None, width - 1))
                })
                .collect()
        })
        .collect();
    let at = |row: usize, col: usize| grid.get(row).and_then(|line| line.get(col)).copied().flatten();
    let squash = |text: &str| text.chars().filter(|ch| !ch.is_whitespace() && *ch != '/').collect::<String>();

    let mut boxes = Vec::new();
    for (top, line) in grid.iter().enumerate() {
        for (left, cell) in line.iter().enumerate() {
            if !matches!(cell, Some('┌' | '╭')) {
                continue;
            }
            let Some(right) = (left + 1..line.len())
                .take_while(|&col| matches!(at(top, col), Some('─' | '┬' | '┴' | '┼' | '┐' | '╮')))
                .find(|&col| matches!(at(top, col), Some('┐' | '╮')))
            else {
                continue;
            };
            let Some(bottom) = (top + 1..grid.len())
                .take_while(|&row| matches!(at(row, left), Some('│' | '├' | '┤' | '┼' | '└' | '╰')))
                .find(|&row| matches!(at(row, left), Some('└' | '╰')))
            else {
                continue;
            };
            let text: String = (top + 1..bottom)
                .flat_map(|row| (left + 1..right).filter_map(move |col| at(row, col)))
                .collect();
            boxes.push((top..bottom + 1, left..right + 1, squash(&text), false));
        }
    }
    // Only boxes claimed by nodes count, so a group frame does not hide the links inside it.
    let inside = |row: usize, col: usize, boxes: &[(Range<usize>, Range<usize>, String, bool)]| {
        boxes.iter().any(|(rows, cols, _, used)| *used && rows.contains(&row) && cols.contains(&col))
    };

    let nodes_first = targets.iter().enumerate().filter(|(_, t)| matches!(t.item, Item::Node { .. }));
    let others = targets.iter().enumerate().filter(|(_, t)| !matches!(t.item, Item::Node { .. }));
    for (index, target) in nodes_first.chain(others) {
        if target.label.is_empty() || skip.contains(&index) {
            continue;
        }
        if matches!(target.item, Item::Node { .. })
            && let Some(found) = boxes.iter_mut().find(|(rows, cols, text, used)| {
                !*used
                    && *text == squash(&target.label)
                    && !rows.clone().any(|row| overlaps(claimed, row, cols))
            })
        {
            found.3 = true;
            hits.extend(found.0.clone().map(|row| (row, found.1.clone(), index)));
            continue;
        }
        // Labels outside boxes: the whole label on one line, else its first line.
        let first = target.label.split(" / ").next().unwrap_or_default();
        'search: for needle in [target.label.as_str(), first] {
            let needle: Vec<char> = needle.chars().collect();
            for (row, line) in grid.iter().enumerate() {
                let cells: Vec<(usize, char)> =
                    line.iter().enumerate().filter_map(|(col, ch)| Some((col, (*ch)?))).collect();
                for start in 0..cells.len() {
                    let Some(window) = cells.get(start..start + needle.len()) else { break };
                    if !window.iter().map(|(_, ch)| *ch).eq(needle.iter().copied()) {
                        continue;
                    }
                    let (Some((from, _)), Some((last, ch))) = (window.first(), window.last()) else {
                        continue;
                    };
                    let cols = *from..last + ch.width().unwrap_or(1).max(1);
                    if inside(row, *from, &boxes) || overlaps(claimed, row, &cols) {
                        continue;
                    }
                    claimed.push((row, cols.clone()));
                    hits.push((row, cols, index));
                    break 'search;
                }
            }
        }
    }
}

pub(crate) fn preview<'a>(title: &str, diagrams: impl Iterator<Item = &'a Diagram>) -> Result<String> {
    let mut child = Command::new("node")
        .arg(script("mermaid-preview.mjs")?)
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
                .filter(|target| target.item != Item::Source)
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
                "  graph LR",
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
        let subgraph = diagram.targets.get(1).expect("subgraph");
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
        assert_eq!(
            targets,
            ["source", "node D", "edge D → E", "node E", "source", "source", "source", "source", "source"]
        );
        let lines: Vec<_> = diagram
            .targets
            .iter()
            .filter(|target| target.item == Item::Source)
            .map(|target| target.line)
            .collect();
        assert_eq!(lines, [1, 3, 4, 5, 6, 7]);
    }

    #[test]
    fn sequence_maps_actors_aliases_and_repeated_messages_individually() {
        let source = "sequenceDiagram\r\n  participant A as API\r\n  A->>B: read: first\r\n  B-->>A: ok\r\n  A->>B: read: first";
        let diagram = parse(1, 3, source);
        let lines: Vec<_> =
            diagram.targets.iter().filter(|item| item.label == "read: first").map(|item| item.line).collect();
        assert_eq!(lines, [5, 7]);
        let actor = diagram.targets.get(1).expect("actor");
        assert_eq!(actor.feedback(), "Mermaid block 1 · node A (“API”) · source line 4");
        let mut number = 0;
        let outline: Vec<_> =
            (0..diagram.targets.len()).filter_map(|index| diagram.outline(index, &mut number)).collect();
        assert!(outline.contains(&"  3. A → B: read: first".to_owned()));
    }

    #[test]
    fn label_line_breaks_become_separators() {
        let source = "flowchart LR\nG -->|批量<br>抓取| D[FIT 自有 Go ×2-3<br/>DeepSeek V4.1 Flash]\n\
            subgraph S [\"A <BR /> B\"]\nend";
        let diagram = parse(1, 1, source);
        let labels: Vec<_> = diagram.targets.iter().map(|target| target.label.as_str()).collect();
        assert!(labels.contains(&"批量 / 抓取"));
        assert!(labels.contains(&"FIT 自有 Go ×2-3 / DeepSeek V4.1 Flash"));
        assert!(labels.contains(&"A / B"));
        let node = diagram.targets.iter().find(|target| target.identity() == "node D").expect("D");
        assert_eq!(source.get(node.range.clone()), Some("D[FIT 自有 Go ×2-3<br/>DeepSeek V4.1 Flash]"));
    }

    #[test]
    fn drawn_boxes_and_link_labels_locate_their_targets_across_wide_text() {
        let source = "flowchart LR\n  S[FIT 员工 key / Workspace] --> G[Sub2API Fit 分组]\n  \
            G -->|判断、写作| P[FIT 自有 GPT Pro $100]\n  \
            G -->|批量匹配、抓取| D[FIT 自有 OpenCode Go ×2–3<br/>DeepSeek V4.1 Flash]\n  \
            M[我的个人号池] -.不再共用.- G";
        let diagram = parse(1, 1, source);
        for width in [160, 80] {
            let drawing = drawings(&[source], width).pop().flatten().expect("drawn");
            let picture = &drawing.text;
            // Without regions the labels alone place targets: an unlabelled link has no place.
            let found = |hits: &[Hit]| -> HashSet<String> {
                hits.iter()
                    .map(|hit| diagram.targets.get(hit.2).map(Target::identity).unwrap_or_default())
                    .collect()
            };
            let by_label = found(&locate(picture, &[], &diagram));
            for target in &diagram.targets {
                assert_eq!(
                    by_label.contains(&target.identity()),
                    !target.label.is_empty(),
                    "{} at {width}\n{}",
                    target.identity(),
                    picture.join("\n")
                );
            }
            // The renderer's regions place every target it draws, unlabelled links too.
            let hits = locate(picture, &drawing.regions, &diagram);
            let by_region = found(&hits);
            for target in &diagram.targets {
                assert_eq!(
                    by_region.contains(&target.identity()),
                    target.item != Item::Source,
                    "{} at {width}\n{}",
                    target.identity(),
                    picture.join("\n")
                );
            }
            // A box hit spans its whole frame: the label row and both border rows.
            let rows = hits
                .iter()
                .filter(|hit| {
                    diagram.targets.get(hit.2).map(Target::identity).unwrap_or_default() == "node D"
                })
                .count();
            assert!(rows >= 4, "{rows}");
        }
    }

    #[test]
    fn unsupported_diagram_lists_every_statement_as_a_source_line() {
        let diagram = parse(1, 1, "pie\n\"Slice\": 10");
        assert_eq!(diagram.source, "pie\n\"Slice\": 10");
        assert_eq!(diagram.title(), "Diagram");
        let targets: Vec<_> = diagram.targets.iter().map(Target::feedback).collect();
        assert_eq!(targets, ["Mermaid block 1 · source line 1", "Mermaid block 1 · source line 2"]);
        let slice = diagram.targets.get(1).expect("statement");
        assert_eq!(diagram.source.get(slice.range.clone()), Some("\"Slice\": 10"));
    }

    /// Every statement line of `source` is on a target, and no line is two kinds of target.
    fn assert_every_statement_is_reachable(source: &str) -> Diagram {
        let diagram = parse(1, 1, source);
        let mut start = 0;
        for (index, text) in source.lines().enumerate() {
            let end = start + text.len();
            let trimmed = text.trim();
            let statement = !(trimmed.is_empty() || trimmed.starts_with("%%") || closer(trimmed));
            let on_line: Vec<_> = diagram
                .targets
                .iter()
                .filter(|target| {
                    target.line == index + 1 || (target.range.start < end && target.range.end > start)
                })
                .collect();
            if statement {
                assert!(!on_line.is_empty(), "line {} {text:?}\n{source}", index + 1);
            } else {
                assert!(on_line.iter().all(|target| target.line != index + 1), "line {} {text:?}", index + 1);
            }
            if on_line.iter().any(|target| target.item == Item::Source) {
                assert!(on_line.iter().all(|target| target.item == Item::Source), "line {}", index + 1);
            }
            start = end + 1;
        }
        diagram
    }

    #[test]
    fn every_statement_of_every_diagram_kind_is_a_target() {
        let flow = "flowchart LR\n  A[API] --> B\n  style A fill:#f9f\n  classDef hot fill:red\n  \
            class B hot\n  linkStyle 0 stroke:red\n  click A callback\n  direction TB\n  %% comment\n\n  subgraph S\n    \
            C\n  end\n  Z -->";
        let sequence = "sequenceDiagram\n  autonumber\n  participant A\n  A->>B: hi\n  Note over A,B: hello\n  loop Every\n    \
            A->>B: x\n  end\n  alt ok\n    B->>A: y\n  else bad\n    activate A\n    deactivate A\n  end\n  opt maybe\n    \
            A-->>B: z\n  end\n  par one\n    A->>B: q\n  and two\n    B->>A: r\n  end";
        let state = "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: go\n  state \"Running job\" as Running\n  \
            Running : still going\n  state Check <<choice>>\n  state Working {\n    [*] --> Inner\n    Inner --> [*]\n  }\n  \
            note right of Idle: waiting\n  note left of Running\n    long text\n    more text\n  end note\n  direction LR";
        let class = "classDiagram\n  class Animal {\n    +String name\n    +move()\n  }\n  Animal <|-- Dog\n  <<interface>> Animal";
        let er = "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  CUSTOMER {\n    string name\n  }";
        let gantt = "gantt\n  title A Gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task one :a1, 2014-01-01, 30d\n  \
            Task two :after a1, 20d";
        let others = [
            "pie title Pets\n  \"Dogs\": 386",
            "mindmap\n  root((mind))\n    child",
            "timeline\n  title History\n  section Early\n  2002 : LinkedIn\n  2004 : Facebook : Google",
            "gitGraph\n  commit id: \"A\"\n  branch dev\n  commit tag: \"v1\"\n  checkout main\n  merge dev",
        ];
        for source in [flow, sequence, state, class, er, gantt].into_iter().chain(others) {
            assert_every_statement_is_reachable(source);
        }
        // Statements that are not nodes or links are source lines.
        let diagram = parse(1, 1, flow);
        let sources: Vec<_> = diagram
            .targets
            .iter()
            .filter(|target| target.item == Item::Source)
            .map(|target| source_text(flow, target))
            .collect();
        assert_eq!(
            sources,
            [
                "flowchart LR",
                "style A fill:#f9f",
                "classDef hot fill:red",
                "class B hot",
                "linkStyle 0 stroke:red",
                "click A callback",
                "direction TB",
                "Z -->"
            ]
        );
        let titles: Vec<_> = [flow, sequence, state, class, er, gantt]
            .iter()
            .map(|source| parse(1, 1, source).title())
            .chain(others.iter().map(|source| parse(1, 1, source).title()))
            .collect();
        assert_eq!(
            titles,
            [
                "Flowchart",
                "Sequence diagram",
                "State diagram",
                "Class diagram",
                "ER diagram",
                "Gantt chart",
                "Diagram",
                "Diagram",
                "Timeline",
                "Git graph"
            ]
        );
    }

    fn source_text<'a>(source: &'a str, target: &Target) -> &'a str {
        source.get(target.range.clone()).unwrap_or_default()
    }

    #[test]
    fn front_matter_comments_and_closers_are_not_targets() {
        let diagram =
            parse(1, 1, "---\ntitle: X\n---\n%%{init: {}}%%\nflowchart LR\n  A --> B\n  %% note\n  end");
        let lines: Vec<_> = diagram.targets.iter().map(|target| target.line).collect();
        assert_eq!(lines, [5, 6, 6, 6]);
    }

    #[test]
    fn flowcharts_list_the_header_first_then_structure_then_remaining_source_lines() {
        let source = "flowchart LR\n  style A fill:red\n  A --> B\n  direction TB";
        let diagram = parse(1, 1, source);
        let identities: Vec<_> = diagram.targets.iter().map(Target::identity).collect();
        assert_eq!(identities, ["source", "node A", "edge A → B", "node B", "source", "source"]);
        let lines: Vec<_> = diagram.targets.iter().map(|target| target.line).collect();
        assert_eq!(lines, [1, 3, 3, 3, 2, 4]);
    }

    #[test]
    fn state_diagrams_map_states_transitions_composites_and_notes() {
        let source = "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: go\n  state \"Running job\" as Running\n  \
            Running : still going\n  state Check <<choice>>\n  state Working {\n    [*] --> Inner\n    Inner --> [*]\n  }\n  \
            note right of Idle: waiting\n  note left of Running\n    long text\n    more text\n  end note\n  direction LR";
        let diagram = parse(1, 1, source);
        let feedback: Vec<_> = diagram.targets.iter().map(Target::feedback).collect();
        assert_eq!(
            feedback,
            [
                "Mermaid block 1 · source line 1",
                "Mermaid block 1 · node Idle (“Idle”) · source line 2",
                "Mermaid block 1 · edge [*] → Idle · source line 2",
                "Mermaid block 1 · edge Idle → Running (“go”) · source line 3",
                "Mermaid block 1 · node Running (“Running job”) · source line 4",
                "Mermaid block 1 · source line 5",
                "Mermaid block 1 · node Check (“Check”) · source line 6",
                "Mermaid block 1 · subgraph Working (“Working”) · source line 7",
                "Mermaid block 1 · node Inner (“Inner”) · source line 8",
                "Mermaid block 1 · edge [*] → Inner · source line 8",
                "Mermaid block 1 · edge Inner → [*] · source line 9",
                "Mermaid block 1 · source line 11",
                "Mermaid block 1 · source line 12",
                "Mermaid block 1 · source line 16",
            ]
        );
        let note = diagram.targets.get(12).expect("note block");
        assert_eq!(
            source_text(source, note),
            "note left of Running\n    long text\n    more text\n  end note"
        );
        let mut number = 0;
        let outline: Vec<_> =
            (0..diagram.targets.len()).filter_map(|index| diagram.outline(index, &mut number)).collect();
        assert_eq!(outline.get(7).map(String::as_str), Some("  subgraph Working"));
        assert_eq!(outline.get(8).map(String::as_str), Some("    Inner"));
        assert_eq!(outline.get(9).map(String::as_str), Some("      [*] → Inner"));
        assert_eq!(
            outline.get(12).map(String::as_str),
            Some("  note left of Running ⏎ long text ⏎ more text ⏎ end note")
        );
        let target = |identity: &str| {
            diagram.targets.iter().find(|target| target.identity() == identity).expect(identity)
        };
        assert_eq!(
            diagram.context(target("node Inner")),
            ["Subgraph: Working", "Incoming: [*]", "Outgoing: [*]"]
        );
        assert_eq!(diagram.context(target("edge [*] → Inner")), ["Subgraph: Working"]);
        assert_eq!(diagram.context(target("node Idle")), ["Incoming: [*]", "Outgoing: Running (“go”)"]);
        assert_eq!(diagram.context(note), Vec::<String>::new());
    }

    #[test]
    fn source_rows_show_the_statement_with_its_true_offsets() {
        let source = "classDiagram\n  class Animal {\n    +String name\n  }\n  note \"two\nlines\"";
        let diagram = parse(1, 1, source);
        let mut number = 0;
        let rows: Vec<_> =
            (0..diagram.targets.len()).filter_map(|index| diagram.outline(index, &mut number)).collect();
        assert_eq!(
            rows,
            ["  classDiagram", "    class Animal {", "      +String name", "    note \"two", "  lines\""]
        );
        for (target, row) in diagram.targets.iter().zip(&rows) {
            let offsets = diagram.outline_offsets(target, row);
            assert_eq!(offsets.len(), row.chars().count());
            let statement = row.trim_start();
            let text: String = offsets
                .iter()
                .skip(row.chars().count() - statement.chars().count())
                .map(|offset| source[offset.expect("source offset")..].chars().next().expect("char"))
                .collect();
            assert_eq!(text, statement);
        }
    }

    #[test]
    fn source_rows_keep_their_nesting_beyond_the_least_indented_line() {
        let diagram = parse(
            1,
            1,
            "classDiagram\n  class Animal {\n    +String name\n    +eat()\n  }\n  Animal <|-- Dog",
        );
        let mut number = 0;
        let rows: Vec<_> =
            (0..diagram.targets.len()).filter_map(|index| diagram.outline(index, &mut number)).collect();
        assert_eq!(
            rows,
            ["  classDiagram", "  class Animal {", "    +String name", "    +eat()", "  Animal <|-- Dog"]
        );
        let member = diagram.targets.get(2).expect("member");
        let offsets = diagram.outline_offsets(member, rows.get(2).expect("row"));
        assert_eq!(offsets.iter().take(4).collect::<Vec<_>>(), [&Some(member.range.start); 4]);
        assert_eq!(offsets.get(4), Some(&Some(member.range.start)));
        assert_eq!(offsets.get(5), Some(&Some(member.range.start + 1)));
    }

    fn region(kind: RegionKind, id: &str, label: &str, cells: &[(usize, usize, usize)]) -> Region {
        Region {
            kind,
            id: (!id.is_empty()).then(|| id.into()),
            from: None,
            to: None,
            label: label.into(),
            keyword: String::new(),
            cells: cells.to_vec(),
        }
    }

    fn link(from: &str, to: &str, cells: &[(usize, usize, usize)]) -> Region {
        Region { from: Some(from.into()), to: Some(to.into()), ..region(RegionKind::Edge, "", "", cells) }
    }

    /// What the first hit at a cell says.
    fn feedback_at(diagram: &Diagram, hits: &[Hit], row: usize, col: usize) -> Option<String> {
        let hit = hits.iter().find(|(r, cols, _)| *r == row && cols.contains(&col))?;
        diagram.targets.get(hit.2).map(Target::feedback)
    }

    #[test]
    fn regions_place_nodes_by_id_and_parallel_links_by_order() {
        let diagram = parse(1, 1, "flowchart LR\n  A[API] --> B\n  A -->|x| B\n  A --> B");
        let regions = [
            region(RegionKind::Node, "A", "API", &[(0, 0, 5), (1, 0, 5)]),
            region(RegionKind::Node, "B", "B", &[(0, 10, 15)]),
            link("A", "B", &[(2, 2, 4)]),
            link("A", "B", &[(3, 2, 4)]),
            link("A", "B", &[(4, 2, 4)]),
        ];
        let hits = locate(&[], &regions, &diagram);
        let at = |row, col| feedback_at(&diagram, &hits, row, col);
        assert_eq!(at(1, 2).as_deref(), Some("Mermaid block 1 · node A (“API”) · source line 2"));
        assert_eq!(at(0, 12).as_deref(), Some("Mermaid block 1 · node B (“B”) · source line 2"));
        assert_eq!(at(2, 3).as_deref(), Some("Mermaid block 1 · edge A → B · source line 2"));
        assert_eq!(at(3, 3).as_deref(), Some("Mermaid block 1 · edge A → B (“x”) · source line 3"));
        assert_eq!(at(4, 3).as_deref(), Some("Mermaid block 1 · edge A → B · source line 4"));
        assert_eq!(at(2, 5), None);
        assert_eq!(hits.len(), 6);
    }

    #[test]
    fn notes_and_fragments_take_the_next_source_statement_naming_them() {
        let source = "sequenceDiagram\n  Note over A,B: same\n  loop Retry\n    A->>B: x\n  end\n  Note over A: same\n  else\n  \
            Note right of A: a<br>b";
        let diagram = parse(1, 1, source);
        let fragment = |keyword: &str, label: &str, row| Region {
            keyword: keyword.into(),
            ..region(RegionKind::Fragment, "", label, &[(row, 0, 8)])
        };
        let regions = [
            region(RegionKind::Note, "", "same", &[(5, 0, 4)]),
            region(RegionKind::Note, "", "same", &[(9, 0, 4)]),
            region(RegionKind::Note, "", "a b", &[(14, 0, 3)]),
            fragment("loop", "Retry", 7),
            fragment("else", "", 12),
        ];
        let hits = locate(&[], &regions, &diagram);
        let at = |row| feedback_at(&diagram, &hits, row, 1);
        assert_eq!(at(5).as_deref(), Some("Mermaid block 1 · source line 2"));
        assert_eq!(at(9).as_deref(), Some("Mermaid block 1 · source line 6"));
        assert_eq!(at(14).as_deref(), Some("Mermaid block 1 · source line 8"));
        assert_eq!(at(7).as_deref(), Some("Mermaid block 1 · source line 3"));
        assert_eq!(at(12).as_deref(), Some("Mermaid block 1 · source line 7"));
    }

    #[test]
    fn overlapping_cells_belong_to_the_higher_priority_target() {
        let diagram = parse(1, 1, "flowchart LR\n  subgraph S\n    A --> B\n  end");
        let regions = [
            region(RegionKind::Subgraph, "S", "S", &[(1, 0, 12)]),
            link("A", "B", &[(1, 4, 9)]),
            region(RegionKind::Node, "A", "A", &[(1, 2, 6)]),
        ];
        let hits = locate(&[], &regions, &diagram);
        let at = |col| feedback_at(&diagram, &hits, 1, col).unwrap_or_default();
        assert!(at(3).contains("node A"), "{}", at(3));
        assert!(at(5).contains("node A"), "{}", at(5));
        assert!(at(7).contains("edge A → B"), "{}", at(7));
        assert!(at(1).contains("subgraph S") && at(10).contains("subgraph S"));
        assert_eq!(hits.len(), 4, "{hits:?}");
        // A group the renderer names by label only still finds its frame.
        let hits = locate(&[], &[region(RegionKind::Subgraph, "", "S", &[(1, 0, 3)])], &diagram);
        assert_eq!(hits.len(), 1);
    }

    #[test]
    fn a_target_without_a_region_is_found_by_its_label_outside_claimed_cells() {
        let diagram = parse(1, 1, "flowchart LR\n  A --> B\n  C[Cache]");
        let picture = ["Cache  Cache".to_owned()];
        let hits = locate(&picture, &[region(RegionKind::Node, "A", "A", &[(0, 0, 5)])], &diagram);
        assert_eq!(
            feedback_at(&diagram, &hits, 0, 8).as_deref(),
            Some("Mermaid block 1 · node C (“Cache”) · source line 3")
        );
        assert_eq!(
            feedback_at(&diagram, &hits, 0, 2).as_deref(),
            Some("Mermaid block 1 · node A (“A”) · source line 2")
        );
        assert_eq!(hits.len(), 2);
    }

    #[test]
    fn gantt_timeline_and_git_source_lines_carry_the_text_a_drawing_shows() {
        let labels = |source: &str| -> Vec<String> {
            parse(1, 1, source).targets.iter().map(|target| target.label.clone()).collect()
        };
        assert_eq!(
            labels(
                "gantt\n  title A Gantt\n  dateFormat YYYY-MM-DD\n  axisFormat %H:%M\n  section S\n  Task one :a1, 2014-01-01, 30d"
            ),
            ["", "A Gantt", "", "", "S", "Task one"]
        );
        assert_eq!(
            labels(
                "timeline\n  title History\n  section Early\n  2002 : LinkedIn\n  2004 : Facebook : Google\n  : More"
            ),
            ["", "History", "Early", "2002", "2004", "More"]
        );
        assert_eq!(
            labels(
                "gitGraph\n  commit id: \"A\"\n  branch dev\n  commit tag: \"v1\"\n  checkout main\n  commit"
            ),
            ["", "A", "dev", "v1", "", ""]
        );
    }

    #[test]
    fn stored_targets_deserialize_and_export_as_before() {
        let node: Target = serde_json::from_value(serde_json::json!({
            "kind": "node", "block": 3, "line": 7, "id": "API", "label": "Public API"
        }))
        .expect("saved node");
        assert_eq!(node.feedback(), "Mermaid block 3 · node API (“Public API”) · source line 7");
        let edge: Target = serde_json::from_value(serde_json::json!({
            "kind": "edge", "block": 3, "line": 8, "from": "API", "to": "DB", "label": ""
        }))
        .expect("saved edge");
        assert_eq!(edge.feedback(), "Mermaid block 3 · edge API → DB · source line 8");
        let source: Target = serde_json::from_value(
            serde_json::json!({ "kind": "source", "block": 3, "line": 9, "label": "" }),
        )
        .expect("source line");
        assert_eq!(source.feedback(), "Mermaid block 3 · source line 9");
        assert_eq!(serde_json::to_value(&source).expect("stored").get("kind"), Some(&"source".into()));
    }
}
