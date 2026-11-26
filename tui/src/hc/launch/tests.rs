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
    retry_peek(Duration::from_secs(1), Duration::ZERO, || {
        calls += 1;
        Ok(calls == 3)
    })
    .expect("third peek succeeded");
    assert_eq!(calls, 3);
    let result = retry_peek(Duration::from_secs(1), Duration::ZERO, || {
        calls += 1;
        bail!("window disappeared");
    });
    assert_eq!(result.expect_err("fatal error").to_string(), "window disappeared");
    assert_eq!(calls, 4);
    assert!(retry_peek(Duration::ZERO, Duration::ZERO, || Ok(false)).is_err());
}
