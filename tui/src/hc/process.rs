//! `hc get` can see a PTY proxy as foreground. Select the nearest real agent below it.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;

use anyhow::{Context, Result, bail, ensure};
use plannotator_tui_hosts::Host;
use serde_json::Value;

use super::command;

#[derive(Debug)]
pub(super) struct Process<'a> {
    pub(super) pid: u32,
    pub(super) ppid: u32,
    comm: &'a str,
    pub(super) args: &'a str,
}

pub(super) fn snapshot() -> Result<String> {
    let output = command::output(Path::new("ps"), &["-ww", "-A", "-o", "pid=,ppid=,comm=,args="])
        .context("taking process snapshot")?;
    ensure!(output.status.success(), "ps: {}", command::problem(&output));
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

pub(super) fn rows(snapshot: &str) -> Vec<Process<'_>> {
    snapshot.lines().filter_map(row).collect()
}

fn row(line: &str) -> Option<Process<'_>> {
    let (pid, rest) = token(line)?;
    let (parent, rest) = token(rest)?;
    let (comm, args) = token(rest)?;
    Some(Process { pid: pid.parse().ok()?, ppid: parent.parse().ok()?, comm, args: args.trim_start() })
}

fn token(text: &str) -> Option<(&str, &str)> {
    let text = text.trim_start();
    let end = text.find(char::is_whitespace).unwrap_or(text.len());
    Some((text.get(..end)?.split_whitespace().next()?, text.get(end..)?))
}

pub(super) fn reported_host(app: &str) -> Option<Host> {
    match app {
        "agy" | "antigravity" | "antigravity-cli" => Some(Host::Antigravity),
        "opencode" | "opencode2" => Some(Host::OpenCode),
        "claude" | "claude-code" => Some(Host::ClaudeCode),
        "codex" => Some(Host::Codex),
        "pi" => Some(Host::Pi),
        _ => None,
    }
}

fn basename(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

impl Process<'_> {
    fn executable(&self) -> &str {
        self.args.split_whitespace().next().map_or("", basename)
    }

    fn host(&self) -> Option<Host> {
        let mut argv = self.args.split_whitespace();
        let exe = self.executable();
        argv.next();
        let command = match exe {
            "node" | "bun" => argv.next().map_or("", basename),
            _ => exe,
        };
        if command == "opencode" && argv.clone().next() == Some("serve") {
            return None;
        }
        match command {
            "pi.mjs" | "pi.js" => Some(Host::Pi),
            "codex.js" => Some(Host::Codex),
            "claude.js" => Some(Host::ClaudeCode),
            _ => reported_host(command).or_else(|| reported_host(basename(self.comm))),
        }
    }
}

pub(super) fn pid(facts: &Value, pointer: &str) -> Result<u32> {
    facts
        .pointer(pointer)
        .and_then(Value::as_u64)
        .and_then(|pid| u32::try_from(pid).ok())
        .filter(|pid| *pid > 0)
        .with_context(|| format!("hc did not report a valid PID at {pointer}"))
}

pub(super) fn select<'a>(
    all: &'a [Process<'a>],
    root: u32,
    foreground: u32,
) -> Result<(Host, &'a Process<'a>)> {
    let mut children: HashMap<u32, Vec<&Process<'_>>> = HashMap::new();
    for process in all {
        children.entry(process.ppid).or_default().push(process);
    }
    let under_root = |mut pid| {
        // The foreground can change between `hc get` and `ps`.
        for _ in 0..all.len() {
            if pid == root {
                return true;
            }
            let Some(process) = all.iter().find(|p| p.pid == pid) else { break };
            pid = process.ppid;
        }
        false
    };
    ensure!(under_root(foreground), "hc foreground no longer belongs to the terminal process");
    let first = all.iter().find(|p| p.pid == foreground).context("hc foreground process exited")?;
    let mut queue = VecDeque::from([first]);
    let mut seen = HashSet::new();
    let mut matched = None;
    while let Some(process) = queue.pop_front() {
        if !seen.insert(process.pid) {
            continue;
        }
        if let Some(host) = process.host() {
            // The Node Codex launcher spawns the actual binary; use that PID for open files.
            let candidate = if host == Host::Codex && matches!(process.executable(), "node" | "bun") {
                native_codex(&children, process)?
            } else {
                process
            };
            ensure!(matched.is_none(), "multiple supported agent processes under hc foreground");
            matched = Some((host, candidate));
        } else if let Some(descendants) = children.get(&process.pid) {
            queue.extend(descendants);
        }
    }
    matched.context("no supported agent process under hc foreground")
}

fn native_codex<'a>(
    children: &HashMap<u32, Vec<&'a Process<'a>>>,
    launcher: &Process<'_>,
) -> Result<&'a Process<'a>> {
    let mut native =
        children.get(&launcher.pid).into_iter().flatten().copied().filter(|p| p.executable() == "codex");
    match (native.next(), native.next()) {
        (Some(process), None) => Ok(process),
        _ => bail!("Codex launcher does not have one native Codex child"),
    }
}
