# Open Annotate

Annotate an agent’s latest reply or a local document in the Open Annotate terminal reviewer. The Annotate panel shows review status and opens the reviewer terminal.

Run `/annotate` or `/annotate <file>` in an agent’s composer, or choose **Annotate latest reply** in the Command Center. Press `q` to send the notes back to the agent. Press `Ctrl+C` to keep them for **Send** or **Discard** in the panel.

Requires Paseo 0.18.2 or later, plugins enabled, and a macOS or Linux daemon. The npm package bundles `annotate-tui`. Local checkouts use a built reviewer or one on the daemon’s `PATH`. No extra accounts or tokens are required.

The plugin reads the selected agent’s timeline or the document you specify and writes a private snapshot on the daemon host. It sends exported notes to the agent that opened the review. If the agent is working, Paseo queues the notes. Document feedback includes the original path and snapshot hash.
