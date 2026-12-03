import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ReviewState } from "../shared/review.ts";
import { resolveReviewer } from "../server/reviewer.ts";
import { createReviews, type ReviewPaseo } from "../server/reviews.ts";

const agentId = "review-agent";
const workspaceId = "workspace";
const source = "The reply has a quotable phrase.\n";
const note = "Clarify this phrase.";
const path = join(import.meta.dirname, "../../tui/bin", `${process.platform}-${process.arch}`);
const binary = await resolveReviewer({}, { path: `${path}:${process.env.PATH ?? ""}` }).catch(() => undefined);
const skip = binary ? false : "annotate-tui is unavailable";

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), "annotate-paseo-test-"));
  const reviews = createReviews({ pollInterval: 5, tempRoot: cwd });
  t.after(async () => {
    reviews.dispose();
    await rm(cwd, { recursive: true, force: true });
  });
  let running = true;
  const messages: unknown[] = [];
  const terminals: Parameters<ReviewPaseo["terminals"]["create"]>[0][] = [];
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
    const input = { agentId, workspaceId, path: document };
    const results = await Promise.all([reviews.start(input, paseo), reviews.start(input, paseo)]);
    assert.deepEqual(results, [{ terminalId: "terminal" }, { terminalId: "terminal" }]);
    assert.equal(terminals.length, 1);
    assert.equal(terminals[0].cwd, cwd);
    assert.equal(terminals[0].command, "/usr/bin/env");
    const [data, history, intent, executable, snapshot] = terminals[0].args!;
    const directory = dirname(dirname(snapshot));
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    assert.equal((await stat(snapshot)).mode & 0o777, 0o600);
    assert.equal(await readFile(snapshot, "utf8"), source);
    const env = {
      ...process.env,
      ...Object.fromEntries([data, history, intent].map((arg) => arg.split(/=(.*)/s).slice(0, 2))),
    };
    execFileSync(executable, ["--annotate", snapshot, "quotable phrase", note], { cwd, env });
    const exported = execFileSync(executable, ["--export", snapshot], { cwd, env, encoding: "utf8" }).trim();
    assert.match(exported, /^# Annotations on /);
    assert.match(exported, /Clarify this phrase\./);
    return { directory, snapshot, intent: env.PLANNOTATOR_TUI_SEND_INTENT!, exported };
  }
  return { cwd, reviews, paseo, messages, waitFor, start, exit: () => { running = false; } };
}

test("real reviewer export is sent to the originating agent on explicit exit intent", { skip }, async (t) => {
  const { start, exit, waitFor, messages } = await fixture(t);
  const { directory, intent, exported } = await start();
  await writeFile(intent, "send\n");
  exit();
  assert.deepEqual(await waitFor("sent"), { status: "sent", count: 1 });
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
  await assert.rejects(reviews.start({ agentId, workspaceId }, paseo), /Send or discard/);
  assert.deepEqual(await reviews.send(agentId, paseo), { count: 1 });
  const hash = createHash("sha256").update(source).digest("hex");
  assert.deepEqual(messages, [{
    id: agentId,
    text: `Here are my annotations on the document "${document}". Please apply the feedback to that file.\nThe annotations are based on a snapshot taken when the document was opened (SHA-256: ${hash}). Re-read the file and check the quoted text before editing.\n\n${exported}`,
    options: { activeTurnBehavior: "queue" },
  }]);
  await assert.rejects(stat(directory), { code: "ENOENT" });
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
