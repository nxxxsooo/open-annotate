#![allow(clippy::expect_used, reason = "tests assert by panicking")]

use serde_json::json;

use super::*;

#[test]
fn focus_and_background_use_different_launch_args() {
    let layout = json!({"spaces":[{"id":"sp123","machine":null,"tabs":[{"id":"tb123","terminals":[
        {"terminal":"t9","pane":"p2","sub_agents":["t11"]}
    ]}]}]});
    let status = json!({"space":"sp123","tab":"tb123","focused_pane":"p2","overlays":["toast"],"agent":"t7"});
    let focused = placement(&layout, &status, "t9").expect("focused terminal");
    let subagent = placement(&layout, &status, "t11").expect("background terminal");
    assert!(focused.focused);
    assert!(!subagent.focused);
    let mut window = status;
    *window.get_mut("overlays").expect("overlays") = json!(["settings"]);
    assert!(!placement(&layout, &window, "t9").expect("covered pane").focused);
    let args = |labels: &[String]| {
        run_args(
            &super::super::tests::target(),
            labels,
            Path::new("/opt/annotate tui"),
            Path::new("/stage/ready.json"),
        )
    };
    let base = ["run", "--bg", "--json", "--parent", "t9", "--no-notify", "--rm", "--cwd", "/work tree"];
    let child = ["--", "/opt/annotate tui", "hc", "pane", "/stage/ready.json"];
    assert_eq!(args(&[]), [base.as_slice(), &child].concat());
    assert_eq!(
        args(&["herdr.space=sp123".into(), "herdr.tab=tb123".into()]),
        [base.as_slice(), &["--label", "herdr.space=sp123", "--label", "herdr.tab=tb123"], &child].concat()
    );
}

#[test]
fn a_subagent_peeks_only_when_its_host_pane_and_agent_are_selected() {
    let layout = json!({"spaces":[{"id":"sp123","machine":null,"tabs":[{"id":"tb123","terminals":[
        {"terminal":"t14t","pane":"p2","sub_agents":["t15g", "t15h"]}
    ]}]}]});
    for (pane, agent, overlays, expected) in [
        ("p2", "t15g", json!([]), true),
        ("p2", "t15g", json!(["toast"]), true),
        ("p2", "t15g", json!(["toast", "layout"]), false),
        ("p2", "t14t", json!([]), false),
        ("p2", "t15h", json!([]), false),
        ("p3", "t15g", json!([]), false),
    ] {
        let status =
            json!({"space":"sp123","tab":"tb123","focused_pane":pane,"overlays":overlays,"agent":agent});
        let found = placement(&layout, &status, "t15g").expect("listed subagent");
        assert_eq!(found.focused, expected, "{status}");
        assert_eq!(found.host, "t14t");
    }
}

#[test]
fn a_background_subagent_uses_verified_host_labels_but_owns_the_reviewer() {
    let placement =
        Placement { focused: false, host: "t14t".into(), space: "sp123".into(), tab: "tb123".into() };
    let matching = labels(&placement, |address| {
        assert_eq!(address, "t14t", "the subagent has no tab labels");
        Ok(json!({"labels":{"herdr.space":"sp123","herdr.tab":"tb123"}}))
    })
    .expect("host tab matches the app");
    for facts in [
        json!({"labels":{"herdr.space":"sp123"}}),
        json!({"labels":{"herdr.space":"sp123","herdr.tab":"tbMoved"}}),
    ] {
        assert!(labels(&placement, |_| Ok(facts)).is_err());
    }
    let mut caller = super::super::tests::target();
    caller.address = "t15g".into();
    let args = run_args(&caller, &matching, Path::new("/annotate-tui"), Path::new("/stage/ready.json"));
    assert!(args.windows(2).any(|pair| pair == ["--parent", "t15g"]));
    assert!(args.windows(2).any(|pair| pair == ["--label", "herdr.tab=tb123"]));
}

#[test]
fn peek_retries_only_until_the_terminal_is_seen_or_a_real_error_occurs() {
    let mut calls = 0;
    retry_peek(Duration::from_secs(1), Duration::ZERO, |_| {
        calls += 1;
        Ok(calls == 3)
    })
    .expect("third peek succeeded");
    assert_eq!(calls, 3);
    let result = retry_peek(Duration::from_secs(1), Duration::ZERO, |_| {
        calls += 1;
        bail!("window disappeared");
    });
    assert_eq!(result.expect_err("fatal error").to_string(), "window disappeared");
    assert_eq!(calls, 4);
    assert!(retry_peek(Duration::ZERO, Duration::ZERO, |_| Ok(false)).is_err());
}

#[test]
fn launch_relabels_after_losing_focus_on_a_real_not_ready_response_and_releases() {
    use super::super::tests::{StubDir, target};

    let dir = StubDir::new("launch");
    let app = dir.script("herdr-app", r#"
case "$*" in
  ls) printf '%s\n' '{"spaces":[{"id":"sp1","machine":null,"tabs":[{"id":"tb1","terminals":[{"terminal":"t9","pane":"p1"}]}]}]}' ;;
  status)
    if [ -f attempted ]; then pane=p2; else pane=p1; fi
    printf '{"space":"sp1","tab":"tb1","focused_pane":"%s","overlays":[]}\n' "$pane" ;;
  'do terminal.peek --terminal t10')
    test ! -f attempted
    touch attempted
    printf '%s\n' '{"error":"no running terminal \"t10\""}'
    exit 1 ;;
  *) exit 7 ;;
esac
"#);
    let mut target = target();
    target.roots = crate::last::Roots::from_lookup(dir.0.clone(), |key| {
        (key == "CLAUDE_CONFIG_DIR").then(|| dir.0.join("custom-claude").into_os_string())
    });
    target.bin = dir.script(
        "hc",
        r#"
case "$1" in
  run)
    for ready do :; done
    printf '%s' "$ready" > ready-path
    test ! -e "$ready"
    printf '%s\n' '{"address":"t10"}' ;;
  get)
    test "$*" = 'get --json t9'
    printf '%s\n' '{"address":"t9","state":"live","labels":{"herdr.space":"sp1","herdr.tab":"tb1"}}' ;;
  label)
    test "$*" = 'label --json t10 herdr.space=sp1 herdr.tab=tb1'
    test ! -e "$(cat ready-path)"
    touch relabeled
    printf '%s\n' '{}' ;;
  *) exit 8 ;;
esac
"#,
    );
    let review = Review {
        target,
        transcript: "/fixture".into(),
        session_id: None,
        replies: Vec::new(),
        guessed: true,
        newest: true,
    };
    let started = Instant::now();
    assert_eq!(open_with_app(&review, &app).expect("review opened"), "t10");
    assert!(started.elapsed() >= PEEK_PAUSE + COLOURS_SETTLE);
    assert!(dir.0.join("attempted").exists() && dir.0.join("relabeled").exists());
    let relabeled = std::fs::metadata(dir.0.join("relabeled")).expect("relabel marker");
    assert!(relabeled.modified().expect("relabel time").elapsed().expect("elapsed") >= COLOURS_SETTLE);
    let ready = PathBuf::from(std::fs::read_to_string(dir.0.join("ready-path")).expect("handoff path"));
    let captured: Review =
        serde_json::from_slice(&std::fs::read(&ready).expect("released snapshot")).expect("review snapshot");
    assert_eq!(captured.target.roots, review.target.roots);
    std::fs::remove_file(&ready).expect("remove handoff");
    std::fs::remove_dir(ready.parent().expect("handoff directory")).expect("remove directory");
}

#[test]
fn a_hung_app_process_cannot_hold_placement_or_peek_past_its_deadline() {
    let dir = super::super::tests::StubDir::new("hung-app");
    let app = dir.script("herdr-app", "exec sleep 10");
    let started = Instant::now();
    let deadline = started + Duration::from_millis(80);
    let err = locate_app(&app, "t9", deadline).expect_err("placement timed out");
    assert!(format!("{err:#}").contains("deadline"));
    let err = peek(&app, "t10", Instant::now() + Duration::from_millis(80)).expect_err("peek timed out");
    assert!(format!("{err:#}").contains("deadline"));
    assert!(started.elapsed() < Duration::from_secs(2));
}
