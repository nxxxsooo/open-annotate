# Open Annotate

Annotate an agent’s latest reply or a local document in the Open Annotate terminal reviewer. On desktop it opens in a split beside the agent. On a phone it opens in Paseo’s default terminal view.

Run `/annotate` or `/annotate <file>` in an agent’s composer, or choose **Annotate latest reply** in the Command Center. Press `q` to send the notes and return to the composer. Press `Ctrl+C` to return with the notes as an unsent draft, appended to any text already in the composer.

Requires Paseo 0.19.0 or later, plugins enabled, and a macOS or Linux daemon. The npm package bundles `annotate-tui`. Local checkouts use a built reviewer or one on the daemon’s `PATH`. No extra accounts or tokens are required.

The plugin reads the selected agent’s timeline or the document you specify and writes a private snapshot on the daemon host. It sends exported notes to the agent that opened the review. If the agent is working, Paseo queues the notes. Document feedback includes the original path and snapshot hash.
