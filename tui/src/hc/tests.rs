use plannotator_tui_hosts::Host;
use std::os::unix::fs::PermissionsExt as _;

use super::*;

pub(super) struct StubDir(pub(super) PathBuf);

impl StubDir {
    #[allow(clippy::expect_used, reason = "tests assert by panicking")]
    pub(super) fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("annotate-hc-{tag}-{}", std::process::id()));
        std::fs::create_dir(&dir).expect("fixture directory");
        Self(dir)
    }

    #[allow(clippy::expect_used, reason = "tests assert by panicking")]
    pub(super) fn script(&self, name: &str, body: &str) -> PathBuf {
        let path = self.0.join(name);
        std::fs::write(&path, format!("#!/bin/sh\nset -eu\ncd \"${{0%/*}}\"\n{body}\n"))
            .expect("fixture script");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).expect("executable");
        path
    }
}

impl Drop for StubDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) fn target() -> Target {
    Target {
        bin: "hc".into(),
        address: "t9".into(),
        created_ms: 10,
        terminal_pid: 101,
        foreground_pid: 101,
        agent_pid: 104,
        host: "agy".into(),
        cwd: "/work tree".into(),
        roots: Roots::from_lookup("/fixture".into(), |_| None),
    }
}

#[test]
#[allow(clippy::expect_used, reason = "tests assert by panicking")]
fn walks_ghost_complete_and_shells_but_does_not_select_nested_agents() {
    let snapshot = "\
        101 1 ghost-complete ghost-complete\n\
        102 101 zsh -zsh\n\
        103 102 /bin/zsh /bin/zsh\n\
        104 103 /long/path/to/ag /long/path/to/agents/agy --mode auto\n\
        105 104 opencode opencode --session ses_nested\n\
        106 1 agy agy\n";
    let processes = process::rows(snapshot);
    let (host, agent) = process::select(&processes, 101, 101).expect("find active agent");
    assert_eq!((host, agent.pid), (Host::Antigravity, 104));
    assert!(process::select(&processes, 101, 106).is_err());
    assert!(process::select(&processes, 101, 107).is_err());
}

#[test]
#[allow(clippy::expect_used, reason = "tests assert by panicking")]
fn node_codex_launcher_resolves_to_the_native_process_with_the_transcript() {
    let snapshot = "\
        101 1 zsh zsh\n\
        102 101 node /usr/bin/node /usr/local/bin/codex\n\
        104 102 codex /opt/bin/codex resume\n";
    let processes = process::rows(snapshot);
    let (host, agent) = process::select(&processes, 101, 101).expect("find native Codex");
    assert_eq!((host, agent.pid), (Host::Codex, 104));
}
