use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use serde_json::Value;

pub(super) const BIN_VAR: &str = "PLANNOTATOR_TUI_HC_BIN";

pub(super) fn hc_bin() -> Result<PathBuf> {
    let path = std::env::var_os(BIN_VAR).unwrap_or_else(|| "hc".into());
    let path = Path::new(&path);
    if path.components().count() > 1 {
        return path.canonicalize().with_context(|| format!("locating {}", path.display()));
    }
    let search = std::env::var_os("PATH").context("PATH does not locate hc")?;
    std::env::split_paths(&search)
        .map(|dir| dir.join(path))
        .find_map(|candidate| {
            use std::os::unix::fs::PermissionsExt as _;
            let metadata = candidate.metadata().ok()?;
            (metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
                .then(|| std::path::absolute(candidate).ok())
                .flatten()
        })
        .context("hc executable not found on PATH")
}

pub(super) fn output(bin: &Path, args: &[impl AsRef<OsStr>]) -> std::io::Result<Output> {
    Command::new(bin).args(args).stdin(Stdio::null()).output()
}

pub(super) fn json(bin: &Path, args: &[impl AsRef<OsStr>]) -> Result<Value> {
    let output = output(bin, args).with_context(|| format!("running {}", bin.display()))?;
    json_output(bin, &output)
}

pub(super) fn json_output(bin: &Path, output: &Output) -> Result<Value> {
    if !output.status.success() {
        bail!("{}: {}", bin.display(), problem(output));
    }
    serde_json::from_slice(&output.stdout).with_context(|| format!("invalid JSON from {}", bin.display()))
}

/// Drain both pipes concurrently so output cannot block the child. A shared deadline
/// bounds both the child's exit and the pipe reads (even if another process holds a pipe).
pub(super) fn bounded_output(bin: &Path, args: &[&str], deadline: Instant) -> Result<Output> {
    ensure_time(deadline)?;
    let mut child = Command::new(bin)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .with_context(|| format!("running {}", bin.display()))?;
    let result = (|| -> Result<Output> {
        let stdout = drain(child.stdout.take().context("missing child stdout")?);
        let stderr = drain(child.stderr.take().context("missing child stderr")?);
        let status = loop {
            if let Some(status) = child.try_wait()? {
                break status;
            }
            std::thread::sleep(ensure_time(deadline)?.min(Duration::from_millis(10)));
        };
        Ok(Output {
            status,
            stdout: stdout.recv_timeout(ensure_time(deadline)?)??,
            stderr: stderr.recv_timeout(ensure_time(deadline)?)??,
        })
    })();
    if result.is_err() && child.kill().is_ok() {
        // Reap without keeping the caller past its deadline.
        std::thread::spawn(move || child.wait());
    }
    result.with_context(|| format!("{} {} did not complete", bin.display(), args.join(" ")))
}

fn ensure_time(deadline: Instant) -> Result<Duration> {
    deadline.checked_duration_since(Instant::now()).context("command deadline exceeded")
}

fn drain(mut pipe: impl std::io::Read + Send + 'static) -> mpsc::Receiver<std::io::Result<Vec<u8>>> {
    let (sender, receiver) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = pipe.read_to_end(&mut bytes).map(|_| bytes);
        let _ = sender.send(result);
    });
    receiver
}

pub(super) fn problem(output: &Output) -> String {
    let parsed = [&output.stderr, &output.stdout]
        .into_iter()
        .find_map(|bytes| serde_json::from_slice::<Value>(bytes).ok())
        .and_then(|value| {
            let error = value.get("error")?;
            error.as_str().or_else(|| error.get("message")?.as_str()).map(str::to_owned)
        });
    parsed.unwrap_or_else(|| {
        let detail = String::from_utf8_lossy(&output.stderr);
        if detail.trim().is_empty() { output.status.to_string() } else { detail.trim().to_owned() }
    })
}
