//! Checked one-shot feedback delivery to the captured hc terminal.

use std::cell::Cell;

use anyhow::{Context, Result, bail, ensure};
use plannotator_tui_hosts::Host;
use serde_json::Value;

use super::{Target, command, created_ms, process, session, terminal};
use crate::delivery::{Delivery, DeliveryError};

#[derive(Debug)]
pub(super) struct HcAgent {
    target: Target,
    session_id: Option<String>,
    unconfirmed: Cell<bool>,
}

impl HcAgent {
    pub(super) const fn new(target: Target, session_id: Option<String>) -> Self {
        Self { target, session_id, unconfirmed: Cell::new(false) }
    }

    fn verify(&self) -> Result<Guard> {
        let target = &self.target;
        let facts = terminal(&target.bin, &target.address)?;
        check_terminal(target, &facts)?;
        let snapshot = process::snapshot()?;
        let processes = process::rows(&snapshot);
        let (host, agent) = process::select(&processes, target.terminal_pid, target.foreground_pid)?;
        ensure!(
            host.label() == target.host && agent.pid == target.agent_pid,
            "the captured agent no longer runs in {}",
            target.address
        );
        route(host, &facts)?;
        let roots = target.roots();
        let current =
            session::resolve(target, agent, &processes, host, &facts, &roots, &|key| target.agent_env(key))?;
        if host == Host::Antigravity || host == Host::Codex || current.id.is_some() {
            ensure!(
                current.id.is_some() && current.id == self.session_id,
                "the live session could not be matched to the captured session"
            );
        }
        let latest = terminal(&target.bin, &target.address)?;
        check_terminal(target, &latest)?;
        if host == Host::OpenCode {
            ensure!(
                session::opencode_record(&latest).is_none_or(|id| Some(id) == self.session_id),
                "the live OpenCode session changed"
            );
        }
        route(host, &latest)
    }

    fn send(
        &self,
        feedback: &str,
        verify: impl FnOnce() -> Result<Guard>,
        submit: impl FnOnce(&[&str]) -> std::io::Result<std::process::Output>,
    ) -> Result<(), DeliveryError> {
        if self.unconfirmed.get() {
            return Err(DeliveryError::Unconfirmed("A prior hc send was not confirmed".into()));
        }
        let guard = verify().map_err(|error| DeliveryError::Pending(format!("{error:#}")))?;
        let mut args = vec!["send", "--json"];
        if guard == Guard::Idle {
            args.extend(["--if", "idle"]);
        }
        args.extend(["--", &self.target.address, feedback]);
        match submit(&args) {
            Ok(output) if output.status.success() => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::ArgumentListTooLong => {
                let bytes: usize = args.iter().map(|arg| arg.len()).sum();
                Err(DeliveryError::Oversized(format!(
                    "{} KiB is too much text for one hc call",
                    bytes.div_ceil(1024)
                )))
            }
            attempted => {
                self.unconfirmed.set(true);
                let detail = attempted.map_or_else(|err| err.to_string(), |output| command::problem(&output));
                Err(DeliveryError::Unconfirmed(format!("hc send was not confirmed: {detail}")))
            }
        }
    }
}

impl Delivery for HcAgent {
    fn describe(&self) -> String {
        format!("{} in {}", self.target.host, self.target.address)
    }

    fn is_agent(&self) -> bool {
        true
    }

    fn agent_host(&self) -> Option<&str> {
        Some(&self.target.host)
    }

    fn deliver(&self, feedback: &str) -> Result<(), DeliveryError> {
        self.send(feedback, || self.verify(), |args| command::output(&self.target.bin, args))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Guard {
    Idle,
    Unconditional,
}

fn check_terminal(target: &Target, facts: &Value) -> Result<()> {
    ensure!(
        created_ms(facts)? == target.created_ms
            && process::pid(facts, "/pid")? == target.terminal_pid
            && process::pid(facts, "/foreground/pid")? == target.foreground_pid,
        "hc terminal or foreground process changed"
    );
    Ok(())
}

fn route(host: Host, facts: &Value) -> Result<Guard> {
    ensure!(facts.get("reported").and_then(Value::as_bool) == Some(true), "hc has not received agent state");
    let app = facts.pointer("/status/app").and_then(Value::as_str).and_then(process::reported_host);
    ensure!(app == Some(host), "hc state is not from the captured {}", host.label());
    match facts.pointer("/status/state").and_then(Value::as_str).context("hc did not report agent state")? {
        "idle" => Ok(Guard::Idle),
        "done" => Ok(Guard::Unconditional),
        "working" if host != Host::Antigravity => Ok(Guard::Unconditional),
        "working" => bail!("AGY is working; wait for it to settle"),
        "blocked" => bail!("the agent is blocked and needs input"),
        state => bail!("hc could not determine the agent's state ({state})"),
    }
}

#[cfg(test)]
mod tests;
