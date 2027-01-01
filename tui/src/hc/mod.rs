//! Herdr.app (`hc`) route. Capture one agent and freeze its reply before opening a reviewer.

mod command;
mod delivery;
mod launch;
mod process;
mod session;

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail, ensure};
use plannotator_tui_hosts::{Host, Message, Role};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::last::{Discovery, LastOptions, Located, Roots};

const TERMINAL_ENV: &str = "HC_TERMINAL_ID";
const USAGE: &str = "usage: annotate-tui hc last [--terminal <t>] [--newest] [--print]";

#[derive(Debug, Serialize, Deserialize)]
struct Target {
    bin: PathBuf,
    address: String,
    created_ms: u64,
    terminal_pid: u32,
    foreground_pid: u32,
    agent_pid: u32,
    host: String,
    cwd: PathBuf,
    roots: Roots,
}

#[derive(Debug, Serialize, Deserialize)]
struct Review {
    target: Target,
    transcript: PathBuf,
    session_id: Option<String>,
    replies: Vec<Reply>,
    guessed: bool,
    newest: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct Reply {
    id: String,
    text: String,
    at: Option<String>,
}

pub(crate) fn run(args: &[String]) -> Result<()> {
    match args {
        [subcommand, path] if subcommand == "pane" => launch::pane(Path::new(path)),
        [subcommand, rest @ ..] if subcommand == "last" => last(rest),
        _ => bail!("{USAGE}"),
    }
}

#[allow(clippy::print_stdout, reason = "CLI output")]
fn last(args: &[String]) -> Result<()> {
    let mut terminal = None;
    let mut newest = false;
    let mut print = false;
    let mut args = args.iter().map(String::as_str);
    while let Some(arg) = args.next() {
        match arg {
            "--terminal" => terminal = Some(args.next().context("--terminal needs an address")?.to_owned()),
            "--newest" => newest = true,
            "--print" => print = true,
            _ => bail!("unknown argument {arg}\n{USAGE}"),
        }
    }
    let address = terminal
        .or_else(|| std::env::var(TERMINAL_ENV).ok())
        .context("no calling hc terminal; use --terminal <t>")?;
    ensure!(local_address(&address), "expected a local hc terminal address, got {address:?}");
    let review = capture(command::hc_bin()?, address, newest)?;
    if print {
        println!("{}", review.print()?);
    } else {
        let address = launch::open(&review)?;
        println!("Opened Annotate in {address} for {} in {}", review.target.host, review.target.address);
    }
    Ok(())
}

fn local_address(address: &str) -> bool {
    address.strip_prefix('t').is_some_and(|suffix| {
        !suffix.is_empty() && suffix.bytes().all(|byte| byte.is_ascii_digit() || byte.is_ascii_lowercase())
    })
}

fn capture(bin: PathBuf, address: String, newest: bool) -> Result<Review> {
    let facts = terminal(&bin, &address)?;
    let terminal_pid = process::pid(&facts, "/pid")?;
    let foreground_pid = process::pid(&facts, "/foreground/pid")?;
    let snapshot = process::snapshot()?;
    let processes = process::rows(&snapshot);
    let (host, agent) = process::select(&processes, terminal_pid, foreground_pid)
        .with_context(|| format!("finding an agent in {address}"))?;
    let cwd = session::cwd(agent.pid)?
        .or_else(|| facts.pointer("/foreground/cwd").and_then(Value::as_str).map(PathBuf::from))
        .context("hc did not report the agent working directory")?;
    ensure!(cwd.is_absolute(), "hc agent working directory is not absolute");
    let roots = Roots::from_lookup(std::env::home_dir().unwrap_or_else(|| PathBuf::from("/")), |key| {
        capture_env(&address, key)
    });
    let mut target = Target {
        bin,
        address,
        created_ms: created_ms(&facts)?,
        terminal_pid,
        foreground_pid,
        agent_pid: agent.pid,
        host: host.label().to_owned(),
        cwd,
        roots,
    };
    let evidence =
        session::capture(&target, agent, &processes, host, &facts, |key| capture_env(&target.address, key))?;
    if let Some(home) = evidence.codex_home {
        target.roots.codex_home = home;
    }
    let captured_id = evidence.id.clone();
    let mut located = locate(&target, host, evidence.id, evidence.path)?;
    if host == Host::Pi {
        let (id, cwd) = session::pi_header(&located.transcript)?;
        ensure!(
            located.discovery == Discovery::Exact || cwd == target.cwd,
            "no Pi transcript for {}; refusing a guess outside that folder",
            target.cwd.display()
        );
        ensure!(located.session_id.as_ref().is_none_or(|selected| *selected == id), "Pi session ID mismatch");
        located.session_id = Some(id);
    }
    let replies =
        located.messages.into_iter().map(|Message { id, text, at, .. }| Reply { id, text, at }).collect();
    Ok(Review {
        target,
        transcript: located.transcript,
        session_id: located.session_id,
        replies,
        guessed: located.discovery != Discovery::Exact || captured_id.is_none(),
        newest,
    })
}

fn locate(
    target: &Target,
    host: Host,
    session_id: Option<String>,
    session: Option<PathBuf>,
) -> Result<Located> {
    if host == Host::Codex {
        ensure!(session_id.is_some(), "no open Codex rollout or thread ID for PID {}", target.agent_pid);
    }
    let options =
        LastOptions { pid: Some(target.agent_pid), session, session_id, pick: 25, ..LastOptions::default() };
    crate::last::locate_hc(&options, host, &target.cwd, &target.roots)
}

fn terminal(bin: &Path, address: &str) -> Result<Value> {
    let facts = command::json(bin, &["get", "--json", address])?;
    ensure!(
        facts.get("address").and_then(Value::as_str) == Some(address)
            && facts.get("state").and_then(Value::as_str) == Some("live"),
        "hc terminal {address} is no longer live"
    );
    Ok(facts)
}

fn created_ms(facts: &Value) -> Result<u64> {
    facts.get("created_ms").and_then(Value::as_u64).context("hc did not report when the terminal was created")
}

fn capture_env(address: &str, key: &str) -> Option<OsString> {
    (std::env::var(TERMINAL_ENV).as_deref() == Ok(address)).then(|| std::env::var_os(key)).flatten()
}

impl Review {
    fn print(&self) -> Result<Value> {
        let reply = self.replies.first().context("the captured session has no reply")?;
        Ok(serde_json::json!({
            "terminal": self.target.address,
            "agent": self.target.host,
            "pid": self.target.agent_pid,
            "foreground_pid": self.target.foreground_pid,
            "session": self.session_id,
            "discovery": if self.guessed { "guessed" } else { "exact" },
            "reply": reply,
        }))
    }

    fn open(self) -> Result<()> {
        let Self { target, transcript, session_id, replies, guessed, newest } = self;
        let host = target.host.clone();
        let agent = delivery::HcAgent::new(target, session_id.clone(), guessed);
        let replies = replies
            .into_iter()
            .map(|Reply { id, text, at }| Message { id, text, at, role: Role::Assistant })
            .collect();
        crate::cli::run_ui(|width| {
            let mut app = crate::app::App::open_message(
                &host,
                &transcript.display().to_string(),
                session_id.as_deref(),
                replies,
                width,
                Box::new(agent),
                newest,
            )?;
            if guessed {
                app.set_status(
                    "Session guessed from the agent's folder; sending to the agent is disabled.".into(),
                );
            }
            Ok(app)
        })
    }
}

#[cfg(test)]
mod tests;
