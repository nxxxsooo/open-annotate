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
    let agent = HcAgent::new(super::super::tests::target(), None, false);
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
    let agent = HcAgent::new(super::super::tests::target(), None, false);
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
    let agent = HcAgent::new(super::super::tests::target(), None, false);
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
    let agent = HcAgent::new(super::super::tests::target(), None, false);
    let result =
        agent.send("notes", || Ok(Guard::Idle), |_| Err(std::io::ErrorKind::ArgumentListTooLong.into()));
    assert!(matches!(result, Err(DeliveryError::Oversized(message)) if message.contains("too much text")));
}

#[test]
fn scripted_hc_refuses_missing_changed_and_replaced_sessions_before_send() {
    use super::super::tests::{StubDir, target};

    let dir = StubDir::new("verify");
    let hc = dir.script(
        "hc",
        r#"
case "$*" in
  'get --json t9')
    if [ -e second ]; then cat next.json; else touch second; cat first.json; fi ;;
  'send --json --if idle -- t9 notes') touch sent ;;
  *) exit 7 ;;
esac
"#,
    );
    let terminal = |created, id| {
        json!({
            "address":"t9","state":"live","created_ms":created,"pid":101,"foreground":{"pid":101},
            "reported":true,"status":{"app":"opencode","state":"idle","session_id":id}
        })
    };
    let current = terminal(10, Some("ses_original"));
    for (first, next, guessed, refusal) in [
        (current.clone(), current.clone(), false, None),
        (current.clone(), current.clone(), true, Some("guessed")),
        (terminal(10, None), current.clone(), false, Some("no live session ID")),
        (current.clone(), terminal(10, None), false, Some("no live session ID")),
        (current.clone(), terminal(10, Some("ses_switched")), false, Some("differs")),
        (
            current.clone(),
            terminal(99, Some("ses_original")),
            false,
            Some("terminal or foreground process changed"),
        ),
    ] {
        for filename in ["sent", "second"] {
            let _ = std::fs::remove_file(dir.0.join(filename));
        }
        std::fs::write(dir.0.join("first.json"), first.to_string()).expect("initial facts");
        std::fs::write(dir.0.join("next.json"), next.to_string()).expect("final facts");
        let mut target = target();
        target.bin = hc.clone();
        target.host = "opencode".into();
        let agent = HcAgent::new(target, Some("ses_original".into()), guessed);
        let snapshot =
            || Ok("101 1 ghost-complete ghost-complete\n104 101 opencode opencode -s ses_original".into());
        let result = agent.send("notes", || agent.verify(snapshot), |args| command::output(&hc, args));
        if let Some(reason) = refusal {
            assert!(
                matches!(result, Err(DeliveryError::Pending(message)) if message.contains(reason)),
                "{reason}"
            );
        } else {
            result.expect("matching session sends");
        }
        assert_eq!(dir.0.join("sent").exists(), refusal.is_none());
    }
}
