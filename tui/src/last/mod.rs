//! `plannotator-tui last`: annotate an agent's most recent message (docs/spec-last-message.md).
//!
//! The modules here isolate home-directory, process-table, and transcript access from the
//! ordinary app over a transient document that is never written to disk.

#![allow(clippy::print_stdout, clippy::print_stderr, reason = "`--print` is a stdout contract")]

mod exact;
mod fallback;
mod locate;
mod readers;
mod roots;

#[cfg(unix)]
pub(crate) use self::{fallback::Discovery, locate::Located, roots::Roots};

use std::io::Read as _;
use std::path::PathBuf;

use anyhow::{Context, Result};
use plannotator_tui_hosts::Message;
use plannotator_tui_schema::{DocumentSource, Provenance};

#[cfg(not(unix))]
use self::fallback::Discovery;
use crate::app::App;
use crate::cli;

/// What `last` was asked to open. Every field optional; detection fills the gaps.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct LastOptions {
    /// `claude` | `codex`; else detected from the environment.
    pub(crate) host: Option<String>,
    /// The agent process to start the transcript search from.
    pub(crate) pid: Option<u32>,
    /// An explicit transcript; skips detection. Its format is sniffed when no host is named.
    pub(crate) session: Option<PathBuf>,
    /// An exact host-specific session id; takes precedence over pid and cwd discovery.
    pub(crate) session_id: Option<String>,
    /// Read the document from stdin instead of a transcript.
    pub(crate) stdin: bool,
    /// Print the newest message and exit instead of opening the UI.
    pub(crate) print: bool,
    /// How many recent messages the picker offers.
    pub(crate) pick: usize,
    /// Open the newest message straight away; the picker waits behind `p`.
    pub(crate) newest: bool,
}

#[cfg(unix)]
pub(crate) fn locate_hc(
    options: &LastOptions,
    host: plannotator_tui_hosts::Host,
    cwd: &std::path::Path,
    roots: &Roots,
) -> Result<Located> {
    use plannotator_tui_hosts::{Host, Role};

    let skip_turns = matches!(host, Host::OpenCode | Host::ClaudeCode | Host::Pi);
    let mut request = options.clone();
    let mut located = locate::locate_in(&request, host, request.session.clone(), cwd, roots)?;
    if !skip_turns {
        located.messages.retain(|message| message.role == Role::Assistant);
        return Ok(located);
    }
    // Read past the pick boundary when it cuts a turn. Pin the file/session already chosen.
    let discovery = located.discovery;
    request.session = Some(located.transcript.clone());
    request.session_id.clone_from(&located.session_id);
    loop {
        let capped =
            located.messages.iter().filter(|message| message.role == Role::Assistant).count() >= request.pick;
        let mut replies = review_turn_replies(located.messages, capped);
        if !capped || replies.len() >= options.pick {
            anyhow::ensure!(!replies.is_empty(), "transcript has no replies outside /annotate turns");
            replies.truncate(options.pick);
            located.messages = replies;
            located.discovery = discovery;
            return Ok(located);
        }
        request.pick =
            request.pick.checked_mul(2).context("too many messages to determine prompt boundaries")?;
        located = locate::locate_in(&request, host, request.session.clone(), cwd, roots)?;
    }
}

#[cfg(unix)]
fn review_turn_replies(messages: Vec<Message>, capped: bool) -> Vec<Message> {
    use plannotator_tui_hosts::{Role, is_annotate_prompt};

    let mut replies = Vec::new();
    let mut turn = Vec::new();
    for message in messages {
        match message.role {
            Role::Assistant => turn.push(message),
            Role::Human if is_annotate_prompt(&message.text) => turn.clear(),
            Role::Human => replies.append(&mut turn),
        }
    }
    if !capped {
        replies.append(&mut turn);
    }
    replies
}

pub(crate) fn run(options: &LastOptions) -> Result<()> {
    if options.stdin {
        let mut text = String::new();
        std::io::stdin().read_to_string(&mut text).context("reading stdin")?;
        if options.print {
            print!("{text}");
            return Ok(());
        }
        let source = DocumentSource::new(text, "stdin · message", true, Provenance::Stdin);
        return cli::run_ui(|width| App::open(source, width, cli::delivery(true)));
    }
    let located = match locate::locate(options) {
        Ok(located) => located,
        // The delivery contract: a script or hook must never be aborted by us.
        Err(err) if options.print => {
            eprintln!("plannotator-tui last: {err:#}");
            return Ok(());
        }
        // Inside Herdr we can still show what the agent printed, whatever it is.
        Err(err) => {
            let Some(screen) = locate::screen_fallback(&crate::herdr::context::HerdrEnv::from_env()) else {
                return Err(err);
            };
            let note = format!("{err:#} — showing the pane's recent output instead");
            return cli::run_ui(|width| {
                let mut app = App::open(screen, width, cli::delivery(true))?;
                app.set_status(note.clone());
                Ok(app)
            });
        }
    };
    if options.print {
        if let Some(newest) = located.messages.first() {
            println!("{}", newest.text);
        }
        return Ok(());
    }
    let label = located.host.label();
    let transcript = located.transcript.display().to_string();
    let session_id = located.session_id;
    let messages = located.messages;
    let note = discovery_note(located.discovery, crate::herdr::context::HerdrEnv::from_env().in_herdr);
    let newest = options.newest;
    cli::run_ui(|width| {
        let mut app = App::open_message(
            label,
            &transcript,
            session_id.as_deref(),
            messages,
            width,
            cli::delivery(true),
            newest,
        )?;
        if let Some(note) = note {
            app.set_status(note);
        }
        Ok(app)
    })
}

/// What to say about a transcript nobody identified exactly, and `None` when one did.
///
/// Inside Herdr the missing session id is the fact worth reporting: Herdr reports one only
/// for sessions that started after its integration was installed, so a session older than
/// the integration lands here even though the integration is present.
fn discovery_note(discovery: Discovery, in_herdr: bool) -> Option<String> {
    let shown = match discovery {
        Discovery::Exact => return None,
        Discovery::Folder => "showing the newest transcript for this folder",
        Discovery::Session => "showing the newest session",
    };
    Some(if in_herdr { format!("no session id from Herdr, {shown}") } else { shown.to_owned() })
}

/// A message as a document: transient, provenance names the host, the host-assigned
/// session id when one is known (never the transcript path; the app keeps that
/// separately), and the message.
pub(crate) fn message_source(host: &str, session_id: Option<&str>, message: &Message) -> DocumentSource {
    DocumentSource::new(
        message.text.clone(),
        format!("{host} · last message"),
        true,
        Provenance::AgentMessage {
            host: host.to_owned(),
            session: session_id.map(str::to_owned),
            message_id: Some(message.id.clone()),
        },
    )
}

#[cfg(test)]
#[allow(clippy::expect_used, reason = "tests assert by panicking")]
mod tests {
    use super::*;

    #[test]
    fn an_exactly_identified_transcript_is_never_annotated() {
        assert_eq!(discovery_note(Discovery::Exact, true), None);
        assert_eq!(discovery_note(Discovery::Exact, false), None);
    }

    #[test]
    fn inside_herdr_a_guessed_transcript_names_the_missing_session_id() {
        let note = discovery_note(Discovery::Folder, true).expect("a guess is reported");
        assert_eq!(note, "no session id from Herdr, showing the newest transcript for this folder");
        let note = discovery_note(Discovery::Session, true).expect("a guess is reported");
        assert_eq!(note, "no session id from Herdr, showing the newest session");
    }

    #[test]
    fn outside_herdr_a_guessed_transcript_says_what_was_shown_without_naming_herdr() {
        let note = discovery_note(Discovery::Folder, false).expect("a guess is reported");
        assert_eq!(note, "showing the newest transcript for this folder");
        assert!(!note.contains("Herdr"));
        assert_eq!(discovery_note(Discovery::Session, false).as_deref(), Some("showing the newest session"));
    }

    #[cfg(unix)]
    #[test]
    fn turns_with_annotate_prompts_and_unclassified_trailing_replies_are_excluded() {
        use plannotator_tui_hosts::Role;

        let m = |role, text: &str| Message { id: text.to_owned(), role, text: text.to_owned(), at: None };
        let messages = vec![
            m(Role::Assistant, "Open complete"),
            m(Role::Assistant, "Opening"),
            m(Role::Human, "/annotate file.md"),
            m(Role::Assistant, "Reviewable"),
            m(Role::Human, "Please explain /annotate"),
            m(Role::Assistant, "Unknown prompt below pick boundary"),
        ];
        let replies = review_turn_replies(messages, true);
        assert_eq!(replies.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["Reviewable"]);
    }
}
