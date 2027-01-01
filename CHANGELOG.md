# Changelog

## Unreleased

- Herdr.app: `annotate-tui hc last` reviews the latest reply of the AGY, OpenCode, Claude
  Code, Codex or Pi agent in a terminal, including sub-agents, and sends the notes back with
  `hc send`. `--newest` skips the picker and `--print` only reports the resolved session.
- `annotate-tui last` reads two more hosts, AGY (`--host agy`, detected inside AGY shells)
  and Command Code (`--host cmd`), and takes OpenCode, Claude Code, Copilot and other
  transcript reader updates from plannotator-tui 0.12.0.

## 0.32.1 — Skip silent notice replies

- `/annotate`, the text picker and auto-review skip replies that hold only HTML comments,
  such as the `<!-- -->` an agent returns to an injected notice, and use the reply before.

## 0.32.0 — Open Annotate in Oh My Pi

- `npm run install:omp` installs `/annotate` for Oh My Pi (omp), replacing omp's bundled
  command without changing settings; `npm run install:omp -- --undo` brings it back.
  Restart omp after either.
- `/annotate` reviews the latest reply and `/annotate <file>` a local document in the
  omp terminal; `q` or `Ctrl+S` sends the notes to the same session, and `Ctrl+C` asks first.

## 0.31.6 — Comment rail yields to diagrams

- The TUI comment rail narrows to its 28-column minimum when the columns it frees let
  a Mermaid diagram draw instead of listing its targets; otherwise it keeps its width.

## 0.31.5 — Mermaid flowcharts fit narrower panes

- A flowchart, state or Gantt diagram whose drawing came out wider than the pane is
  redrawn with a narrower layout until it fits, instead of falling back to the target
  outline. The renderer's fold width does not bound its output, so a 15-line flowchart
  that drew 97 columns in a 91-column pane now draws 86.

## 0.31.4 — Review dialog scales with the window

- The desktop review dialog takes 70% of the window width and 75% of its height,
  like Another's `/ref` dialog, never below OpenCode's 880 by 680px and always 32px
  from the window edges.

## 0.31.3 — AGY conversation titles in the browser companion

- AGY sessions in the Chrome companion's list show the conversation title instead
  of the folder name. The receiver reads the title on every probe, so a title
  written after the session registered appears without a restart. Already-running
  AGY sessions pick this up when they restart.

## 0.31.2 — Medium review dialog

- The desktop review dialog grows to at most 1200 by 820px (48px from the window
  edges) instead of filling the window.

## 0.31.1 — Larger review dialog

- The desktop review dialog fills the window, leaving a 24px margin, instead of
  OpenCode's 880 by 680px cap for large dialogs.

## 0.31.0 — Desktop sessions in the browser companion

- OpenCode Desktop sessions appear in the Chrome companion's session list. The
  plugin registers each running top-level session from the plugin instance that
  owns its location, skips subagent child sessions, keeps at most 20 (the least
  recently run drops out), removes a deleted session and resubscribes when the
  event stream fails.
- The native host lists one row per session, preferring the receiver that can
  create sessions, and the panel keeps the same destination when it re-registers
  under a new receiver. Browser protocol stays 13.

## 0.30.0 — Floating review dialog in OpenCode Desktop

- `/annotate`, `/annotate-file`, `/annotate-pick` and `/annotate-selection` open the
  desktop review in a floating dialog instead of a side-panel tab. `q` sends the
  unsent notes and closes it (or just closes it when nothing is pending); Esc closes
  it and keeps unsent notes. The dock button moves the review into a side-panel tab.

## 0.29.2 — Seven TUI toolbar buttons

- The TUI toolbar shows all seven presets like the desktop panel: ❓ what?, ✗ delete
  and ⧉ copy join as buttons after a separator.

## 0.29.1 — Toolbar names on hover

- Toolbar buttons show only their glyph in both the TUI and the desktop panel.
  Hovering a button names it and its key; the TUI draws that tip above the bar.

## 0.29.0 — Emoji toolbars with key hints

- Remove the local toolbar-image trial: the TUI toolbar always draws the emoji
  buttons with their key hints, and `[ui] toolbar_image*` keys no longer exist.
  Remove those keys from `tui.toml` before updating; the reviewer rejects them.
- The desktop review panel shows each preset's key beside its glyph, as the
  terminal toolbar does.

## 0.28.0 — Review replies and documents in OpenCode Desktop

- Review replies and local documents in OpenCode Desktop 2.5+: `/annotate`,
  `/annotate-file`, `/annotate-pick` and `/annotate-selection` open a side-panel
  tab drawn by OpenCode's Markdown renderer. Selected text and clicked Mermaid
  targets take the reviewer's presets (looks good, comment, done, get, what?,
  delete, copy), and **Send** delivers the same feedback text as the terminal
  reviewer to the session the review was opened from. Closed tabs keep unsent
  notes.
- `annotate-tui --import <file> <notes.json>` stores notes by source range or
  Mermaid target, and `annotate-tui --targets <file>` lists a document's Mermaid
  targets as JSON.
- Fix feedback headings such as `lines 4–1` for a note that ends in a
  multi-byte character, for example Chinese text.
- `/annotate-file` without a query lists files again on OpenCode 2.5, whose
  file search returns nothing for an empty query.

## 0.27.0 — Comment on every Mermaid node and statement

- Comment on every node and every statement of a Mermaid diagram from the drawn
  view. The renderer script reports where it draws each flowchart, sequence and
  state element, so a click selects exactly that node, subgraph, link (labeled
  or not, parallel links included), message, note or `loop`/`alt` header.
- State diagrams gain state, transition and composite-state targets with
  incoming, outgoing and enclosing-state context.
- Every other statement is a source-line target: headers, notes, `style` and
  `classDef` lines, class and ER diagram statements, Gantt tasks, timeline
  periods and git graph commits. `D` lists the targets of any diagram, drawn or
  not, and starts on the first node.
- Clicking a Mermaid target raises the floating toolbar above it, as a text
  selection does. Looks good, delete, what?, done and get now save with the
  Mermaid target like comments, and their keys work on the target selected in
  the `D` list.

## 0.26.0 — Mermaid drawn as in OpenCode

- Draw Mermaid flowcharts, sequence, state, Gantt, git graph and timeline
  diagrams in the TUI with OpenCode's own terminal renderer (vendored from its
  `packages/merman`, run with Node.js) in the host theme's diagram palette, so
  they match the OpenCode conversation. Diagrams wider than the pane fall back
  to the target outline.
- Click a node, participant, labeled link or message in the drawing to comment
  on it; notes highlight the drawn target. `D` lists every target under the
  drawing and `Esc` hides the list.
- Review nested Mermaid flowchart subgraphs, individual links in `&` groups, and
  labeled open links. Node feedback includes incoming and outgoing links and
  enclosing subgraphs; edge feedback includes shared subgraphs.
- Show `<br>` line breaks in Mermaid labels as ` / ` in outlines and feedback.

## 0.25.0 — Mermaid diagram review

- Review Mermaid flowcharts and sequence diagrams as terminal outlines or in a
  local browser preview. Targeted notes include the diagram number, node or
  edge label, and source line.
- Press `D` to choose a diagram target, `M` to toggle source, or `B` to open
  the preview. Other Mermaid diagram types support source-line comments.

- The Paseo plugin carries its registry listing: a description, icon,
  screenshot, and English and Simplified Chinese overviews. A Git or registry
  installation fetches the reviewer from the `@nxxxsooo/open-annotate` npm
  version pinned in `paseo/package-lock.json`.

## 0.24.0 — Cover the chat while reviewing in Paseo

- In Paseo, choose **Cover** in Open Annotate’s settings to open the reviewer in
  the conversation pane. The right-hand **Split** remains the default.

## 0.23.0 — Paseo plugin and data paths

- Configuration lives in `~/.config/open-annotate/` (`tui.toml`) and data in
  `~/.local/share/open-annotate/` (TUI drafts, AGY inbox and log, session targets,
  Chrome native host); on Windows, under `%APPDATA%` and `%LOCALAPPDATA%`. Before
  starting this version, move `~/.config/opencode-annotate` and
  `~/.local/share/opencode-annotate` to the new names; the old paths are no longer
  read. OpenCode then re-registers the Chrome native host and active sessions; with
  AGY alone, run `npm run install:bridge`. `PLANNOTATOR_TUI_CONFIG` and
  `PLANNOTATOR_DATA_DIR` still override the locations. Runtime IDs are unchanged.
- In Paseo 0.19+, review the latest reply or a local document in a split beside
  the agent on desktop. Press `q` to send notes and return to the originating
  agent, or `Ctrl+C` to return with the notes staged in its composer.

## 0.22.2 — Comment box without key hints

- The TUI comment box shows no key hints. Enter still saves, Ctrl+S saves and
  sends, Esc cancels, and Shift+Enter, Alt+Enter, or Ctrl+J adds a new line.

## 0.22.1 — First Open Annotate release on npm

- `v0.22.0` was tagged but never reached npm. `0.22.1` is the first full
  `@nxxxsooo/open-annotate` release and includes the rename, element picker
  labels, and verified phrase pins described below.
- Session discovery keeps the focused **New session** button in place when the
  available workspaces haven't changed. Editing a note from another page waits
  for its destination page to finish refreshing before opening the composer.

## 0.22.0 — Open Annotate

- Renamed the project to Open Annotate, the npm package to
  `@nxxxsooo/open-annotate`, and the repository to `nxxxsooo/open-annotate`.
  The website is [mjshao.fun/open-annotate](https://mjshao.fun/open-annotate/).
- If you installed `@nxxxsooo/opencode-annotate`, replace the package value in
  `opencode.json(c)` with `@nxxxsooo/open-annotate@latest`, keep your options,
  and run `opencode plugin list`.
- Runtime IDs, commands, binaries, and storage and configuration paths are unchanged.
- **Pick element** shows the element it will capture. Hovering a decorative icon
  inside a Settings button outlines the button and labels it `button "Settings"`;
  the same identity appears in the composer and exported feedback.
- Text notes place a numbered pin just after the annotated phrase. Click the pin
  or use **Show on page** to highlight the phrase, including across line breaks.
  If the page changes and the phrase can no longer be verified, an `≈` pin
  marks its container when that container can still be located.

## 0.21.1 — AGY review in Herdr.app

- Open `/annotate` and local documents directly from AGY panes and sub-agents in Herdr.app. Annotate floats over an identified focused terminal or opens in the caller's or host's tab without taking focus.
- End the turn with a visible reason when the reviewer cannot open. Successful and failed opens both avoid a model call.
- Keep `/annotate` turns out of reply selection and route explicit Send back to the captured conversation. Browser protocol remains 11.

## 0.21.0 — Chrome companion setup and updates

- When the Chrome companion is missing or disabled, web reviews from OpenCode
  and AGY show setup steps, copy the unpacked folder path, and reveal it in Finder.
- An idle unpacked companion reloads automatically when its manifest version
  increases. If a review is in progress, finish it and use **Reload Annotate**.
- When upgrading from a version without automatic reload, use **Reload Annotate**
  once to load browser protocol 11 and enable automatic updates.

## 0.20.1 — Send AGY notes on quit

- In AGY reviews, `q` sends pending notes and closes, matching OpenCode.
  With no notes, `q` just closes. `Ctrl+C` still closes without sending.
- `/annotate` in a Herdr AGY pane no longer leaves AGY showing `Working…`
  after the review opens, so Send delivers right away instead of queueing.
- Model-invoked AGY reviews open in a split without stealing focus when the AGY
  pane is unfocused.
- Declined AGY slash interceptions and popup outcomes are logged to
  `~/.local/share/opencode-annotate/agy-review.log`.

## 0.20.0 — AGY reviews in Herdr

- In a configured AGY pane, run `/annotate` or press `prefix+a` to open the
  native reviewer as a Herdr overlay without starting a model turn. **Send**
  returns notes to the originating conversation; `q` and `Ctrl+C` do not send.
- Configured Kitty toolbar images render at full size in Herdr instead of
  showing only their upper-left portion.

## 0.19.0 — Annotate files

- Choose **Annotate a file (TUI)** or run `/annotate-file [query]` to find text
  and config files in the current session's directory using OpenCode's `@`
  file search.
- Pass a supported file path directly to `/annotate` as before. Non-Markdown
  files display as code blocks, preserving their formatting. `.env` and
  credential-looking filenames are excluded.

## 0.18.0 — Select page areas

- Choose **Select area** in the browser panel and drag a rectangle. Feedback
  includes page coordinates, visible text and element selectors when available.
  No screenshot is captured.
- Unsent areas keep their numbered outlines when you scroll, reload or return
  to the page. Select an outline to move or resize it and refresh its evidence
  without changing the note number.
- Reload the Chrome extension and restart OpenCode after updating for browser
  protocol 10.

## 0.17.1 — picking inside modal drawers

- Keep element highlights, saved-note markers and reveal outlines visible above
  modal dialogs and drawers, including nested dialogs and same-origin frames.
- Restore the overlay as dialogs open, close or reopen without intercepting page
  clicks. Saved notes and browser protocol 8 are unchanged.
- Reload the Chrome extension and refresh pages already using annotation tools
  after updating. Saved notes remain available.

## 0.17.0 — clear the round

- **Clear** in the notes header removes every unsent note in the round; each page
  group also has its own **Clear**. One **Undo** restores the whole removed batch.
- Keep delivered history, **Restore last round** and page-local drafts. A pending
  retry batch is dropped only after inline confirmation when clearing the round.
- Browser protocol 8 requires matching companion files: reload the Chrome extension
  and restart OpenCode after updating.

## 0.16.1 — picking inside frames

- Fix picking and text selection inside same-origin iframes, legacy framesets and
  nested frames. Reveal and page markers find notes in frames after a reload.
- Record each note's frame in a `Frame:` line in delivered Markdown. Cross-origin
  frames show a clear message instead of silently failing to pick.
- Browser protocol 7 requires matching companion files: reload the Chrome extension
  and restart OpenCode after updating.

## 0.16.0 — /ref moves to Another

- **Breaking:** remove `/ref`, `/ref --all`, `/ref --tui` and the agent session
  search/read tools. Conversation references now belong to Another; Another 0.28.0
  ships a cross-agent `/ref`; install it and run `another setup`.
- Existing `opencode.json(c)` plugin entries keep working, including option sync.
  Remove any `annotate_session_*` permission rules. Reply, document and webpage
  annotation remain in Annotate.

## 0.15.0 — browser rounds and automatic connection

- Collect browser annotations across pages in one round, grouped by page in the panel
  and in one Send/Copy message. Keep page-local drafts, off-page note actions and global
  round recovery. Browser protocol 6 uses review envelope v2 with per-note pages.
- Register the Chrome native host and current/new sessions automatically. Resolve the
  real Node.js executable during setup; no separate host-install or pairing command is
  needed in normal use. Discover new sessions faster and share overlapping checks.
- Replace `/annotate-web` with `/annotate <url-or-html>`, and remove `/annotate-last`;
  plain `/annotate` still reviews the latest completed reply.
- Keep Send and Copy instead as separate actions. Choose destinations in one automatically
  refreshed, filterable picker with current titles and activity/creation/title sorting.
- Create empty OpenCode sessions from the extension without a prompt or model turn.
  Disconnect/reconnect delivery without losing drafts or retries, and reconnect restarted
  receivers by stable provider/session identity, carrying retries to the replacement.
- Continue after confirmed text/browser annotation sends with `steer` / `resume: true`:
  idle sessions start immediately; running turns receive feedback at the next boundary.
- Preserve Safari's existing sandboxed, copy-only boundary. Reload the Chrome extension
  after updating; protocol and review-envelope changes require matching companion files.

## 0.14.0 — references as prompts

- Submit the referenced conversation, optional comment and inline annotations together
  as one ordinary user prompt, instead of a compact reference item.
- Press **Ctrl+T** in the reference picker, or use `/ref --tui`, to mark passages in
  the bundled reviewer. Confirmation preserves the originally selected destination.
- Confirmed references continue an existing conversation. Before its first message,
  references wait without starting the assistant; `/ref` also works from OpenCode home
  and creates the destination only after confirmation.
- Keep existing annotation/browser commands, delivery behavior and Safari's copy-only
  boundary unchanged. This release does not include cross-agent hc review.

## 0.13.1 — README and search discoverability

- Bring the install command and a three-step first review near the top of the README,
  followed by examples for replies, documents, webpages and conversation references.
- Show the bundled terminal reviewer and the Chrome panel as captured, including the
  synthetic fixture pages used for the recordings.
- Improve the npm description and keywords and the GitHub About text so searches for
  annotation, feedback and conversation references reach the package. Metadata changes
  take effect only with a new publication; search results remain controlled by npm,
  GitHub and external search engines.
- Runtime behavior is unchanged: commands, options, wire protocol and session delivery
  remain as in 0.13.0. Native executables are rebuilt with the new version number.

## 0.13.0 — auto-sizing reference comments

- Add an optional whole-reference comment to `/ref`, kept separate from quoted history.
- Grow and shrink the comment field with its content, wrap long lines, and scroll within
  a terminal-aware height limit. Multiline paste and Chinese text retain their line breaks.
- Use **Shift+Enter** for a new line, **Enter** to continue to confirmation, and **Esc** to
  cancel. References still queue for the next prompt without starting a model turn.

## 0.12.0 — Safari companion and compact review toolbar

- Add a Safari Web Extension companion built from the shared browser sources, with a
  separate panel window, local notes, restorable rounds and **Copy notes**. Safari has no
  direct OpenCode session delivery; Chrome keeps its existing delivery behavior.
- Add reproducible Safari build/install scripts and explicit browser selection. Safari
  distribution is source/build support, not a prebuilt signed or notarized application.
- Keep the selection toolbar compact with four actions: approve, comment, **Done**
  (Enter: the requested work is finished) and **Get** (`g`: understood). Done/Get save
  anchored feedback; Esc only dismisses. `w`, `d` and `y` remain available by keyboard.
- Add opt-in, locally supplied PNG toolbar artwork using Kitty graphics. Images fit one
  text row, keep action-colored bold shortcuts, and clear with the toolbar. No artwork is
  included; unconfigured terminals keep Unicode icons.
- Make successful explicit copying clearer: **Copied to clipboard (N chars)**.

## 0.11.1 — comment cursor movement

- Up/Down move the comment and edit cursor across wrapped rows, so long single-paragraph
  comments are navigable.
- Cmd+Left/Right jump to the start or end of the line, Cmd+Up/Down to the start or end of
  the comment, and Option+Left/Right by word. The Ctrl+A/Ctrl+E and Alt+B/Alt+F that macOS
  terminals send for these keys work the same way.

## 0.11.0 — what? notes and explicit copy

- Add **what?** (`w`) to the text-selection toolbar to mark a passage you don't
  understand in one step. Sent feedback adds one instruction for all `what?` notes,
  configurable under `[prompts] what` in `tui.toml`, and attaches the `what` skill when
  OpenCode has one (`whatSkill` chooses another skill or `false`).
- Selecting text no longer overwrites the clipboard. Press `y` or click **copy** to copy
  the selected source; the selection stays for annotating.
- Toolbar options wrap in narrow panes and remain clickable.

## 0.10.4 — interrupted replies

- Let `/annotate`, `/annotate-pick` and `/ref` use the text of an interrupted reply, such
  as one stopped while its questions were waiting for an answer. Previously `/annotate`
  reported that the session had no completed reply.

## 0.10.3 — long code lines and compose cursor

- Wrap long lines in code blocks at the edge of the view instead of cutting them off, so
  every character stays readable and can be selected and annotated. Spacing and
  indentation are kept; tables reflow as before.
- Keep the comment box cursor inside the box: when a row is exactly full, the cursor moves
  to the start of the next row instead of rendering over the last wide character.

## 0.10.2 — table cell selection

- Keep a mouse or `v` selection that starts in a table cell inside that cell. Dragging
  down a wrapped cell no longer pulls in the neighbouring columns, and overshooting the
  cell's last line stops at its edge. Dragging into another column still selects whole rows.

## 0.10.1 — automatic review and blank-session web pairing

- Let `/annotate-web` start from the blank home screen by creating and pairing an empty
  session in the current directory with the selected model. No prompt or model turn is
  needed before annotating; feedback remains bound to that session after switching tabs.

- Add opt-in automatic review of long replies through `autoAnnotate` and
  `autoAnnotateThreshold` in the plugin's JSONC options (default: off, 2,000 characters).
  Open the exact completed reply once after a successful turn in the active session;
  keep feedback sending explicit and skip background, failed and interrupted turns.
- Read plugin options through a location-scoped RPC so OpenCode 2.2's server-loaded
  TUI receives its JSONC settings, including updates to the auto-annotation switch.

## 0.10.0 — integrated TUI and conversation references

- Own the terminal reviewer under `tui/`, with its source, tests, native build and
  platform executables released with this package. OpenCode and AGY resolve that bundled
  reviewer; builds and CI no longer download or depend on a separate Plannotator fork.
- Keep theme inheritance, one-key send, input-method handling, Markdown bold-label fixes
  and existing annotation storage intact. User configuration lives in
  `~/.config/opencode-annotate/tui.toml`; clear the old launcher `binary` option to use the
  bundled reviewer, and copy any customized layout from the old configuration once.

- Add `/ref [title or session ID]` and `/ref --all [title]` to attach a bounded,
  attributed conversation snapshot to the captured session without resuming an idle assistant.
- Add `annotate.session_search` and `annotate.session_read` server tools with project-scoped
  title search, explicit cross-project lookup, pagination and long-message continuation.
- Add a server entrypoint to the existing package. Move its entry from `cli.json` to
  `opencode.json(c)` to enable both tools and TUI commands; retain existing options.
- Require OpenCode 2.2.0+. Full-history tools use the managed service's authenticated
  CLI HTTP API, guarded by a same-process check. `/ref` uses the connected TUI client.

## 0.9.1 — no steer error after sending

- Send TUI annotations to an idle session as steering input instead of queued input.
  OpenCode starts either one at once, but briefly listed the queued message, so an Enter on
  the empty prompt right after sending tried to steer it and showed "Failed to steer pending
  prompt" (HTTP 409) although the annotations had arrived. A busy session still queues them.

## 0.9.0 — input-method-safe keys

- Switch to Slash Saver's ASCII input source while a TUI review is browsed (OpenCode and
  `agy-annotate`) and while an OpenCode permission prompt is open, then restore the previous
  source. A Chinese input method otherwise swallows single-letter keys. The fork switches
  the comment and edit boxes back to the writing source and binds `Ctrl+E` to edit. New
  `inputSource` option: `false` disables, a path selects another helper.

## 0.8.1 — Antigravity (AGY) support and uncompressed history

- Antigravity CLI (AGY) support via `agy-annotate`:
  - New binary `agy-annotate` providing `status`, `tui`, `web`, and `queue` subcommands.
  - Native hooks integration (`SessionStart`, `PreInvocation`, `Stop`) delivering annotations directly into active AGY turns without external network services.
  - Decoupled bridge receiver to register and route between both `opencode` and `agy` session providers.
  - Browser companion panel badges (`[AGY]` / `[OPENCODE]`) and session chooser hints.
  - Adapted TUI launcher for AGY with automatic resolution of the local fork (`plannotator-tui-annotate`), full Dracula theme inheritance via `prepareTheme()`, 120-column measure layout, and one-key send (`PLANNOTATOR_TUI_SEND_INTENT`).
- Request session history uncompressed. OpenCode 2.2.0 compresses API responses at about
  80 KB/s, so `/annotate`, `/annotate-pick` and `/annotate-selection` waited 10–40 s on a
  page of long replies before the review opened; the same page now loads in milliseconds.

## 0.7.0 — one-key send and browser review rounds

### Text review

- Pass `PLANNOTATOR_TUI_SEND_INTENT` to the TUI. With the fork's `local/opencode` branch
  (proposed upstream as plannotator/plannotator-tui#109), `q` with notes returns and sends
  without the OpenCode confirmation; `Ctrl+S`, `E` and `S` send too, following `[keys]`,
  and `Ctrl+S` saves an open comment first. `Ctrl+C` returns so OpenCode asks. The header
  shows one **Send N back (q)** button; the clipboard copy and Review menu are hidden.
  Upstream binaries are unaffected.

### Browser review rounds

- Sending closes a review round: delivered notes leave the list, page markers renumber,
  and the panel is ready for the next round. **Restore last round** brings the latest
  delivered notes back; the last ten rounds per page are kept.
- Without a live session, the primary action is **Copy N notes & continue**; a copy icon
  beside Send offers the same when connected. Copying closes the round and supersedes a
  failed batch; a blocked clipboard keeps the round open.
- Copy writes the clipboard within the click, before saving an open draft, and falls back
  to the new `clipboardWrite` permission, so Chrome no longer refuses it on slow pages.
- Separate the two delivery modes: a **Live**/**Offline** marker beside the destination,
  **Send N notes** only with a live session, **Copy N notes** otherwise. A session that
  drops during Send keeps the notes and switches to Copy instead of showing an error.
- Detect a stale background worker after an update and offer **Reload Annotate**
  instead of `Unknown annotation action`.
- Strip invisible format characters from page titles, such as Feishu's title watermark.
- Reconnect page tools automatically after a reload or same-site navigation, fixing
  `Could not establish connection. Receiving end does not exist.` on Pick, Show on page
  and markers. When Chrome has withdrawn access, the panel asks for one icon click.

## 0.6.0 — annotate any session text

### Text review

- Add `/annotate-pick` to choose among recent replies and mid-turn progress updates, and
  `/annotate-selection` to review the message containing the last transcript selection.
- Move browser review to `/annotate-web` (pairing, URL, HTML file or `off`); `/annotate`
  now handles replies and documents only. Retire numbered `/annotate N`.

### Inherited TUI colors

- Add opt-in `inheritTheme` support for the color-capable Plannotator fork, including
  the OpenCode canvas, text, Markdown, borders, selection and cursor contrast pairs.
  Inherited colors also cover strong/emphasis text, list markers, rules, link labels,
  table headers and the send button.
- Validate a private per-review configuration before suspending the terminal; preserve
  the user's layout settings, including the fork's `doc_width`, and keep the themed
  config with recoverable drafts.

### Compact browser workspace

- Replace the always-expanded browser form with a selection-focused composer, numbered
  note queue, and persistent destination/delivery bar; keep controls visible at narrow widths and zoom.
- Autosave unfinished feedback by page, recover it after navigation or panel reload, and
  protect selection changes and competing-panel edits with explicit draft choices.
- Fix cancelling and reselecting the same element, add safe Show on page and revision-aware
  deletion Undo, and keep the intended destination visible while disconnected.
- Show pending/sent counts, distinguish original-batch retries from new feedback, and move
  copy/export/context utilities into More review options. **Save note** is now **Add note**.

## 0.5.0 — new package name

- Publish as `@nxxxsooo/opencode-annotate` from `nxxxsooo/opencode-annotate`. The old
  `opencode-plannotator-tui` package is deprecated; remove it and add the new one.
- No behavior changes from 0.4.2.

## 0.4.2 — OpenCode Annotate

The project is now called OpenCode Annotate. It is still published as
`opencode-plannotator-tui`, because the npm name `opencode-annotate` belongs to an
unrelated package.

- Fix `/annotate` on OpenCode 2.1.1: the terminal stayed blank and Plannotator TUI
  never opened, so Ctrl+C then quit the OpenCode client. The plugin now waits for
  the renderer to suspend and resume.
- Add webpage review: `/annotate page.html`, `/annotate https://…`, `/annotate web`
  and `/annotate web off`, with an Annotate HTML-derived Chrome companion and
  exact-session Native Messaging delivery. Text review is unchanged.
- The browser companion shows live sessions automatically, preselects a sole target
  without sending, saves the current note on **Send & continue**, keeps drafts per URL,
  and filters private values and hidden text from exported context.

## 0.3.0

- Select older completed replies with `/annotate 2`, `/annotate 3`, and so on.
  Bare `/annotate` and `/annotate 1` still select the latest reply.
- Count only eligible completed text replies across history pages; report missing
  replies and invalid numbers without opening a different source.
- `/annotate-last` now always selects the latest reply and ignores arguments.
  **Migration:** replace `/annotate-last file.md` with `/annotate file.md`.
- Verify numbered feedback delivery and fixed latest-reply selection in the real
  terminal smoke test, alongside 21 behavior tests.

## 0.2.2

- All confirmation dialogs, status notices, errors, and the feedback header sent
  to the assistant are now in English.

## 0.2.1

- Use an English command description in the slash menu and command palette.
- Compare actual published file contents when checking an existing npm release,
  avoiding false failures from platform-specific tar/gzip encoding.

## 0.2.0

Initial public release of the OpenCode adapter for Plannotator TUI.

- `/annotate [file]` and `/annotate-last` for replies or local Markdown/text documents.
- Same-terminal handoff and confirmed feedback to the captured session.
- Paginated completed-reply lookup and isolated document snapshots.
- Original document path and snapshot hash included in feedback.
- Recovery drafts on failure and preservation of archived annotations.
- Fourteen behavior tests and real terminal/API smoke coverage.
