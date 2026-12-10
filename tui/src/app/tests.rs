//! Behaviour of the header's Send button and the quit confirmation, drawn into a
//! `TestBackend` the way the `--snapshot` CLI does.

#![allow(clippy::expect_used, clippy::indexing_slicing, reason = "tests assert by panicking")]

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use plannotator_tui_schema::{DocumentSource, Kind, Provenance};
use ratatui::Terminal;
use ratatui::backend::TestBackend;
use ratatui::crossterm::event::{
    Event, KeyCode, KeyEvent, KeyModifiers, MouseButton, MouseEvent, MouseEventKind,
};
use ratatui::layout::Position;

use super::send::SendState;
use super::{App, Mode};
use crate::delivery::{Delivery, Discard, HerdrAgent};

/// A fresh, empty data directory for one test. `App::open` resolves the real one, and a
/// successful send archives into it, so every app under test is pointed here instead:
/// nothing a test does may reach the developer's own Plannotator data.
fn scratch_data_dir() -> PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("plannotator-tui-app-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("scratch data dir");
    dir
}

/// A transient source: the app runs exactly as it does on a file, but nothing is written
/// to the Plannotator data directory.
fn app(delivery: Box<dyn Delivery>) -> App {
    let source =
        DocumentSource::new("# Plan\n\nfirst thing\n".to_owned(), "plan.md", true, Provenance::Stdin);
    let mut app = App::open(source, 60, delivery).expect("app opens");
    app.data_dir = scratch_data_dir();
    app
}

/// `App::open_message` on `candidates()`, isolated like `app`.
fn message_app(session_id: Option<&str>, delivery: Box<dyn Delivery>) -> App {
    opened_message_app(session_id, delivery, false)
}

/// `message_app`, with `newest` as `plannotator-tui last --newest` passes it.
fn opened_message_app(session_id: Option<&str>, delivery: Box<dyn Delivery>, newest: bool) -> App {
    let mut app =
        App::open_message("claude", "/tmp/transcript.jsonl", session_id, candidates(), 60, delivery, newest)
            .expect("opens");
    app.data_dir = scratch_data_dir();
    app
}

/// Send the open message review through `Discard` and return the archive's one record.
fn archived_message_review(app: &mut App) -> serde_json::Value {
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Esc))).expect("esc");
    app.add_block_annotation(0, Kind::Comment, "x".to_owned()).expect("annotation");
    app.send_feedback().expect("send");
    assert_eq!(app.send_state, SendState::Sent);
    let index = app.data_dir.join("feedback").join(&app.project).join("index.jsonl");
    let text = std::fs::read_to_string(&index).expect("index written under the test's data dir");
    serde_json::from_str(text.trim()).expect("one json record")
}

#[test]
fn a_message_review_archives_the_session_id_and_the_transcript_path_separately() {
    let id = "01a04583-a848-7b21-a890-f3ed0c9fef05";
    let mut app = message_app(Some(id), Box::new(Discard));
    let record = archived_message_review(&mut app);
    assert_eq!(record["surface"], "annotate-last");
    assert_eq!(record["target"]["agent"]["host"], "claude-code");
    assert_eq!(record["target"]["agent"]["session"], id);
    assert_eq!(record["target"]["agent"]["transcript"], "/tmp/transcript.jsonl");
}

#[test]
fn a_message_review_without_a_session_id_archives_only_the_transcript_path() {
    let mut app = message_app(None, Box::new(Discard));
    let record = archived_message_review(&mut app);
    assert!(record["target"]["agent"].get("session").is_none(), "no id means no session, never the path");
    assert_eq!(record["target"]["agent"]["transcript"], "/tmp/transcript.jsonl");
}

fn agent() -> Box<dyn Delivery> {
    Box::new(HerdrAgent::new(PathBuf::from("/nonexistent/herdr"), "w1:p1".into(), Some("claude".into())))
}

/// One frame, as one string per screen row.
fn draw(app: &mut App) -> Vec<String> {
    let mut terminal = Terminal::new(TestBackend::new(80, 20)).expect("terminal");
    terminal.draw(|frame| app.draw(frame)).expect("draw");
    let buffer = terminal.backend().buffer();
    (0..buffer.area.height)
        .map(|y| {
            (0..buffer.area.width)
                .filter_map(|x| buffer.cell((x, y)))
                .map(|c| c.symbol().to_owned())
                .collect()
        })
        .collect()
}

fn row(rows: &[String], index: usize) -> &str {
    rows.get(index).map_or("", String::as_str)
}

#[test]
fn the_header_draws_the_send_button_and_records_where_it_is() {
    let mut app = app(agent());
    app.add_block_annotation(0, Kind::Comment, "x".to_owned()).expect("annotation");
    let rows = draw(&mut app);
    let header = row(&rows, 0);
    assert!(header.contains("Send 1 to claude in w1:p1 ▸"), "header was {header:?}");
    let rect = app.geometry.send_button.expect("button rect recorded");
    assert_eq!(rect.y, 0);
    assert_eq!(rect.right(), 80, "the button sits on the right edge");
}

#[test]
fn clicking_the_send_button_sends() {
    let mut app = app(Box::new(Discard));
    app.add_block_annotation(0, Kind::Comment, "x".to_owned()).expect("annotation");
    draw(&mut app);
    let rect = app.geometry.send_button.expect("button rect recorded");
    let click = Event::Mouse(MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: rect.x + rect.width / 2,
        row: rect.y,
        modifiers: KeyModifiers::NONE,
    });
    app.handle_event(&click).expect("click");
    assert_eq!(app.send_state, SendState::Sent);
    let index = app.data_dir.join("feedback").join(&app.project).join("index.jsonl");
    assert!(index.is_file(), "the send was archived under the test's own data dir");
}

#[test]
fn quitting_with_unsent_feedback_asks_before_it_quits() {
    let mut app = app(agent());
    app.add_block_annotation(0, Kind::Comment, "x".to_owned()).expect("annotation");
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('q')))).expect("q");
    assert_eq!(app.mode, Mode::ConfirmQuit);
    assert!(!app.quit, "the question is asked instead of quitting");
    let rows = draw(&mut app);
    let footer = row(&rows, 19);
    assert!(footer.contains("before quitting? y send · n quit · esc cancel"), "footer was {footer:?}");
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('n')))).expect("n");
    assert!(app.quit, "n quits without sending");
    assert_eq!(app.send_state, SendState::Ready, "nothing was sent");
}

fn candidates() -> Vec<plannotator_tui_hosts::Message> {
    use plannotator_tui_hosts::{Message, Role};
    let message = |id: &str, text: &str, at: &str| Message {
        id: id.to_owned(),
        role: Role::Assistant,
        text: text.to_owned(),
        at: Some(at.to_owned()),
    };
    vec![
        message("m3", "# Third\n\nnewest message\n", "2026-08-28T12:41:00.000Z"),
        message("m2", "# Second\n\nmiddle message\n", "2026-08-28T12:38:00.000Z"),
        message("m1", "# First\n\noldest message\n", "2026-08-28T12:30:00.000Z"),
    ]
}

#[test]
fn the_picker_lists_newest_first_and_opens_the_chosen_message() {
    let mut app = message_app(None, Box::new(Discard));
    app.clock_offset = 0;
    assert_eq!(app.mode, Mode::Pick, "more than one candidate asks which");
    let rows = draw(&mut app);
    let listed: Vec<&str> = rows.iter().map(String::as_str).filter(|r| r.contains("12:")).collect();
    assert_eq!(listed.len(), 3, "{rows:?}");
    assert!(listed[0].contains("12:41  # Third"), "{:?}", listed[0]);
    assert!(listed[2].contains("12:30  # First"), "{:?}", listed[2]);

    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('j')))).expect("j");
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Enter))).expect("enter");
    assert_eq!(app.mode, Mode::Browse);
    assert_eq!(app.open.doc.source, "# Second\n\nmiddle message\n");
    assert!(app.open.store.is_transient(), "a message is never written to disk");
    app.add_block_annotation(0, Kind::Comment, "x".to_owned()).expect("annotate");
    assert!(app.open.store.is_transient());
}

#[test]
fn a_status_leads_the_footer_so_a_narrow_pane_cannot_truncate_it_away() {
    let mut app = message_app(None, Box::new(Discard));
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Esc))).expect("esc");
    app.set_status("no session id from Herdr, showing the newest transcript for this folder".to_owned());
    let rows = draw(&mut app);
    let footer = row(&rows, rows.len() - 1);
    assert!(footer.trim_start().starts_with("no session id from Herdr"), "footer was {footer:?}");
    // At 80 columns the whole status is still there: the key help gives up its columns.
    assert!(
        footer.contains("no session id from Herdr, showing the newest transcript for this folder"),
        "footer was {footer:?}"
    );
}

#[test]
fn a_status_leads_the_footer_and_the_name_counters_and_key_help_stay() {
    let mut app = app(Box::new(Discard));
    app.add_block_annotation(0, Kind::Comment, "x".to_owned()).expect("annotation");
    app.set_status("comment saved".to_owned());
    let rows = draw_sized(&mut app, 140, 20);
    let footer = row(&rows, 19);
    assert!(
        footer.trim_start().starts_with("comment saved · plan.md · 1 annotations · block 1/"),
        "footer was {footer:?}"
    );
    assert!(footer.trim_end().ends_with("· q quit"), "key help is still drawn: {footer:?}");
    // Once the status is cleared the same line continues with the name.
    app.status = None;
    let rows = draw_sized(&mut app, 140, 20);
    let footer = row(&rows, 19);
    assert!(footer.trim_start().starts_with("plan.md · 1 annotations · block 1/"), "footer was {footer:?}");
}

#[test]
fn escaping_the_picker_keeps_the_newest_message() {
    let mut app = message_app(None, Box::new(Discard));
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Esc))).expect("esc");
    assert_eq!(app.mode, Mode::Browse);
    assert_eq!(app.open.doc.source, "# Third\n\nnewest message\n");
    assert_eq!(app.open.source.name, "claude · last message");
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('p')))).expect("p");
    assert_eq!(app.mode, Mode::Pick, "p reopens the picker");
}

#[test]
fn newest_opens_the_newest_reply_and_leaves_the_picker_on_p() {
    let mut app = opened_message_app(None, Box::new(Discard), true);
    assert_eq!(app.mode, Mode::Browse, "--newest has nothing to ask");
    assert_eq!(app.open.doc.source, "# Third\n\nnewest message\n");
    assert_eq!(app.candidates.len(), 3, "the other replies are still there to pick from");

    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('p')))).expect("p");
    assert_eq!(app.mode, Mode::Pick, "p opens the picker that was never shown");
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('j')))).expect("j");
    assert_eq!(app.open.doc.source, "# Second\n\nmiddle message\n");
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Esc))).expect("esc");
    assert_eq!(app.mode, Mode::Browse);
    assert_eq!(app.open.doc.source, "# Third\n\nnewest message\n", "esc returns to what was open");
}

#[test]
fn moving_the_picker_cursor_previews_that_message() {
    let mut app = message_app(None, Box::new(Discard));
    assert_eq!(app.open.doc.source, "# Third\n\nnewest message\n", "the newest opens behind the picker");

    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('j')))).expect("j");

    assert_eq!(app.mode, Mode::Pick, "previewing does not leave the picker");
    assert_eq!(app.open.doc.source, "# Second\n\nmiddle message\n", "the document follows the cursor");
}

#[test]
fn previewing_away_and_back_keeps_annotations() {
    let mut app = message_app(None, Box::new(Discard));
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Esc))).expect("esc");
    app.add_block_annotation(0, Kind::Comment, "keep me".to_owned()).expect("annotate");
    assert_eq!(app.open.store.placed().len(), 1);

    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('p')))).expect("p");
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('j')))).expect("j");
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('k')))).expect("k");

    assert_eq!(app.open.doc.source, "# Third\n\nnewest message\n", "back where we started");
    assert_eq!(app.open.store.placed().len(), 1, "a reply review only holds annotations in memory");
}

/// A folder of `count` Markdown files named `f00.md`, `f01.md`, … in a fresh temp dir.
fn folder(count: usize) -> PathBuf {
    let root = std::env::temp_dir().join(format!("plannotator-tui-folder-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).expect("mkdir");
    for i in 0..count {
        std::fs::write(root.join(format!("f{i:02}.md")), format!("# File {i}\n")).expect("write");
    }
    root
}

/// One frame at `width` × `height`, as one string per screen row.
pub(super) fn draw_sized(app: &mut App, width: u16, height: u16) -> Vec<String> {
    let mut terminal = Terminal::new(TestBackend::new(width, height)).expect("terminal");
    terminal.draw(|frame| app.draw(frame)).expect("draw");
    let buffer = terminal.backend().buffer();
    (0..buffer.area.height)
        .map(|y| {
            (0..buffer.area.width)
                .filter_map(|x| buffer.cell((x, y)))
                .map(|c| c.symbol().to_owned())
                .collect()
        })
        .collect()
}

fn click(app: &mut App, kind: MouseEventKind, column: u16, row: u16) {
    app.handle_event(&Event::Mouse(MouseEvent { kind, column, row, modifiers: KeyModifiers::NONE }))
        .expect("mouse");
}

fn blank(rows: &[String], columns: std::ops::Range<usize>) -> bool {
    rows.iter().all(|row| row.chars().skip(columns.start).take(columns.len()).all(|c| c == ' '))
}

#[test]
fn a_centered_app_leaves_both_margins_blank_and_its_buttons_still_click() {
    let mut app = app(Box::new(Discard));
    app.ui.horizontal_margin = 4;
    app.ui.max_width = 120;
    app.add_block_annotation(0, Kind::Comment, "centered comment".to_owned()).expect("annotation");
    let rows = draw_sized(&mut app, 180, 20);
    assert!(blank(&rows, 0..30) && blank(&rows, 150..180), "{rows:#?}");
    assert_eq!(app.geometry.doc.x, 32);
    let send = app.geometry.send_button.expect("send button");
    assert_eq!(send.right(), 150);
    click(&mut app, MouseEventKind::Down(MouseButton::Left), send.x + send.width / 2, send.y);
    assert_eq!(app.send_state, SendState::Sent);
}

#[test]
fn margins_yield_before_the_app_drops_below_80_columns_and_default_to_none() {
    let mut app = app(Box::new(Discard));
    draw_sized(&mut app, 180, 20);
    assert_eq!(app.geometry.doc.x, 2, "full width by default");
    app.ui.horizontal_margin = 4;
    app.ui.max_width = 120;
    for (width, left, viewport_width) in [(180, 30, 120), (100, 4, 92), (84, 2, 80), (60, 0, 60)] {
        draw_sized(&mut app, width, 20);
        let area = app.viewport(ratatui::layout::Rect::new(0, 0, width, 20));
        assert_eq!((area.x, area.width), (left, viewport_width), "terminal {width}");
        assert_eq!(app.geometry.doc.x, left + 2);
        assert_eq!(app.open.layout.width, usize::from(app.geometry.doc.width));
    }
}

#[test]
fn doc_width_caps_the_text_and_spare_columns_sit_before_the_rail() {
    let mut app = app(Box::new(Discard));
    app.ui.doc_width = 100;
    // (terminal, document): the cap holds when wide; when narrow the rail keeps its width
    // and the document absorbs the shortfall.
    for (width, doc_width) in [(250, 100), (140, 95), (120, 81), (90, 59)] {
        draw_sized(&mut app, width, 20);
        assert_eq!(app.geometry.doc.width, doc_width, "terminal {width}");
        assert_eq!(app.open.layout.width, usize::from(doc_width));
    }
    app.ui.doc_width = 0;
    draw_sized(&mut app, 250, 20);
    assert_eq!(app.geometry.doc.width, 250 - 2 - 1 - 42, "zero takes every column the rail leaves");
}

#[test]
fn popups_stay_inside_the_centered_app() {
    let mut app = app(Box::new(Discard));
    app.ui.horizontal_margin = 4;
    app.ui.max_width = 80;
    for mode in [Mode::Compose, Mode::ReviewMenu, Mode::Archive] {
        app.mode = mode;
        let rows = draw_sized(&mut app, 180, 20);
        assert!(blank(&rows, 0..50) && blank(&rows, 130..180), "{rows:#?}");
    }
}

#[test]
fn a_mouse_selection_in_a_centered_app_selects_the_text_under_the_pointer() {
    let mut app = app(Box::new(Discard));
    app.ui.horizontal_margin = 4;
    app.ui.max_width = 120;
    draw_sized(&mut app, 180, 20);
    let doc = app.geometry.doc;
    click(&mut app, MouseEventKind::Down(MouseButton::Left), doc.x, doc.y);
    click(&mut app, MouseEventKind::Drag(MouseButton::Left), doc.x + 3, doc.y);
    click(&mut app, MouseEventKind::Up(MouseButton::Left), doc.x + 3, doc.y);
    let pending = app.pending.as_ref().expect("selection");
    assert_eq!(&app.open.doc.source[pending.range.clone()], "Plan");
}

/// Screen position of the first char of `needle`, from the drawn document.
fn screen_position(app: &App, needle: &str) -> (u16, u16) {
    let doc = app.geometry.doc;
    (0..app.open.layout.total_rows)
        .find_map(|index| {
            let text = app.open.layout.row(index)?.line.to_string();
            let byte = text.find(needle)?;
            let column = text[..byte].chars().count();
            Some((doc.x + column as u16, doc.y + (index - app.scroll) as u16))
        })
        .expect("needle is drawn")
}

#[test]
fn dragging_down_a_wrapped_table_cell_selects_only_that_cell() {
    let source = DocumentSource::new(
        "| Work | Automation potential | Your involvement |\n|---|---|---|\n\
| Credit-card emails | High: fetch, archive, parse, reconcile | Occasional mailbox authentication |\n\
| Alipay / WeChat bills | High after export | Request exports and provide ZIP passwords |\n"
            .to_owned(),
        "doc.md",
        true,
        Provenance::Stdin,
    );
    let mut app = App::open(source, 60, Box::new(Discard)).expect("app opens");
    app.data_dir = scratch_data_dir();
    draw(&mut app);
    let start = screen_position(&app, "High:");
    let end = screen_position(&app, "reconcile");
    assert!(end.1 > start.1, "the cell must wrap for this test");
    let below = screen_position(&app, "High after");
    for head in [(end.0 + 8, end.1), (end.0 + 8, below.1)] {
        click(&mut app, MouseEventKind::Down(MouseButton::Left), start.0, start.1);
        click(&mut app, MouseEventKind::Drag(MouseButton::Left), head.0, head.1);
        click(&mut app, MouseEventKind::Up(MouseButton::Left), head.0, head.1);
        let pending = app.pending.as_ref().expect("selection");
        assert_eq!(&app.open.doc.source[pending.range.clone()], "High: fetch, archive, parse, reconcile");
        app.clear_selection();
        app.last_click = None;
    }
}

fn open_path(app: &App) -> String {
    match &app.open.source.provenance {
        Provenance::File { path } => path.file_name().expect("name").to_string_lossy().into_owned(),
        _ => String::new(),
    }
}

#[test]
fn the_tree_scrolls_to_keep_the_cursor_visible_and_hit_tests_through_the_offset() {
    let root = folder(30);
    let mut app = App::open_folder(&root, 100, Box::new(Discard)).expect("folder opens");
    app.data_dir = scratch_data_dir();
    // 140 columns shows the tree; 20 rows leaves 18 for the body (header + footer).
    draw_sized(&mut app, 140, 20);
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Tab))).expect("tab");
    for _ in 0..25 {
        app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('j')))).expect("j");
    }
    assert_eq!(app.tree_cursor, 25);
    let rows = draw_sized(&mut app, 140, 20);
    assert_eq!(app.tree_scroll, 8, "the window slides so row 25 is the last visible row");
    assert!(row(&rows, 1).contains("f08.md"), "first drawn tree row was {:?}", row(&rows, 1));
    assert!(row(&rows, 18).contains("f25.md"), "last drawn tree row was {:?}", row(&rows, 18));
    let tree_pane: Vec<String> = rows[1..=18].iter().map(|r| r.chars().take(28).collect()).collect();
    assert!(!tree_pane.iter().any(|r| r.contains("f00.md")), "tree pane was {tree_pane:#?}");

    // Clicking the third visible row opens the file at scroll + 2, not row 2.
    let click = Event::Mouse(MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: 2,
        row: 3,
        modifiers: KeyModifiers::NONE,
    });
    app.handle_event(&click).expect("click");
    assert_eq!(app.tree_cursor, 10);
    assert_eq!(open_path(&app), "f10.md");

    // Moving back up pulls the window with the cursor.
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Tab))).expect("tab");
    for _ in 0..5 {
        app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Char('k')))).expect("k");
    }
    draw_sized(&mut app, 140, 20);
    assert_eq!((app.tree_cursor, app.tree_scroll), (5, 5));

    // The wheel over the tree scrolls the tree, not the document, and leaves the cursor alone.
    let wheel = Event::Mouse(MouseEvent {
        kind: MouseEventKind::ScrollDown,
        column: 2,
        row: 5,
        modifiers: KeyModifiers::NONE,
    });
    app.handle_event(&wheel).expect("wheel");
    assert_eq!((app.tree_cursor, app.tree_scroll, app.scroll), (5, 8, 0));
    // Wheel scrolling is clamped to the last full window of rows.
    for _ in 0..20 {
        app.handle_event(&wheel).expect("wheel");
    }
    assert_eq!(app.tree_scroll, 12, "30 rows in 18 lines: the window stops at 12");
    let rows = draw_sized(&mut app, 140, 20);
    assert!(row(&rows, 18).contains("f29.md"), "last tree row was {:?}", row(&rows, 18));
    std::fs::remove_dir_all(&root).expect("cleanup");
}

fn key(code: KeyCode, modifiers: KeyModifiers) -> Event {
    Event::Key(KeyEvent::new(code, modifiers))
}

fn click_at(column: u16, row: u16) -> Event {
    Event::Mouse(MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column,
        row,
        modifiers: KeyModifiers::NONE,
    })
}

#[test]
fn double_clicking_a_block_offers_the_toolbar_for_the_whole_block() {
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    // "first thing" is the second block; single click starts a selection, not a toolbar.
    let (col, row) = (5, 3);
    app.handle_event(&click_at(col, row)).expect("first click");
    let rows = draw(&mut app);
    assert!(!rows.iter().any(|r| r.contains('👍')), "no toolbar after one click");
    app.handle_event(&click_at(col, row)).expect("second click");
    let rows = draw(&mut app);
    assert!(rows.iter().any(|r| r.contains("(enter)")), "toolbar after a double-click: {rows:?}");
    // The toolbar acts on the whole block: the 'a' key approves it.
    let placed_before = app.open.store.placed().len();
    app.handle_event(&key(KeyCode::Char('a'), KeyModifiers::NONE)).expect("approve");
    assert_eq!(app.open.store.placed().len(), placed_before + 1);
    let rows = draw(&mut app);
    assert!(rows.iter().any(|r| r.contains("👍")), "rail shows the approval: {rows:?}");
}

#[test]
fn the_toolbar_is_icon_buttons_and_the_other_actions_stay_in_the_help() {
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    app.handle_event(&click_at(5, 3)).expect("first click");
    app.handle_event(&click_at(5, 3)).expect("second click");
    let rows = draw(&mut app);
    let bar = rows.iter().find(|r| r.contains("(enter)")).expect("toolbar");
    for button in ["👍", "💬", "✅", "👌", "(a)", "(c)", "(g)"] {
        assert!(bar.contains(button), "missing {button}: {bar:?}");
    }
    assert!(!rows.iter().any(|r| r.contains('❓') || r.contains('⧉')), "no extra buttons: {rows:?}");
    let footer = rows.last().expect("footer");
    for hint in ["w what?", "d delete", "y copy", "esc dismiss"] {
        assert!(footer.contains(hint), "help misses {hint}: {footer:?}");
    }
}

fn image_app() -> App {
    let mut app = app(Box::new(Discard));
    app.toolbar_images = Some(std::rc::Rc::new(crate::toolbar_images::tests::Fixture::new().load()));
    app
}

fn select_image_toolbar(app: &mut App, width: u16, height: u16) {
    draw_sized(app, width, height);
    app.select_quote_for_snapshot("first thing").expect("select");
    draw_sized(app, width, height);
}

#[test]
fn image_toolbar_every_artwork_cell_clicks_the_correct_existing_action() {
    for index in 0..super::BUTTONS {
        for row in 0..1 {
            // Both image cells, the intervening space, and every key cell are clickable.
            let button_width = if index == 2 { 10 } else { 6 };
            for column in 0..button_width {
                let mut app = image_app();
                select_image_toolbar(&mut app, 110, 24);
                let items = app.geometry.toolbar.expect("visible toolbar");
                let item = items[index];
                assert_eq!(item.height, 1);
                click(&mut app, MouseEventKind::Down(MouseButton::Left), item.x + column, item.y + row);
                match index {
                    0 => {
                        assert_eq!(app.open.store.placed()[0].annotation.anchor.kind(), Kind::LooksGood);
                        assert!(app.pending.is_none());
                    }
                    1 => assert_eq!(app.mode, Mode::Compose),
                    2 | 3 => {
                        assert_eq!(
                            app.open.store.placed()[0].annotation.body,
                            if index == 2 { "done" } else { "get" }
                        );
                        assert!(app.pending.is_none());
                    }
                    _ => unreachable!(),
                }
            }
        }
    }
}

#[test]
fn image_toolbar_wraps_and_short_or_narrow_frames_have_no_invisible_targets() {
    let mut app = image_app();
    select_image_toolbar(&mut app, 110, 24);
    let wide = app.geometry.toolbar.expect("toolbar");
    assert!(wide[..super::BUTTONS].iter().all(|r| r.y == wide[0].y && r.height == 1));
    let total_width = wide[3].right() - wide[0].x + 2;
    assert_eq!(total_width, 33, "one outer cell per side, one cell between buttons");
    select_image_toolbar(&mut app, 25, 24);
    let wrapped = app.geometry.toolbar.expect("wrapped");
    assert!(wrapped[2].y > wrapped[0].y);
    for width in [1, 5, 12, 20, 25, 50, 80, 110] {
        for height in [1, 2, 3, 4, 6, 10, 24] {
            draw_sized(&mut app, width, height);
            app.select_quote_for_snapshot("first thing").expect("select");
            let mut terminal = Terminal::new(TestBackend::new(width, height)).expect("terminal");
            terminal.draw(|frame| app.draw(frame)).expect("draw");
            let buffer = terminal.backend().buffer();
            if let Some(items) = app.geometry.toolbar {
                for (index, item) in items.iter().enumerate().filter(|(_, r)| !r.is_empty()) {
                    assert!(index < super::BUTTONS, "key-only tools never become image targets");
                    assert_eq!(item.intersection(buffer.area), *item);
                    assert_eq!(item.intersection(app.geometry.doc), *item);
                    assert_eq!(item.height, 1);
                    for y in item.y..item.bottom() {
                        for x in item.x..item.x + 2 {
                            assert!(
                                buffer[(x, y)].symbol().contains('\u{10eeee}'),
                                "target must contain real image cells: {width}x{height} {item:?}"
                            );
                        }
                    }
                    assert!(
                        buffer[(item.x + 3, item.y)].symbol().contains('('),
                        "visible key beside each target"
                    );
                    let key_cell = &buffer[(item.x + 3, item.y)];
                    let palette = crate::theme::palette();
                    let accent = match index {
                        0 | 2 => palette.looks_good,
                        1 => palette.comment,
                        3 => palette.accent,
                        _ => unreachable!(),
                    };
                    assert_eq!(key_cell.fg, accent);
                    assert!(key_cell.modifier.contains(ratatui::style::Modifier::BOLD));
                }
            }
        }
    }
}

#[test]
fn image_toolbar_dismiss_compose_scroll_resize_and_reselect_clear_placements() {
    let mut app = image_app();
    let mut terminal = Terminal::new(TestBackend::new(110, 24)).expect("terminal");
    let has_images = |terminal: &Terminal<TestBackend>| {
        terminal.backend().buffer().content.iter().any(|cell| cell.symbol().contains('\u{10eeee}'))
    };
    for _ in 0..4 {
        terminal.draw(|frame| app.draw(frame)).expect("layout");
        app.select_quote_for_snapshot("first thing").expect("select");
        terminal.draw(|frame| app.draw(frame)).expect("toolbar");
        assert!(has_images(&terminal));
        app.handle_event(&key(KeyCode::Esc, KeyModifiers::NONE)).expect("dismiss");
        terminal.draw(|frame| app.draw(frame)).expect("dismissed");
        assert!(!has_images(&terminal));
        assert!(app.geometry.toolbar.is_none());

        app.select_quote_for_snapshot("first thing").expect("reselect");
        terminal.draw(|frame| app.draw(frame)).expect("toolbar");
        app.handle_event(&key(KeyCode::Char('c'), KeyModifiers::NONE)).expect("compose");
        terminal.draw(|frame| app.draw(frame)).expect("composer");
        assert_eq!(app.mode, Mode::Compose);
        assert!(!has_images(&terminal));
        assert!(app.geometry.toolbar.is_none());
        app.handle_event(&key(KeyCode::Esc, KeyModifiers::NONE)).expect("cancel");

        app.select_quote_for_snapshot("first thing").expect("reselect");
        terminal.draw(|frame| app.draw(frame)).expect("toolbar");
        app.scroll = 1000;
        terminal.draw(|frame| app.draw(frame)).expect("offscreen");
        assert!(!has_images(&terminal));
        assert!(app.geometry.toolbar.is_none());
        app.scroll = 0;

        app.handle_event(&Event::Resize(25, 10)).expect("resize event");
        terminal.backend_mut().resize(25, 10);
        terminal.resize(ratatui::layout::Rect::new(0, 0, 25, 10)).expect("resize");
        terminal.draw(|frame| app.draw(frame)).expect("resized");
        assert!(!has_images(&terminal), "resize clears selection and image placements");
        assert!(app.geometry.toolbar.is_none());
        terminal.backend_mut().resize(110, 24);
        terminal.resize(ratatui::layout::Rect::new(0, 0, 110, 24)).expect("resize back");
    }
}

#[test]
fn kitty_backend_emits_cached_pixel_payload_and_owned_cleanup() {
    use ratatui::backend::CrosstermBackend;
    use ratatui::layout::Rect;
    use ratatui::{TerminalOptions, Viewport};

    let mut fixture = crate::toolbar_images::tests::Fixture::new();
    fixture.ui.toolbar_image_cell_size = Some([19, 42]);
    let mut app = app(Box::new(Discard));
    app.toolbar_images = Some(std::rc::Rc::new(fixture.load()));
    // Fixed viewport avoids any size or cursor-position query, including on CI.
    let mut bytes = Vec::new();
    let mut terminal = Terminal::with_options(
        CrosstermBackend::new(&mut bytes),
        TerminalOptions { viewport: Viewport::Fixed(Rect::new(0, 0, 110, 24)) },
    )
    .expect("terminal");
    terminal.draw(|frame| app.draw(frame)).expect("layout");
    for _ in 0..3 {
        app.select_quote_for_snapshot("first thing").expect("select");
        terminal.draw(|frame| app.draw(frame)).expect("show");
        terminal.draw(|frame| app.draw(frame)).expect("unchanged");
        app.handle_event(&key(KeyCode::Esc, KeyModifiers::NONE)).expect("dismiss");
        terminal.draw(|frame| app.draw(frame)).expect("hide");
    }
    app.toolbar_images.as_ref().expect("images").cleanup(terminal.backend_mut()).expect("cleanup");
    drop(terminal);
    let output = String::from_utf8(bytes.clone()).expect("ANSI UTF-8");
    assert_eq!(
        output.matches("a=T,U=1,f=32").count(),
        4,
        "one upload per cached image, never per frame or reselect"
    );
    assert_eq!(output.matches("t=d,s=57,v=42").count(), 4, "one-row RGBA canvases");
    let mut payloads = Vec::<String>::new();
    let mut uploads = Vec::new();
    let mut deletes = Vec::new();
    for command in output.split("\x1b_G").skip(1) {
        let command = command.split_once("\x1b\\").expect("terminated APC").0;
        let (parameters, data) = command.split_once(';').expect("APC parameters");
        let fields: Vec<_> = parameters.split(',').collect();
        let id = || fields.iter().find_map(|field| field.strip_prefix("i=")).expect("image ID");
        if parameters.contains("a=T") {
            for placement in ["U=1", "c=3", "r=1"] {
                assert!(fields.contains(&placement), "missing {placement} in {parameters}");
            }
            uploads.push(id().parse::<u32>().expect("numeric image ID"));
            payloads.push(data.to_owned());
        } else if parameters.starts_with("q=2,m=") {
            payloads.last_mut().expect("continuation after upload").push_str(data);
        } else if fields.contains(&"d=I") {
            deletes.push(id().parse::<u32>().expect("numeric image ID"));
        }
    }
    assert_eq!(uploads, deletes, "cleanup deletes the same four IDs used for placement");
    assert!(uploads[0] != 0 && uploads.windows(2).all(|ids| ids[1] == ids[0] + 1));
    assert_eq!(payloads.len(), 4);
    for (index, payload) in payloads.iter().enumerate() {
        let generated = image::RgbaImage::from_fn(12, 12, |x, y| {
            image::Rgba([index as u8 * 50, x as u8 * 20, y as u8 * 20, 255])
        });
        let resized = image::DynamicImage::ImageRgba8(generated)
            .resize(36, 36, image::imageops::FilterType::Lanczos3)
            .to_rgba8();
        let mut canvas = image::RgbaImage::new(57, 42);
        image::imageops::overlay(&mut canvas, &resized, 10, 3);
        assert_eq!(
            *payload,
            crate::base64::encode(canvas.as_raw()),
            "terminal receives artwork resized to 85% of row height, centered on a transparent canvas"
        );
    }
    assert!(output.contains('\u{10eeee}'), "Kitty Unicode placements in real backend output");
    assert_eq!(output.matches("a=d,d=I,i=").count(), 4);
    assert!(!output.contains("\x1b[6n") && !output.contains("\x1b[16t"), "no terminal queries");
    // Optional headless evidence artifact for manual inspection. Generated gradient PNGs
    // only; normal tests do not create a persistent capture.
    if let Some(path) = std::env::var_os("ANNOTATE_TEST_KITTY_CAPTURE") {
        std::fs::write(path, &bytes).expect("write requested ANSI capture");
    }
}

#[test]
fn done_and_get_save_acknowledgements_while_esc_just_dismisses() {
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    for (code, body) in [(KeyCode::Enter, "done"), (KeyCode::Char('g'), "get")] {
        app.handle_event(&click_at(5, 3)).expect("first click");
        app.handle_event(&click_at(5, 3)).expect("second click");
        app.handle_event(&key(code, KeyModifiers::NONE)).expect("acknowledge");
        assert_eq!(app.status.as_deref(), Some(format!("{body} saved").as_str()));
        assert!(app.pending.is_none(), "the acknowledgement closes the toolbar");
        let placed = app.open.store.placed();
        assert_eq!(placed.last().expect("saved note").annotation.body, body);
    }
    app.handle_event(&click_at(5, 3)).expect("first click");
    app.handle_event(&click_at(5, 3)).expect("second click");
    let placed_before = app.open.store.placed().len();
    app.handle_event(&key(KeyCode::Esc, KeyModifiers::NONE)).expect("dismiss");
    assert!(app.pending.is_none());
    assert_eq!(app.open.store.placed().len(), placed_before, "dismissing saves nothing");
}

#[test]
fn copying_is_an_explicit_pending_action_that_keeps_the_selection() {
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    let (col, row) = (5, 3);
    app.handle_event(&click_at(col, row)).expect("first click");
    app.handle_event(&click_at(col, row)).expect("second click");
    let rows = draw(&mut app);
    assert!(rows.iter().any(|r| r.contains("y copy")), "the help names copy: {rows:?}");
    assert_eq!(app.status, None, "selecting alone copies nothing");
    let placed_before = app.open.store.placed().len();
    app.handle_event(&key(KeyCode::Char('y'), KeyModifiers::NONE)).expect("copy");
    // Headless apps never reach the terminal clipboard, so the copy reports why.
    assert_eq!(app.status.as_deref(), Some("clipboard unavailable"));
    assert!(app.pending.is_some(), "the selection stays for annotating");
    assert_eq!(app.open.store.placed().len(), placed_before, "copying saves no annotation");
}

#[test]
fn what_saves_a_short_note_and_the_feedback_explains_it_once() {
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    app.handle_event(&click_at(5, 3)).expect("first click");
    app.handle_event(&click_at(5, 3)).expect("second click");
    draw(&mut app);
    app.handle_event(&key(KeyCode::Char('w'), KeyModifiers::NONE)).expect("what");
    assert_eq!(app.status.as_deref(), Some("what? saved"));
    assert!(app.pending.is_none(), "the note closes the toolbar");
    assert_eq!(
        app.open.store.placed().iter().map(|p| p.annotation.body.as_str()).collect::<Vec<_>>(),
        ["what?"]
    );
    app.add_block_annotation(0, Kind::Comment, "what?".to_owned()).expect("second what");
    let text = app.feedback();
    assert_eq!(text.matches("\n> what?\n").count(), 2, "{text}");
    assert_eq!(text.matches("# What? notes").count(), 1, "{text}");
    assert!(text.ends_with(&format!("# What? notes\n\n{}\n", crate::config::DEFAULT_WHAT_PROMPT)), "{text}");
    app.prompts.what = "Explain it simply.".to_owned();
    assert!(app.feedback().ends_with("# What? notes\n\nExplain it simply.\n"));
    app.prompts.what = String::new();
    assert!(!app.feedback().contains("What? notes"), "an empty prompt sends the notes alone");
}

#[test]
fn ordinary_comments_add_no_what_instruction() {
    let mut app = app(Box::new(Discard));
    app.add_block_annotation(0, Kind::Comment, "what? and why?".to_owned()).expect("comment");
    assert!(!app.feedback().contains("What? notes"));
}

#[test]
fn a_comment_can_span_lines_and_enter_saves_it() {
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    let (col, row) = (5, 3);
    app.handle_event(&click_at(col, row)).expect("click");
    app.handle_event(&click_at(col, row)).expect("double click");
    app.handle_event(&key(KeyCode::Char('c'), KeyModifiers::NONE)).expect("open compose");
    for c in "first line".chars() {
        app.handle_event(&key(KeyCode::Char(c), KeyModifiers::NONE)).expect("type");
    }
    // Shift+Enter and Alt+Enter both insert a newline; Ctrl+J too.
    app.handle_event(&key(KeyCode::Enter, KeyModifiers::SHIFT)).expect("shift+enter");
    for c in "second".chars() {
        app.handle_event(&key(KeyCode::Char(c), KeyModifiers::NONE)).expect("type");
    }
    app.handle_event(&key(KeyCode::Enter, KeyModifiers::ALT)).expect("alt+enter");
    for c in "third".chars() {
        app.handle_event(&key(KeyCode::Char(c), KeyModifiers::NONE)).expect("type");
    }
    let rows = draw(&mut app);
    assert!(rows.iter().any(|r| r.contains("first line")), "compose shows line one: {rows:?}");
    assert!(rows.iter().any(|r| r.contains("second")), "compose shows line two");
    app.handle_event(&key(KeyCode::Enter, KeyModifiers::NONE)).expect("save");
    let placed = app.open.store.placed();
    assert_eq!(placed.last().expect("annotation").annotation.body, "first line\nsecond\nthird");
}

#[test]
fn the_compose_border_carries_no_hints_at_any_width() {
    let mut app = app(Box::new(Discard));
    for cols in [90, 40, 14, 8] {
        app.mode = Mode::Compose;
        let mut terminal = Terminal::new(TestBackend::new(cols, 16)).expect("terminal");
        terminal.draw(|frame| app.draw(frame)).expect("draw");
        let inner = app.geometry.compose;
        let buffer = terminal.backend().buffer();
        let hint = |y| {
            (0..cols)
                .filter_map(|x| buffer.cell((x, y)))
                .map(ratatui::buffer::Cell::symbol)
                .collect::<String>()
                .split(['╭', '╰'])
                .nth(1)
                .expect("left corner")
                .split(['╮', '╯'])
                .next()
                .expect("border contents")
                .trim_matches(['─', ' '])
                .to_owned()
        };
        assert_eq!(hint(inner.y - 1), "", "{cols} columns, top");
        assert_eq!(hint(inner.bottom()), "", "{cols} columns, bottom");
    }
}

#[test]
fn compose_places_the_terminal_cursor_at_the_display_cell() {
    let mut app = app(Box::new(Discard));
    for (cols, text, row, col) in [
        (90, "是不是失败了没看到", 0, 18),
        (90, "a中文b", 0, 6),
        (90, "a👩‍💻🇨🇳中!", 0, 8),
        (26, "1234567890123456789012中a👩‍💻", 1, 5),
    ] {
        app.mode = Mode::Compose;
        app.compose = super::compose::Compose::with_text(text);
        let mut terminal = Terminal::new(TestBackend::new(cols, 16)).expect("terminal");
        terminal.draw(|frame| app.draw(frame)).expect("draw");
        let inner = app.geometry.compose;
        let cell = Position::new(inner.x + col, inner.y + row);
        assert_eq!(terminal.get_cursor_position().expect("cursor"), cell, "{text:?}");
        assert_eq!(terminal.backend().buffer()[cell].symbol(), " ", "caret is immediately after text");
        if row > 0 {
            assert_eq!(terminal.backend().buffer()[(inner.x, inner.y + 1)].symbol(), "中");
            app.handle_event(&key(KeyCode::Up, KeyModifiers::NONE)).expect("up");
            terminal.draw(|frame| app.draw(frame)).expect("draw");
            assert_eq!(
                terminal.get_cursor_position().expect("cursor"),
                Position::new(app.geometry.compose.x + 5, app.geometry.compose.y),
            );
        }
    }
}

#[test]
fn pasting_into_the_comment_box_keeps_newlines() {
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    app.handle_event(&click_at(5, 3)).expect("click");
    app.handle_event(&click_at(5, 3)).expect("double click");
    app.handle_event(&key(KeyCode::Char('c'), KeyModifiers::NONE)).expect("compose");
    app.handle_event(&Event::Paste("pasted one\r\npasted two".to_owned())).expect("paste");
    app.handle_event(&key(KeyCode::Enter, KeyModifiers::NONE)).expect("save");
    let placed = app.open.store.placed();
    assert_eq!(placed.last().expect("annotation").annotation.body, "pasted one\npasted two");
}

#[test]
fn roaming_moves_by_row_so_a_selection_can_start_mid_block() {
    // A paragraph with a hard break (two rows), then a list: in block mode `j` from the top lands on "- one",
    // roaming lands on "second line" of the same block.
    let source = DocumentSource::new(
        "first line\\\nsecond line\n\n- one\n- two\n".to_owned(),
        "doc.md",
        true,
        Provenance::Stdin,
    );
    let mut app = App::open(source, 60, Box::new(Discard)).expect("app opens");
    app.data_dir = scratch_data_dir();
    draw(&mut app);
    let j = key(KeyCode::Char('j'), KeyModifiers::NONE);
    app.handle_event(&j).expect("block j");
    assert_eq!((app.selected, app.cursor.0), (1, 3), "block mode: j skips to the list");
    app.handle_event(&key(KeyCode::Char('g'), KeyModifiers::NONE)).expect("g");

    app.handle_event(&key(KeyCode::Char('i'), KeyModifiers::NONE)).expect("i");
    app.handle_event(&j).expect("roam j");
    assert_eq!((app.selected, app.cursor.0), (0, 1), "roaming: j moves one row, same block");
    app.handle_event(&key(KeyCode::Char('v'), KeyModifiers::NONE)).expect("v");
    app.handle_event(&key(KeyCode::Char('$'), KeyModifiers::NONE)).expect("$");
    app.handle_event(&key(KeyCode::Enter, KeyModifiers::NONE)).expect("enter");
    let pending = app.pending.as_ref().expect("selection finished");
    assert_eq!(app.open.doc.source.get(pending.range.clone()), Some("second line"));

    // Esc clears the selection, a second Esc leaves roaming, and j jumps blocks again.
    app.handle_event(&key(KeyCode::Esc, KeyModifiers::NONE)).expect("clear");
    app.handle_event(&key(KeyCode::Esc, KeyModifiers::NONE)).expect("leave roam");
    app.handle_event(&j).expect("block j");
    assert_eq!(app.selected, 1);
}

#[test]
fn a_block_key_ends_roaming() {
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    app.handle_event(&key(KeyCode::Char('i'), KeyModifiers::NONE)).expect("i");
    assert!(app.roam);
    app.handle_event(&key(KeyCode::Char('G'), KeyModifiers::NONE)).expect("G");
    assert!(!app.roam, "jumping to a block puts the cursor back on its first row");
    assert_eq!(app.cursor, (app.open.layout.blocks[app.selected].first_row, 0));
}

#[test]
fn a_column_move_in_block_mode_starts_roaming_so_the_cursor_is_drawn() {
    // Before roaming existed, h/l moved the cursor in block mode with nothing on screen,
    // and v then anchored at a column the user never saw.
    let mut app = app(Box::new(Discard));
    draw(&mut app);
    assert!(!app.roam);
    app.handle_event(&key(KeyCode::Char('l'), KeyModifiers::NONE)).expect("l");
    assert!(app.roam, "l in block mode enters roaming");
    assert_eq!(app.cursor, (0, 1), "and moves the cursor by one column");
    app.handle_event(&key(KeyCode::Right, KeyModifiers::NONE)).expect("right");
    assert_eq!(app.cursor, (0, 2));
    app.handle_event(&key(KeyCode::Char('v'), KeyModifiers::NONE)).expect("v");
    assert_eq!(app.selection.map(|s| s.anchor()), Some((0, 2)), "v anchors where the cursor is shown");
}

/// A folder whose only Markdown lives beside a hidden folder and a `.git` full of it.
fn folder_with_hidden() -> PathBuf {
    let root = std::env::temp_dir().join(format!("plannotator-tui-hidden-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join(".agents/drafts")).expect("mkdir");
    std::fs::create_dir_all(root.join(".git")).expect("mkdir");
    std::fs::write(root.join("plan.md"), "# Plan\n\nfirst thing\n").expect("write");
    std::fs::write(root.join(".agents/drafts/draft.md"), "# Draft\n\nnotes\n").expect("write");
    std::fs::write(root.join(".git/COMMIT_EDITMSG.md"), "# Commit\n").expect("write");
    root
}

#[test]
fn dot_in_the_tree_shows_hidden_folders_but_never_the_skipped_ones() {
    let root = folder_with_hidden();
    let mut app = App::open_folder(&root, 100, Box::new(Discard)).expect("folder opens");
    app.data_dir = scratch_data_dir();
    draw_sized(&mut app, 140, 20);
    let names = |app: &App| -> Vec<String> {
        app.tree.as_ref().expect("tree").rows.iter().map(|r| r.name.clone()).collect()
    };
    assert_eq!(names(&app), ["plan.md"], "hidden folders stay out of the default view");

    app.handle_event(&key(KeyCode::Tab, KeyModifiers::NONE)).expect("tab");
    app.handle_event(&key(KeyCode::Char('.'), KeyModifiers::NONE)).expect("dot");
    assert_eq!(names(&app), ["plan.md", ".agents"], "the toggle lists .agents, never .git");
    assert_eq!(app.status.as_deref(), Some("hidden entries shown"));

    // The hidden folder opens like any other: expand down to its Markdown and read it.
    app.handle_event(&key(KeyCode::Char('j'), KeyModifiers::NONE)).expect("j");
    app.handle_event(&key(KeyCode::Enter, KeyModifiers::NONE)).expect("expand .agents");
    app.handle_event(&key(KeyCode::Char('j'), KeyModifiers::NONE)).expect("j");
    app.handle_event(&key(KeyCode::Enter, KeyModifiers::NONE)).expect("expand drafts");
    app.handle_event(&key(KeyCode::Char('j'), KeyModifiers::NONE)).expect("j");
    app.handle_event(&key(KeyCode::Enter, KeyModifiers::NONE)).expect("open draft");
    assert_eq!(open_path(&app), "draft.md");

    // Hiding again leaves the default view, with the document it opened still open.
    app.handle_event(&key(KeyCode::Tab, KeyModifiers::NONE)).expect("tab");
    app.handle_event(&key(KeyCode::Char('.'), KeyModifiers::NONE)).expect("dot");
    assert_eq!(names(&app), ["plan.md"]);
    assert_eq!(app.status.as_deref(), Some("hidden entries hidden"));
    assert_eq!(open_path(&app), "draft.md", "hiding a folder does not close its open file");
    std::fs::remove_dir_all(&root).expect("cleanup");
}

/// `app`, on a document of `paragraphs` one-line paragraphs.
fn paragraphs_app(paragraphs: usize) -> App {
    let source = DocumentSource::new("paragraph\n\n".repeat(paragraphs), "long.md", true, Provenance::Stdin);
    let mut app = App::open(source, 60, Box::new(Discard)).expect("app opens");
    app.data_dir = scratch_data_dir();
    app
}

/// The first document row on screen, and the row of the selected block.
fn view_and_selection(app: &App) -> (usize, usize) {
    (app.scroll, app.open.layout.blocks[app.selected].first_row)
}

#[test]
fn paging_down_takes_the_selection_along_so_the_next_block_key_continues_on_screen() {
    // ctrl+d once moved only the view: the selection stayed above it, and the next j
    // scrolled the view back to where paging started.
    let mut app = paragraphs_app(40);
    draw(&mut app);
    app.handle_event(&key(KeyCode::Char('d'), KeyModifiers::CONTROL)).expect("ctrl+d");
    let (scroll, selected) = view_and_selection(&app);
    assert!(scroll > 0, "the view pages down");
    assert!(selected >= scroll, "the selection is on screen, not above it");

    app.handle_event(&key(KeyCode::Char('j'), KeyModifiers::NONE)).expect("j");
    assert!(app.scroll >= scroll, "j continues from the paged view instead of jumping back");
}

#[test]
fn paging_up_takes_the_selection_along() {
    let mut app = paragraphs_app(40);
    draw(&mut app);
    app.handle_event(&key(KeyCode::Char('G'), KeyModifiers::NONE)).expect("G");
    app.handle_event(&key(KeyCode::Char('u'), KeyModifiers::CONTROL)).expect("ctrl+u");
    let height = usize::from(app.geometry.doc.height);
    let (scroll, selected) = view_and_selection(&app);
    assert!(selected < scroll + height, "the selection is on screen, not below it");
}

#[test]
fn paging_a_document_that_cannot_scroll_selects_the_edge_block() {
    // Eight paragraphs fit on screen, so the view cannot move and half a page from the
    // top lands mid-document. Like vim, the page key goes to the end instead.
    let mut app = paragraphs_app(8);
    draw(&mut app);
    app.handle_event(&key(KeyCode::Char('d'), KeyModifiers::CONTROL)).expect("ctrl+d");
    assert_eq!(app.selected, app.open.doc.blocks.len() - 1, "ctrl+d selects the last block");
    app.handle_event(&key(KeyCode::Char('u'), KeyModifiers::CONTROL)).expect("ctrl+u");
    assert_eq!(app.selected, 0, "ctrl+u selects the first block");
}

#[test]
fn paging_through_a_block_taller_than_the_screen_selects_that_block() {
    // A code block taller than the view starts above it after one page; it is still the
    // block on screen, so paging selects it instead of leaving the selection behind.
    let code = "line\n".repeat(100);
    let source = DocumentSource::new(
        format!("intro\n\n```\n{code}```\n\nafter\n"),
        "tall.md",
        true,
        Provenance::Stdin,
    );
    let mut app = App::open(source, 60, Box::new(Discard)).expect("app opens");
    app.data_dir = scratch_data_dir();
    draw(&mut app);
    for _ in 0..6 {
        app.handle_event(&key(KeyCode::Char('d'), KeyModifiers::CONTROL)).expect("ctrl+d");
    }
    assert_eq!(app.selected, 1, "the tall code block is selected");
    let scroll = app.scroll;
    app.handle_event(&key(KeyCode::Char('j'), KeyModifiers::NONE)).expect("j");
    assert_eq!(app.selected, 2, "j continues to the block after the code");
    assert!(app.scroll >= scroll, "j moves on from the paged view instead of jumping back");
}

#[test]
fn paging_a_one_row_pane_keeps_the_selection() {
    let mut app = paragraphs_app(40);
    draw_sized(&mut app, 80, 3);
    app.handle_event(&key(KeyCode::Char('G'), KeyModifiers::NONE)).expect("G");
    let selected = app.selected;
    app.handle_event(&key(KeyCode::Char('d'), KeyModifiers::CONTROL)).expect("ctrl+d");
    assert_eq!(app.selected, selected, "a page of zero rows does not jump to the top");
}

/// A reply review over `candidates()` that records what it sends, isolated like `app`.
fn recorded_message_app() -> (App, super::review_test_support::RecordingDelivery) {
    let delivery = super::review_test_support::RecordingDelivery::default();
    let app = message_app(None, Box::new(delivery.clone()));
    (app, delivery)
}

pub(super) fn keys(app: &mut App, codes: &[KeyCode]) {
    for code in codes {
        app.handle_event(&Event::Key(KeyEvent::from(*code))).expect("key");
    }
}

#[test]
fn mermaid_outline_selection_and_raw_toggle_keep_numbered_source_feedback() {
    let markdown = "# Reply\n\n```mermaid\nflowchart LR\n  A[API] -->|Read| B[Store]\n```\n\n\
        ```mermaid\nsequenceDiagram\n  participant API as Public API\n  API->>DB: fetch\n  DB-->>API: reply\n```\n";
    let source = DocumentSource::new(markdown.to_owned(), "reply.md", true, Provenance::Stdin);
    let mut app = App::open(source, 120, Box::new(Discard)).expect("review");
    let screen = draw_sized(&mut app, 120, 25).join("\n");
    assert!(screen.contains("│ API ├─── Read ───▶│ Store │") && screen.contains("Public API"), "{screen}");
    assert!(screen.contains("├──── fetch ──────►") && !screen.contains("Mermaid 1 ·"), "{screen}");
    assert!(!screen.contains("A → B: Read") && !screen.contains("-->|"));
    assert!(screen.contains("B open in browser"));
    keys(&mut app, &[KeyCode::Down, KeyCode::Char('D')]);
    let listed = draw_sized(&mut app, 120, 40).join("\n");
    assert!(listed.contains("A → B: Read") && listed.contains("│ API ├"), "{listed}");
    keys(&mut app, &[KeyCode::Esc, KeyCode::Up]);
    assert!(!draw_sized(&mut app, 120, 25).join("\n").contains("A → B: Read"));

    keys(
        &mut app,
        &[KeyCode::Down, KeyCode::Char('D'), KeyCode::Char('c'), KeyCode::Char('N'), KeyCode::Enter],
    );
    keys(
        &mut app,
        &[KeyCode::Char('D'), KeyCode::Down, KeyCode::Char('c'), KeyCode::Char('E'), KeyCode::Enter],
    );
    let feedback = app.feedback();
    assert!(feedback.contains("## Annotation 1 (line 5)\nMermaid block 1 · node A (“API”) · source line 5"));
    assert!(
        feedback.contains("## Annotation 2 (line 5)\nMermaid block 1 · edge A → B (“Read”) · source line 5")
    );
    app.handle_event(&key(KeyCode::Char('M'), KeyModifiers::SHIFT)).expect("toggle source");
    let raw = draw_sized(&mut app, 120, 25).join("\n");
    assert!(raw.contains("A[API] -->|Read| B[Store]"));
    assert_eq!(feedback, app.feedback());
}

#[test]
fn clicking_drawn_nodes_links_and_messages_comments_on_those_targets() {
    let markdown = "```mermaid\nflowchart LR\n  A[API] -->|Read| B[Store]\n  B --> C[Cache]\n```\n\n\
        ```mermaid\nsequenceDiagram\n  participant API as Public API\n  API->>DB: fetch\n```\n";
    let source = DocumentSource::new(markdown.to_owned(), "reply.md", true, Provenance::Stdin);
    let mut app = App::open(source, 120, Box::new(Discard)).expect("review");
    let comment = |app: &mut App, needle: &str, text: char| {
        draw_sized(app, 120, 30);
        let (x, y) = screen_position(app, needle);
        click(app, MouseEventKind::Down(MouseButton::Left), x, y);
        click(app, MouseEventKind::Up(MouseButton::Left), x, y);
        keys(app, &[KeyCode::Char('c'), KeyCode::Char(text), KeyCode::Enter]);
    };
    comment(&mut app, "Store", 'S');
    comment(&mut app, "Read", 'R');
    comment(&mut app, "fetch", 'F');
    comment(&mut app, "Public API", 'P');
    let feedback = app.feedback();
    for expected in [
        "Mermaid block 1 · node B (“Store”) · source line 3",
        "Mermaid block 1 · edge A → B (“Read”) · source line 3",
        "Mermaid block 2 · edge API → DB (“fetch”) · source line 10",
        "Mermaid block 2 · node API (“Public API”) · source line 9",
    ] {
        assert!(feedback.contains(expected), "{expected}\n{feedback}");
    }
    assert!(!feedback.contains("node C") && !feedback.contains("node A "), "{feedback}");

    keys(&mut app, &[KeyCode::Esc]);
    let mut terminal = Terminal::new(TestBackend::new(120, 30)).expect("terminal");
    terminal.draw(|frame| app.draw(frame)).expect("draw");
    for (needle, marked) in [("Store", true), ("Cache", false)] {
        let at = screen_position(&app, needle);
        let cell = terminal.backend().buffer().cell(at).expect("node");
        assert_eq!(cell.bg == crate::theme::palette().comment_bg, marked, "{needle}");
    }
}

#[test]
fn target_list_reaches_every_line_of_state_and_class_diagrams() {
    let markdown = "```mermaid\nstateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: go\n  note right of Idle: waiting\n```\n\n\
        ```mermaid\nclassDiagram\n  class Animal {\n    +String name\n  }\n```\n";
    let source = DocumentSource::new(markdown.to_owned(), "diagrams.md", true, Provenance::Stdin);
    let mut app = App::open(source, 120, Box::new(Discard)).expect("review");
    draw_sized(&mut app, 120, 40);
    keys(&mut app, &[KeyCode::Char('D')]);
    let listed = draw_sized(&mut app, 120, 60).join("\n");
    assert!(listed.contains("[*] → Idle") && listed.contains("note right of Idle: waiting"), "{listed}");
    let down = [KeyCode::Down; 4];
    keys(&mut app, &down);
    let status = app.status.clone().expect("status");
    assert!(status.starts_with("Mermaid target 6 · source line 5 · "), "{status}");
    keys(&mut app, &[KeyCode::Char('c'), KeyCode::Char('W'), KeyCode::Enter, KeyCode::Esc, KeyCode::Down]);
    keys(
        &mut app,
        &[KeyCode::Char('D'), KeyCode::Down, KeyCode::Char('c'), KeyCode::Char('C'), KeyCode::Enter],
    );
    let feedback = app.feedback();
    assert!(
        feedback
            .contains("Mermaid block 1 · source line 5\nComment on: \"note right of Idle: waiting\"\n> W"),
        "{feedback}"
    );
    assert!(
        feedback.contains("Mermaid block 2 · source line 10\nComment on: \"class Animal {\"\n> C"),
        "{feedback}"
    );
}

#[test]
fn the_target_list_starts_on_the_first_structured_target_and_keeps_source_nesting() {
    let markdown = "```mermaid\nflowchart LR\n  A[API] --> B\n```\n\n\
        ```mermaid\nclassDiagram\n  class Animal {\n    +String name\n  }\n```\n";
    let source = DocumentSource::new(markdown.to_owned(), "diagrams.md", true, Provenance::Stdin);
    let mut app = App::open(source, 120, Box::new(Discard)).expect("review");
    draw_sized(&mut app, 120, 40);
    keys(&mut app, &[KeyCode::Char('D')]);
    let status = app.status.clone().expect("status");
    assert!(status.starts_with("Mermaid target 2 · node A "), "{status}");
    keys(&mut app, &[KeyCode::Up]);
    let status = app.status.clone().expect("status");
    assert!(status.starts_with("Mermaid target 1 · source line 2 · "), "{status}");
    keys(&mut app, &[KeyCode::Esc, KeyCode::Down, KeyCode::Char('D')]);
    let status = app.status.clone().expect("status");
    assert!(status.starts_with("Mermaid target 1 · source line 7 · "), "{status}");
    let screen = draw_sized(&mut app, 120, 40);
    let column = |needle: &str| screen.iter().find_map(|row| row.find(needle)).expect(needle);
    assert!(column("+String name") > column("class Animal {"), "{screen:#?}");
}

#[test]
fn clicking_unlabelled_links_and_notes_comments_on_those_targets() {
    let markdown = "```mermaid\nflowchart LR\n  A[API] --> B[Store]\n```\n\n\
        ```mermaid\nsequenceDiagram\n  participant API\n  API->>DB: fetch\n  Note over API,DB: ping\n```\n";
    let source = DocumentSource::new(markdown.to_owned(), "reply.md", true, Provenance::Stdin);
    let mut app = App::open(source, 120, Box::new(Discard)).expect("review");
    let comment = |app: &mut App, needle: &str, text: char| {
        draw_sized(app, 120, 30);
        let (x, y) = screen_position(app, needle);
        click(app, MouseEventKind::Down(MouseButton::Left), x, y);
        click(app, MouseEventKind::Up(MouseButton::Left), x, y);
        keys(app, &[KeyCode::Char('c'), KeyCode::Char(text), KeyCode::Enter]);
    };
    comment(&mut app, "▶", 'L');
    comment(&mut app, "ping", 'N');
    let feedback = app.feedback();
    assert!(
        feedback.contains("Mermaid block 1 · edge A → B · source line 3\nComment on: \"--> B[Store]\"\n> L"),
        "{feedback}"
    );
    assert!(
        feedback.contains("Mermaid block 2 · source line 10\nComment on: \"Note over API,DB: ping\"\n> N"),
        "{feedback}"
    );
    assert!(!feedback.contains("node "), "{feedback}");

    keys(&mut app, &[KeyCode::Esc]);
    let mut terminal = Terminal::new(TestBackend::new(120, 30)).expect("terminal");
    terminal.draw(|frame| app.draw(frame)).expect("draw");
    for (needle, marked) in [("ping", true), ("fetch", false), ("Store", false)] {
        let at = screen_position(&app, needle);
        let cell = terminal.backend().buffer().cell(at).expect("drawn");
        assert_eq!(cell.bg == crate::theme::palette().comment_bg, marked, "{needle}");
    }
}

const TOOLBAR_DIAGRAMS: &str = "# Reply\n\nIntro paragraph\n\n```mermaid\nflowchart LR\n  A[API] --> B[Store]\n```\n\n\
    ```mermaid\nclassDiagram\n  class Animal {\n    +String name\n  }\n```\n";

fn toolbar_diagram_app() -> App {
    let source = DocumentSource::new(TOOLBAR_DIAGRAMS.to_owned(), "reply.md", true, Provenance::Stdin);
    App::open(source, 120, Box::new(Discard)).expect("review")
}

/// Click a drawn element and redraw, so the toolbar it raised has its hit boxes.
fn click_drawn(app: &mut App, needle: &str) -> Vec<String> {
    draw_sized(app, 120, 40);
    let (x, y) = screen_position(app, needle);
    click(app, MouseEventKind::Down(MouseButton::Left), x, y);
    click(app, MouseEventKind::Up(MouseButton::Left), x, y);
    draw_sized(app, 120, 40)
}

fn click_toolbar_button(app: &mut App, button: usize) {
    let item = app.geometry.toolbar.expect("toolbar is up")[button];
    click(app, MouseEventKind::Down(MouseButton::Left), item.x, item.y);
}

fn pending_identity(app: &App) -> Option<String> {
    app.pending.as_ref()?.diagram.as_ref().map(crate::mermaid::Target::identity)
}

#[test]
fn clicking_a_drawn_node_raises_the_toolbar_above_its_top_row() {
    let mut app = toolbar_diagram_app();
    let rows = click_drawn(&mut app, "Store");
    assert_eq!(pending_identity(&app).as_deref(), Some("node B"));
    assert!(rows.iter().any(|row| row.contains("👍") && row.contains("💬")), "{rows:#?}");
    let (_, y) = screen_position(&app, "Store");
    let at = app.pending.as_ref().expect("pending").at;
    // The label sits one row below the box's top border, where the toolbar's anchor is.
    assert_eq!(at.0 + 1, usize::from(y - app.geometry.doc.y) + app.scroll);
    let toolbar = app.geometry.toolbar.expect("toolbar")[0];
    assert_eq!(toolbar.y + 1, app.geometry.doc.y + (at.0 - app.scroll) as u16);
    let status = app.status.clone().expect("status");
    assert!(status.starts_with("Mermaid target 4 · node B · "), "{status}");
}

#[test]
fn the_toolbar_buttons_and_keys_save_notes_anchored_to_the_clicked_target() {
    let mut app = toolbar_diagram_app();
    click_drawn(&mut app, "Store");
    click_toolbar_button(&mut app, 1);
    keys(&mut app, &[KeyCode::Char('C'), KeyCode::Enter]);
    assert!(app.pending.is_none());
    assert!(app.feedback().contains(
        "Mermaid block 1 · node B (“Store”) · source line 7\nIncoming: A\nComment on: \"B[Store]\"\n> C"
    ));

    click_drawn(&mut app, "API");
    click_toolbar_button(&mut app, 0);
    click_drawn(&mut app, "▶");
    keys(&mut app, &[KeyCode::Char('w')]);
    click_drawn(&mut app, "Store");
    keys(&mut app, &[KeyCode::Char('d')]);
    let feedback = app.feedback();
    for expected in [
        "Mermaid block 1 · node A (“API”) · source line 7\nOutgoing: B\nLooks good: \"A[API]\"",
        "Mermaid block 1 · edge A → B · source line 7\nComment on: \"--> B[Store]\"\n> what?",
        "Mermaid block 1 · node B (“Store”) · source line 7\nIncoming: A\nRemove this:\n```\nB[Store]\n```",
    ] {
        assert!(feedback.contains(expected), "{expected}\n{feedback}");
    }
    let mut terminal = Terminal::new(TestBackend::new(120, 40)).expect("terminal");
    terminal.draw(|frame| app.draw(frame)).expect("draw");
    let at = screen_position(&app, "API");
    let cell = terminal.backend().buffer().cell(at).expect("node");
    assert_eq!(cell.bg, crate::theme::palette().approve_bg, "the approved node is lit");
}

#[test]
fn arrow_keys_move_the_toolbar_with_the_target_and_escape_clears_both() {
    let mut app = toolbar_diagram_app();
    click_drawn(&mut app, "API");
    assert_eq!(pending_identity(&app).as_deref(), Some("node A"));
    keys(&mut app, &[KeyCode::Down]);
    assert_eq!(pending_identity(&app).as_deref(), Some("edge A → B"));
    assert_eq!(app.diagram_target, Some(2));
    let rows = draw_sized(&mut app, 120, 40);
    assert!(rows.iter().any(|row| row.contains("👍")), "the toolbar follows: {rows:#?}");
    keys(&mut app, &[KeyCode::Up, KeyCode::Up]);
    assert_eq!(pending_identity(&app).as_deref(), Some("source"));
    keys(&mut app, &[KeyCode::Esc]);
    assert!(app.pending.is_none() && app.diagram_target.is_none());
    let rows = draw_sized(&mut app, 120, 40);
    assert!(!rows.iter().any(|row| row.contains("👍")), "{rows:#?}");
}

#[test]
fn moving_the_target_list_by_keyboard_shows_no_toolbar_but_its_keys_act() {
    let mut app = toolbar_diagram_app();
    keys(&mut app, &[KeyCode::Down, KeyCode::Down, KeyCode::Char('D')]);
    for step in [None, Some(KeyCode::Down), Some(KeyCode::Up), Some(KeyCode::Down)] {
        if let Some(code) = step {
            keys(&mut app, &[code]);
        }
        let rows = draw_sized(&mut app, 120, 40);
        assert!(app.pending.is_none());
        assert!(!rows.iter().any(|row| row.contains("👍")), "{rows:#?}");
    }
    assert_eq!(app.diagram_target, Some(2));
    keys(&mut app, &[KeyCode::Up, KeyCode::Char('a')]);
    assert!(app.open.store.placed().iter().all(|p| p.kind() == Kind::LooksGood));
    let feedback = app.feedback();
    assert!(
        feedback.contains(
            "Mermaid block 1 · node A (“API”) · source line 7\nOutgoing: B\nLooks good: \"A[API]\""
        ),
        "{feedback}"
    );
    // Copy keeps the list free of a toolbar too.
    keys(&mut app, &[KeyCode::Char('D'), KeyCode::Char('y')]);
    assert!(app.pending.is_none());
}

#[test]
fn clicking_a_source_row_in_the_target_list_raises_the_toolbar_there() {
    let mut app = toolbar_diagram_app();
    keys(&mut app, &[KeyCode::Down, KeyCode::Down, KeyCode::Down, KeyCode::Char('D')]);
    draw_sized(&mut app, 120, 50);
    let (x, y) = screen_position(&app, "+String name");
    click(&mut app, MouseEventKind::Down(MouseButton::Left), x, y);
    click(&mut app, MouseEventKind::Up(MouseButton::Left), x, y);
    let rows = draw_sized(&mut app, 120, 50);
    assert_eq!(pending_identity(&app).as_deref(), Some("source"));
    assert_eq!(app.pending.as_ref().expect("pending").at.0, usize::from(y - app.geometry.doc.y) + app.scroll);
    assert!(rows.iter().any(|row| row.contains("👍")), "{rows:#?}");
    click_toolbar_button(&mut app, 1);
    keys(&mut app, &[KeyCode::Char('S'), KeyCode::Enter]);
    let feedback = app.feedback();
    assert!(
        feedback.contains("Mermaid block 2 · source line 13\nComment on: \"+String name\"\n> S"),
        "{feedback}"
    );
}

#[test]
fn mermaid_subgraph_and_individual_fanout_edges_export_their_identity() {
    let markdown = "```mermaid\nflowchart LR\nsubgraph backend [Backend]\n  A[API] & B -->|Read| C & D\nend\nBroken -->\n```\n";
    let source = DocumentSource::new(markdown.to_owned(), "flow.md", true, Provenance::Stdin);
    let mut app = App::open(source, 120, Box::new(Discard)).expect("review");
    draw_sized(&mut app, 120, 25);
    keys(&mut app, &[KeyCode::Char('D'), KeyCode::Char('c'), KeyCode::Char('G'), KeyCode::Enter]);
    keys(
        &mut app,
        &[KeyCode::Char('D'), KeyCode::Down, KeyCode::Char('c'), KeyCode::Char('N'), KeyCode::Enter],
    );
    keys(
        &mut app,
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
    let feedback = app.feedback();
    assert!(feedback.contains("Mermaid block 1 · subgraph backend (“Backend”) · source line 3\nComment on: \"subgraph backend [Backend]\"\n> G"));
    assert!(feedback.contains("Mermaid block 1 · node A (“API”) · source line 4\nSubgraph: backend\nOutgoing: C (“Read”), D (“Read”)\n"));
    assert!(feedback.contains("Mermaid block 1 · edge A → D (“Read”) · source line 4\nSubgraph: backend\nComment on: \"A[API] & B -->|Read| C & D\"\n> E"));
    assert!(!feedback.contains("Mermaid block 1 · edge A → C"));

    let mut terminal = Terminal::new(TestBackend::new(120, 25)).expect("terminal");
    terminal.draw(|frame| app.draw(frame)).expect("draw");
    for (edge, marked) in [("A → C:", false), ("A → D:", true)] {
        let at = screen_position(&app, edge);
        let cell = terminal.backend().buffer().cell(at).expect("edge");
        assert_eq!(cell.bg == crate::theme::palette().comment_bg, marked, "{edge}");
    }

    keys(&mut app, &[KeyCode::Char('M')]);
    draw_sized(&mut app, 120, 25);
    let (x, y) = screen_position(&app, "Broken -->");
    click(&mut app, MouseEventKind::Down(MouseButton::Left), x, y);
    click(&mut app, MouseEventKind::Drag(MouseButton::Left), x + 9, y);
    click(&mut app, MouseEventKind::Up(MouseButton::Left), x + 9, y);
    keys(&mut app, &[KeyCode::Char('c'), KeyCode::Char('S'), KeyCode::Enter]);
    assert!(app.feedback().contains("## Annotation 4 (line 6)\nComment on: \"Broken -->\"\n> S"));
}

/// Annotate the newest reply, then open the middle one from the picker.
fn note_newest_then_open_middle(app: &mut App) {
    keys(app, &[KeyCode::Esc]);
    app.add_block_annotation(0, Kind::Comment, "on the newest".to_owned()).expect("annotate");
    keys(app, &[KeyCode::Char('p'), KeyCode::Char('j'), KeyCode::Enter]);
    assert_eq!(app.open.doc.source, "# Second\n\nmiddle message\n");
}

#[test]
fn notes_on_every_reply_are_sent_together_each_under_its_own_reply() {
    let (mut app, delivery) = recorded_message_app();
    note_newest_then_open_middle(&mut app);
    app.add_block_annotation(1, Kind::Comment, "on the middle".to_owned()).expect("annotate");
    assert_eq!(app.send_count(), 2, "both replies' notes are waiting");

    keys(&mut app, &[KeyCode::Char('E')]);
    let calls = delivery.calls.borrow();
    assert_eq!(calls.len(), 1);
    assert_eq!(
        calls[0],
        "# Annotations on claude · message 1 of 3 (\"Third\")\n\n\
         ## Annotation 1 (line 1)\nComment on: \"# Third\"\n> on the newest\n\n\
         \n# Annotations on claude · message 2 of 3 (\"Second\")\n\n\
         ## Annotation 1 (line 3)\nComment on: \"middle message\"\n> on the middle\n\n"
    );
    assert_eq!(app.send_state, SendState::Sent);
    assert!(!app.has_unsent(), "every reply's notes were delivered");
    let status = app.status.clone().expect("status");
    assert!(status.starts_with("sent 2 annotation(s) across 2 replies"), "{status}");

    let index = app.data_dir.join("feedback").join(&app.project).join("index.jsonl");
    let text = std::fs::read_to_string(&index).expect("archived");
    let record: serde_json::Value = serde_json::from_str(text.trim()).expect("one json record");
    assert_eq!(record["surface"], "annotate-last");
    assert_eq!(record["feedback"], calls[0].as_str());
    assert_eq!(record["annotations"].as_array().expect("annotations").len(), 2);
    drop(calls);

    keys(&mut app, &[KeyCode::Char('p'), KeyCode::Char('k'), KeyCode::Enter]);
    assert!(app.open.store.all_delivered(), "the newest reply's note was marked sent too");
    keys(&mut app, &[KeyCode::Char('S')]);
    assert!(app.quit, "nothing left to send, so S closes");
    assert_eq!(delivery.calls.borrow().len(), 1, "and does not send again");
}

#[test]
fn quitting_with_notes_only_on_a_reply_that_is_not_open_asks_first() {
    let (mut app, delivery) = recorded_message_app();
    note_newest_then_open_middle(&mut app);
    assert!(app.has_unsent(), "the newest reply's note is unsent");
    keys(&mut app, &[KeyCode::Char('q')]);
    assert_eq!(app.mode, Mode::ConfirmQuit);
    assert!(!app.quit);
    keys(&mut app, &[KeyCode::Char('y')]);
    assert!(app.quit);
    let calls = delivery.calls.borrow();
    assert_eq!(calls.len(), 1, "y sends the note on the reply that is not open");
    assert!(calls[0].contains("on the newest"), "{}", calls[0]);
}

/// One reply with notes sends exactly what a review that never used the picker sends,
/// whichever reply happens to be open.
#[test]
fn a_single_annotated_reply_sends_the_same_body_as_before() {
    let expected = "# Annotations on claude · last message\n\n\
                    ## Annotation 1 (line 1)\nComment on: \"# Third\"\n> on the newest\n\n";
    let (mut app, delivery) = recorded_message_app();
    keys(&mut app, &[KeyCode::Esc]);
    app.add_block_annotation(0, Kind::Comment, "on the newest".to_owned()).expect("annotate");
    keys(&mut app, &[KeyCode::Char('E')]);
    assert_eq!(delivery.calls.borrow().as_slice(), [expected]);

    let (mut app, delivery) = recorded_message_app();
    note_newest_then_open_middle(&mut app);
    keys(&mut app, &[KeyCode::Char('E')]);
    assert_eq!(delivery.calls.borrow().as_slice(), [expected]);
    assert_eq!(app.status.as_deref(), Some("sent 1 annotation(s) → test agent"));
}

#[test]
fn a_reply_already_sent_is_not_sent_again_from_another_reply() {
    let (mut app, delivery) = recorded_message_app();
    keys(&mut app, &[KeyCode::Esc]);
    app.add_block_annotation(0, Kind::Comment, "on the newest".to_owned()).expect("annotate");
    keys(&mut app, &[KeyCode::Char('E')]);
    keys(&mut app, &[KeyCode::Char('p'), KeyCode::Char('j'), KeyCode::Enter]);
    app.add_block_annotation(1, Kind::Comment, "on the middle".to_owned()).expect("annotate");
    keys(&mut app, &[KeyCode::Char('E')]);
    let calls = delivery.calls.borrow();
    assert_eq!(calls.len(), 2);
    assert!(calls[1].contains("on the middle"), "{}", calls[1]);
    assert!(!calls[1].contains("on the newest"), "the newest reply was sent already: {}", calls[1]);
}

/// `[keys]` drives the app and its hints: the rebound key moves, the key it replaced does not.
#[test]
fn rebound_movement_keys_move_and_the_footer_names_them() {
    let mut app = app(Box::new(Discard));
    app.keys =
        toml::from_str("left = [\"j\"]\ndown = [\"k\"]\nup = [\"l\"]\nright = [\";\"]\n").expect("keys");
    keys(&mut app, &[KeyCode::Char('j')]);
    assert_eq!(app.selected, 0, "j is left now, and a column move starts the cursor");
    keys(&mut app, &[KeyCode::Esc, KeyCode::Char('k')]);
    assert_eq!(app.selected, 1);
    app.roam = true;
    let footer = draw(&mut app).pop().expect("footer");
    assert!(footer.contains("jkl; move"), "{footer:?}");
}

/// An unbound action leaves no bare label behind in the footer.
#[test]
fn an_unbound_action_drops_out_of_the_footer() {
    let mut app = app(Box::new(Discard));
    app.keys = toml::from_str("quit = []\n").expect("keys");
    let footer = draw(&mut app).pop().expect("footer");
    assert!(footer.contains("S send+quit "), "{footer:?}");
    assert!(!footer.contains("quit · ") && !footer.contains(" · quit"), "{footer:?}");
}

/// A ctrl binding whose letter is also a plain binding earlier in the context still runs.
#[test]
fn a_ctrl_binding_beats_the_plain_key_it_shares_a_letter_with() {
    let mut app = app(Box::new(Discard));
    // `up` comes before `bottom` in the document, and its plain `k` matches ctrl+k too.
    app.keys = toml::from_str("bottom = [\"ctrl+k\"]\n").expect("keys");
    app.handle_event(&Event::Key(KeyEvent::new(KeyCode::Char('k'), KeyModifiers::CONTROL))).expect("key");
    assert_eq!(app.selected, 1, "ctrl+k goes to the last block instead of up");
}

/// Without a file tree `quick-open` has nothing to search, so ctrl+p keeps meaning `p`.
#[test]
fn ctrl_p_in_a_reply_review_still_picks_another_reply() {
    let mut app = message_app(None, Box::new(Discard));
    app.handle_event(&Event::Key(KeyEvent::from(KeyCode::Esc))).expect("esc");
    app.handle_event(&Event::Key(KeyEvent::new(KeyCode::Char('p'), KeyModifiers::CONTROL))).expect("ctrl+p");
    assert_eq!(app.mode, Mode::Pick);
}
