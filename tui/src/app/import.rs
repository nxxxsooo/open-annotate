//! Headless note import: notes on a source range or a Mermaid target, all checked before
//! any is stored.

use std::ops::Range;

use anyhow::{Context, Result};
use plannotator_tui_schema::Kind;
use serde::Deserialize;

use super::App;
use crate::mermaid::Target;

#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    start: Option<usize>,
    end: Option<usize>,
    target: Option<usize>,
    kind: Kind,
    #[serde(default)]
    body: String,
}

enum Place {
    Range(Range<usize>),
    Target(Target),
}

fn place(note: &Note, source: &str, targets: &[Target]) -> Result<Place> {
    match (note.start, note.end, note.target) {
        (None, None, Some(index)) => targets
            .get(index)
            .cloned()
            .map(Place::Target)
            .with_context(|| format!("unknown target {index} (the document has {})", targets.len())),
        (_, _, Some(_)) => anyhow::bail!("takes a range or a target, not both"),
        (Some(start), Some(end), None) => {
            anyhow::ensure!(start < end, "empty range {start}..{end}");
            anyhow::ensure!(
                end <= source.len(),
                "range {start}..{end} is outside the document ({} bytes)",
                source.len()
            );
            anyhow::ensure!(
                source.is_char_boundary(start) && source.is_char_boundary(end),
                "range {start}..{end} is not on a character boundary"
            );
            Ok(Place::Range(start..end))
        }
        (None, None, None) => anyhow::bail!("needs a start and end, or a target"),
        _ => anyhow::bail!("a range needs both start and end"),
    }
}

impl App {
    /// Every Mermaid target of the open document, in document order.
    pub(crate) fn diagram_targets(&self) -> Vec<&Target> {
        self.open
            .doc
            .blocks
            .iter()
            .filter_map(|block| block.diagram.as_ref())
            .flat_map(|d| &d.targets)
            .collect()
    }

    /// Store each note of a JSON array as the interactive reviewer stores the same
    /// selection. A note that cannot be stored fails the whole import, naming its position.
    pub(crate) fn import_notes(&mut self, json: &str) -> Result<()> {
        let items: Vec<serde_json::Value> =
            serde_json::from_str(json).context("the notes file must be a JSON array")?;
        let targets: Vec<Target> = self.diagram_targets().into_iter().cloned().collect();
        let notes = items
            .into_iter()
            .enumerate()
            .map(|(position, item)| {
                let check = || -> Result<_> {
                    let note: Note = serde_json::from_value(item)?;
                    let place = place(&note, &self.open.doc.source, &targets)?;
                    Ok((place, note.kind, note.body))
                };
                check().map_err(|error| anyhow::anyhow!("note {position}: {error}"))
            })
            .collect::<Result<Vec<_>>>()?;
        for (place, kind, body) in notes {
            match place {
                Place::Range(range) => self.annotate(range, kind, body)?,
                Place::Target(target) => self.annotate_diagram(&target, kind, body)?,
            }
        }
        Ok(())
    }
}
