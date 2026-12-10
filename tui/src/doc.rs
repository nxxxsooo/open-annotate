//! Document model: the source text split into top-level Markdown blocks with byte ranges.
//!
//! The parser is `pulldown-cmark`; this module only walks its event stream at depth zero
//! and records where each block starts and ends. Everything downstream (rendering,
//! anchoring, hit-testing) is keyed by block index and byte range. Nothing here knows what
//! a heading or a list *is*.

use std::ops::Range;

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};

use crate::mermaid::Diagram;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BlockKind {
    Heading,
    Paragraph,
    List,
    CodeBlock,
    BlockQuote,
    Table,
    Rule,
    Html,
    /// YAML front matter; parsed for correct boundaries but never shown.
    Metadata,
    Other,
}

impl BlockKind {
    /// Code and tables keep their columns (code hard-wraps at the edge, tables reflow
    /// by cell); everything else word-wraps.
    pub(crate) fn preserves_columns(self) -> bool {
        matches!(self, BlockKind::CodeBlock | BlockKind::Table)
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Block {
    pub(crate) range: Range<usize>,
    pub(crate) kind: BlockKind,
    pub(crate) diagram: Option<Diagram>,
}

#[derive(Debug)]
pub(crate) struct Document {
    pub(crate) source: String,
    pub(crate) blocks: Vec<Block>,
}

/// The option set `tui-markdown` enables, so block boundaries agree with its renderer.
fn parse_options() -> Options {
    Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_HEADING_ATTRIBUTES
        | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS
        | Options::ENABLE_SUPERSCRIPT
        | Options::ENABLE_SUBSCRIPT
        | Options::ENABLE_MATH
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_DEFINITION_LIST
        | Options::ENABLE_GFM
        | Options::ENABLE_TABLES
}

impl Document {
    pub(crate) fn parse(source: String) -> Self {
        let blocks = split_blocks(&source);
        let blocks = if source.as_bytes().windows(7).any(|text| text.eq_ignore_ascii_case(b"mermaid")) {
            diagram_blocks(&source, blocks)
        } else {
            blocks
        };
        Self { source, blocks }
    }

    /// Source text of block `index`. Empty for an out-of-range index.
    pub(crate) fn block_text(&self, index: usize) -> &str {
        self.blocks.get(index).map_or("", |b| &self.source[b.range.clone()])
    }

    /// The block whose range contains `offset`.
    pub(crate) fn block_containing(&self, offset: usize) -> Option<usize> {
        self.blocks.iter().position(|b| b.range.contains(&offset))
    }
}

/// Capture Mermaid fences even inside Markdown containers, using the parser's
/// text events to exclude the list/blockquote prefix and track actual byte offsets.
fn diagram_blocks(source: &str, blocks: Vec<Block>) -> Vec<Block> {
    let line_starts: Vec<_> =
        std::iter::once(0).chain(source.match_indices('\n').map(|(at, _)| at + 1)).collect();
    let mut fences = Vec::new();
    let mut current: Option<(Range<usize>, String, Vec<usize>)> = None;
    for (event, range) in Parser::new_ext(source, parse_options()).into_offset_iter() {
        match event {
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info)))
                if info
                    .split_whitespace()
                    .next()
                    .is_some_and(|lang| lang.eq_ignore_ascii_case("mermaid")) =>
            {
                current = Some((range, String::new(), Vec::new()));
            }
            Event::Text(text) if current.is_some() => {
                let Some((_, body, offsets)) = &mut current else { continue };
                let mut start = range.start;
                for part in text.split_inclusive('\n') {
                    if body.is_empty() || body.ends_with('\n') {
                        offsets.push(start);
                    }
                    body.push_str(part);
                    start += part.len();
                }
            }
            Event::End(TagEnd::CodeBlock) => {
                if let Some((range, body, offsets)) = current.take() {
                    let line = line_starts.partition_point(|start| *start <= range.start) + 1;
                    let diagram = Diagram::parse(fences.len() + 1, line, offsets, body);
                    fences.push(Block { range, kind: BlockKind::CodeBlock, diagram: Some(diagram) });
                }
            }
            _ => {}
        }
    }
    if fences.is_empty() {
        return blocks;
    }
    let mut result = Vec::new();
    let mut fences = fences.into_iter().peekable();
    for block in blocks {
        let mut start = block.range.start;
        while fences.peek().is_some_and(|fence| fence.range.start < block.range.end) {
            let Some(mut fence) = fences.next() else { break };
            let opening_line = line_starts
                .get(line_starts.partition_point(|start| *start <= fence.range.start).saturating_sub(1))
                .copied()
                .unwrap_or(fence.range.start);
            push_fragment(&mut result, source, start..opening_line, block.kind);
            fence.range.end = fence.range.end.min(block.range.end);
            start = fence.range.end;
            result.push(fence);
        }
        if start == block.range.start {
            result.push(block);
        } else {
            push_fragment(&mut result, source, start..block.range.end, block.kind);
        }
    }
    result
}

fn push_fragment(result: &mut Vec<Block>, source: &str, range: Range<usize>, kind: BlockKind) {
    if let Some(text) = source.get(range.clone()) {
        let body = text.trim_matches(['\r', '\n']);
        if !body.trim().is_empty() {
            let start = range.start + text.len() - text.trim_start_matches(['\r', '\n']).len();
            result.push(Block { range: start..start + body.len(), kind, diagram: None });
        }
    }
}

fn kind_of(tag: &Tag<'_>) -> BlockKind {
    match tag {
        Tag::Heading { .. } => BlockKind::Heading,
        Tag::Paragraph => BlockKind::Paragraph,
        Tag::List(_) => BlockKind::List,
        Tag::CodeBlock(_) => BlockKind::CodeBlock,
        Tag::BlockQuote(_) => BlockKind::BlockQuote,
        Tag::Table(_) => BlockKind::Table,
        Tag::HtmlBlock => BlockKind::Html,
        Tag::MetadataBlock(_) => BlockKind::Metadata,
        _ => BlockKind::Other,
    }
}

/// Walk the event stream and cut the source at depth-zero block boundaries.
fn split_blocks(source: &str) -> Vec<Block> {
    let mut blocks = Vec::new();
    let mut depth = 0usize;
    let mut open: Option<(usize, BlockKind)> = None;

    for (event, range) in Parser::new_ext(source, parse_options()).into_offset_iter() {
        match event {
            Event::Start(tag) => {
                if depth == 0 {
                    open = Some((range.start, kind_of(&tag)));
                }
                depth += 1;
            }
            Event::End(_) => {
                depth = depth.saturating_sub(1);
                if depth == 0
                    && let Some((start, kind)) = open.take()
                {
                    blocks.push(Block { range: start..range.end, kind, diagram: None });
                }
            }
            Event::Rule if depth == 0 => blocks.push(Block { range, kind: BlockKind::Rule, diagram: None }),
            // Any other depth-zero leaf (rare: stray html/text) becomes its own block.
            _ if depth == 0 => blocks.push(Block { range, kind: BlockKind::Other, diagram: None }),
            _ => {}
        }
    }

    // Trailing newlines are not part of a block's text: quotes stay stable across files
    // that differ only in final-newline conventions.
    for block in &mut blocks {
        let text = &source[block.range.clone()];
        let trimmed = text.trim_end_matches(['\n', '\r']);
        block.range.end = block.range.start + trimmed.len();
    }
    blocks.retain(|b| !b.range.is_empty() && b.kind != BlockKind::Metadata);
    blocks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_top_level_blocks_with_ranges() {
        let src = "# Title\n\nPara one\nstill one.\n\n- a\n- b\n\n```rs\nfn x() {}\n```\n\n---\n";
        let doc = Document::parse(src.to_owned());
        let kinds: Vec<_> = doc.blocks.iter().map(|b| b.kind).collect();
        assert_eq!(
            kinds,
            [
                BlockKind::Heading,
                BlockKind::Paragraph,
                BlockKind::List,
                BlockKind::CodeBlock,
                BlockKind::Rule
            ]
        );
        assert_eq!(doc.block_text(0), "# Title");
        assert_eq!(doc.block_text(1), "Para one\nstill one.");
        assert_eq!(doc.block_text(3), "```rs\nfn x() {}\n```");
    }

    #[test]
    fn front_matter_is_dropped_and_nested_lists_stay_one_block() {
        let doc = Document::parse("---\ntitle: X\n---\n\n- a\n  - nested\n- b\n".to_owned());
        assert_eq!(doc.blocks.len(), 1);
        assert_eq!(doc.blocks.first().map(|b| b.kind), Some(BlockKind::List));
    }

    #[test]
    fn mermaid_fences_inside_markdown_containers_keep_snapshot_lines_and_ranges() {
        let source = "> Before\r\n> ```mermaid\r\n> flowchart LR\r\n>   A[API] --> B\r\n> ```\r\n> After\r\n\r\n\
            ~~~Mermaid\r\nsequenceDiagram\r\nA->>B: Next\r\n~~~\r\n";
        let document = Document::parse(source.into());
        let diagrams: Vec<_> = document.blocks.iter().filter_map(|block| block.diagram.as_ref()).collect();
        assert_eq!(diagrams.iter().map(|diagram| diagram.block).collect::<Vec<_>>(), [1, 2]);
        assert_eq!(
            diagrams.first().map(|diagram| diagram.source.as_str()),
            Some("flowchart LR\n  A[API] --> B\n")
        );
        let target = diagrams.first().and_then(|diagram| {
            diagram.targets.iter().find(|target| target.item != crate::mermaid::Item::Source)
        });
        assert_eq!(target.map(|target| target.line), Some(4));
        assert_eq!(target.and_then(|target| source.get(target.range.clone())), Some("A[API]"));
        assert_eq!(document.block_text(0), "> Before");
        assert_eq!(document.block_text(2), "> After");
    }
}
