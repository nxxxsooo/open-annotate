//! Read the best session evidence for this process, never the calling agent's session.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::io::BufRead as _;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail, ensure};
use plannotator_tui_hosts::{Host, antigravity, claude, codex, validate_session_id};
use serde_json::Value;

use super::Target;
use super::process::Process;
use crate::last::Roots;

#[derive(Debug, Default)]
pub(super) struct Evidence {
    pub(super) id: Option<String>,
    pub(super) path: Option<PathBuf>,
}

pub(super) fn resolve(
    target: &Target,
    agent: &Process<'_>,
    processes: &[Process<'_>],
    host: Host,
    facts: &Value,
    roots: &Roots,
    env: &impl Fn(&str) -> Option<OsString>,
) -> Result<Evidence> {
    let env_id = |key| env(key).and_then(|id| id.into_string().ok()).filter(|value| !value.trim().is_empty());
    let evidence = match host {
        Host::Antigravity => {
            let presence = roots.antigravity_home.join("presence");
            let from_env = env_id(antigravity::CONVERSATION_ENV);
            let locks = if presence.is_dir() { open_files(agent.pid)? } else { Vec::new() };
            let mut ids: BTreeSet<_> = locks
                .iter()
                .filter_map(|path| {
                    (path.parent() == Some(presence.as_path()) && path.extension()? == "lock")
                        .then(|| path.file_stem()?.to_str().map(str::to_owned))
                        .flatten()
                })
                .collect();
            ensure!(ids.len() < 2, "multiple AGY presence locks for PID {}", agent.pid);
            let locked = ids.pop_first();
            ensure!(
                locked.as_ref().zip(from_env.as_ref()).is_none_or(|(lock, env)| lock == env),
                "AGY presence and ANTIGRAVITY_CONVERSATION_ID disagree"
            );
            Evidence { id: locked.or(from_env), path: None }
        }
        Host::OpenCode => Evidence {
            id: opencode_record(facts)
                .or_else(|| opencode_arg(agent.args).map(str::to_owned))
                .or_else(|| env_id("OPENCODE_SESSION_ID")),
            path: None,
        },
        Host::ClaudeCode => Evidence { id: claude_session(target, agent.pid, processes, roots)?, path: None },
        Host::Codex => {
            let paths = open_codex_rollouts(agent.pid)?;
            let threads: BTreeSet<_> = paths
                .iter()
                .filter_map(|path| plannotator_tui_hosts::session_id_of(Host::Codex, path))
                .collect();
            ensure!(threads.len() <= 1, "multiple open Codex threads for PID {}", agent.pid);
            let thread = threads.into_iter().next();
            let selected = env_id("CODEX_THREAD_ID");
            ensure!(
                thread.as_ref().zip(selected.as_ref()).is_none_or(|(open, env)| open == env),
                "Codex open rollout and CODEX_THREAD_ID disagree"
            );
            Evidence { id: thread.or(selected), path: paths.into_iter().max() }
        }
        Host::Pi => pi_session(&target.cwd, agent.args)?,
        _ => bail!("{} is not supported by hc", host.label()),
    };
    if let Some(id) = evidence.id.as_deref() {
        validate_session_id(id)?;
    }
    Ok(evidence)
}

pub(super) fn opencode_record(facts: &Value) -> Option<String> {
    let status = facts.get("status")?;
    if let Some(id) = status.get("session_id").and_then(Value::as_str).filter(|id| id.starts_with("ses_")) {
        return Some(id.to_owned());
    }
    let mut records = facts.get("records")?.as_object()?.iter().filter(|(id, record)| {
        id.starts_with("ses_")
            && record.get("app") == status.get("app")
            && record.get("state") == status.get("state")
            && record.get("title") == status.get("title")
    });
    let (id, _) = records.next()?;
    records.next().is_none().then(|| id.clone())
}

fn opencode_arg(command_line: &str) -> Option<&str> {
    let mut argv = command_line.split_whitespace().skip(1);
    while let Some(arg) = argv.next() {
        let id = match arg {
            "-s" | "--session" => argv.next()?,
            _ => match arg.strip_prefix("--session=") {
                Some(id) => id,
                None => continue,
            },
        };
        if id.starts_with("ses_") {
            return Some(id);
        }
    }
    None
}

fn claude_session(
    target: &Target,
    pid: u32,
    processes: &[Process<'_>],
    roots: &Roots,
) -> Result<Option<String>> {
    let directory = roots.claude_config.join("sessions");
    let mut current = pid;
    for _ in 0..=8 {
        let path = directory.join(format!("{current}.json"));
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                let meta = claude::parse_session_meta(&text)
                    .with_context(|| format!("invalid Claude session metadata in {}", path.display()))?;
                ensure!(meta.pid == current, "Claude session PID differs from {}", path.display());
                return Ok(Some(meta.session_id));
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err).with_context(|| format!("reading {}", path.display())),
        }
        if current == target.terminal_pid {
            break;
        }
        let Some(parent) = processes.iter().find(|process| process.pid == current) else { break };
        current = parent.ppid;
    }
    Ok(None)
}

fn open_codex_rollouts(pid: u32) -> Result<Vec<PathBuf>> {
    let paths = open_files(pid)?;
    Ok(paths
        .into_iter()
        .filter(|path| {
            plannotator_tui_hosts::session_id_of(Host::Codex, path).is_some()
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("rollout-"))
                && path.extension().is_some_and(|extension| extension == "jsonl")
                && path.is_file()
                && !codex::is_subagent(path)
        })
        .collect())
}

#[cfg(target_os = "linux")]
fn open_files(pid: u32) -> Result<Vec<PathBuf>> {
    let dir = PathBuf::from(format!("/proc/{pid}/fd"));
    let entries = std::fs::read_dir(&dir).with_context(|| format!("reading {}", dir.display()))?;
    Ok(entries.filter_map(|entry| std::fs::read_link(entry.ok()?.path()).ok()).collect())
}

#[cfg(not(target_os = "linux"))]
fn open_files(pid: u32) -> Result<Vec<PathBuf>> {
    names_from_lsof(&["-p", &pid.to_string()])
}

#[cfg(not(target_os = "linux"))]
fn names_from_lsof(args: &[&str]) -> Result<Vec<PathBuf>> {
    let mut fields = vec!["-Fn"];
    fields.extend(args);
    let output = super::command::output(Path::new("lsof"), &fields).context("running lsof")?;
    // lsof exits 1 with no selected files. Warnings such as an unreadable directory are errors.
    ensure!(
        output.status.success()
            || (output.status.code() == Some(1) && output.stdout.is_empty() && output.stderr.is_empty()),
        "lsof could not verify process files: {}",
        super::command::problem(&output)
    );
    Ok(String::from_utf8(output.stdout)?
        .lines()
        .filter_map(|line| line.strip_prefix('n'))
        .map(PathBuf::from)
        .collect())
}

#[cfg(target_os = "linux")]
pub(super) fn cwd(pid: u32) -> Result<Option<PathBuf>> {
    match std::fs::read_link(format!("/proc/{pid}/cwd")) {
        Ok(path) => Ok(Some(path)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err).context("reading process cwd"),
    }
}

#[cfg(not(target_os = "linux"))]
pub(super) fn cwd(pid: u32) -> Result<Option<PathBuf>> {
    Ok(names_from_lsof(&["-a", "-p", &pid.to_string(), "-d", "cwd"])?.into_iter().next())
}

fn pi_session(cwd: &Path, command_line: &str) -> Result<Evidence> {
    let mut argv = command_line.split_whitespace();
    let mut explicit = None;
    while let Some(arg) = argv.next() {
        match arg {
            "--no-session" => bail!("Pi is not saving a transcript (--no-session)"),
            "--session" => explicit = argv.next(),
            _ if arg.starts_with("--session=") => explicit = arg.strip_prefix("--session="),
            _ => {}
        }
    }
    let Some(value) = explicit else { return Ok(Evidence::default()) };
    let path = cwd.join(value);
    if path.is_file() {
        let (id, _) = pi_header(&path)?;
        return Ok(Evidence { id: Some(id), path: Some(path) });
    }
    ensure!(!value.contains('/'), "Pi session path is not readable: {}", path.display());
    Ok(Evidence { id: Some(value.to_owned()), path: None })
}

pub(super) fn pi_header(path: &Path) -> Result<(String, PathBuf)> {
    let mut line = String::new();
    let file = std::fs::File::open(path).with_context(|| format!("opening {}", path.display()))?;
    std::io::BufReader::new(file).read_line(&mut line)?;
    let header: Value = serde_json::from_str(&line)?;
    ensure!(header.get("type").and_then(Value::as_str) == Some("session"), "invalid Pi session header");
    let id = header.get("id").and_then(Value::as_str).context("Pi transcript has no session ID")?;
    let cwd = header.get("cwd").and_then(Value::as_str).context("Pi transcript has no working directory")?;
    Ok((validate_session_id(id)?.to_owned(), PathBuf::from(cwd)))
}

#[cfg(test)]
#[allow(clippy::expect_used, reason = "tests assert by panicking")]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn opencode_only_accepts_the_active_record_or_an_explicit_session_flag() {
        let record = json!({"app":"opencode","state":"working","title":"active"});
        let facts = json!({"status": record, "records": {
            "ses_other": {"app":"opencode","state":"working","title":"old"},
            "ses_active": record,
        }});
        assert_eq!(opencode_record(&facts).as_deref(), Some("ses_active"));
        let ambiguous = json!({"status": record, "records": {"ses_one":record,"ses_two":record}});
        assert_eq!(opencode_record(&ambiguous), None);
        assert_eq!(opencode_arg("/bin/opencode --session ses_resume"), Some("ses_resume"));
        assert_eq!(opencode_arg("/bin/opencode --continue"), None);
    }

    #[test]
    fn claude_metadata_is_scoped_to_the_ancestry_of_the_selected_process() {
        let home = std::env::temp_dir().join(format!("annotate-hc-claude-fixture-{}", std::process::id()));
        let roots = Roots::from_lookup(home.clone(), |_| None);
        let sessions = roots.claude_config.join("sessions");
        std::fs::create_dir_all(&sessions).expect("fixture directory");
        std::fs::write(
            sessions.join("102.json"),
            r#"{"pid":102,"sessionId":"fixture","cwd":"/work","startedAt":12}"#,
        )
        .expect("parent metadata");
        std::fs::write(
            sessions.join("105.json"),
            r#"{"pid":105,"sessionId":"other","cwd":"/work","startedAt":42}"#,
        )
        .expect("unrelated metadata");
        let processes = super::super::process::rows(
            "101 1 shell shell\n102 101 shell shell\n104 102 claude claude\n105 101 claude claude",
        );
        let target = super::super::tests::target();
        let selected = claude_session(&target, 104, &processes, &roots).expect("ancestry");
        std::fs::remove_dir_all(home).expect("remove fixtures");
        assert_eq!(selected.as_deref(), Some("fixture"));
    }
}
