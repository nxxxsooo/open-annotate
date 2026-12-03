import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ReviewState, ReviewTheme } from "../shared/review.ts";
import { createInputSource } from "../server/input-source.ts";
import { resolveReviewer } from "../server/reviewer.ts";
import { createReviews, type ReviewPaseo } from "../server/reviews.ts";
import { terminalReviewEnvironment, type TerminalLaunches } from "../server/terminal-hook.ts";

const agentId = "review-agent";
const workspaceId = "workspace";
const source = "The reply has a quotable phrase.\n";
const note = "Clarify this phrase.";
const path = join(import.meta.dirname, "../../tui/bin", `${process.platform}-${process.arch}`);
const binary = await resolveReviewer({}, { path: `${path}:${process.env.PATH ?? ""}` }).catch(() => undefined);
const skip = binary ? false : "annotate-tui is unavailable";
const theme: ReviewTheme = { colors: {
  surface0: "#121316", surface1: "#181920", surface2: "#212228", border: "#666666",
  foreground: "#eeeeee", foregroundMuted: "#aaaaaa", accent: "#6fec8b", accentForeground: "#101010",
  statusSuccess: "#66dd77", statusWarning: "#ffdd77", statusDanger: "#ff7788",
} };
const userConfig = `[ui]
horizontal_margin = 3
max_width = 123
toolbar_images = "/sample/images"
toolbar_image_protocol = "kitty"
toolbar_image_cell_size = [19, 42]

[colors]
foreground = "blue"
heading = "red"
`;

async function fixture(t: TestContext, { failLaunch = false } = {}) {
  const cwd = await mkdtemp(join(tmpdir(), "annotate-paseo-test-"));
  const configPath = join(cwd, "user.toml");
  await writeFile(configPath, userConfig);
  const pendingTerminals: TerminalLaunches = new Map();
  const inputCalls: string[][] = [];
  const inputSource = createInputSource({
    platform: "darwin", access() {},
    async run(_command, args) { inputCalls.push(args); return "previous-source\n"; },
  });
  const reviews = createReviews({
    pollInterval: 5, tempRoot: cwd, pendingTerminals, inputSource,
    configEnv: { PLANNOTATOR_TUI_CONFIG: configPath },
  });
  t.after(async () => {
    await reviews.dispose();
    await rm(cwd, { recursive: true, force: true });
  });
  let running = true;
  const messages: unknown[] = [];
  const terminals: Parameters<ReviewPaseo["terminals"]["create"]>[0][] = [];
  let hookEnv: Record<string, string> | undefined;
  const paseo: ReviewPaseo = {
    agents: {
      ref(id) {
        assert.equal(id, agentId);
        return {
          refresh: async () => ({ agent: { cwd, workspaceId } }),
          timeline: {
            refetch: async () => ({
              agent: null,
              startCursor: null,
              hasOlder: false,
              error: null,
              entries: [{ seqEnd: 3, item: { type: "assistant_message", text: source } }],
            }),
          },
          async send(text, options) { messages.push({ id, text, options }); },
        };
      },
    },
    config: {
      get: async () => ({ config: { plugins: { "open-annotate": { path: join(import.meta.dirname, "..") } } } }),
    },
    terminals: {
      async create(options) {
        terminals.push(options);
        const request = terminalReviewEnvironment(pendingTerminals, {
          workspaceId: options.workspaceId, cwd: options.cwd!, name: options.name!, source: "client",
          command: options.command!, args: options.args!, input: null, env: { TERM_PROGRAM: "kitty" },
        });
        assert.ok(request);
        hookEnv = request.env;
        if (failLaunch) throw new Error("Terminal creation failed");
        return { id: "terminal", refresh: async () => running ? {} : null };
      },
    },
  };
  const states: ReviewState[] = [];
  reviews.subscribe(agentId, (state) => states.push(state));
  async function waitFor(status: ReviewState["status"]) {
    for (let attempt = 0; attempt < 300; attempt++) {
      const state = states.at(-1)!;
      if (state.status === status) return state;
      if (state.status === "failed") assert.fail(state.message);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail(`Expected ${status}, saw ${JSON.stringify(states)}`);
  }
  async function start(document?: string) {
    const input = { agentId, workspaceId, path: document, theme };
    const results = await Promise.all([reviews.start(input, paseo), reviews.start(input, paseo)]);
    assert.deepEqual(results, [{ terminalId: "terminal" }, { terminalId: "terminal" }]);
    assert.equal(terminals.length, 1);
    assert.equal(terminals[0].cwd, cwd);
    const executable = terminals[0].command!;
    assert.equal(basename(executable), "annotate-tui");
    const [snapshot] = terminals[0].args!;
    assert.deepEqual(terminals[0].args, [snapshot]);
    assert.equal(pendingTerminals.size, 0);
    const directory = dirname(dirname(snapshot));
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    assert.equal((await stat(snapshot)).mode & 0o777, 0o600);
    assert.equal(await readFile(snapshot, "utf8"), source);
    assert.ok(hookEnv);
    const env = { ...process.env, ...hookEnv };
    assert.equal(hookEnv.PLANNOTATOR_TUI_CONFIG, join(directory, "theme.toml"));
    assert.equal(hookEnv.PLANNOTATOR_TUI_TEXT_INPUT_SOURCE, "previous-source");
    const config = execFileSync(executable, ["config"], { cwd, env, encoding: "utf8" });
    assert.doesNotMatch(config, /^toolbar_image/m);
    assert.match(config, /^foreground = "#eeeeee"$/m);
    assert.match(config, /^toolbar = "#212228"$/m);
    assert.match(config, /^theme = "dark"$/m);
    assert.match(config, /^horizontal_margin = 3$/m);
    assert.match(config, /^max_width = 123$/m);
    assert.equal(await readFile(configPath, "utf8"), userConfig);
    execFileSync(executable, ["--annotate", snapshot, "quotable phrase", note], { cwd, env });
    const exported = execFileSync(executable, ["--export", snapshot], { cwd, env, encoding: "utf8" }).trim();
    assert.match(exported, /^# Annotations on /);
    assert.match(exported, /Clarify this phrase\./);
    return { directory, snapshot, intent: env.PLANNOTATOR_TUI_SEND_INTENT!, exported };
  }
  return { cwd, reviews, paseo, messages, waitFor, start, inputCalls, pendingTerminals, exit: () => { running = false; } };
}

test("real reviewer export is sent to the originating agent on explicit exit intent", { skip }, async (t) => {
  const { start, exit, waitFor, messages, inputCalls } = await fixture(t);
  const { directory, intent, exported } = await start();
  await writeFile(intent, "send\n");
  exit();
  assert.deepEqual(await waitFor("sent"), { status: "sent", count: 1 });
  assert.deepEqual(inputCalls, [["input-source", "ascii"], ["input-source", "select", "previous-source"]]);
  assert.deepEqual(messages, [{
    id: agentId,
    text: `Here are my annotations on your latest reply. Please address the feedback.\n\n${exported}`,
    options: { activeTurnBehavior: "queue" },
  }]);
  await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("real reviewer document notes stay unsent until Send, using the original snapshot", { skip }, async (t) => {
  const { cwd, start, exit, waitFor, messages, reviews, paseo } = await fixture(t);
  const document = join(cwd, "draft with spaces.md");
  await writeFile(document, source);
  const { directory, snapshot, exported } = await start(basename(document));
  assert.equal(basename(snapshot), basename(document));
  await writeFile(document, "Edited while the reviewer was open.\n");
  exit();
  assert.deepEqual(await waitFor("unsent"), { status: "unsent", count: 1, directory });
  assert.deepEqual(messages, []);
  await assert.rejects(reviews.start({ agentId, workspaceId, theme }, paseo), /Send or discard/);
  assert.deepEqual(await reviews.send(agentId, paseo), { count: 1 });
  const hash = createHash("sha256").update(source).digest("hex");
  assert.deepEqual(messages, [{
    id: agentId,
    text: `Here are my annotations on the document "${document}". Please apply the feedback to that file.\nThe annotations are based on a snapshot taken when the document was opened (SHA-256: ${hash}). Re-read the file and check the quoted text before editing.\n\n${exported}`,
    options: { activeTurnBehavior: "queue" },
  }]);
  await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("failed terminal creation restores input and clears the scoped hook environment", { skip }, async (t) => {
  const { reviews, paseo, inputCalls, pendingTerminals } = await fixture(t, { failLaunch: true });
  await assert.rejects(reviews.start({ agentId, workspaceId, theme }, paseo), /Terminal creation failed/);
  assert.deepEqual(inputCalls, [["input-source", "ascii"], ["input-source", "select", "previous-source"]]);
  assert.equal(pendingTerminals.size, 0);
});

test("discard removes unsent real reviewer notes without delivery", { skip }, async (t) => {
  const { start, exit, waitFor, messages, reviews } = await fixture(t);
  const { directory } = await start();
  exit();
  await waitFor("unsent");
  assert.deepEqual(await reviews.discard(agentId), { discarded: true });
  assert.deepEqual(await waitFor("idle"), { status: "idle" });
  assert.deepEqual(messages, []);
  await assert.rejects(stat(directory), { code: "ENOENT" });
});
