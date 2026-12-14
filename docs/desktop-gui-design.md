# OpenCode Desktop review panel — build contract

Branch `feat/desktop-gui`. Adds the plugin's GUI part (`./gui-experimental`, OpenCode ≥ 2.5)
so `/annotate` works in OpenCode Desktop: a side-panel reviewer for replies and local
documents, the reviewer's preset actions, and one round of notes sent to the session
that opened the review.

## Facts established by the spike (OpenCode 2.5.1)

- The server lists the package with `features.gui: true` and serves the bundle from
  `/api/plugin/gui?id=opencode-annotate`. The id passes the desktop's reserved-id rule
  (only `opencode` and `opencode.*` are reserved).
- Third-party GUI bundles load only through the desktop main process (`bridge.pluginGuis`).
  The web client has the same window runtime but no bridge; tests stand in for it.
- A side `Panel` renders `ctx.ui.Markdown` exactly as the timeline does, including
  highlighted code and drawn Mermaid (`svg.pele`, `.pele-node[data-id]`,
  `.pele-edge[data-id]`). Text selection in the panel is plain DOM selection; the host's
  own Quote button appears only in the timeline.
- `session.server.client.session.prompt({ sessionID, text, delivery: "steer", resume })`
  from a window reaches the session inbox, the same call the TUI makes.
- Windows have no filesystem or process access; the server part has both.

## Behavior

| Command (palette and `/` menu) | Opens |
|---|---|
| `/annotate` | Latest completed reply of the routed session |
| `/annotate <path>` | A local text or config document (same eligibility as the TUI) |
| `/annotate-file [query]` | Picker over eligible files in the session directory |
| `/annotate-pick` | Picker over recent replies and progress updates |
| `/annotate-selection` | The message containing the last text selected in the timeline |

`/annotate <url | .html>` shows a notice: webpage review stays with the browser companion.

A review opens as a floating dialog (`ctx.dialogs.open`, `x-large`, scaled to 70% of the window width and 75% of its height, never below 880 by 680px) that belongs to one
session. `q` sends its pending notes and closes it, or just closes it when nothing is
pending; `Esc` and a click outside close it and keep unsent notes. The header's dock button
moves the review into a side-panel tab, which behaves as described below. A review tab
belongs to one session. The document is a snapshot
taken when the review opens. Selecting text shows the preset bar of glyphs; hovering a
button shows its name and key, as the TUI toolbar does:

| Preset | Key | Saved note |
|---|---|---|
| 👍 looks good | `a` | kind `looks_good`, empty body |
| 💬 comment | `c` | kind `comment`, body typed in the editor (`Enter` saves, `Shift+Enter` breaks the line, `Esc` cancels) |
| ✅ done | `Enter` | kind `comment`, body `done` |
| 👌 get | `g` | kind `comment`, body `get` |
| ❓ what? | `w` | kind `comment`, body `what?` |
| ✗ delete | `d` | kind `delete`, empty body |
| ⧉ copy | `y` | copies the selected source text; no note |

Clicking a drawn Mermaid node, edge or subgraph selects that diagram target for the same
presets. Notes are listed beside the document; each can be edited or removed, and clicking
one scrolls to its highlight. **Send** delivers the pending notes to the review's own
session and marks them sent; it is the explicit confirmation. Closing a tab keeps its
unsent notes, and reopening the tab restores them; a session retains the twelve most
recent closed reviews that still hold unsent notes.

Feedback text is byte-identical to the TUI's for the same notes: the server part writes the
snapshot and notes to a private temporary directory and runs the bundled reviewer's
`--import` and `--export`. The subject line, `what` skill lookup and
`feedbackInput` (`delivery: "steer"`, `resume: true`) are shared with the TUI path.

## Must preserve

Captured-session targeting, snapshot isolation, explicit confirmation, unsent-note
recovery, the TUI and browser behavior, npm `files` allowlist, no model turn in tests
(`resume` forced to `false` at the HTTP boundary after recording the production intent).

## Non-goals

Webpage review inside the desktop app, auto-annotate in the desktop app, Safari or Paseo
changes, changing the plugin id, publishing.

## Interfaces

### Reviewer CLI (`tui/`)

```
annotate-tui --targets <file.md>              # JSON array on stdout
annotate-tui --import <file.md> <notes.json>  # adds notes to the store; prints nothing
```

`--targets` prints every Mermaid target of the document in document order:
`{ "index": 0, "block": 1, "line": 5, "label": "API", "kind": "node", "id": "A", "start": 120, "end": 126 }`
(`kind: "edge"` carries `from` and `to`; `kind: "subgraph"` carries `id`; `start`/`end`
are UTF-8 byte offsets of the target's source range; `index` is the position in this array).

`notes.json` is an array of
`{ "start": <byte>, "end": <byte>, "kind": "comment" | "looks_good" | "delete", "body": "" }`
or `{ "target": <index from --targets>, "kind": …, "body": … }`. A target note is stored
exactly as the interactive reviewer stores a note on that diagram target. All notes are
validated before any is stored: an empty or out-of-bounds range, a range off a UTF-8
character boundary, an unknown target or kind fails the whole import with exit code 1 and
a message naming the note's position in the array.

### Server RPC (contract `review-rpc.mjs`, handlers `review-server.mjs`, registered in `server.ts`)

`id: "annotate.review"`, JSON Schema, no events.

| Method | Input | Output |
|---|---|---|
| `document` | `{ directory, path }` | `{ text, filePath, sourceHash, snapshot }` |
| `eligible` | `{ directory, paths: string[] }` (relative paths from `file.find`) | `{ files: [{ path, value }] }` |
| `targets` | `{ text }` | `{ targets: [...] }` with `start`/`end` converted to UTF-16 offsets |
| `feedback` | `{ snapshot, text, notes: [{ start, end, kind, body } \| { target, kind, body }] }` (UTF-16 offsets) | `{ feedback, count }` |

Expected failures use the declared error `rejected` with `{ message }`.

### Shared modules (no Node imports, so the GUI bundle can include them)

- `replies.mjs`: `finishedAssistant`, `selectReply`, `textMessages`, `eligibleReplies`,
  `history`, `latestReply`, `recentTexts`, `compact`, `preview`.
- `delivery.mjs`: `feedbackInput`, `feedbackSubject(source)`, `annotationCount(feedback)`,
  `whatNote`, `whatSkills(client, option, feedback, sessionID, signal)`.

- `files.mjs`: `findFiles(client, directory, query, signal)`; an empty query asks for the
  common document kinds, because OpenCode 2.5's file search returns nothing for it.

`document.mjs` (Node): `documentLanguage`, `documentSnapshot`, `withinDirectory`,
`readDocument(target, directory, signal)`.

### GUI (`gui/`)

- `gui/index.tsx` entry → `gui/dist/gui-experimental.cjs` (`npm run build:gui`, committed
  like `scripts/mermaid-render.mjs`; `npm test --prefix gui` fails on a stale bundle).
- `gui/srcmap.mjs`: rendered text ↔ snapshot source offsets (pure, Node-tested).
- Session-scoped store `reviews`: snapshot, source, notes; restored with the tab.
- Text notes are painted with the CSS Custom Highlight API and diagram notes with a
  `data-oa-note` attribute on the drawn element; the host's Markdown DOM is otherwise
  left as rendered.
- `gui/` has its own `package.json` (Vite, Solid, `@opencode/plugin`, `marked`), so the
  root package keeps no local copy of `@opencode/plugin`.

## Verification

- `npm run check:tui` (Rust), `npm test` and `npm run check` (root), `npm run typecheck`
  and `npm test` with `--prefix gui`.
- `npm run test:gui`: isolated `opencode serve` (own data, state, cache and config
  directories, loopback port, fixture session imported without a model, free models off
  and every tool denied), headless Chrome over CDP with the bridge stand-in; drives every
  command, every preset, Mermaid targets, edit and remove, send, reload and tab recovery,
  and asserts the inbox text against `tests/fixtures/gui-feedback.md` and the recorded
  prompt intent.
