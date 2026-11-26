//! Read process-owned files; callers decide what counts as unambiguous session evidence.

use std::collections::BTreeSet;
use std::path::PathBuf;

use anyhow::{Context, Result};
use plannotator_tui_hosts::{Host, codex, session_id_of};

pub(crate) fn codex_rollouts(pid: u32) -> Result<BTreeSet<PathBuf>> {
    Ok(open_files(pid)?
        .into_iter()
        .filter(|path| {
            path.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("rollout-"))
                && path.extension().is_some_and(|extension| extension == "jsonl")
                && session_id_of(Host::Codex, path).is_some()
                && path.is_file()
                && !codex::is_subagent(path)
        })
        .collect())
}

#[cfg(target_os = "linux")]
pub(crate) fn open_files(pid: u32) -> Result<Vec<PathBuf>> {
    let directory = PathBuf::from(format!("/proc/{pid}/fd"));
    let entries =
        std::fs::read_dir(&directory).with_context(|| format!("reading {}", directory.display()))?;
    Ok(entries.filter_map(|entry| std::fs::read_link(entry.ok()?.path()).ok()).collect())
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn open_files(pid: u32) -> Result<Vec<PathBuf>> {
    names_from_lsof(&["-p", &pid.to_string()])
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn names_from_lsof(args: &[&str]) -> Result<Vec<PathBuf>> {
    use anyhow::ensure;
    use std::process::{Command, Stdio};

    let output =
        Command::new("lsof").arg("-Fn").args(args).stdin(Stdio::null()).output().context("running lsof")?;
    // lsof exits 1 with no selected files. Diagnostics such as an unreadable directory are errors.
    ensure!(
        output.status.success()
            || (output.status.code() == Some(1) && output.stdout.is_empty() && output.stderr.is_empty()),
        "lsof could not verify process files: {} {}",
        output.status,
        String::from_utf8_lossy(&output.stderr).trim()
    );
    Ok(String::from_utf8(output.stdout)?
        .lines()
        .filter_map(|line| line.strip_prefix('n'))
        .map(PathBuf::from)
        .collect())
}
