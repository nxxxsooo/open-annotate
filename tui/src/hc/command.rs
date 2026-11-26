use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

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
    if !output.status.success() {
        bail!("{}: {}", bin.display(), problem(&output));
    }
    serde_json::from_slice(&output.stdout).with_context(|| format!("invalid JSON from {}", bin.display()))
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
