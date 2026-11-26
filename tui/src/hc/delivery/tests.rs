#![allow(clippy::expect_used, clippy::panic, reason = "tests assert by panicking")]

use std::os::unix::process::ExitStatusExt as _;
use std::process::{ExitStatus, Output};

use serde_json::json;

use super::*;

fn state(app: &str, state: &str) -> Value {
    json!({"reported":true,"status":{"app":app,"state":state}})
}

fn sent() -> Output {
    Output { status: ExitStatus::from_raw(0), stdout: Vec::new(), stderr: Vec::new() }
}

#[test]
fn idle_is_guarded_and_done_or_non_agy_working_send_once() {
    let agent = HcAgent::new(super::super::tests::target(), None);
    let feedback = "quote\nand notes";
    for (host, app, phase, expected) in [
        (
            Host::Antigravity,
            "antigravity",
            "idle",
            vec!["send", "--json", "--if", "idle", "--", "t9", feedback],
        ),
        (Host::Antigravity, "agy", "done", vec!["send", "--json", "--", "t9", feedback]),
        (Host::OpenCode, "opencode", "working", vec!["send", "--json", "--", "t9", feedback]),
    ] {
        agent
            .send(
                feedback,
                || route(host, &state(app, phase)),
                |args| {
                    assert_eq!(args, expected);
                    Ok(sent())
                },
            )
            .expect("send accepted");
    }
}

#[test]
fn blocked_unknown_unreported_or_working_agy_keep_notes_pending_without_send() {
    let agent = HcAgent::new(super::super::tests::target(), None);
    for facts in [
        state("agy", "blocked"),
        state("agy", "unknown"),
        state("agy", "working"),
        state("opencode", "idle"),
        json!({"reported":false,"status":{"app":"agy","state":"idle"}}),
    ] {
        let result = agent.send("notes", || route(Host::Antigravity, &facts), |_| panic!("no typing"));
        assert!(matches!(result, Err(DeliveryError::Pending(_))));
    }
}

#[test]
fn an_attempt_with_an_unconfirmed_result_is_never_repeated() {
    let agent = HcAgent::new(super::super::tests::target(), None);
    let result = agent.send(
        "notes",
        || Ok(Guard::Idle),
        |_| {
            let mut output = sent();
            output.status = ExitStatus::from_raw(1 << 8);
            output.stderr = br#"{"error":{"kind":"blocked","message":"blocked just before send"}}"#.to_vec();
            Ok(output)
        },
    );
    assert!(
        matches!(result, Err(DeliveryError::Unconfirmed(message)) if message.contains("blocked just before send"))
    );
    let again = agent.send("notes", || panic!("no repeat verification"), |_| panic!("no repeat send"));
    assert!(matches!(again, Err(DeliveryError::Unconfirmed(_))));
}

#[test]
fn the_argument_limit_is_the_only_copy_fallback() {
    let agent = HcAgent::new(super::super::tests::target(), None);
    let result =
        agent.send("notes", || Ok(Guard::Idle), |_| Err(std::io::ErrorKind::ArgumentListTooLong.into()));
    assert!(matches!(result, Err(DeliveryError::Oversized(message)) if message.contains("too much text")));
}
