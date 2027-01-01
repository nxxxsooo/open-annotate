# Releasing

## 0.32.1 — Skip silent notice replies — 2026-12-24

Mingjian's Channel relays notices into the session he typed in last and tells the agent
there to answer with only `<!-- -->`, so `/annotate` opened that blank reply. Replies that
hold only HTML comments now count as empty. He asked to publish without trying a dev
build. Browser protocol unchanged.

| Surface | Verified state |
|---|---|
| Source | [PR #53](https://github.com/nxxxsooo/open-annotate/pull/53) (change and version bump) merged as `936c596adacc39e10e1909dc512c3a787e59c17e`, tagged `v0.32.1`. |
| Checks | `npm run check` (213 Node tests, 106-file pack dry-run), GUI unit tests (23) and `npm run check:tui` passed locally; reply selection skipped the blank reply in the five real sessions that held one. PR CI passed; [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/51519747240) passed on attempt 2 after three macOS arm64 jobs got no hosted runner. |
| Publish | [Trusted publish run 51523131833](https://github.com/nxxxsooo/open-annotate/actions/runs/51523131833) succeeded on attempt 1 with signed provenance at [transparency log index 4574722680](https://search.sigstore.dev/?logIndex=4574722680). [GitHub Release v0.32.1](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.32.1), created by hand. |
| Registry | npm `latest` is `0.32.1` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update`, then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.32.1`. `/annotate` was not opened in a live session. |

## 0.32.0 — Open Annotate in Oh My Pi — 2026-12-22

Mingjian found omp's bundled `/annotate` hard to use and asked Open Annotate to
replace it at install time. omp has no setting that disables a bundled command, but
it drops one when a user command takes the name, so `npm run install:omp` writes
`~/.omp/agent/commands/annotate/index.ts`. omp reads custom commands only at
startup: `/reload` and `/new` keep the old one. He tried it in his own omp session
after a restart, confirmed it worked, and asked to ship. Browser protocol unchanged.

| Surface | Verified state |
|---|---|
| Source | [PR #52](https://github.com/nxxxsooo/open-annotate/pull/52) (change and version bump) merged as `ec2f78fa89c640c07687370e45e147ee60efdc1f`, tagged `v0.32.0`. |
| Checks | `npm run check` (212 Node tests, 106-file pack dry-run) and `npm run check:tui` (449 Rust tests) passed locally. `npm run test:smoke` fails at the browser blank-session model-variant assertion, identically on `v0.31.6` with OpenCode 2.6.6. [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/51002227359) passed on attempt 3 and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/51008907094) on attempt 1; the failed attempts were macOS arm64 jobs no hosted runner acquired. |
| Publish | [Trusted publish run 51011114307](https://github.com/nxxxsooo/open-annotate/actions/runs/51011114307) published on attempt 3 (the first two lost macOS arm64 runners before publish) with signed provenance at [transparency log index 4543101988](https://search.sigstore.dev/?logIndex=4543101988). [GitHub Release v0.32.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.32.0), created by hand. |
| Registry | npm `latest` is `0.32.0` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update`, then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.32.0`. omp's `/annotate` runs from the main checkout. |

## 0.31.6 — Comment rail yields to diagrams — 2026-12-16

Mingjian asked whether the TUI comment rail could narrow when it costs a diagram
its drawing, and chose to narrow it only when that helps. The rail drops to its
28-column minimum when the freed columns let more Mermaid diagrams draw; otherwise
it keeps its width. Browser protocol unchanged.

| Surface | Verified state |
|---|---|
| Source | [PR #51](https://github.com/nxxxsooo/open-annotate/pull/51) (change and version bump) merged as `e62c79c2270a0c406ae2fa3beb017c3229240a5f`, tagged `v0.31.6`. |
| Checks | `npm run check` (205 Node tests, 102-file pack dry-run) and `npm run check:tui` (318 Rust tests; a new test covers a four-participant sequence diagram at 120 and 100 columns and a reply without diagrams) passed locally. [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49726008476) and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49726833781) passed all jobs on the first attempt. |
| Publish | [Trusted publish run 49728718989](https://github.com/nxxxsooo/open-annotate/actions/runs/49728718989) succeeded on attempt 1 with signed provenance at [transparency log index 4431767425](https://search.sigstore.dev/?logIndex=4431767425). [GitHub Release v0.31.6](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.31.6), created by hand. The tarball took a few minutes to become `latest`. |
| Registry | npm `latest` is `0.31.6` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update` once the registry served it, then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.31.6`. |

## 0.31.5 — Mermaid flowcharts fit narrower panes — 2026-12-15

Mingjian saw a 15-line flowchart fall back to the target outline in a review pane
about 91 columns wide and asked to ship the fix. The vendored renderer's fold width
does not bound its output, so the renderer now retries narrower fold widths until a
flowchart, state or Gantt drawing fits. Browser protocol unchanged.

| Surface | Verified state |
|---|---|
| Source | [PR #50](https://github.com/nxxxsooo/open-annotate/pull/50) (change and version bump) merged as `cee9b26f3fc99533bfcebaafad36ef1b539d03b2`, tagged `v0.31.5`. |
| Checks | `npm run check` (205 Node tests, 102-file pack dry-run) and `npm run check:tui` passed locally; a new renderer regression checks that diagram at widths 70 and 91. [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49547287127) passed all jobs; [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49548718928) passed on attempt 2. |
| Publish | [Trusted publish run 49553180748](https://github.com/nxxxsooo/open-annotate/actions/runs/49553180748) succeeded on attempt 1 with signed provenance at [transparency log index 4418515957](https://search.sigstore.dev/?logIndex=4418515957). [GitHub Release v0.31.5](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.31.5), created by hand after the publish. |
| Registry | npm `latest` is `0.31.5` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update` then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.31.5`, and the installed `scripts/mermaid-render.mjs` carries the retry. |

## 0.31.4 — Review dialog scales with the window — 2026-12-14

Mingjian found the fixed 1200 by 820px cap of 0.31.2 still too large and asked
for proportional sizing like Another's `/ref` dialog. The review dialog takes 70%
of the window width and 75% of its height, never below 880 by 680px, 32px from
the edges. Prepared as 0.31.3 and renumbered after the AGY title fix took 0.31.3.

| Surface | Verified state |
|---|---|
| Source | [PR #49](https://github.com/nxxxsooo/open-annotate/pull/49) merged as `f0628bb4a874c72a2788fc20f265c690f32825bb`, tagged `v0.31.4`. Browser protocol unchanged. |
| Checks | `npm run check` (204 Node tests), GUI unit tests and `npm run test:gui` (18 steps; dialog screenshot 1050 by 712px in a 1500 by 950 window). PR CI passed; [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49314149222) passed on attempt 2 after its macOS and browser jobs were cancelled with no runner assigned. |
| Publish | [Trusted publish run 49320413817](https://github.com/nxxxsooo/open-annotate/actions/runs/49320413817) succeeded on attempt 5; the Safari job was cancelled four times after 15 minutes with no macOS runner assigned. Signed provenance at [transparency log index 4402658375](https://search.sigstore.dev/?logIndex=4402658375). [GitHub Release v0.31.4](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.31.4). |
| Registry | npm `latest` is `0.31.4` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update` then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.31.4`. |

## 0.31.3 — AGY conversation titles in the browser companion — 2026-12-14

Mingjian asked to ship the fix. AGY browser targets showed the folder name
(for example `prep-run`, `Tuning`) instead of the conversation title, because
`agy/receiver.mjs` read `~/.gemini/antigravity-cli/annotations/<id>.pbtxt` once at
registration, before AGY or Another wrote the title. The receiver now re-reads
the title on every `info` probe, falling back to the passed title or the folder
name. Browser protocol is unchanged. Prepared as 0.31.1, then renumbered twice
(0.31.2, 0.31.3) as the dialog-size releases took those versions on `main` first.

| Surface | Verified state |
|---|---|
| Source | [PR #48](https://github.com/nxxxsooo/open-annotate/pull/48) (change and version bump) merged as `9c9e3f7b395eac609cfd8c5f84228fd2d8480d6f`, tagged `v0.31.3`. |
| Checks | `npm run check` (204 Node tests, 102-file pack dry-run) and `npm run test:browser` passed locally; a new receiver test covers a title written after registration. On this Mac the two live `.pbtxt` files hold "12306 MCP Server Ticket Booking" and "1211｜Doc｜facts.md titles", the titles of the AGY sessions the panel listed as "Tuning" and "prep-run". [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49299722729) passed all jobs. [Main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49301144441) passed on attempt 3 after the macOS arm64 job was cancelled twice with no runner assigned. |
| Publish | [Trusted publish run 49308386941](https://github.com/nxxxsooo/open-annotate/actions/runs/49308386941) succeeded on attempt 2 (the macOS arm64 job was cancelled with no runner on attempt 1, before the publish job) with signed provenance at [transparency log index 4400382062](https://search.sigstore.dev/?logIndex=4400382062). [GitHub Release v0.31.3](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.31.3). |
| Registry | npm `latest` is `0.31.3` with the tagged `gitHead`, 107 files and SLSA provenance. |
| Maintainer install | `opencode plugin update` (the first attempt errored, the second succeeded); the plugin list and the bundled darwin-arm64 reviewer report `0.31.3`. OpenCode was not reloaded. |

AGY hooks run `agy/daemon.mjs` from the main checkout, so already-running AGY
daemons keep the old code until their AGY session restarts; new AGY sessions show
live titles once the main checkout is fast-forwarded. No live AGY session, model
turn, daily Chrome profile or installed Safari UI was exercised.

## 0.31.2 — Medium review dialog — 2026-12-14

Mingjian found the 0.31.1 dialog too big now that it filled the window. It grows
to at most 1200 by 820px, 48px from the window edges.

| Surface | Verified state |
|---|---|
| Source | [PR #47](https://github.com/nxxxsooo/open-annotate/pull/47) (change and version bump) merged as `c36aef7f1929fd189777e0bf69ddb6f87aa0ff61`, tagged `v0.31.2`. Browser protocol unchanged. |
| Checks | `npm run check` (203 Node tests), GUI unit tests and `npm run test:gui` (18 steps; dialog screenshot checked at 1200 by 820px). PR CI and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49298344302) passed all jobs. |
| Publish | [Trusted publish run 49299884421](https://github.com/nxxxsooo/open-annotate/actions/runs/49299884421) succeeded with signed provenance at [transparency log index 4399228163](https://search.sigstore.dev/?logIndex=4399228163). [GitHub Release v0.31.2](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.31.2). |
| Registry | npm `latest` is `0.31.2`. |
| Maintainer install | `opencode plugin update` then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.31.2`. |

## 0.31.1 — Larger review dialog — 2026-12-14

Mingjian asked for a bigger floating review. The dialog now fills the window
less a 24px margin, overriding OpenCode's 880 by 680px cap for `x-large`
dialogs only when it holds a review.

| Surface | Verified state |
|---|---|
| Source | [PR #46](https://github.com/nxxxsooo/open-annotate/pull/46) (change and version bump) merged as `e8e7bdc1304f167271863ccf334abf2cb43b5ed1`, tagged `v0.31.1`. Browser protocol unchanged. |
| Checks | `npm run check` (203 Node tests), GUI unit tests (23) and `npm run test:gui` (18 steps; the dialog screenshot fills the window). PR CI passed after rerunning the `browser` job, which timed out once on `#undo:enabled` in an unrelated scenario; [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49270539070) passed all jobs. |
| Publish | [Trusted publish run 49271931785](https://github.com/nxxxsooo/open-annotate/actions/runs/49271931785) succeeded with signed provenance at [transparency log index 4395796573](https://search.sigstore.dev/?logIndex=4395796573). [GitHub Release v0.31.1](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.31.1). |
| Registry | npm `latest` is `0.31.1` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update` then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.31.1`. |

The dialog was not exercised in the maintainer's OpenCode Desktop.

## 0.31.0 — Desktop sessions in the browser companion — 2026-12-14

Mingjian waived his own dev try and asked to ship. OpenCode Desktop sessions
appear in the Chrome companion's session list: the server plugin registers each
running top-level session as a browser target from the plugin instance that owns
its location, skips subagent child sessions, keeps at most 20 (the least recently
run drops out), removes a deleted session and resubscribes when the event stream
fails. The native host lists one row per session, and the panel treats a
destination re-registered under a new receiver as the same session. Reload the
Chrome extension after updating (the manifest version changed); browser protocol
remains 13. Prepared as 0.30.0 and renumbered to 0.31.0 after the floating-dialog
release took 0.30.0 on `main` first.

| Surface | Verified state |
|---|---|
| Source | [PR #45](https://github.com/nxxxsooo/open-annotate/pull/45) (change and version bump) merged as `2f17b40a5d9d8444a6f3ae62aba648bbad7ebe29`, tagged `v0.31.0`. |
| Checks | `npm run check` (203 Node tests, 102-file pack dry-run), GUI unit tests (23) and `npm run test:browser` passed locally. An isolated `opencode serve` (OpenCode 2.5.1, own HOME and XDG directories, no credentials) loading the worktree registered exactly one target per top-level session across two directories (each plugin instance only its own location), skipped a child session, admitted a send over the receiver socket into the session inbox and removed the target when the session was deleted. [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49259594477) passed all jobs. [Main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49260937664) passed after rerunning the macOS arm64 job, cancelled with no runner assigned. |
| Publish | [Trusted publish run 49264585884](https://github.com/nxxxsooo/open-annotate/actions/runs/49264585884) succeeded on attempt 2 (the Safari and macOS arm64 jobs were cancelled with no runner on attempt 1, before the publish job) with signed provenance at [transparency log index 4395259017](https://search.sigstore.dev/?logIndex=4395259017). [GitHub Release v0.31.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.31.0). The tarball took several minutes to become the registry's `latest`. |
| Registry | npm `latest` is `0.31.0` with the tagged `gitHead`, 107 files and SLSA provenance. |
| Maintainer install | `opencode plugin update`; the plugin list and the bundled darwin-arm64 reviewer report `0.31.0`. OpenCode was not reloaded; a running service keeps its loaded version until it reloads. |

The Paseo plugin still pins `@nxxxsooo/open-annotate@0.25.0`. No live model turn,
daily Chrome profile, OpenCode Desktop UI or installed Safari UI was exercised.

## 0.30.0 — Floating review dialog in OpenCode Desktop — 2026-12-14

Mingjian asked to try floating-window annotation with `q` to send, then chose
to release without a dev try. Desktop commands open the review in an `x-large`
dialog; `q` sends the unsent notes and closes it, Esc keeps them, and the dock
button moves the review into a side-panel tab.

| Surface | Verified state |
|---|---|
| Source | [PR #44](https://github.com/nxxxsooo/open-annotate/pull/44) (change and version bump) merged as `9b383dd559edb2b983265217de5bdb273cd8d07a`, tagged `v0.30.0`. Browser protocol remains 13. |
| Checks | `npm run check` (194 Node tests, 101-file pack dry-run), GUI unit tests (23) and `npm run test:gui` (18 steps, with a new dialog step: `q` without notes only closes; with a note it sends to the review's session and closes). [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49253406470) passed after rerunning the macOS arm64 job, cancelled with no runner assigned; [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/49258227919) passed all jobs. |
| Publish | [Trusted publish run 49259721794](https://github.com/nxxxsooo/open-annotate/actions/runs/49259721794) succeeded with signed provenance at [transparency log index 4394534157](https://search.sigstore.dev/?logIndex=4394534157). [GitHub Release v0.30.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.30.0). |
| Registry | npm `latest` is `0.30.0` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update` then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.30.0`. |

The dialog was not exercised in the maintainer's OpenCode Desktop; no live
model turn was run.

## 0.29.2 — Seven TUI toolbar buttons — 2026-12-10

Mingjian asked the TUI toolbar to keep every preset now that the buttons are
glyph-only, matching the desktop panel, and chose to ship without a dev try.
The TUI shows 👍 💬 ✅ 👌 │ ❓ ✗ ⧉; hovering any button names it and its key, and
the pending-selection footer only offers `esc dismiss`.

| Surface | Verified state |
|---|---|
| Source | [PR #43](https://github.com/nxxxsooo/open-annotate/pull/43) (change and version bump) merged as `a0f23f61342d81c2069628eb8e9c3dd4d9bcab97`, tagged `v0.29.2`. Browser protocol remains 13. |
| Checks | `npm run check:tui` (new click test for ✗ and ⧉; hover test covers both groups) and `npm run check` (194 Node tests). [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/48552173729) and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/48553276229) passed all jobs. |
| Publish | [Trusted publish run 48553294576](https://github.com/nxxxsooo/open-annotate/actions/runs/48553294576) succeeded with signed provenance at [transparency log index 4332228889](https://search.sigstore.dev/?logIndex=4332228889). [GitHub Release v0.29.2](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.29.2). The tarball returned 404 for several minutes after the publish. |
| Registry | npm `latest` is `0.29.2` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update` once the tarball served, then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.29.2`. |

The Paseo plugin still pins `@nxxxsooo/open-annotate@0.25.0`. No live model
turn, daily Chrome profile or installed Safari UI was exercised.

## 0.29.1 — Toolbar names on hover — 2026-12-10

Mingjian dropped the inline key hints from both toolbars and asked for hover
hints instead, then chose to ship without a dev try. Buttons show only their
glyph; hovering one shows its name and key (the TUI draws the tip above the bar,
the desktop panel keeps its tooltip).

| Surface | Verified state |
|---|---|
| Source | [PR #42](https://github.com/nxxxsooo/open-annotate/pull/42) (change and version bump) merged as `29773e9b5d47cca8ec7415f2396911920f9f643f`, tagged `v0.29.1`. Browser protocol remains 13. |
| Checks | `npm run check:tui` (with a new hover test), `npm run check` (194 Node tests), GUI unit tests (23) and `npm run test:gui` (17 steps; it needs the built reviewer in the worktree, so run `npm run build:tui` first). [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/48519324411) passed all jobs. [Main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/48521692064) passed on attempt 3; the `browser` job was cancelled twice after 15 minutes with no runner assigned. |
| Publish | [Trusted publish run 48521709701](https://github.com/nxxxsooo/open-annotate/actions/runs/48521709701) succeeded with signed provenance at [transparency log index 4329622507](https://search.sigstore.dev/?logIndex=4329622507). [GitHub Release v0.29.1](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.29.1). |
| Registry | npm `latest` is `0.29.1` with the tagged `gitHead`. |
| Maintainer install | `opencode plugin update` (the first attempt errored, the second succeeded) then `opencode reload`; the plugin list and the bundled darwin-arm64 reviewer report `0.29.1`. |

The Paseo plugin still pins `@nxxxsooo/open-annotate@0.25.0`. No live model
turn, daily Chrome profile or installed Safari UI was exercised.

## 0.29.0 — Emoji toolbars with key hints — 2026-12-10

Mingjian compared the TUI sticker toolbar with the desktop panel's emoji, chose
the universal emoji for both and asked to ship. The TUI drops the local
toolbar-image trial and its `[ui] toolbar_image*` keys; the desktop toolbar
shows each preset's key beside its glyph.

| Surface | Verified state |
|---|---|
| Source | [Change PR #40](https://github.com/nxxxsooo/open-annotate/pull/40) merged as `dca15540b9fdd4a90ad725a85667b2f7ce5b1677`. [Release PR #41](https://github.com/nxxxsooo/open-annotate/pull/41) merged as `95cc2f003b3162a29f9d57d7f669808425b37114`, tagged `v0.29.0`. Browser protocol remains 13. |
| Checks | `npm run check:tui`, `npm run check` (194 Node tests, 101-file pack dry-run), Paseo tests (23), GUI unit tests (23) and `npm run test:gui` (17 steps; one earlier run timed out on the Mermaid step before the worktree's reviewer was built and passed once it was). CI passed all jobs for [PR #40](https://github.com/nxxxsooo/open-annotate/actions/runs/48511732574), [PR #41](https://github.com/nxxxsooo/open-annotate/actions/runs/48512883124) and the [tagged main commit](https://github.com/nxxxsooo/open-annotate/actions/runs/48514736418). |
| Publish | [Trusted publish run 48514751639](https://github.com/nxxxsooo/open-annotate/actions/runs/48514751639) succeeded with signed provenance at [transparency log index 4328792853](https://search.sigstore.dev/?logIndex=4328792853). [GitHub Release v0.29.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.29.0). The tarball took several minutes to become installable. |
| Registry | npm `latest` is `0.29.0` with the tagged `gitHead`, 106 files. |
| Maintainer install | `opencode plugin update` then `opencode reload`; the plugin list reports `0.29.0` and the bundled darwin-arm64 reviewer reports `0.29.0`. The three `toolbar_image*` keys were removed from the maintainer's `tui.toml`, which the new reviewer reads without error. |

The Paseo plugin still pins `@nxxxsooo/open-annotate@0.25.0`. No live model
turn, daily Chrome profile or installed Safari UI was exercised.

## 0.28.0 — Review replies and documents in OpenCode Desktop — 2026-12-10

Mingjian tried the desktop side-panel review, approved it, and asked to ship it
as the formal installation. `/annotate`, `/annotate-file`, `/annotate-pick`
and `/annotate-selection` open a side-panel tab drawn by OpenCode's own
Markdown renderer; selected text and clicked Mermaid targets take the
reviewer's presets, and Send delivers the reviewer's own feedback text to the
session the review was opened from. Includes the 0.26.0 drawn renderer and the
0.27.0 every-node-and-statement targets (no Mermaid work was left out).

| Surface | Verified state |
|---|---|
| Source | [Review PR #39](https://github.com/nxxxsooo/open-annotate/pull/39) merged as `0c673d186ea3a057caf30b3a7456a729046803e`, tagged `v0.28.0`. Browser protocol remains 13. |
| Checks | `npm run check:tui` (458 Rust tests), `npm run check` (194 Node tests, 106-file pack dry-run), `npm run test:gui` (17 steps) and `npm run build:tui` passed on the branch; the built darwin-arm64 reviewer reports `0.28.0`. [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/48467445113) and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/48468186529) passed all eight jobs on the first attempt. |
| Publish | [Trusted publish run 48469461201](https://github.com/nxxxsooo/open-annotate/actions/runs/48469461201) succeeded. npm `latest` is `0.28.0` with the tagged `gitHead` and signed provenance at [transparency log index 4323347467](https://search.sigstore.dev/?logIndex=4323347467). [GitHub Release v0.28.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.28.0). The tarball took a few minutes to become installable after the PUT. |
| Registry | npm `@nxxxsooo/open-annotate@latest` resolved to `0.28.0`. |
| Maintainer install | The live OpenCode entry was pointed back from the desktop-gui worktree to `@nxxxsooo/open-annotate@latest`; after `opencode reload` the service installed `0.28.0` (bundled darwin-arm64 reviewer reports `0.28.0`, plugin active with server, TUI and GUI parts). Published-package TUI smoke passed its review round trips and stopped at the blank-session model variant assertion, the same known base failure recorded for 0.25.0. |

The Paseo plugin still pins `@nxxxsooo/open-annotate@0.25.0`; its registry
listing was not updated. The desktop panel was additionally verified in an
isolated OpenCode Desktop 2.5.1 copy (own data, no model turn). No live model
turn, daily Chrome profile or installed Safari UI was exercised for this
release.

## 0.27.0 — Comment on every Mermaid node and statement — 2026-12-10

Mingjian tried the dev build in OpenCode and Herdr, asked for the floating
toolbar on a clicked target instead of a shortcut, tried that, and approved
shipping. Every Mermaid node and every statement is annotatable from the drawn
TUI view: exact hit regions for flowcharts, sequences and states, state-diagram
targets with context, a source-line target for every other statement of any
diagram kind, and the toolbar raising above a clicked target with every action
saved under the Mermaid anchor.

| Surface | Verified state |
|---|---|
| Source | [Release PR #38](https://github.com/nxxxsooo/open-annotate/pull/38) merged as `b2205d22317d2a22f9e3b643558717b1657f26b6`, tagged `v0.27.0`. Browser protocol remains 13. |
| Checks | `npm run check:tui` (444 Rust tests), `npm run check` (165 Node tests, 95-file pack dry-run) and `npm run build:tui` passed locally; the built darwin-arm64 reviewer reports `0.27.0`. [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/48462890369) and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/48463432685) passed all eight jobs on the first attempt. |
| Publish | [Trusted publish run 48464131130](https://github.com/nxxxsooo/open-annotate/actions/runs/48464131130) succeeded. npm `latest` is `0.27.0` with the tagged `gitHead` and signed provenance. [GitHub Release v0.27.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.27.0). |
| Registry | npm `@nxxxsooo/open-annotate@latest` resolved to `0.27.0`. |
| Maintainer install | Main checkout at the tag rebuilt; its darwin-arm64 reviewer reports `0.27.0`. The live OpenCode entry currently resolves the desktop-gui worktree (reviewer `0.26.0`), so `/annotate` still runs the old build until the entry is pointed back. |

The Paseo plugin still pins `@nxxxsooo/open-annotate@0.25.0`; its registry
listing was not updated. Isolated tmux runs and snapshots verified the drawn
view, the `D` list and the toolbar; no live model turn, daily Chrome profile or
installed Safari UI was exercised for this release.

## 0.26.0 — Mermaid drawn as in OpenCode — 2026-12-09

Mingjian compared the reviewer with the OpenCode conversation under Dracula and
asked to ship. The TUI draws Mermaid with OpenCode's vendored `packages/merman`
renderer (upstream `bed8b00`) through `scripts/mermaid-render.mjs` and Node.js,
and drawn nodes, participants, labeled links and messages take comments.

| Surface | Verified state |
|---|---|
| Source | [Rendering PR #36](https://github.com/nxxxsooo/open-annotate/pull/36) merged as `b99451b123690faaf5cc1ae9ae9aec38960a02b0`. [Release PR #37](https://github.com/nxxxsooo/open-annotate/pull/37) merged as `cf91a6cacead1a7bde899baa054ccd1f71212c55`, tagged `v0.26.0`. Browser protocol remains 13. |
| Checks | `npm run check:tui`, 154 root Node tests and the package dry-run passed locally. CI passed for [PR #36](https://github.com/nxxxsooo/open-annotate/actions/runs/48256047098), [PR #37](https://github.com/nxxxsooo/open-annotate/actions/runs/48258845289), and the [tagged main commit](https://github.com/nxxxsooo/open-annotate/actions/runs/48260611821); the main run needed attempt 3 after two macOS arm64 jobs were cancelled with no runner assigned. |
| Publish | [Trusted publish run 48267011720](https://github.com/nxxxsooo/open-annotate/actions/runs/48267011720) passed on its first attempt with signed provenance at [transparency log index 4306468791](https://search.sigstore.dev/?logIndex=4306468791). [GitHub Release v0.26.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.26.0). |
| Registry | npm `latest` is `0.26.0` with the tagged `gitHead` and 100 files. The tarball contains all five native reviewers, `scripts/mermaid-render.mjs` and `vendor/merman/LICENSE`; its renderer drew a flowchart under Node and its darwin-arm64 reviewer reports `0.26.0`. |
| Maintainer install | OpenCode resolves the main checkout at the tag; its rebuilt darwin-arm64 reviewer reports `0.26.0`. |

The Paseo plugin still pins `@nxxxsooo/open-annotate@0.25.0`; its registry
listing was not updated. The live OpenCode session, Chrome and Safari UIs were
not exercised for this release.

## 0.25.0 — Mermaid diagram review — 2026-12-05

| Surface | Verified state |
|---|---|
| Source | [Mermaid PR #33](https://github.com/nxxxsooo/open-annotate/pull/33) and [release PR #34](https://github.com/nxxxsooo/open-annotate/pull/34) merged. The release is tagged `v0.25.0` at `2a9903becab3f946f5ad4694907e15a8c7eef73d`. Browser protocol is 12. |
| Checks | The [merged-commit CI run](https://github.com/nxxxsooo/open-annotate/actions/runs/47522964444) passed all five native builds, Safari, and Chrome, including fixture delivery of Mermaid node, edge, message, and source-line notes. The full OpenCode 2.4.4 smoke suite stops at the home-session model variant assertion, which also fails on the unchanged base. |
| Publish | [Trusted Publishing run 47523443642](https://github.com/nxxxsooo/open-annotate/actions/runs/47523443642) succeeded. npm `latest` points to `0.25.0`, with the release commit and signed provenance. [GitHub Release](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.25.0). |
| Safari | The locally signed Safari companion and its registered extension both report `0.25.0`. The Safari UI was not exercised. |

## Paseo registry listing — 2026-12-05

[PR #31](https://github.com/nxxxsooo/open-annotate/pull/31) merged as `af58352cd5496c8e03fb3e87f5024265c57f5147` with the listing metadata and the pinned `@nxxxsooo/open-annotate@0.24.0` reviewer. An isolated Paseo 0.19.0 daemon installed `git:nxxxsooo/open-annotate:paseo` from the branch head, ran the manifest build and reached `running`. Submission [getpaseo/plugins#4526](https://github.com/getpaseo/plugins/issues/4526) produced review [#4527](https://github.com/getpaseo/plugins/pull/4527), approved by `paseo-bot` and merged as `a76667acefb2f29fdc05e072244bceaa9b72b086`. [`nxxxsooo/open-annotate`](https://paseo.sh/plugins/nxxxsooo/open-annotate) pins `af58352` under `paseo/`, with review `passed_with_notes` (score 3; the native reviewer was inspected, not run) and health `excellent`. The registry serves both overviews, the icon and the split-review screenshot.

## 0.24.0 — Cover the chat while reviewing in Paseo — 2026-12-03

Mingjian tried Cover in the live Paseo 0.19.0 desktop app with Dracula on
2026-12-03 and approved shipping. Cover opens the reviewer in the conversation
pane; the right-hand Split remains the default. The setting applies to the
next review.

| Surface | Verified state |
|---|---|
| Source | [Cover PR #26](https://github.com/nxxxsooo/open-annotate/pull/26) merged as `51d84f120ee95eb2d33330ec0da11f757da25fbf`. [Release PR #29](https://github.com/nxxxsooo/open-annotate/pull/29) merged as `dec72635ce811ec7c3c880bf5ac7b213043da945`, tagged `v0.24.0`. Browser protocol remains 11. |
| Checks | Native build, formatting and Clippy, 409 Rust tests, 154 root Node tests, Paseo typecheck and 23 plugin tests, package dry-run, and 23 isolated OpenCode smoke scenarios passed locally. CI passed for the [Cover PR](https://github.com/nxxxsooo/open-annotate/actions/runs/47095389386), [Cover merge](https://github.com/nxxxsooo/open-annotate/actions/runs/47096248341), [release PR](https://github.com/nxxxsooo/open-annotate/actions/runs/47097448588), and [tagged main commit](https://github.com/nxxxsooo/open-annotate/actions/runs/47098446223). |
| Publish | [Trusted publish run 47099565520](https://github.com/nxxxsooo/open-annotate/actions/runs/47099565520) passed on its first attempt. npm exchanged the GitHub ID token (HTTP 201) and recorded signed provenance at [transparency log index 4228620321](https://search.sigstore.dev/?logIndex=4228620321). [GitHub Release v0.24.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.24.0) includes install and update commands. |
| Registry | npm `latest` is `0.24.0` with the tagged `gitHead`. The 90-file tarball matched npm’s SHA-512 and SHA-1. It contains all five native executables and 15 Paseo files, including the settings screen. |
| Paseo registry install | A fresh, isolated Paseo 0.19.0 daemon loaded the npm plugin as `running`. The package resolver selected the bundled darwin-arm64 reviewer (`0.24.0`), and the settings RPC returned the default `split`. The daemon was stopped and its home removed. |
| Maintainer install | OpenCode resolves the local checkout at the tag; its rebuilt reviewer reports `0.24.0`. The Paseo desktop app was launched in the background, and the plugin was switched from the development worktree to the main checkout. The daemon reported `running` and `Plugin ready`. The prior placement read `split`; it was restored and verified by RPC. |

Phone placement was covered by layout unit tests; a live phone and its
terminal focus were not tested. Fresh-install defaults and settings writes
were tested against isolated daemons. The maintainer daemon was used to
verify placement preservation during reinstall. The isolated OpenCode
smoke scenarios used the release checkout and did not resume a live model
turn. The installed Safari UI and the daily Chrome profile were not exercised.

## 0.23.0 — Paseo plugin and data paths — 2026-12-03

On 2026-12-03, Mingjian tried the first design in Paseo 0.18.2. The
`annotate-tui …` tab used Dracula colors, and `q` delivered two annotations to
the originating OpenCode agent. He rejected the separate tab, the lack of return
focus after `q`, and the separate Annotate panel.

He then tried the shipped design in Paseo 0.19.0. `/annotate` opened a right-hand
split with Dracula colors and the tab title `annotate-t…`. There was no Annotate
panel. He confirmed both `q` and `Ctrl+C` and approved shipping. Paseo’s default
code font produced gaps in CJK text; both READMEs document how to select a
monospace code font with double-width CJK glyphs.

| Surface | Verified state |
|---|---|
| Source | [Split PR #25](https://github.com/nxxxsooo/open-annotate/pull/25) merged as `ff930a7dc98e4cd812ba3f6613e883720fec7c5d`. [Release PR #27](https://github.com/nxxxsooo/open-annotate/pull/27) merged as `cdaa3e05fc3a37ec64e80488bb0737689e816067`, tagged `v0.23.0`. The release also includes [PR #22](https://github.com/nxxxsooo/open-annotate/pull/22), which moved configuration and data to the `open-annotate` paths. Browser protocol remains 11. |
| Checks | Native build, 409 Rust tests, 152 Node tests, package dry-run, 61 isolated Chrome scenarios, and 23 isolated OpenCode smoke scenarios passed. CI passed for the [split PR](https://github.com/nxxxsooo/open-annotate/actions/runs/47072658928), [split merge](https://github.com/nxxxsooo/open-annotate/actions/runs/47073797900), [release PR](https://github.com/nxxxsooo/open-annotate/actions/runs/47077757709), and [tagged main commit](https://github.com/nxxxsooo/open-annotate/actions/runs/47085148769). |
| Publish | [Trusted publish run 47085808849](https://github.com/nxxxsooo/open-annotate/actions/runs/47085808849) and [GitHub Release v0.23.0](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.23.0). |
| Registry | npm `latest` is `0.23.0` with the tagged `gitHead`. The 88-file tarball matched npm’s SHA-512 and SHA-1 and the package reconstructed from tagged source and all five publish artifacts. It contains 13 Paseo runtime files. All 23 isolated OpenCode smoke scenarios passed from the published package. |
| Paseo registry install | `paseo plugin install npm:@nxxxsooo/open-annotate:paseo` loaded in an isolated Paseo 0.19.0 daemon and opened a review using the package’s bundled darwin-arm64 reviewer. |
| Maintainer install | OpenCode resolves the main checkout; its rebuilt darwin-arm64 reviewer reports `0.23.0`. At release time, the maintainer’s Paseo used the separate 0.24 cover-mode development build from `.worktrees/paseo-cover`. |

Only Mingjian exercised live Paseo. The isolated daemon verified document review,
hook-injected environment, PTY `q` delivery to a mock agent, and `Ctrl+C` draft
recovery and release without sending. Layout tests covered phone placement;
the phone UI and Command Center were not exercised live. Release smoke tests
did not resume a live model turn or use the daily Chrome profile or installed Safari UI.

## 0.22.2 — Comment box without key hints — 2026-12-03

| Surface | Verified state |
|---|---|
| Source | [Release PR #21](https://github.com/nxxxsooo/open-annotate/pull/21) merged as `ee56b6c6f94207ea12be106cfad7f3274f781505`, tagged `v0.22.2`. The TUI comment box shows no key hints; its shortcuts and browser protocol 11 are unchanged. |
| Checks | The native build, Rust checks, 133 Node tests, package dry-run, 61 isolated browser scenarios, and 23 isolated OpenCode smoke scenarios passed locally. [Release PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/47017290400) and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/47018072932) passed. |
| Publish | [Publish run 47019113618](https://github.com/nxxxsooo/open-annotate/actions/runs/47019113618) passed on attempt 2 after the first attempt's macOS arm64 job timed out before a runner started it. npm exchanged the GitHub ID token (HTTP 201) and signed provenance at [transparency log index 4224639114](https://search.sigstore.dev/?logIndex=4224639114). [GitHub Release v0.22.2](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.22.2). |
| Registry | `@nxxxsooo/open-annotate@latest` resolved to `0.22.2` with the tagged `gitHead`. The downloaded archive matched npm's SHA-512 and SHA-1, and all 75 files and executable bits matched the package built from tagged source and the five publish artifacts. All 23 isolated smoke scenarios passed with the published plugin and reviewer. |
| Maintainer install | The linked checkout fast-forwarded to the tag before this receipt. `opencode plugin list` resolves the checkout. Its rebuilt darwin-arm64 reviewer reports `0.22.2` and contains neither `enter saves` nor `esc cancels`. |

## 0.22.1 — First full npm release as Open Annotate — 2026-12-02

| Surface | Verified state |
|---|---|
| Source | [PR #18](https://github.com/nxxxsooo/open-annotate/pull/18) migrated the browser harness to installed Chrome over CDP. [PR #19](https://github.com/nxxxsooo/open-annotate/pull/19) fixed workspace-button replacement and off-page Edit during overlapping reads. [Release PR #20](https://github.com/nxxxsooo/open-annotate/pull/20) merged as `4c9adda18faf0b007c600969fb8fb5a0c25a8189`, tagged `v0.22.1`. Browser protocol remains 11. |
| Checks | 133 Node tests, 61 isolated browser scenarios, Rust checks, package dry-run and 23 isolated smoke scenarios passed locally. [Release PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/46856120772) and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/46858092199) passed; main's browser job initially timed out without starting a step. |
| Publish | After the maintainer saved the GitHub Actions publisher connection for `publish.yml`, [run 46875717840](https://github.com/nxxxsooo/open-annotate/actions/runs/46875717840) succeeded on its first attempt. npm exchanged the GitHub ID token (HTTP 201), signed provenance and recorded it at [transparency log index 4215862142](https://search.sigstore.dev/?logIndex=4215862142). [GitHub Release v0.22.1](https://github.com/nxxxsooo/open-annotate/releases/tag/v0.22.1). |
| Registry | `@nxxxsooo/open-annotate@latest` resolved to `0.22.1` with the tagged `gitHead`. Downloaded tarball SHA-512 and SHA-1 matched npm; the signed provenance statement identified the package digest, commit, workflow and run. All 23 smoke scenarios passed with the registry plugin and binary. |
| Maintainer install | The linked checkout fast-forwarded to the tag before this receipt. The existing README and TUI edits were restored and their diff hunks verified. `opencode plugin list` resolved the checkout, and the published darwin-arm64 reviewer reported 0.22.1. |

An idle unpacked Chrome companion can now detect the manifest increase from
0.22.0 to 0.22.1 while the panel is open and connected. With pending work,
finish the review and click **Reload Annotate**. The daily Chrome profile, a
live model turn and the installed Safari UI were not exercised.

## 0.22.0 — Source tag only — 2026-12-02

[PR #17](https://github.com/nxxxsooo/open-annotate/pull/17) added element identity
and verified phrase pins to the rename from PR #16. Both [PR CI](https://github.com/nxxxsooo/open-annotate/actions/runs/46815639573)
and [main CI](https://github.com/nxxxsooo/open-annotate/actions/runs/46816484086)
passed before `v0.22.0` was pushed at 13:26 HKT on `e9c87ae8c60b0e7a5f94dea03be5aa174f25588c`.
All four attempts of [publish run 46817137775](https://github.com/nxxxsooo/open-annotate/actions/runs/46817137775)
failed at the npm upload (E404). The maintainer later confirmed the package
had no Trusted Publisher connection. The tag is unchanged; there is no npm
0.22.0 or GitHub Release for that tag. Install 0.22.1 for these changes.

## 0.21.1 — AGY review in Herdr.app — 2026-11-27

Mingjian tested `/annotate` in an AGY pane in Herdr.app on 2026-11-26 at
21:03 local time. The reviewer opened with no model step, and “Looks good”
returned to the same conversation at transcript step 104. He approved shipping
on 2026-11-27. In a separate throwaway sub-agent test (`bc886b4c…`), the
reviewer opened in the host tab without taking focus, and Ctrl+S delivered a
note to that conversation as explicit user input. A floating peek for a
sub-agent the person is viewing remains unverified: Herdr.app 0.1.18 does not
identify the shown or peeked child in its status. Browser protocol remains 11.

| Surface | Verified state |
|---|---|
| Source | [PR #15](https://github.com/nxxxsooo/opencode-annotate/pull/15), accepted commits `70e7216` through `951aace`, release prep `9eaffe5`, merged/tagged commit `4375dc2c299b727150876adbb78456f4c5ecd9cd` (`v0.21.1`). |
| Local checks | Native reviewer build, formatting/Clippy and 405 Rust tests, `npm run check` (133 Node tests and a 71-file host-only pack dry-run), and all 23 isolated OpenCode smoke scenarios passed. |
| CI | [PR run `45925570621`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45925570621) and [main run `45926167927`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45926167927) passed all five native targets, the Safari build and package checks. |
| Publish / GitHub Release | [Trusted publishing run `45926624330`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45926624330) succeeded; [GitHub Release v0.21.1](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.21.1) is public. All five native artifact ZIPs matched their Actions SHA-256 digests. |
| Registry | npm `@nxxxsooo/opencode-annotate@0.21.1` is `latest`. The 75-file archive matched registry SHA-512/SHA-1, `gitHead` and verified signed provenance for the tagged commit and publish run. Package and extension versions are 0.21.1 and browser protocol is 11. All file bytes and executable bits matched the package reconstructed from tagged source and the five publish artifacts. All 23 isolated OpenCode smoke scenarios also passed with the published plugin and reviewer. |
| Maintainer install | `opencode plugin list` resolves this checkout, fast-forwarded to the tagged commit before this docs-only receipt. Its rebuilt `tui/bin/darwin-arm64/annotate-tui` reports 0.21.1. |
| AGY / Herdr | All three AGY hooks, the `annotate` skill symlink and the enabled Herdr manifest resolve this checkout. No live pane was driven during release verification. |

## 0.21.0 — Chrome companion setup and updates — 2026-11-26

Mingjian tried the Chrome companion change and confirmed “works now.” OpenCode
and AGY guide setup when the companion is missing or disabled. Browser protocol
11 adds automatic reload for idle unpacked installations when their manifest
version increases. A one-time reload enables the feature on older installations.

| Surface | Verified state |
|---|---|
| Source | Accepted change `e60584e`; release prep and tag target `9a09cba3ac22b8193e60f8e55648cdba321c9a4c` (`v0.21.0`). |
| Local checks | Native reviewer build, formatting/Clippy, 405 Rust tests, `npm run check` (120 Node tests and a 70-file host-only pack dry-run), the package verifier regression, 23 isolated OpenCode smoke scenarios and 59 isolated Chromium scenarios passed. |
| CI | [Accepted-change run `45785004503`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45785004503) and [release-prep run `45785765050`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45785765050) passed all five native targets, the Safari build and package checks. |
| Publish / GitHub Release | [Trusted publishing run `45786518728`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45786518728) succeeded; [GitHub Release v0.21.0](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.21.0) is public. All five native artifact ZIPs matched their Actions SHA-256 digests. |
| Registry | npm `@nxxxsooo/opencode-annotate@0.21.0` is `latest`. The 74-file archive matched registry SHA-512/SHA-1, `gitHead` and signed provenance for the tagged commit, package and extension version 0.21.0, and browser protocol 11. All file bytes and executable bits matched the package reconstructed from the tagged source and the five publish artifacts. All 23 isolated OpenCode smoke scenarios passed again using the published plugin and reviewer. |
| Maintainer install | `opencode plugin list` resolves this checkout at the tagged commit before this docs-only receipt. Its rebuilt `tui/bin/darwin-arm64/annotate-tui` reports 0.21.0, and the unpacked companion directory on disk is at 0.21.0. |
| AGY / Herdr | The three AGY hook paths, skill symlink and on-disk linked Herdr manifest point to this checkout. |

No live model turn, daily Chrome reload, live AGY/Herdr pane or installed Safari
UI was exercised during release verification.

## 0.20.1 — Send AGY notes on quit — 2026-11-24

Mingjian dev-tested the build in real AGY/Herdr on 2026-11-24, confirmed that
sending reached the session, and approved shipment. The live test used the
model-invoked path because the slash hook logged “Herdr reports no AGY session.”
The hook-injected UI step is covered by unit tests, not a live run. The unfocused
split was verified only in an isolated Herdr probe. Browser protocol remains 10.

| Surface | Verified state |
|---|---|
| Source | [PR #14](https://github.com/nxxxsooo/opencode-annotate/pull/14), fix `69f2549`, release prep `9f61a91`, merged/tagged commit `2734be2e003fed988586af390f3aff604a0d4185` (`v0.20.1`). |
| Local checks | Native reviewer build, formatting/Clippy, 405 Rust tests, `npm run check` (114 Node tests and a 68-entry host-only pack dry-run), and 23 isolated OpenCode smoke scenarios passed. |
| CI | [PR run `45406052685`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45406052685) and [main run `45407175303`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45407175303) passed all five native targets, the Safari build, and package checks. |
| Publish / GitHub Release | [Trusted publishing run `45408058117`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45408058117) passed with signed provenance; [GitHub Release v0.20.1](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.20.1) is public. |
| Registry | npm `@nxxxsooo/opencode-annotate@0.20.1` is `latest`. The downloaded archive has 72 entries, matching SHA-512 integrity and `gitHead` `2734be2`, package and extension version 0.20.1, protocol 10, and all five native executables matching the publish artifacts byte for byte. All 23 isolated smoke scenarios passed using the published plugin and reviewer. |
| Maintainer install | `main` was fast-forwarded to the tag before this docs-only receipt. `opencode plugin list` still resolves this checkout, and its rebuilt darwin-arm64 reviewer reports 0.20.1. |
| AGY / Herdr | The three AGY hooks, skill symlink, and linked Herdr manifest still resolve this checkout. No config changes or live pane actions were needed. |

Post-release smoke tests did not resume a model turn or exercise the daily Chrome
profile or installed Safari UI.

## 0.20.0 — AGY reviews in Herdr — 2026-11-24

Mingjian tested `/annotate` in AGY inside Herdr, including the native overlay
and full-size Kitty toolbar images, and approved the release. Browser protocol
remains 10.

| Surface | Verified state |
|---|---|
| Source | [PR #13](https://github.com/nxxxsooo/opencode-annotate/pull/13), source `d31e534`, merged/tagged commit `2497bd5a438b33947fd73aeb9b9ffbd9cfca4409` (`v0.20.0`). |
| Local checks | Native reviewer build, formatting/Clippy, 405 Rust tests, `npm run check` (113 Node tests and a 68-entry host-only pack dry-run), and 23 isolated OpenCode smoke scenarios passed. |
| CI | [PR run `45364882021`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45364882021) and [main run `45368768279`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45368768279) passed all five native targets, the Safari build, and package checks. The PR run initially timed out waiting for a hosted macOS arm64 runner; the failed jobs passed on retry without source changes. |
| Publish / GitHub Release | [Trusted publishing run `45370257518`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45370257518) passed with signed provenance; [GitHub Release v0.20.0](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.20.0) is public. |
| Registry | npm `@nxxxsooo/opencode-annotate@0.20.0` is `latest`. The downloaded archive has 72 entries, matching SHA-512 integrity and `gitHead` `2497bd5`, package and extension version 0.20.0, protocol 10, and all five native executables matching the CI artifacts byte for byte. All 23 isolated smoke scenarios passed using the published plugin and reviewer. |
| Maintainer install | `opencode plugin list` still resolves the local main checkout. It was fast-forwarded to the tag before this docs-only receipt, and its rebuilt darwin-arm64 reviewer reports 0.20.0. |
| AGY / Herdr | Backed up and repointed the AGY hooks, skill symlink, and linked Herdr manifest to the main checkout. Herdr reloaded config without a restart; the loaded commands, harmless hook invocations and AGY status verified the new paths. Removed the trial worktree and cache, the feature branch locally and remotely, and the local toolbar branch and pre-rebase backup ref. |

Post-release smoke tests did not drive live AGY or Herdr panes, resume a model
turn, or exercise the installed Safari UI or the daily Chrome profile.

## 0.19.0 — Annotate files — 2026-11-23

Mingjian tried `/annotate-file` in a real OpenCode session and confirmed “works,
ship.” The command uses OpenCode's `@` file search to pick text and config files
in the current session directory. Browser protocol remains 10.

| Surface | Verified state |
|---|---|
| Source | [PR #12](https://github.com/nxxxsooo/opencode-annotate/pull/12), source `ddcf616`, merged/tagged commit `623a2ba58712f9ad43d1532c8f1d44935f84c03e` (`v0.19.0`). |
| Local checks | Native reviewer build, formatting/Clippy and 403 Rust tests, `npm run check` (105 Node tests and a 64-entry host-only pack dry-run), and 23 isolated OpenCode smoke scenarios passed. |
| CI | [PR run `45154937114`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45154937114) and [main run `45155888691`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45155888691) passed all five native targets, the Safari build, and package checks. |
| Publish / GitHub Release | [Trusted publishing run `45156601992`](https://github.com/nxxxsooo/opencode-annotate/actions/runs/45156601992) passed; [GitHub Release v0.19.0](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.19.0) is public. |
| Registry | npm `@nxxxsooo/opencode-annotate@0.19.0` is `latest`. The downloaded archive has 68 entries, matching SHA-512 integrity and `gitHead` `623a2ba`, package and extension version 0.19.0, protocol 10, and all five native executables. All 23 isolated smoke scenarios also passed with the published plugin and reviewer. |
| Maintainer install | `opencode plugin list` resolves the same local checkout, fast-forwarded to the tagged `main` commit before this docs-only receipt. The rebuilt darwin-arm64 reviewer reports 0.19.0. Plugin configuration was left unchanged, and the merged feature branch was deleted locally and remotely. |

The smoke tests did not resume a live model turn or exercise the installed
Safari UI or the maintainer's daily Chrome profile.

## 0.18.0 — Select page areas — 2026-11-20

Prepared from `feat/browser-area-select` on top of 0.17.1. Mingjian dev-tested
area selection and adjustable markers in Chrome on 2026-11-20, confirmed
“没问题了” and chose to release 0.17.1 before 0.18.0. Unpublished hc work
remains excluded.

**Select area** captures page coordinates, visible text and element selectors
without taking a screenshot. Unsent area markers stay visible and adjustable
over the page and modal drawers. Reload the Chrome extension and restart
OpenCode after updating for browser protocol 10.

| Surface | Verified state |
|---|---|
| Source | [PR #11](https://github.com/nxxxsooo/opencode-annotate/pull/11), source `ab039f8`, merged/tagged commit `aa070fbffbe29b3673043a1c36f268ed4f8de941` (`v0.18.0`). |
| Local checks | Local TUI build, formatting/Clippy and 403 Rust tests, `npm run check` (96 Node tests and a 64-entry host-only pack dry-run), the package verifier regression, and 23 isolated OpenCode smoke scenarios pass. All 57 isolated Chromium scenarios pass twice after fixing the stale-note-button race. |
| CI | PR run `44691993177`, main run `44692427016` and publish run `44692843264` succeeded, including all five native targets, Safari's converter/Xcode gate and package checks. |
| Publish / GitHub Release | npm `@nxxxsooo/opencode-annotate@0.18.0` is `latest` through trusted publishing; [GitHub Release v0.18.0](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.18.0) is public. |
| Registry | Downloaded archive has 68 entries, matching SHA-512 integrity and `gitHead` `aa070fb`, package and extension version 0.18.0, protocol 10 and all five native executables. All 23 isolated OpenCode smoke scenarios also pass from the downloaded package. |
| Maintainer install | `opencode plugin list` resolves the same local checkout, fast-forwarded to the released `main` commit before this docs-only receipt. The bundled darwin-arm64 reviewer reports 0.18.0. The merged feature branch was removed locally and remotely. |

The first integrated Chromium run exposed an off-page Edit race: while the
panel switched through a tab that had not been granted access, stale note
buttons could read an empty page state. Note controls now require a valid page
state, and the regression checks both the disconnected transition and off-page
Edit after reconnection. The modal regression checks actual painting, marker
activation and dragging above a nested dialog.

Isolated tests do not verify a live model turn, the installed Safari UI or a
reload of the maintainer's daily Chrome profiles.

## 0.17.1 — picking inside modal drawers — 2026-11-16

Prepared from public `origin/main` (`bbc4282`) in an isolated release worktree.
The candidate includes the reviewed modal-overlay fix and browser regressions,
plus the Herdr 0.9.5 pane-placement update. Unpublished hc development remains
excluded.
Mingjian explicitly authorized patch release and local-install verification.

The annotation overlay uses the browser top layer so highlights, markers and
reveal outlines remain visible over modal dialogs, including nested dialogs,
dialog reopen and same-origin frames. It remains pointer-transparent; existing
notes and protocol 8 are unchanged. Reload the Chrome extension and refresh
pages already using annotation tools after updating; saved notes are preserved.

| Surface | Verified state |
|---|---|
| Source | [PR #10](https://github.com/nxxxsooo/opencode-annotate/pull/10), source `adc523d`, merged/tagged commit `9eac8d2bd5b6f0d5978b5ddc9b710cb863556959` (`v0.17.1`). |
| Local checks | Local TUI build, formatting/Clippy and 403 Rust tests, `npm run check` (96 Node tests and a 64-entry host-only pack dry-run), all 23 isolated OpenCode smoke scenarios and all 53 isolated Chromium scenarios pass. |
| CI | PR run `44326062984`, main run `44689640051` and publish run `44690836883` succeeded, including all five native targets, Safari's converter/Xcode gate and package checks. |
| Publish / GitHub Release | npm `@nxxxsooo/opencode-annotate@0.17.1` was verified as `latest` through trusted publishing before 0.18.0 superseded it; [GitHub Release v0.17.1](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.17.1) is public. |
| Registry | Downloaded archive has 68 entries, matching SHA-512 integrity and `gitHead` `9eac8d2`, package and extension version 0.17.1, protocol 8 and all five native executables. All 23 isolated OpenCode smoke scenarios also pass from the downloaded package. |
| Maintainer install | The checkout stayed on the area-selection development branch during this publication and advanced to `main` with 0.18.0. The clean 0.17.1 release worktree and its remote branch were removed after verification. |

Isolated browser and smoke tests do not drive daily Chrome profiles or real
model turns.

## 0.17.0 — clear the round — 2026-11-13

Prepared from public `origin/main` (`889837b`) in the isolated `release/0.17.0`
worktree, cherry-picking Clear commit `feb4d57`. Acceptance basis: Mingjian
dev-tested the feature, 2026-11-13, and confirmed “发吧”. The live development
checkout and its unreleased hc work are untouched; no hc changes are included.

The notes-header **Clear** removes every unsent note across the round, and each
page group has its own **Clear**. One **Undo** restores the whole removed batch.
Drafts, delivered history and **Restore last round** remain intact. Dropping a
pending retry batch requires inline confirmation. Reload the Chrome extension
and restart OpenCode after updating for browser protocol 8.

| Surface | Verified state |
|---|---|
| Source | [PR #9](https://github.com/nxxxsooo/opencode-annotate/pull/9), source `28b2760` (feature `1c447dc`, cherry-picked from `feb4d57`), merged/tagged commit `012effc305e6d773b54882a27ac912832df44e58` (`v0.17.0`). |
| Local checks | `npm ci`, Cargo lock refresh, local 0.17.0 `build:tui`, formatting/Clippy and all 403 Rust tests, `npm run check` (96 Node tests and a 64-entry host-only pack dry-run), all 23 isolated OpenCode smoke scenarios and all 52 isolated Chromium scenarios pass (Chromium on unchanged rerun). |
| CI | PR run `43350335049`, main run `43351642168` and publish run `43352650089` succeeded, including all five native targets, Safari's converter/Xcode gate and package checks. |
| Publish / GitHub Release | npm `@nxxxsooo/opencode-annotate@0.17.0` is `latest` through trusted publishing; [GitHub Release v0.17.0](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.17.0) is public. |
| Registry | Downloaded 0.17.0 archive has 68 entries, `gitHead` `012effc`, package and extension version 0.17.0, protocol 8, the `clear` worker action, no hc files and all five native executables. |
| Maintainer install | `opencode plugin list` still resolves the development checkout on `feat/hc-annotate`, which already contains this feature plus unreleased hc work. |

Isolated checks do not establish live-model continuation, native side-panel
behavior or fresh Safari UI acceptance. Only the locally built native target
is verified before CI. Smoke fixtures force `resume: false` at the API boundary;
no real session or model turn is driven.

The first Chromium run stopped at the existing off-page Edit scenario before the
new Clear checks (`#composer-title` never reached “Edit note”; the panel reported
`Cannot read properties of null (reading 'notes')`). An unchanged rerun passed
the complete suite, including Clear, batch Undo, retry confirmation, draft/history
preservation and frame regressions. No runtime or test code was changed during
release preparation. The cherry-picked feature patch matches `feb4d57` exactly;
no hunks were dropped and no unreleased hc dependencies were needed.

## 0.16.1 — picking inside frames — 2026-11-12

Prepared from `fix/frame-pick` (`2b649b7`, `6be27ad`) on current public
`origin/main` in the isolated `release/0.16.1` worktree. Acceptance basis:
Mingjian, 2026-11-12, tested the fix on a real China Unicom router admin page
and confirmed “可以用了”. The live development checkout is untouched.

This patch fixes picking and text selection in same-origin iframes, legacy
framesets and nested frames, restores reveal/markers after reload, and records
frame context in delivered Markdown. Cross-origin frames show a clear message.
Reload the Chrome extension and restart OpenCode after updating for protocol 7.

| Surface | Verified state |
|---|---|
| Source | [PR #8](https://github.com/nxxxsooo/opencode-annotate/pull/8), source `44a6a8b`, merged/tagged commit `d2dd5a0cb4c22db1ac276fe80fc88ccf428e369d` (`v0.16.1`). |
| Local checks | `npm ci`, Cargo lock refresh, local 0.16.1 `build:tui`, formatting/Clippy and 403 Rust tests, `npm run check` (96 Node tests and a 64-entry host-only pack dry-run), all 23 isolated OpenCode smoke scenarios and all 50 isolated Chromium scenarios pass (Chromium on rerun). |
| CI | PR run `43234241986` succeeded. Main run `43235446276` passed after rerunning its Safari job, which GitHub cancelled after 15 minutes without starting any step (runner never assigned; same tree had passed on the PR). Publish run `43238573226` succeeded on all five native targets, Safari and package checks. |
| Publish / GitHub Release | npm `@nxxxsooo/opencode-annotate@0.16.1` is `latest` through trusted publishing; [GitHub Release v0.16.1](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.16.1) is public. |
| Registry | Downloaded 0.16.1 archive has 68 entries, `gitHead` `d2dd5a0`, package and extension version 0.16.1, protocol 7, all-frame injection and all five native executables. |
| Maintainer install | `opencode plugin list` still resolves the development checkout on `feat/hc-annotate`, which contains this fix plus unreleased hc work and the one-click Clear (protocol 8). |

Isolated checks do not establish live-model continuation, native side-panel
behavior or fresh Safari UI acceptance. Only the locally built native target
is verified before CI.

The first Chromium run stopped at the existing connection-probe timing assertion
(`opening the destination popover must wait for the in-flight probe`); an unchanged
rerun passed the complete suite, including all frame and reinjection regressions.
No test or runtime code was changed during release preparation.
OpenCode smoke fixtures retain production continuation intent but force
`resume: false` at the API boundary; no model turn was started.

## 0.16.0 — /ref moves to Another — 2026-11-12

Prepared from public `origin/main` in the isolated `release/0.16.0` worktree.
Mingjian authorized Annotate to ship first without waiting for Another:
“不用等啊，把这边做的都搞定，然后推送发布”. This breaking release removes
conversation-reference commands and agent tools; the server entry stays for option
sync and existing `opencode.json(c)` entries remain valid. Remove obsolete
`annotate_session_*` permission rules. Another's next release provides cross-agent
`/ref` through `another setup`; stay on Annotate 0.15.0 until then if you need it.

| Surface | Verified state |
|---|---|
| Source | [PR #7](https://github.com/nxxxsooo/opencode-annotate/pull/7), source `50912a4`, merged/tagged commit `3daa6b59858bed0416d27c7a78a3519812f7fda2` (`v0.16.0`). |
| Local checks | `npm ci`, `build:tui`, formatting/Clippy and 403 Rust tests, `npm run check` (95 Node tests and pack dry-run), 23 isolated OpenCode smoke scenarios and 42 isolated Chromium scenarios pass. Package verifier regression passes; the host-only dry-run has 64 entries and no reference-only files. |
| CI | PR run `43189898806`, main run `43190629626` and publish run `43201511424` succeeded, including all five native targets, Safari's converter/Xcode gate and package checks. |
| Publish / GitHub Release | npm `@nxxxsooo/opencode-annotate@0.16.0` is `latest` through trusted publishing; [GitHub Release v0.16.0](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.16.0) is public. |
| Registry | Downloaded 0.16.0 archive has 68 entries, `gitHead` `3daa6b5`, package and extension version 0.16.0, all five native executables and no reference files. |
| Maintainer install | `opencode plugin list` still resolves the development checkout; its reference files and session tools are removed, versions and rebuilt reviewer are 0.16.0, 164 Node tests pass, and unpublished hc work is preserved. `/ref` comes from the Another dev build. |

No live model continuation, daily-profile browser interaction or fresh Safari UI
acceptance is implied by isolated smoke/browser checks.

## 0.15.0 — browser rounds and automatic connection — 2026-11-12

The accepted browser work is isolated onto current public main, preserving the public
README, demo assets, Safari build gates, toolbar images and 0.13.1/0.14.0 history.
The mixed development checkout is read-only during preparation. This candidate includes
global cross-page rounds (protocol 6 / review envelope v2), automatic host/session
registration, the destination picker, empty-session creation, disconnect/reconnect,
stable-identity retry migration, consolidated `/annotate` routing and confirmed
text/browser feedback continuation. Existing `/ref` prompt behavior remains intact.

The hc coordinator, raw-text `send-feedback` bridge action, hc tests/orchestration and
hc-only Rust labels are excluded: browser delivery has no dependency on them. Safari
build support was already released in 0.12.0 and is preserved, not listed as new work.
No local settings, artwork, credentials or private captures are included. Reload the
unpacked Chrome extension after updating so panel, worker and envelope versions match.

| Surface | Verified state |
|---|---|
| Source | [PR #6](https://github.com/nxxxsooo/opencode-annotate/pull/6), source `f6d9333`, merged/tagged commit `5d2420ea5b3a61266a1ce60240ebccc827c1c712` (`v0.15.0`). Shipped after Mingjian tested the dev build and accepted it (“可以了”). |
| Local checks | `npm ci`, local 0.15.0 `build:tui`, formatting/Clippy and all 403 Rust tests, `npm run check` (114 Node tests and package dry-run), all 42 isolated Chromium scenarios, all 23 isolated OpenCode smoke scenarios and reference smoke pass on OpenCode 2.2.7. |
| CI | PR run `43149482867`, main run `43149942056` and publish run `43150524663` succeeded, including all five native targets, Safari's converter/Xcode gate and package checks. |
| Publish / GitHub Release | npm `@nxxxsooo/opencode-annotate@0.15.0` is `latest`, published through trusted publishing with provenance; [GitHub Release v0.15.0](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.15.0) is public. |
| Registry | Downloaded 0.15.0 archive has 73 entries, `gitHead` `5d2420e`, package and extension version 0.15.0, protocol 6 and all five native executables. |
| Maintainer install | `opencode plugin list` still resolves the development checkout. Its version fields and rebuilt native reviewer are 0.15.0 and its 183 Node tests pass; unpublished hc work is preserved there. No global configuration or installed Safari app changed. |

Smoke fixtures record production `steer` / `resume: true` intent and force
`resume: false` at the API boundary; they do not prove live-model continuation.
Their isolated TUI processes use short temporary homes to keep automatic host setup
and registration away from user settings while respecting macOS socket-path limits.
Public-main fixture message-ID namespacing and Unicode-only toolbar isolation remain
intact. Safari unit fixtures now exercise the v2 per-note page payload and protocol 6.
Headless Chromium tests use an isolated profile and a background panel tab, not the
native side-panel shell or the maintainer's real Chrome sessions. Fresh Safari UI,
everyday-profile acceptance and other-platform native binaries remain unverified here.

## 0.14.0 — references as prompts — 2026-11-11

Authority: `reference-prompt-release-20261111` in [`sources.json`](../sources.json).
The user tested the development change, confirmed “it worked”, then requested shipment.
This release isolates the accepted `/ref` flow from the mixed development checkout.

The bounded conversation snapshot, optional comment and TUI annotations are delivered
as one ordinary user prompt, retaining provenance, confirmation and captured-session
targeting. **Ctrl+T** and `--tui` review the snapshot in the existing bundled reviewer.
Confirmed references use `steer` / `resume: true` in an established conversation; before
the first user message they use `resume: false`, allowing repeated references first.
From OpenCode home, session creation is deferred until confirmed delivery.

Only the required reference/snapshot integration is included. Existing `/annotate`,
`/annotate-web`, `/annotate-last`, browser registration and annotation delivery remain
unchanged. The hc coordinator, Chrome session-picker work, browser command consolidation
and other unpublished changes are excluded. Rust behavior is unchanged; native binaries
are rebuilt with version 0.14.0. No third-party artwork or local settings are distributed.

Distribution surfaces are source/tag, GitHub Release and npm with all five native
executables. The maintainer's plugin continues to load the development checkout so
unrelated unpublished work and options are preserved; its bundled reviewer is refreshed
separately. Smoke fixtures record production continuation intent before suppressing
model execution. Final CI, artifact and installation verification are recorded below
after publication.

Candidate verification: local 0.14.0 native build, all 403 Rust tests with formatting
and Clippy, all 107 Node tests, package dry-run and package-comparison regression pass.
All 21 isolated OpenCode smoke scenarios and the reference suite pass on OpenCode 2.2.7,
including whole-reference comments, prompt admission, cancellation, cross-project scope
and repeated references from home before a first message. These fixtures do not run a
model. The accepted reference runtime, formatter and unit tests match the tested
development files byte-for-byte; browser/TUI differences are version fields only.

Published receipt: [PR #5](https://github.com/nxxxsooo/opencode-annotate/pull/5) merged
as `52064e5b73a2737ccd5d34c325ddef8260eaf96f`, the immutable `v0.14.0` tag target.
PR/main/publish runs `43005528968`, `43006832084` and `43007514372` succeeded. npm
`0.14.0` is `latest`, with matching gitHead and signed-provenance metadata; the
[GitHub Release](https://github.com/nxxxsooo/opencode-annotate/releases/tag/v0.14.0)
is public. The downloaded archive passed SHA-512 integrity, all 73 package/source
entries and all five executable checks. Its reference suite and all 21 isolated
OpenCode smoke scenarios passed again, without a model turn.

The maintainer remains on the development plugin path with existing options intact.
Version fields and its locally rebuilt reviewer are 0.14.0; all 181 development-tree
Node tests, package checks and reference smoke pass. The local executable intentionally
retains unpublished development behavior and is not asserted byte-identical to CI.
No global configuration, local artwork or installed Safari app was changed. Private
logs, registry archive/checksums and the final receipt are in `.local/releases/0.14.0/`.
This receipt follow-up is documentation-only; the published tag/package remain unchanged.

| Date | Decision | Basis |
|---|---|---|
| 2026-11-11 | Release the tested reference flow as a single normal prompt, including its inline-review and fresh-session prerequisites; preserve unrelated development work. | `reference-prompt-release-20261111` in the source register; exact message IDs unavailable. |

## Public presentation follow-up — 2026-11-11

After 0.13.1 was published and the public package verified, the user authorized
restrained GitHub Markdown polish and creation of the missing landing at
<https://mjshao.fun/opencode-annotate/>. The landing lives in the existing portfolio
repository; the README remains the developer reference. Both share the verified
product facts and authentic demo captures, with optional browser setup and Safari's
copy-only boundary visible. This follow-up changes no runtime behavior and waits
for the next npm release; the published 0.13.1 package remains valid.

Authority: `annotate-public-presentation-20261111` in [`sources.json`](../sources.json).

## 0.13.1 — search discoverability — 2026-11-11

This public-surface pass is based on the published 0.13.0 source, not the mixed
development checkout. It changes README positioning, first-review instructions,
authentic demo assets and npm search metadata; runtime behavior is unchanged.
The published `/annotate-web` command, Safari's copy-only boundary and platform
verification caveats remain explicit. No competitor superiority claim is made.

GitHub's About description, relevant topics and README homepage link were updated
and re-fetched. Search engines control recrawling and ranking; a successful public
update does not establish a ranking improvement or refresh a cached snippet.
Registry metadata changes take effect only with a new npm publication.

The user explicitly approved a documentation/metadata-only 0.13.1 patch publication
after CI. Version fields change together across npm, native crates and the browser
manifest. Native binaries rebuild through the existing release workflow; the demo
captures remain accurately labeled as published 0.13.0 UI. No runtime logic changes.
The maintainer's development plugin path and options must stay intact.

Before integration, the local 0.13.1 native build, 98 Node tests, package dry-run,
21 isolated OpenCode smoke scenarios and reference suite passed. The unchanged
0.13.0 browser runtime passed all 33 headless browser scenarios during capture.
The GitHub Markdown API rendered the exact README; both local preview images decoded.
Smoke/reference fixtures suppress model execution. Cross-platform and Safari build
gates, public rendering and registry verification are checked during delivery.

| Date | Decision | Basis |
|---|---|---|
| 2026-11-11 | Improve GitHub/npm discovery and show the real review workflow before building a separate website. | `annotate-search-discoverability-20261111` in [`sources.json`](../sources.json). |

## 0.13.0 — auto-sizing reference comments — 2026-11-11

This release adds only the accepted optional `/ref` comment step and its auto-sizing
multiline editor to the 0.12.0 baseline. Long lines wrap; the field grows and shrinks
between three rows and a screen-aware limit (up to 18 rows), then scrolls. Shift+Enter
adds a line, Enter continues to the existing confirmation, and Esc/Ctrl+C cancel.
Comments remain separate from historical quotations. Captured-session targeting,
`delivery: "queue"` and `resume: false` are unchanged.

The mixed development checkout's inline reference annotations, reference-from-home,
automatic continuation, Chrome session picker and command consolidation are excluded.
Distribution is npm `@nxxxsooo/opencode-annotate@0.13.0` (five native executables), tag
and GitHub Release `v0.13.0`. CI and publication retain the native/Safari build gates.
Publishing and the maintainer's local development installation are verified separately;
the latter stays on the checkout so unrelated unpublished work and options are preserved.

Verification and release receipts are recorded privately under `.local/releases/0.13.0/`.

## 0.12.0 release baseline — 2026-11-10

The user authorized one release for the accepted compact TUI toolbar and Safari companion.
The candidate is isolated from the mixed development tree at the 0.11.1 release baseline.
It excludes unpublished reference comments, automatic feedback continuation, the Chrome
connection/session-picker redesign and command consolidation. Existing commands, including
`/annotate-web`, remain supported.

| Surface | Release contract |
|---|---|
| TUI | Four visible actions, Done/Get feedback, explicit-copy confirmation and optional external PNGs. Artwork is one row tall with original action-colored bold shortcuts. No third-party artwork, local settings or machine-specific paths are bundled. |
| Safari | Shared-source, App-Sandboxed copy-only companion; separate panel window and no native messaging/session delivery. Build locally with Xcode and an appropriate signing identity, then install. No signed/notarized Safari app is distributed. |
| Chrome | Published pairing, delivery and commands stay unchanged; only cross-browser capability/targeting adapters are added. |
| Distribution | Source/tag and GitHub Release `v0.12.0`; npm `@nxxxsooo/opencode-annotate@0.12.0` with all five native TUI executables, Safari sources and local build/install scripts. |
| Automation | CI and tag publication both require all five native TUI builds plus an ad-hoc Safari build through Apple's converter and Xcode. No signing identity or notarization credentials enter CI. |
| Local install | Preserve existing OpenCode plugin options and local artwork configuration. Verify published-package installation separately from publication; rebuild/install the Safari companion from the isolated release candidate. |

Release-request evidence: `combined-safari-toolbar-release-20261110` in
[`sources.json`](../sources.json). Safari's prior user acceptance is recorded there;
the extracted candidate passed 403 Rust tests, 97 Node tests, all 33 unchanged Chrome
scenarios, and the isolated OpenCode smoke/reference suites on OpenCode 2.2.7. The 21-scenario
smoke suite also passed with inherited dark and light colors. Fixtures use unique message
IDs and disable the maintainer's unrelated TUI plugin; no model turn is started.
Both ad-hoc and locally signed Safari builds passed, with app/extension metadata at 0.12.0
and App Sandbox enabled. The extracted Safari popup-failure path is regression-tested;
a full repeat of the user's real Safari interaction was not performed for this candidate.

## 0.11.1 release baseline — 2026-11-08

This patch fixes cursor movement in the TUI comment/edit box. Up/Down move by wrapped row
instead of only between typed newlines. Cmd+Left/Right (Super+arrow, Ctrl+A/Ctrl+E, Home/End)
go to the line start or end, Cmd+Up/Down to the comment start or end, and Option+Left/Right
(Alt+B/Alt+F, Ctrl+arrows) by word. Options, key bindings and stored annotations are unchanged.

| Surface | Release contract |
|---|---|
| Source | `2acf3b3` (fix) and `70324dc` (release) on `main`, built from a clean worktree at `3a99fe1` that excluded the unreleased browser, command, `/ref` and `tui/hosts` work; CI run 42390938027 passed all five native builds and package checks. |
| GitHub Release | `v0.11.1` at `70324dcabc25efa7162af9014adff331d319625f`, with the matching changelog and install/update commands. |
| npm | `@nxxxsooo/opencode-annotate@0.11.1` is `latest`, published with signed provenance by `publish.yml` run 42391731478 with `gitHead` `70324dc`. |
| Maintainer install | Still this checkout. `main` was moved to `70324dc` with `git reset --mixed`, keeping the uncommitted work (pre-reset diff in `.local/backups/20261108-pre-0.11.1-checkout.patch`). The checkout cannot build the TUI while `tui/hosts/src/claude/` is deleted but still declared, so `tui/bin/darwin-arm64/annotate-tui` is the release-worktree build (`--version` 0.11.1). |
| Local checks | Rust formatting/Clippy/workspace tests (4 new compose tests), 84 Node tests and the package dry-run passed. A headless tmux run of the built binary confirmed wrapped-row Up, Ctrl+A/Ctrl+E and Alt+B. OpenCode smoke tests were not run; the change is confined to TUI key handling. Real Cmd-key events in Ghostty were not exercised. |
| Previous release | `v0.11.0` at `3db40592b758413e8c102e7817cd0b2a7ebe1cfb` (what? notes and explicit copy). |

The version-specific receipt is `.local/releases/0.11.1-state.json`.

## 0.11.0 release baseline — 2026-11-05

This minor release adds **what?** (`w`) to the TUI selection toolbar and makes copying
explicit. A `what?` note stays short; sent feedback adds one instruction for all of them
(`[prompts] what` in `tui.toml`) and, when OpenCode has the skill, attaches `what`
(`whatSkill` option: another skill ID or `false`). Selecting no longer writes the clipboard;
`y` or **copy** does. Toolbar items wrap in narrow panes.

| Surface | Release contract |
|---|---|
| Source | `14b417b` (feature) and `3db4059` (release) on `main`, built from a clean worktree at `535dace` that excluded the unreleased browser, command and `/ref` work; CI run 41956061750 passed. |
| GitHub Release | `v0.11.0` at `3db40592b758413e8c102e7817cd0b2a7ebe1cfb`, with the matching changelog and install/update commands. |
| npm | `@nxxxsooo/opencode-annotate@0.11.0` is `latest`, published with signed provenance by `publish.yml` run 41956311838 with `gitHead` `3db4059`. |
| Skill | The companion `what` skill in `nxxxsooo/loop` explains annotated `what?` passages; it shipped in loop `v3.4.0` (`596ebe3`), and the maintainer's global loop skills were refreshed to that release. A live OpenCode server resolved the skill attachment into the queued prompt in an isolated session without a model turn. |
| Maintainer install | Still the local checkout in `opencode.jsonc`, which contains this release plus the unreleased work. Switch back to `@nxxxsooo/opencode-annotate@latest` once that work is released or shelved, preserving options. |
| Local checks | 84 Node tests, Rust formatting/Clippy/261 workspace tests, package dry-run and 21 isolated OpenCode smoke scenarios passed. A headless tmux run verified keyboard, mouse, rebinding and narrow-pane toolbar wrapping. On November 6 a real `what?` send from the maintainer's daily session arrived with the `what` skill loaded before the feedback, the quoted passage and one instruction section. |
| Previous release | `v0.10.4` at `11cf77c14f7f55e4bfbc101634bc16de7cb10e71` (interrupted replies). |

The version-specific receipt is `.local/releases/0.11.0-state.json`. The unpublished
October 29 `0.11.0` preparation was superseded by 0.10.1; its records are kept as
`.local/releases/0.11.0-superseded-20261029-*`.

## 0.10.4 release baseline — 2026-11-03

This patch makes an interrupted reply (finish `error` with an `aborted` error, for example
one stopped while a question tool waited) eligible for `/annotate`, `/annotate-pick` and
`/ref`. Real failures and streaming replies stay excluded. It changes no options or protocol.

| Surface | Release contract |
|---|---|
| Source | `08c09d8` (fix) and `11cf77c` (release) on `main`, built from a clean worktree that excluded the unreleased browser-startup work; CI run 41567068146 passed all five native builds and package checks. |
| GitHub Release | `v0.10.4` at `11cf77c14f7f55e4bfbc101634bc16de7cb10e71`, with the matching changelog and install/update commands. |
| npm | `@nxxxsooo/opencode-annotate@0.10.4` is `latest`, published by `publish.yml` run 41567609571 with `gitHead` `11cf77c`. |
| Maintainer install | Not updated from npm: the daily `opencode.jsonc` entry points at this checkout, which already contains the fix plus unreleased work. Switch back to `@nxxxsooo/opencode-annotate@latest` once that work is released or shelved, preserving options. |
| Local checks | Node tests, Rust checks, 21 real OpenCode smoke scenarios and the `/ref` reference smoke passed; `selectReply` accepted the real interrupted message that prompted the fix. |
| Previous release | `v0.10.3` remains at `a3c166b319d64719fac0ffcc76b227f58080cd4e` (long code lines); `v0.10.2` at `3573f37219bfab170b4f6626d95996a42bb0ff90`; `v0.10.1` at `22c9cf932153fbf0bd72702a27fb211cf0f08ea0`; `v0.10.0` at `67cd250bef6139991f947331f0e5117f12f1e95e`. |
| Retirement | The separate reviewer repository and former checkout were removed after 0.10.0 verification; `tui/` is maintained here with its original MIT notice. |

The version-specific delivery receipt in `.local/releases/0.10.4-state.json` records
the exact commit, CI and publish runs, registry integrity, installed source and smoke
evidence. Publishing and local installation must each be verified before marking it complete.

| Decision | Basis |
|---|---|
| Keep automatic review in the 0.10 series; use the pending 0.10.1 for this fix. | `auto-review-release-series` in [`sources.json`](../sources.json). |
| Ship the blank-home fix after real user testing. | `blank-home-web-acceptance` in [`sources.json`](../sources.json). |

Published tags and npm versions remain immutable. The intermediate October 29 `0.11.0`
preparation was superseded before publication; the published 0.11.0 is the November 5 release.

Private recovery material lives under `.local/retired/20261029-plannotator-tui/` (verified
Git bundle, retained local-only evidence and deletion receipt). `.local/releases/` contains
the version-specific status records and prepared release notes (`<version>-notes.md`).

The maintainer options to preserve are `inheritTheme: true`, `autoAnnotate: true`, and
`autoAnnotateThreshold: 2000` in the single `opencode.json(c)` plugin entry. There is no
duplicate CLI entry. Public automatic-review defaults are off and 2,000 Unicode characters,
with a strict greater-than threshold. A published-package install must carry these
local options over rather than reset them.

## Package identity

Open Annotate publishes as `@nxxxsooo/open-annotate` from
`nxxxsooo/open-annotate`. Versions 0.4.2 and earlier were published as
`opencode-plannotator-tui`, which is now deprecated.
The unscoped npm name `opencode-annotate` belongs to an unrelated package.

To switch the current server-plus-TUI installation from a checkout back to npm, replace
only its `package` value in the existing `opencode.json(c)` entry with
`@nxxxsooo/open-annotate@latest`, preserving its options. Update that package and verify
it with `opencode plugin list`; run `/reload` if necessary. Keep one entry, without a
duplicate in `cli.json`. For development, set the package value in `opencode.jsonc`
to the checkout's absolute path, preserve the options, and run `/reload`.

The npm package, Git tag and GitHub Release use the same semver. The maintained
source is this repository, including the Rust reviewer in `tui/`; OpenCode installs
the published npm artifact with its matching native executables. There is no separate
reviewer repository, release, upstream download or synchronization step.

## Bootstrap

Mingjian registered the new package name by publishing
`@nxxxsooo/open-annotate@0.0.0-bootstrap` under the `bootstrap` dist-tag.

**Before tagging the first full release**, open the package's **Access** page
on npm and read back the saved Trusted Publisher connection. Create a missing
connection in the web form just before tagging: its first successful OIDC
publish must occur [within 48 hours of creation](https://github.blog/changelog/2026-10-02-unvalidated-npm-trusted-publishing-configurations-now-expire/).
For this package, verify GitHub Actions,
repository `nxxxsooo/open-annotate`, workflow `publish.yml`, no environment,
and permissions `npm publish` and `npm stage publish`. A new connection shows
**Pending validation** until that publish validates it and exempts it from expiry.

The `v0.22.0` upload failed with `E404`. On 2026-12-02 the Access page showed
no connection. Expired connections remain listed there, so the empty page
showed that the November 30 bootstrap had never created one. Mingjian created
the connection through the npm web form at about 10:30 UTC on December 2.
`v0.22.1` validated it and became this package's first trusted publish.
The diagnostic step in `publish.yml` prints the npm OIDC exchange HTTP status
(`201` for that run). Confirm publication separately: `latest` must resolve
to the tagged version, with the matching `gitHead` and signed provenance.

For the previous package, `publish.yml` verified the bootstrap archive and skipped the upload.
This was done for 0.5.0 on 2026-10-21 (trust id `8bb95722`).

Keep publishing protected by 2FA and use OIDC for subsequent automated releases.
No npm token belongs in the workflow or repository. OIDC publication with signed
provenance was first exercised by 0.6.0 on 2026-10-22.

## Subsequent releases

1. Review the worktree. Run `npm run build:tui`, `npm run check:tui`, `npm run check`
   and `npm run test:smoke` for runtime changes.
2. Bump `package.json`, `package-lock.json`, `browser/manifest.json` and the workspace version in `tui/Cargo.toml`.
   Refresh `tui/Cargo.lock` with Cargo, rebuild, and update `CHANGELOG.md`.
3. Commit the exact release state and create its `v<version>` tag. Push the branch and tag.
4. Watch `publish.yml`. Its reusable `native.yml` builds and tests the same tagged source
   on macOS arm64/x64, Linux arm64/x64 and Windows x64. The publish job collects all five
   executables, restores their executable bits, verifies completeness and the host version,
   then runs package checks and publishes through OIDC. Rust source stays in Git; build
   caches are excluded. The npm allowlist includes native executables, launcher, resolver and license.
5. If that version already exists, the workflow
   compares published file bytes and executable bits with the local package before
   skipping the upload. Compressed archive checksums can differ between platforms.
6. Verify `npm view @nxxxsooo/open-annotate version dist-tags --json`, then create
   the matching GitHub Release with user-facing changes and install/update commands.
7. Refresh the maintainer's installation:

   ```sh
   opencode plugin update @nxxxsooo/open-annotate@latest
   opencode plugin list
   ```

    Reopen the terminal client and smoke-test the published package, not only this checkout.

    Releases with the server entrypoint require a single entry in `opencode.json(c)`.
    Move a previous TUI-only entry from `cli.json`, preserving its options, so the same
    package supplies configuration sync and TUI commands. Verify the packed allowlist
    with `npm pack --dry-run` before publication.

8. Update the Paseo registry listing for releases that change the Paseo plugin or
   reviewer. In `paseo/`, pin `@nxxxsooo/open-annotate` in `dependencies` to the
   published version and refresh the lock with
   `npm install --package-lock-only --ignore-scripts`. Merge that change, then submit
   `https://github.com/nxxxsooo/open-annotate/tree/<merged-commit>/paseo` as an update
   through the [registry form](https://github.com/getpaseo/plugins/issues/new?template=submit-plugin.yml).
   Git listings are never bumped automatically. The manifest's `build` runs
   `npm ci --omit=dev --ignore-scripts`, which installs exactly that locked package.

Never overwrite a published tag or version. If publication fails, diagnose the
specific surface and retry only an idempotent step. Completion requires the source,
Release, registry version and maintainer installation to agree.
