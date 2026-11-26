//! Read the best session evidence for this process, never the calling agent's session.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::io::BufRead as _;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail, ensure};
use plannotator_tui_hosts::{Host, antigravity, claude, session_id_of, validate_session_id};
use serde_json::Value;

use super::Target;
use super::process::Process;
use crate::last::Roots;
use crate::process_files;

#[derive(Debug, Default)]
pub(super) struct Evidence {
    pub(super) id: Option<String>,
    pub(super) path: Option<PathBuf>,
    pub(super) codex_home: Option<PathBuf>,
}

pub(super) fn capture(
    target: &Target,
    agent: &Process<'_>,
    processes: &[Process<'_>],
    host: Host,
    facts: &Value,
    env: impl Fn(&str) -> Option<OsString>,
) -> Result<Evidence> {
    let mut evidence = live(target, processes, host, facts)?;
    let hint = match host {
        Host::Antigravity => Some(antigravity::CONVERSATION_ENV),
        Host::OpenCode => Some("OPENCODE_SESSION_ID"),
        Host::Codex => Some("CODEX_THREAD_ID"),
        _ => None,
    }
    .and_then(env)
    .and_then(|id| id.into_string().ok())
    .filter(|id| !id.trim().is_empty());
    if matches!(host, Host::Antigravity | Host::Codex) {
        ensure!(
            evidence.id.as_ref().zip(hint.as_ref()).is_none_or(|(live, hint)| live == hint),
            "live {} session disagrees with the environment hint",
            host.label()
        );
    }
    if evidence.id.is_none() {
        evidence.id = hint;
        if host == Host::OpenCode {
            evidence.id = opencode_arg(agent.args).map(str::to_owned).or(evidence.id);
        } else if host == Host::Pi {
            evidence = pi_session(&target.cwd, agent.args)?;
        }
    }
    if let Some(id) = evidence.id.as_deref() {
        validate_session_id(id)?;
    }
    Ok(evidence)
}

/// Evidence of the current session only. Startup arguments and inherited environment can
/// identify a transcript at open, but cannot prove the agent still has that session selected.
pub(super) fn live(
    target: &Target,
    processes: &[Process<'_>],
    host: Host,
    facts: &Value,
) -> Result<Evidence> {
    let pid = target.agent_pid;
    let id = match host {
        Host::Antigravity => agy_lock(pid, &target.roots.antigravity_home)?,
        Host::OpenCode | Host::Pi => reported_session(host, facts),
        Host::ClaudeCode => claude_session(target, pid, processes, &target.roots)?,
        Host::Codex => return codex_session(pid, &process_files::codex_rollouts(pid)?),
        _ => bail!("{} is not supported by hc", host.label()),
    };
    Ok(Evidence { id, ..Evidence::default() })
}

fn agy_lock(pid: u32, home: &Path) -> Result<Option<String>> {
    let presence = home.join("presence");
    let locks = if presence.is_dir() { process_files::open_files(pid)? } else { Vec::new() };
    let mut ids: BTreeSet<_> = locks
        .iter()
        .filter(|path| path.parent() == Some(presence.as_path()))
        .filter_map(|path| path.file_name()?.to_str()?.strip_suffix(".lock").map(str::to_owned))
        .collect();
    ensure!(ids.len() < 2, "multiple AGY presence locks for PID {pid}");
    Ok(ids.pop_first())
}

fn codex_session(pid: u32, paths: &BTreeSet<PathBuf>) -> Result<Evidence> {
    let threads: BTreeSet<_> = paths.iter().filter_map(|path| session_id_of(Host::Codex, path)).collect();
    ensure!(threads.len() <= 1, "multiple open Codex threads for PID {pid}");
    let homes: BTreeSet<_> = paths
        .iter()
        .filter_map(|path| {
            path.ancestors().find(|dir| dir.file_name().is_some_and(|name| name == "sessions"))?.parent()
        })
        .collect();
    ensure!(homes.len() <= 1, "multiple Codex stores for PID {pid}");
    Ok(Evidence {
        id: threads.into_iter().next(),
        codex_home: homes.into_iter().next().map(Path::to_path_buf),
        ..Evidence::default()
    })
}

fn reported_session(host: Host, facts: &Value) -> Option<String> {
    let status = facts.get("status")?;
    let valid = |id: &str| match host {
        Host::OpenCode => id.starts_with("ses_"),
        Host::Pi => validate_session_id(id).is_ok(),
        _ => false,
    };
    if let Some(id) = status.get("session_id").and_then(Value::as_str).filter(|id| valid(id)) {
        return Some(id.to_owned());
    }
    let mut records = facts.get("records")?.as_object()?.iter().filter(|(id, record)| {
        valid(id)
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
    Ok(process_files::names_from_lsof(&["-a", "-p", &pid.to_string(), "-d", "cwd"])?.into_iter().next())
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
        return Ok(Evidence { id: Some(id), path: Some(path), ..Evidence::default() });
    }
    ensure!(!value.contains('/'), "Pi session path is not readable: {}", path.display());
    Ok(Evidence { id: Some(value.to_owned()), ..Evidence::default() })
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
        assert_eq!(reported_session(Host::OpenCode, &facts).as_deref(), Some("ses_active"));
        let ambiguous = json!({"status": record, "records": {"ses_one":record,"ses_two":record}});
        assert_eq!(reported_session(Host::OpenCode, &ambiguous), None);
        assert_eq!(opencode_arg("/bin/opencode --session ses_resume"), Some("ses_resume"));
        assert_eq!(opencode_arg("/bin/opencode --continue"), None);
    }

    #[test]
    fn codex_pid_evidence_selects_the_whole_thread_from_its_store() {
        let fixture = super::super::tests::StubDir::new("codex-thread");
        let id = "01a04583-a848-7b21-a890-f3ed0c9fef05";
        let folder = fixture.0.join("sessions/2026/08/28");
        std::fs::create_dir_all(&folder).expect("session directory");
        let write_rollout = |hour, text| {
            let path = folder.join(format!("rollout-2026-08-28T{hour}-00-00-{id}.jsonl"));
            std::fs::write(
                &path,
                json!({
                    "type":"response_item","payload":{"type":"message","role":"assistant",
                    "content":[{"type":"output_text","text":text}]}
                })
                .to_string(),
            )
            .expect("rollout");
            path
        };
        write_rollout("09", "first session");
        let path = write_rollout("10", "resumed");
        let evidence = codex_session(104, &BTreeSet::from([path])).expect("thread identified");
        assert_eq!(evidence.id.as_deref(), Some(id));
        assert_eq!(evidence.codex_home.as_deref(), Some(fixture.0.as_path()));
        assert!(evidence.path.is_none(), "the open file must not become the only source");
        let mut target = super::super::tests::target();
        target.roots.codex_home = evidence.codex_home.expect("rollout store");
        let located =
            super::super::locate(&target, Host::Codex, evidence.id, evidence.path).expect("read thread");
        assert!(located.messages.iter().any(|message| message.text.contains("first session")));
        assert!(located.messages.iter().any(|message| message.text.contains("resumed")));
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
