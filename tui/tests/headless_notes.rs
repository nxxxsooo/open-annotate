//! `--targets` lists a document's Mermaid targets and `--import` stores notes by source range
//! or target, through the real binary and a private data dir.

#![allow(clippy::expect_used, clippy::indexing_slicing, reason = "tests assert by panicking")]

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde_json::{Value, json};

const FLOW: &str =
    "# Flow\n\n```mermaid\nflowchart LR\nsubgraph backend [Backend]\n  A[API] -->|Read| B\nend\n```\n";
const SEQUENCE: &str =
    "# Calls\n\n```mermaid\nsequenceDiagram\n  participant API as Public API\n  API->>DB: fetch\n```\n";

struct Scratch {
    root: PathBuf,
    doc: PathBuf,
}

impl Scratch {
    fn new(name: &str, markdown: &str) -> Self {
        let root =
            std::env::temp_dir().join(format!("plannotator-tui-headless-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("dirs");
        let doc = root.join("doc.md");
        std::fs::write(&doc, markdown).expect("doc");
        Self { root, doc }
    }

    fn data(&self, name: &str) -> PathBuf {
        self.root.join(name)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn run(data: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_annotate-tui"))
        .env("PLANNOTATOR_DATA_DIR", data)
        .args(args)
        .output()
        .expect("runs")
}

fn path(path: &Path) -> &str {
    path.to_str().expect("utf-8 path")
}

fn export(scratch: &Scratch, data: &Path) -> String {
    let out = run(data, &["--export", path(&scratch.doc)]);
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn import(scratch: &Scratch, data: &Path, notes: &Value) -> Output {
    let file = scratch.root.join("notes.json");
    std::fs::write(&file, notes.to_string()).expect("notes");
    run(data, &["--import", path(&scratch.doc), path(&file)])
}

fn targets(scratch: &Scratch) -> Vec<Value> {
    let out = run(&scratch.data("targets"), &["--targets", path(&scratch.doc)]);
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    serde_json::from_slice(&out.stdout).expect("one JSON array")
}

fn byte_range(source: &str, quote: &str) -> (usize, usize) {
    let start = source.find(quote).expect("quote present");
    (start, start + quote.len())
}

fn text<'a>(source: &'a str, target: &Value) -> &'a str {
    let at = |key: &str| usize::try_from(target[key].as_u64().expect("offset")).expect("offset fits");
    &source[at("start")..at("end")]
}

#[test]
fn a_range_note_exports_the_text_annotate_writes_for_the_same_quote() {
    let markdown = "# 计划\n\nShip the **login** page, 周五前完成。\n\n- one\n- two\n";
    let scratch = Scratch::new("range", markdown);
    for (n, quote) in ["login", "周五前完成", "- one\n- two"].into_iter().enumerate() {
        let annotated = scratch.data(&format!("annotated-{n}"));
        let out = run(&annotated, &["--annotate", path(&scratch.doc), quote, "Which?"]);
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let imported = scratch.data(&format!("imported-{n}"));
        let (start, end) = byte_range(markdown, quote);
        let out = import(
            &scratch,
            &imported,
            &json!([{ "start": start, "end": end, "kind": "comment", "body": "Which?" }]),
        );
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert_eq!(out.stdout, b"");
        assert_eq!(export(&scratch, &imported), export(&scratch, &annotated), "{quote:?}");
    }
}

#[test]
fn all_three_kinds_are_stored_and_survive_a_second_import() {
    let markdown = "# Plan\n\nShip the login page.\n\nDrop the legacy path.\n";
    let scratch = Scratch::new("kinds", markdown);
    let data = scratch.data("data");
    let page = byte_range(markdown, "login page");
    let legacy = byte_range(markdown, "Drop the legacy path.");
    let ship = byte_range(markdown, "Ship");
    let out = import(
        &scratch,
        &data,
        &json!([
            { "start": ship.0, "end": ship.1, "kind": "looks_good", "body": "" },
            { "start": page.0, "end": page.1, "kind": "comment", "body": "Which page?" },
        ]),
    );
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let out = import(
        &scratch,
        &data,
        &json!([{ "start": legacy.0, "end": legacy.1, "kind": "delete", "body": "" }]),
    );
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let text = export(&scratch, &data);
    assert!(text.contains("## Annotation 1 (line 3)\nLooks good: \"Ship\"\n"), "{text}");
    assert!(text.contains("## Annotation 2 (line 3)\nComment on: \"login page\"\n> Which page?"), "{text}");
    assert!(
        text.contains(
            "## Annotation 3 (line 5)\nRemove this:\n```\nDrop the legacy path.\n```\n> I don't want this."
        ),
        "{text}"
    );
}

#[test]
fn targets_lists_a_flowchart_with_a_subgraph_in_document_order() {
    let scratch = Scratch::new("flow-targets", FLOW);
    let listed = targets(&scratch);
    let shape: Vec<_> = listed
        .iter()
        .map(|t| (t["index"].as_u64(), t["kind"].as_str().expect("kind"), text(FLOW, t).trim()))
        .collect();
    assert_eq!(
        shape,
        [
            (Some(0), "source", "flowchart LR"),
            (Some(1), "subgraph", "subgraph backend [Backend]"),
            (Some(2), "node", "A[API]"),
            (Some(3), "edge", "-->|Read| B"),
            (Some(4), "node", "B"),
        ]
    );
    assert_eq!(
        listed[1],
        json!({ "index": 1, "block": 1, "line": 5, "label": "Backend", "kind": "subgraph", "id": "backend",
                "start": FLOW.find("subgraph").expect("at"), "end": FLOW.find("subgraph").expect("at") + 26 })
    );
    assert_eq!(listed[2]["id"], "A");
    assert_eq!(listed[2]["label"], "API");
    assert_eq!((listed[3]["from"].as_str(), listed[3]["to"].as_str()), (Some("A"), Some("B")));
    assert_eq!(listed[3]["label"], "Read");
    assert!(listed[3].get("id").is_none() && listed[2].get("from").is_none());
}

#[test]
fn targets_lists_a_sequence_diagram_and_an_empty_document_prints_an_empty_array() {
    let scratch = Scratch::new("sequence-targets", SEQUENCE);
    let listed = targets(&scratch);
    let (header, header_end) = byte_range(SEQUENCE, "sequenceDiagram");
    assert_eq!(
        listed[0],
        json!({ "index": 0, "block": 1, "line": 4, "label": "", "kind": "source",
                "start": header, "end": header_end })
    );
    let (start, end) = byte_range(SEQUENCE, "participant API as Public API");
    assert_eq!(
        listed[1],
        json!({ "index": 1, "block": 1, "line": 5, "label": "Public API", "kind": "node", "id": "API",
                "start": start, "end": end })
    );
    let kinds: Vec<_> =
        listed.iter().map(|t| (t["kind"].as_str().expect("kind"), text(SEQUENCE, t))).collect();
    assert_eq!(
        kinds,
        [
            ("source", "sequenceDiagram"),
            ("node", "participant API as Public API"),
            ("node", "DB"),
            ("edge", "API->>DB: fetch")
        ]
    );

    let plain = Scratch::new("no-targets", "# Plain\n\nNo diagrams.\n");
    let out = run(&plain.data("targets"), &["--targets", path(&plain.doc)]);
    assert!(out.status.success());
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "[]");
}

#[test]
fn target_notes_export_the_mermaid_lines_and_context_the_interactive_reviewer_writes() {
    let scratch = Scratch::new("flow-notes", FLOW);
    let data = scratch.data("data");
    let listed = targets(&scratch);
    let index = |kind: &str| listed.iter().position(|t| t["kind"] == kind).expect("target");
    let out = import(
        &scratch,
        &data,
        &json!([
            { "target": index("node"), "kind": "comment", "body": "N" },
            { "target": index("edge"), "kind": "looks_good", "body": "" },
            { "target": index("subgraph"), "kind": "delete", "body": "" },
        ]),
    );
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let text = export(&scratch, &data);
    assert!(
        text.contains("Mermaid block 1 · subgraph backend (“Backend”) · source line 5\nRemove this:\n```\nsubgraph backend [Backend]\n```\n"),
        "{text}"
    );
    assert!(
        text.contains("Mermaid block 1 · node A (“API”) · source line 6\nSubgraph: backend\nOutgoing: B (“Read”)\nComment on: \"A[API]\"\n> N"),
        "{text}"
    );
    assert!(
        text.contains("Mermaid block 1 · edge A → B (“Read”) · source line 6\nSubgraph: backend\nLooks good: \"-->|Read| B\"\n"),
        "{text}"
    );

    let sequence = Scratch::new("sequence-notes", SEQUENCE);
    let data = sequence.data("data");
    let out = import(&sequence, &data, &json!([{ "target": 3, "kind": "comment", "body": "why" }]));
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    assert!(export(&sequence, &data).contains(
        "Mermaid block 1 · edge API → DB (“fetch”) · source line 6\nComment on: \"API->>DB: fetch\"\n> why"
    ));
}

#[test]
fn an_invalid_note_fails_with_its_position_and_stores_nothing() {
    let markdown = "# 计划\n\n登录页面。\n";
    let scratch = Scratch::new("invalid", markdown);
    let (start, end) = byte_range(markdown, "登录");
    let valid = json!({ "start": start, "end": end, "kind": "comment", "body": "ok" });
    let cases = [
        json!({ "start": 3, "end": 3, "kind": "comment", "body": "" }),
        json!({ "start": 0, "end": 9999, "kind": "comment", "body": "" }),
        json!({ "start": start + 1, "end": end, "kind": "comment", "body": "" }),
        json!({ "target": 0, "kind": "comment", "body": "" }),
        json!({ "start": start, "end": end, "kind": "nope", "body": "" }),
        json!({ "kind": "comment", "body": "" }),
    ];
    for (n, bad) in cases.into_iter().enumerate() {
        let data = scratch.data(&format!("data-{n}"));
        let out = import(&scratch, &data, &json!([valid, bad]));
        assert_eq!(out.status.code(), Some(1), "case {n}");
        assert_eq!(out.stdout, b"");
        let err = String::from_utf8_lossy(&out.stderr);
        assert!(err.contains("note 1:"), "case {n}: {err}");
        assert_eq!(export(&scratch, &data), "No annotations.", "case {n}");
    }
}
