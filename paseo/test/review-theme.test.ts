import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginTerminalCreateRequest } from "@getpaseo/plugin/server";
import { createInputSource, holdAscii } from "../server/input-source.ts";
import { terminalReviewEnvironment } from "../server/terminal-hook.ts";
import { reviewPalette, rewriteConfig } from "../server/theme.ts";
import type { ReviewTheme } from "../shared/review.ts";

const theme: ReviewTheme = { colors: {
  surface0: "#161616", surface1: "#222", surface2: "#fff2", border: "#666666",
  foreground: "#111111", foregroundMuted: "#888888", accent: "#ffffbb",
  accentForeground: "#fff", statusSuccess: "#77e577", statusWarning: "#ffe577", statusDanger: "#ee6666",
} };

test("review palette infers the mode, composites surfaces and chooses legible labels", () => {
  const dark = reviewPalette(theme);
  assert.equal(dark.mode, "dark");
  assert.deepEqual(dark.colors, {
    foreground: "#111111", background: "#161616", muted: "#888888", border: "#666666",
    accent: "#ffffbb", block: "#222222", toolbar: "#353535", "comment-bg": "#353535",
    send: "#ffffbb", cursor: "#ffffbb", selection: "#ffffbb", "cursor-fg": "#111111",
    "selection-fg": "#111111", sent: "#77e577", "looks-good": "#77e577", blocked: "#ffe577",
    comment: "#ffe577", delete: "#ee6666", "send-fg": "#111111",
  });
  const light = reviewPalette({ colors: {
    ...theme.colors, surface0: "#999", accent: "#111", foreground: "#666",
    statusSuccess: "#151515", statusWarning: "#232323",
  } });
  assert.equal(light.mode, "light");
  assert.equal(light.colors["selection-fg"], "#ffffff");
  assert.equal(light.colors["send-fg"], "#ffffff");
  assert.throws(() => reviewPalette({ colors: { ...theme.colors, accent: 'invalid"\n' } }), /color accent/);
});

test("config rewrite keeps layout and prompts, enables the text toolbar and uses default Markdown colors", () => {
  const base = `# Original config
[ui]
theme = "dark"
horizontal_margin = 4
max_width = 115
toolbar_images = "/images"
toolbar_image_protocol = "kitty"
toolbar_image_cell_size = [19, 42]

[prompts]
what = """Custom prompt:
toolbar_images = in this prompt
"""

[colors]
heading = "red"
foreground = "white"
looks-good-bg = "#001100"
`;
  const rewritten = rewriteConfig(base, { foreground: "#111111", background: "#222222" });
  assert.equal(rewritten, `# Original config
[ui]
theme = "dark"
horizontal_margin = 4
max_width = 115

[prompts]
what = """Custom prompt:
toolbar_images = in this prompt
"""

[colors]
looks-good-bg = "#001100"
foreground = "#111111"
background = "#222222"
`);
});

test("terminal hook merges only the matching reviewer binary and snapshot", () => {
  const request: PluginTerminalCreateRequest = {
    workspaceId: "workspace", cwd: "/work", source: "client", name: "Annotate",
    command: "/bin/annotate-tui", args: ["/review/snapshot/file.md"], input: null,
    env: { KEEP: "yes", PLANNOTATOR_FEEDBACK_HISTORY: "1" },
  };
  const pending = new Map([[request.args[0], {
    binary: request.command!, env: { PLANNOTATOR_FEEDBACK_HISTORY: "0" },
  }]]);
  assert.deepEqual(terminalReviewEnvironment(pending, request), {
    ...request, env: { KEEP: "yes", PLANNOTATOR_FEEDBACK_HISTORY: "0" },
  });
  assert.equal(request.env.PLANNOTATOR_FEEDBACK_HISTORY, "1");
  assert.equal(terminalReviewEnvironment(pending, { ...request, command: "/bin/zsh" }), undefined);
  assert.equal(terminalReviewEnvironment(pending, { ...request, args: ["different.md"] }), undefined);
  assert.equal(terminalReviewEnvironment(pending, { ...request, args: [...request.args, "extra"] }), undefined);
});

test("missing or failing Slash Saver is a no-op", async () => {
  let runs = 0;
  const absent = createInputSource({
    platform: "darwin", access() { throw new Error("missing"); },
    async run() { runs++; return ""; },
  });
  assert.equal(absent.command, undefined);
  const lease = await holdAscii(absent)();
  assert.deepEqual(lease.env, {});
  await lease.release();
  assert.equal(runs, 0);
  const failing = createInputSource({
    platform: "darwin", access() {}, async run() { throw new Error("timeout"); },
  });
  assert.equal(await failing.ascii(), undefined);
  assert.equal(await failing.select("source"), undefined);
});

test("overlapping input-source leases restore the original source once", async () => {
  const calls: string[][] = [];
  const source = createInputSource({
    platform: "darwin", access() {},
    async run(_command, args) { calls.push(args); return "original\n"; },
  });
  const acquire = holdAscii(source);
  const [first, second] = await Promise.all([acquire(), acquire()]);
  assert.equal(second.env.PLANNOTATOR_TUI_TEXT_INPUT_SOURCE, "original");
  await first.release();
  assert.deepEqual(calls, [["input-source", "ascii"]]);
  await second.release();
  await second.release();
  assert.deepEqual(calls, [["input-source", "ascii"], ["input-source", "select", "original"]]);
});
