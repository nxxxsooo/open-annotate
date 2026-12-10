#![allow(clippy::expect_used, clippy::indexing_slicing, reason = "tests assert by panicking")]

use plannotator_tui_schema::{DocumentSource, Kind, Provenance};
use ratatui::crossterm::event::KeyCode;
use serde_json::json;

use super::super::App;
use super::super::tests::{draw_sized, keys};
use crate::delivery::Discard;

const FLOW: &str =
    "```mermaid\nflowchart LR\nsubgraph backend [Backend]\n  A[API] & B -->|Read| C & D\nend\n```\n";
const SEQUENCE: &str =
    "```mermaid\nsequenceDiagram\n  participant API as Public API\n  API->>DB: fetch\n```\n";

fn open(markdown: &str) -> App {
    let source = DocumentSource::new(markdown.to_owned(), "doc.md", true, Provenance::Stdin);
    App::open(source, 120, Box::new(Discard)).expect("app opens")
}

fn range(source: &str, quote: &str) -> (usize, usize) {
    let start = source.find(quote).expect("quote present");
    (start, start + quote.len())
}

fn import(app: &mut App, notes: &serde_json::Value) -> anyhow::Result<()> {
    app.import_notes(&notes.to_string())
}

#[test]
fn a_range_note_is_stored_as_the_quote_annotation_of_the_same_range() {
    let markdown = "# Plan\n\nShip the **login** page by Friday.\n\n- one\n- two\n";
    for quote in ["login", "Ship the **login** page", "- one\n- two"] {
        let (start, end) = range(markdown, quote);
        let mut imported = open(markdown);
        import(&mut imported, &json!([{ "start": start, "end": end, "kind": "comment", "body": "Which?" }]))
            .expect("import");
        let mut quoted = open(markdown);
        quoted.add_quote_annotation(quote, Kind::Comment, "Which?".to_owned()).expect("annotate");
        assert_eq!(imported.feedback(), quoted.feedback(), "{quote:?}");
    }
}

#[test]
fn every_kind_is_stored_with_its_own_export_shape() {
    let markdown = "# Plan\n\nShip the login page.\n\nDrop the legacy path.\n";
    let page = range(markdown, "login page");
    let legacy = range(markdown, "Drop the legacy path.");
    let ship = range(markdown, "Ship");
    let mut app = open(markdown);
    import(
        &mut app,
        &json!([
            { "start": ship.0, "end": ship.1, "kind": "looks_good", "body": "" },
            { "start": page.0, "end": page.1, "kind": "comment", "body": "Which page?" },
            { "start": legacy.0, "end": legacy.1, "kind": "delete", "body": "" },
        ]),
    )
    .expect("import");
    let feedback = app.feedback();
    assert!(feedback.contains("Looks good: \"Ship\"\n"), "{feedback}");
    assert!(feedback.contains("Comment on: \"login page\"\n> Which page?"), "{feedback}");
    assert!(
        feedback.contains("Remove this:\n```\nDrop the legacy path.\n```\n> I don't want this."),
        "{feedback}"
    );
}

#[test]
fn offsets_are_utf8_bytes_in_a_chinese_document() {
    let markdown = "# 计划\n\n上线**登录页面**，周五前完成。\n\n删除旧流程。\n";
    let quote = "登录页面";
    let (start, end) = range(markdown, quote);
    assert_eq!(end - start, 12);
    let mut imported = open(markdown);
    import(&mut imported, &json!([{ "start": start, "end": end, "kind": "comment", "body": "哪个页面？" }]))
        .expect("import");
    let mut quoted = open(markdown);
    quoted.add_quote_annotation(quote, Kind::Comment, "哪个页面？".to_owned()).expect("annotate");
    assert_eq!(imported.feedback(), quoted.feedback());
    assert!(imported.feedback().contains("Comment on: \"登录页面\"\n> 哪个页面？"));
}

fn imported_targets(app: &mut App, indexes: &[usize], bodies: &[&str]) {
    let notes: Vec<_> = indexes
        .iter()
        .zip(bodies)
        .map(|(index, body)| json!({ "target": index, "kind": "comment", "body": body }))
        .collect();
    import(app, &json!(notes)).expect("import");
}

#[test]
fn target_notes_export_what_the_interactive_reviewer_exports() {
    let mut interactive = open(FLOW);
    draw_sized(&mut interactive, 120, 25);
    keys(&mut interactive, &[KeyCode::Char('D'), KeyCode::Char('c'), KeyCode::Char('G'), KeyCode::Enter]);
    keys(
        &mut interactive,
        &[KeyCode::Char('D'), KeyCode::Down, KeyCode::Char('c'), KeyCode::Char('N'), KeyCode::Enter],
    );
    keys(
        &mut interactive,
        &[
            KeyCode::Char('D'),
            KeyCode::Down,
            KeyCode::Down,
            KeyCode::Down,
            KeyCode::Char('c'),
            KeyCode::Char('E'),
            KeyCode::Enter,
        ],
    );
    let mut headless = open(FLOW);
    let identities: Vec<_> = headless.diagram_targets().iter().map(|target| target.identity()).collect();
    // The D list skips source-line targets, so the interactive notes below land on
    // these indexes of the full target list.
    assert_eq!(identities[..3], ["source", "subgraph backend", "node A"]);
    assert_eq!(identities.get(4).map(String::as_str), Some("edge A → D"));
    imported_targets(&mut headless, &[1, 2, 4], &["G", "N", "E"]);

    let feedback = headless.feedback();
    assert_eq!(feedback, interactive.feedback());
    assert!(feedback.contains("Mermaid block 1 · subgraph backend (“Backend”) · source line 3\nComment on: \"subgraph backend [Backend]\"\n> G"));
    assert!(feedback.contains("Mermaid block 1 · node A (“API”) · source line 4\nSubgraph: backend\nOutgoing: C (“Read”), D (“Read”)\n"));
    assert!(feedback.contains("Mermaid block 1 · edge A → D (“Read”) · source line 4\nSubgraph: backend\nComment on: \"A[API] & B -->|Read| C & D\"\n> E"));
}

#[test]
fn target_notes_cover_every_kind_and_a_second_diagram() {
    let markdown = format!("{FLOW}\n{SEQUENCE}");
    let mut app = open(&markdown);
    let identities: Vec<_> = app.diagram_targets().iter().map(|target| target.feedback()).collect();
    let fetch = identities.iter().position(|text| text.contains("edge API → DB")).expect("message");
    let participant = identities.iter().position(|text| text.contains("node API")).expect("participant");
    import(
        &mut app,
        &json!([
            { "target": fetch, "kind": "delete", "body": "" },
            { "target": participant, "kind": "looks_good", "body": "" },
        ]),
    )
    .expect("import");
    let feedback = app.feedback();
    assert!(feedback.contains("Mermaid block 2 · node API (“Public API”) · source line 10\nLooks good: \"participant API as Public API\"\n"), "{feedback}");
    assert!(feedback.contains("Mermaid block 2 · edge API → DB (“fetch”) · source line 11\nRemove this:\n```\nAPI->>DB: fetch\n```\n> I don't want this."), "{feedback}");
}

#[test]
fn listed_targets_carry_index_block_line_kind_and_byte_range() {
    let app = open(SEQUENCE);
    let listed = serde_json::to_value(crate::mermaid::listing(app.diagram_targets())).expect("json");
    let (participant, participant_end) = range(SEQUENCE, "participant API as Public API");
    let (db, db_end) = range(SEQUENCE, "DB");
    let (message, message_end) = range(SEQUENCE, "API->>DB: fetch");
    let (header, header_end) = range(SEQUENCE, "sequenceDiagram");
    assert_eq!(
        listed,
        json!([
            { "index": 0, "block": 1, "line": 2, "label": "", "kind": "source",
              "start": header, "end": header_end },
            { "index": 1, "block": 1, "line": 3, "label": "Public API", "kind": "node", "id": "API",
              "start": participant, "end": participant_end },
            { "index": 2, "block": 1, "line": 4, "label": "DB", "kind": "node", "id": "DB",
              "start": db, "end": db_end },
            { "index": 3, "block": 1, "line": 4, "label": "fetch", "kind": "edge", "from": "API", "to": "DB",
              "start": message, "end": message_end },
        ])
    );
    let text = serde_json::to_string(&crate::mermaid::listing(app.diagram_targets())).expect("json");
    assert!(
        text.starts_with(
            "[{\"index\":0,\"block\":1,\"line\":2,\"label\":\"\",\"kind\":\"source\",\"start\":"
        )
    );
    assert_eq!(
        serde_json::to_string(&crate::mermaid::listing(open("# Plain\n").diagram_targets())).expect("json"),
        "[]"
    );
}

#[test]
fn an_invalid_note_fails_the_whole_import_and_names_its_position() {
    let markdown = format!("# 计划\n\n登录页面。\n\n{SEQUENCE}");
    let (start, end) = range(&markdown, "登录");
    let valid = json!({ "start": start, "end": end, "kind": "comment", "body": "ok" });
    let cases = [
        (json!({ "start": 4, "end": 4, "kind": "comment", "body": "" }), "empty range"),
        (json!({ "start": 7, "end": 3, "kind": "comment", "body": "" }), "empty range"),
        (
            json!({ "start": 0, "end": markdown.len() + 1, "kind": "delete", "body": "" }),
            "outside the document",
        ),
        (json!({ "start": start + 1, "end": end, "kind": "comment", "body": "" }), "character boundary"),
        (json!({ "start": start, "end": end - 1, "kind": "comment", "body": "" }), "character boundary"),
        (json!({ "target": 99, "kind": "comment", "body": "" }), "unknown target 99"),
        (json!({ "target": 0, "kind": "nope", "body": "" }), "unknown variant"),
        (json!({ "kind": "comment", "body": "x" }), "needs a start and end, or a target"),
        (json!({ "start": 1, "kind": "comment", "body": "x" }), "needs both start and end"),
        (json!({ "start": 1, "end": 2, "target": 0, "kind": "comment" }), "not both"),
        (json!({ "start": -1, "end": 2, "kind": "comment" }), "invalid value"),
        (json!("text"), "invalid type"),
    ];
    for (bad, reason) in cases {
        let mut app = open(&markdown);
        let error = import(&mut app, &json!([valid, valid, bad])).expect_err("rejected");
        let message = format!("{error:#}");
        assert!(message.starts_with("note 2: ") && message.contains(reason), "{reason}: {message}");
        assert_eq!(app.feedback(), "No annotations.", "{reason}");
    }
    let mut app = open(&markdown);
    let error = app.import_notes("{\"start\": 0}").expect_err("not an array");
    assert!(format!("{error:#}").contains("JSON array"));
    assert_eq!(app.feedback(), "No annotations.");
}
