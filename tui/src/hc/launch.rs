//! Herdr.app placement and a private, one-shot handoff of the captured review.

use std::ffi::OsString;
use std::os::unix::fs::DirBuilderExt as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;

use super::{Review, Target, command, local_address, terminal};

const PEEK_WINDOW: Duration = Duration::from_secs(3);
const PEEK_PAUSE: Duration = Duration::from_millis(100);
const APP_CALL_TIMEOUT: Duration = Duration::from_millis(750);
const COLOURS_SETTLE: Duration = Duration::from_millis(250);
const READY: &str = "ready.json";

#[derive(Debug, PartialEq, Eq)]
struct Placement {
    focused: bool,
    host: String,
    space: String,
    tab: String,
}

fn placement(layout: &Value, status: &Value, parent: &str) -> Result<Placement> {
    let spaces = layout.get("spaces").and_then(Value::as_array).context("missing Herdr.app spaces")?;
    let overlays = status.get("overlays").and_then(Value::as_array).context("missing Herdr.app overlays")?;
    for space in spaces.iter().filter(|space| space.get("machine").is_some_and(Value::is_null)) {
        let space_id = field(space, "id")?;
        for tab in space.get("tabs").and_then(Value::as_array).context("missing Herdr.app tabs")? {
            let tab_id = field(tab, "id")?;
            for terminal in
                tab.get("terminals").and_then(Value::as_array).context("missing Herdr.app terminals")?
            {
                let host = terminal.get("terminal").and_then(Value::as_str);
                let owns_pane = host == Some(parent);
                let sub_agent = terminal
                    .get("sub_agents")
                    .and_then(Value::as_array)
                    .is_some_and(|ids| ids.iter().any(|id| id.as_str() == Some(parent)));
                if owns_pane || sub_agent {
                    let host = host.filter(|id| local_address(id)).context("missing local pane host")?;
                    let pane = terminal.get("pane").and_then(Value::as_str).filter(|pane| !pane.is_empty());
                    let selected = owns_pane || status.get("agent").and_then(Value::as_str) == Some(parent);
                    let focused = selected
                        && pane.is_some()
                        && status.get("focused_pane").and_then(Value::as_str) == pane
                        && status.get("space").and_then(Value::as_str) == Some(space_id)
                        && status.get("tab").and_then(Value::as_str) == Some(tab_id)
                        && overlays.iter().all(|id| id.as_str() == Some("toast"));
                    return Ok(Placement {
                        focused,
                        host: host.to_owned(),
                        space: space_id.to_owned(),
                        tab: tab_id.to_owned(),
                    });
                }
            }
        }
    }
    bail!("Herdr.app does not know {parent} as a local terminal");
}

fn field<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .with_context(|| format!("missing {key} in terminal placement data"))
}

fn locate_app(app: &Path, parent: &str, deadline: Instant) -> Result<Placement> {
    let read = |verb| {
        let output = command::bounded_output(app, &[verb], app_deadline(deadline))?;
        command::json_output(app, &output)
    };
    placement(&read("ls")?, &read("status")?, parent)
}

fn app_deadline(deadline: Instant) -> Instant {
    deadline.min(Instant::now() + APP_CALL_TIMEOUT)
}

fn labels(placement: &Placement, read_terminal: impl FnOnce(&str) -> Result<Value>) -> Result<[String; 2]> {
    let facts = read_terminal(&placement.host)?;
    for (key, expected) in [("herdr.space", &placement.space), ("herdr.tab", &placement.tab)] {
        let value = facts.get("labels").and_then(|labels| labels.get(key)).and_then(Value::as_str);
        ensure!(value == Some(expected), "Herdr.app and hc disagree on {key} for {}", placement.host);
    }
    Ok([format!("herdr.space={}", placement.space), format!("herdr.tab={}", placement.tab)])
}

fn run_args(target: &Target, labels: &[String], exe: &Path, ready: &Path) -> Vec<OsString> {
    let mut args = ["run", "--bg", "--json", "--parent", &target.address, "--no-notify", "--rm", "--cwd"]
        .map(OsString::from)
        .to_vec();
    args.push(target.cwd.as_os_str().to_owned());
    for label in labels {
        args.extend(["--label", label].map(OsString::from));
    }
    args.extend(["--".into(), exe.as_os_str().into(), "hc".into(), "pane".into(), ready.as_os_str().into()]);
    args
}

pub(super) fn open(review: &Review) -> Result<String> {
    open_with_app(review, Path::new("herdr-app"))
}

fn open_with_app(review: &Review, app: &Path) -> Result<String> {
    let target = &review.target;
    let read_terminal = |address: &str| terminal(&target.bin, address);
    let placement = locate_app(app, &target.address, Instant::now() + APP_CALL_TIMEOUT * 2)?;
    let label_values =
        if placement.focused { Vec::new() } else { labels(&placement, read_terminal)?.to_vec() };
    let mut handoff = Handoff::new(review)?;
    let ready = handoff.path.join(READY);
    let args = run_args(target, &label_values, &std::env::current_exe()?, &ready);
    let spawned = command::json(&target.bin, &args)?;
    let address = field(&spawned, "address")?;
    ensure!(local_address(address) && address != target.address, "hc did not create a local review terminal");
    let result = (|| {
        if placement.focused {
            show(app, &target.address, address, |placement| {
                let [space, tab] = labels(placement, read_terminal)?;
                command::json(&target.bin, &["label", "--json", address, &space, &tab]).map(drop)
            })?;
        }
        std::thread::sleep(COLOURS_SETTLE);
        handoff.release(&ready)
    })();
    if let Err(err) = result {
        if let Err(cleanup) = command::json(&target.bin, &["kill", "--json", address]) {
            return Err(err).context(format!("could not stop review terminal {address}: {cleanup:#}"));
        }
        return Err(err);
    }
    Ok(address.to_owned())
}

fn show(
    app: &Path,
    parent: &str,
    address: &str,
    background: impl FnOnce(&Placement) -> Result<()>,
) -> Result<()> {
    let mut moved = None;
    retry_peek(PEEK_WINDOW, PEEK_PAUSE, |deadline| {
        // The user's focus may have changed since spawn or the last attempt.
        let current = locate_app(app, parent, deadline)?;
        if !current.focused {
            moved = Some(current);
            return Ok(true);
        }
        peek(app, address, deadline)
    })?;
    if let Some(placement) = moved {
        background(&placement)?;
    }
    Ok(())
}

fn peek(app: &Path, address: &str, deadline: Instant) -> Result<bool> {
    let output = command::bounded_output(
        app,
        &["do", "terminal.peek", "--terminal", address],
        app_deadline(deadline),
    )?;
    let detail = command::problem(&output);
    if detail == "no running terminal" || detail == format!("no running terminal \"{address}\"") {
        return Ok(false);
    }
    ensure!(output.status.success(), "Herdr.app peek: {detail}");
    let value: Value = serde_json::from_slice(&output.stdout).context("invalid Herdr.app peek response")?;
    ensure!(
        value.get("ok").and_then(Value::as_bool) == Some(true),
        "Herdr.app did not confirm peek: {detail}"
    );
    Ok(true)
}

fn retry_peek(
    timeout: Duration,
    pause: Duration,
    mut attempt: impl FnMut(Instant) -> Result<bool>,
) -> Result<()> {
    let deadline = Instant::now() + timeout;
    loop {
        if attempt(deadline)? {
            return Ok(());
        }
        ensure!(Instant::now() + pause < deadline, "Herdr.app did not see the running review terminal");
        std::thread::sleep(pause);
    }
}

struct Handoff {
    path: PathBuf,
    released: bool,
}

impl Handoff {
    fn new(review: &Review) -> Result<Self> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let path = std::env::temp_dir().join(format!("annotate-hc-{}-{nonce}", std::process::id()));
        std::fs::DirBuilder::new().mode(0o700).create(&path).context("creating private review directory")?;
        let handoff = Self { path, released: false };
        std::fs::write(handoff.path.join("staged.json"), serde_json::to_vec(review)?)
            .context("staging captured review")?;
        Ok(handoff)
    }

    fn release(&mut self, ready: &Path) -> Result<()> {
        std::fs::rename(self.path.join("staged.json"), ready).context("releasing captured review")?;
        self.released = true;
        Ok(())
    }
}

impl Drop for Handoff {
    fn drop(&mut self) {
        if !self.released {
            let _ = std::fs::remove_file(self.path.join("staged.json"));
            let _ = std::fs::remove_dir(&self.path);
        }
    }
}

pub(super) fn pane(ready: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt as _;
    let directory = ready.parent().context("missing review handoff directory")?;
    let metadata = directory.symlink_metadata().context("opening review handoff directory")?;
    ensure!(
        ready.is_absolute()
            && ready.file_name().is_some_and(|name| name == READY)
            && directory
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("annotate-hc-"))
            && metadata.is_dir()
            && metadata.permissions().mode().trailing_zeros() >= 6,
        "invalid private hc review handoff"
    );
    let start = Instant::now();
    let bytes = loop {
        match std::fs::read(ready) {
            Ok(bytes) => break bytes,
            Err(err)
                if err.kind() == std::io::ErrorKind::NotFound
                    && start.elapsed() < Duration::from_secs(15) =>
            {
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(err) => return Err(err).context("waiting for Herdr.app to release the review"),
        }
    };
    std::fs::remove_file(ready).context("removing consumed review snapshot")?;
    std::fs::remove_dir(directory).context("removing private review directory")?;
    serde_json::from_slice::<Review>(&bytes)?.open()
}

#[cfg(test)]
mod tests;
