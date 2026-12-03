# Open Annotate

Annotate an agent’s latest reply or a local document in the Open Annotate terminal reviewer, then send the notes back to the same agent.

Run `/annotate` or `/annotate <file>` in an agent’s composer, or choose **Annotate latest reply** in the Command Center. Relative paths are resolved from the agent’s working directory. On desktop the reviewer opens to the right of the conversation by default. On a phone it opens in Paseo’s default terminal view. Press `q` to send the notes and return to the composer. Press `Ctrl+C` to return with the notes as an unsent draft, appended to any text already in the composer.

## Setup

Requires Paseo 0.19.0 or later, plugins enabled, and a macOS or Linux daemon on arm64 or x64. The daemon needs npm on its `PATH`: installation runs `npm ci` in the plugin folder, which fetches the exact `@nxxxsooo/open-annotate` version pinned in the plugin’s lockfile from the npm registry. That package contains the prebuilt `annotate-tui` reviewer for each supported platform. A plugin installed from a source checkout uses the checkout’s built reviewer or one on the daemon’s `PATH`. No accounts or tokens are required.

## Settings

In **Settings → Plugins → Open Annotate**, set **Reviewer placement** to **Split** to open the next review to the right of the conversation, or **Cover** to open it in the conversation pane. Closing a Cover review brings the conversation back into view.

## Data and permissions

- The plugin reads the selected agent’s timeline or the document you name, and writes a snapshot to a private temporary folder on the daemon host. The folder is deleted once the notes are sent, staged in the composer, or the review closes without notes. A failed review keeps it for recovery and reports its location.
- The reviewer runs as a Paseo terminal in the agent’s workspace. It reads your Open Annotate `tui.toml` and runs from a private copy with Paseo’s colors; your file is not changed.
- Exported notes go to the agent that opened the review as a user message, so they reach that agent’s provider. If the agent is working, Paseo queues them. Document feedback includes the original path and snapshot hash.
- On macOS, if Slash Saver is installed in `/Applications`, the plugin switches the keyboard to an ASCII input source while the reviewer is open and restores the previous source when it closes.
- Apart from the npm download during installation, the plugin makes no network requests of its own.
