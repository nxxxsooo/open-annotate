import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { RpcInput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { ReviewState, startReview } from "../shared/review.ts";
import { feedbackMessage, parseFeedback } from "./feedback.ts";
import { createInputSource, holdAscii } from "./input-source.ts";
import { resolveReviewer, reviewEnvironment, reviewLaunch } from "./reviewer.ts";
import type { TerminalLaunches } from "./terminal-hook.ts";
import { prepareReviewTheme } from "./theme.ts";
import { latestReply } from "./timeline.ts";

type PaseoApi = PluginHandlerContext["paseo"];
type Agent = ReturnType<PaseoApi["agents"]["ref"]>;
type AgentSnapshot = NonNullable<Awaited<ReturnType<Agent["refresh"]>>>["agent"];
type Timeline = Awaited<ReturnType<Agent["timeline"]["refetch"]>>;
type Terminal = Awaited<ReturnType<PaseoApi["terminals"]["create"]>>;
type StartInput = RpcInput<typeof startReview>;

export type ReviewPaseo = {
  agents: {
    ref(agentId: string): {
      refresh(): Promise<{ agent: Pick<AgentSnapshot, "cwd" | "workspaceId" | "activeTurn"> } | null>;
      timeline: {
        refetch(options: Parameters<Agent["timeline"]["refetch"]>[0]): Promise<
          Pick<Timeline, "startCursor" | "hasOlder" | "error"> & {
            entries: Parameters<typeof latestReply>[0];
            agent: Pick<NonNullable<Timeline["agent"]>, "activeTurn"> | null;
          }
        >;
      };
      send: Agent["send"];
    };
  };
  config: { get(): Promise<{ config: { plugins?: Readonly<Record<string, object>> } }> };
  terminals: {
    create(options: Parameters<PaseoApi["terminals"]["create"]>[0]): Promise<{
      id: Terminal["id"];
      refresh(): Promise<object | null>;
    }>;
  };
};

type Listener = (state: ReviewState) => void;
type Open = Extract<ReviewState, { status: "open" }>;
type Failure = Extract<ReviewState, { status: "failed" }>;
type Review = {
  state: ReviewState;
  start?: Promise<Open>;
  release?: Promise<{ released: boolean }>;
};

const idle = { status: "idle" } as const;
const execute = promisify(execFile);

async function snapshotSource(
  agent: ReturnType<ReviewPaseo["agents"]["ref"]>,
  snapshot: Pick<AgentSnapshot, "cwd" | "activeTurn">,
  path?: string,
) {
  if (path !== undefined) {
    const file = resolve(snapshot.cwd, path);
    const bytes = await readFile(file);
    return {
      name: basename(file),
      text: bytes.toString("utf8"),
      subject: { path: file, hash: createHash("sha256").update(bytes).digest("hex") },
    };
  }
  let page = await agent.timeline.refetch({ direction: "tail", limit: 100, wholeTurns: true });
  const activeTurnId = (page.agent ?? snapshot).activeTurn?.turnId;
  for (;;) {
    if (page.error) throw new Error(page.error);
    const reply = latestReply(page.entries, activeTurnId);
    if (reply) return { name: `reply-${reply.id}.md`, text: reply.text, subject: null };
    const cursor = page.startCursor;
    if (!page.hasOlder || !cursor) throw new Error("No completed assistant reply found.");
    page = await agent.timeline.refetch({ direction: "before", cursor, limit: 100, wholeTurns: true });
    if (page.hasOlder && page.startCursor?.seq === cursor.seq) {
      throw new Error("Paseo could not read further back in the agent timeline.");
    }
  }
}

function sendIntent(file: string) {
  return readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
}

export function createReviews({
  pollInterval = 500,
  tempRoot = tmpdir(),
  pendingTerminals = new Map() as TerminalLaunches,
  inputSource = createInputSource(),
  configEnv = {},
  notifyFailure = () => Promise.resolve(),
}: {
  pollInterval?: number;
  tempRoot?: string;
  pendingTerminals?: TerminalLaunches;
  inputSource?: ReturnType<typeof createInputSource>;
  configEnv?: Record<string, string>;
  notifyFailure?: (agentId: string, failure: Failure) => Promise<void>;
} = {}) {
  const reviews = new Map<string, Review>();
  const listeners = new Map<string, Set<Listener>>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const enterAscii = holdAscii(inputSource);
  const inputRestorers = new Set<() => Promise<void>>();

  function ensureActive() {
    if (signal.aborted) throw new Error("Open Annotate was unloaded.");
  }

  function update(agentId: string, review: Review, state: ReviewState) {
    if (signal.aborted) return;
    review.state = state;
    for (const listener of listeners.get(agentId) ?? []) listener(state);
  }

  async function fail(agentId: string, review: Review, error: unknown, terminalId: string, directory: string) {
    if (signal.aborted) return;
    const message = error instanceof Error ? error.message : String(error);
    const failure = { status: "failed", terminalId, message, directory } as const;
    update(agentId, review, failure);
    await notifyFailure(agentId, failure).catch((error) => console.error("Could not notify about review failure:", error));
  }

  async function deliver(text: string, directory: string, agentId: string, paseo: ReviewPaseo) {
    ensureActive();
    await paseo.agents.ref(agentId).send(text, { activeTurnBehavior: "queue" });
    try {
      await rm(directory, { recursive: true, force: true });
    } catch (error) {
      throw new Error("Notes were sent, but the review directory could not be removed.", { cause: error });
    }
  }

  async function open(input: StartInput, review: Review, paseo: ReviewPaseo) {
    const { agentId, workspaceId, path, theme } = input;
    let directory: string | undefined;
    let releaseInput: (() => Promise<void>) | undefined;
    async function restoreInput() {
      if (!releaseInput) return;
      const release = releaseInput;
      releaseInput = undefined;
      await release();
      inputRestorers.delete(release);
    }
    try {
      const agent = paseo.agents.ref(agentId);
      const snapshot = (await agent.refresh())?.agent;
      if (!snapshot || snapshot.workspaceId !== workspaceId) {
        throw new Error("The agent is unavailable in this workspace.");
      }
      const source = await snapshotSource(agent, snapshot, path);
      ensureActive();
      directory = await mkdtemp(join(tempRoot, "paseo-annotate-"));
      const reviewDir = directory;
      // Keep the document's basename even if it is named data, send-intent, or feedback.md.
      const snapshotDir = join(reviewDir, "snapshot");
      const file = join(snapshotDir, source.name);
      const reviewEnv = reviewEnvironment(reviewDir);
      await mkdir(reviewEnv.PLANNOTATOR_DATA_DIR, { mode: 0o700 });
      await mkdir(snapshotDir, { mode: 0o700 });
      await writeFile(file, source.text, { mode: 0o600 });
      const { config } = await paseo.config.get();
      const binary = await resolveReviewer(config.plugins);
      const env = await prepareReviewTheme(binary, reviewDir, { ...configEnv, ...reviewEnv }, theme, signal);
      ensureActive();
      const inputLease = await enterAscii();
      releaseInput = inputLease.release;
      inputRestorers.add(releaseInput);
      ensureActive();
      pendingTerminals.set(file, { binary, env: { ...env, ...inputLease.env } });
      let terminal: Awaited<ReturnType<ReviewPaseo["terminals"]["create"]>>;
      try {
        terminal = await paseo.terminals.create({ ...reviewLaunch(binary, file), workspaceId, cwd: snapshot.cwd });
      } finally {
        pendingTerminals.delete(file);
      }
      ensureActive();
      const opened = { status: "open", terminalId: terminal.id } as const;
      update(agentId, review, opened);
      schedule();
      return opened;

      function schedule() {
        const timer = setTimeout(() => {
          timers.delete(timer);
          void checkTerminal();
        }, pollInterval);
        timers.add(timer);
      }

      async function checkTerminal() {
        try {
          const running = await terminal.refresh();
          if (signal.aborted) return;
          if (running) {
            schedule();
            return;
          }
          await restoreInput();
          if (signal.aborted) return;
          const { stdout } = await execute(binary, ["--export", file], {
            cwd: snapshotDir, env: { ...process.env, ...env }, signal,
            timeout: 15000, maxBuffer: 8 * 1024 * 1024,
          });
          if (signal.aborted) return;
          const feedback = parseFeedback(stdout);
          if (!feedback) {
            await rm(reviewDir, { recursive: true, force: true });
            update(agentId, review, { status: "idle", terminalId: terminal.id });
            return;
          }
          const text = feedbackMessage(source.subject, feedback.markdown);
          await writeFile(join(reviewDir, "feedback.md"), text, { mode: 0o600 });
          if ((await sendIntent(reviewEnv.PLANNOTATOR_TUI_SEND_INTENT)).trim() === "send") {
            await deliver(text, reviewDir, agentId, paseo);
            update(agentId, review, { status: "sent", terminalId: terminal.id, count: feedback.count });
          } else {
            update(agentId, review, { status: "draft", terminalId: terminal.id, text, directory: reviewDir });
          }
        } catch (error) {
          await restoreInput();
          await fail(agentId, review, error, terminal.id, reviewDir);
        }
      }
    } catch (error) {
      await restoreInput();
      if (directory) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`${message}\nReview kept in ${directory}`, { cause: error });
      }
      throw error;
    }
  }

  return {
    async start(input: StartInput, paseo: ReviewPaseo) {
      ensureActive();
      const { agentId } = input;
      const review: Review = reviews.get(agentId) ?? { state: idle };
      if (review.release) await review.release;
      ensureActive();
      if (review.start) return review.start;
      if (review.state.status === "open" || review.state.status === "draft") return review.state;
      reviews.set(agentId, review);
      review.start = open(input, review, paseo);
      try {
        return await review.start;
      } finally {
        review.start = undefined;
      }
    },
    async release(agentId: string, terminalId: string) {
      ensureActive();
      const review = reviews.get(agentId);
      if (!review || review.state.status !== "draft" || review.state.terminalId !== terminalId) {
        return { released: false };
      }
      if (review.release) return review.release;
      const draft = review.state;
      review.release = (async () => {
        await rm(draft.directory, { recursive: true, force: true });
        update(agentId, review, { status: "idle", terminalId });
        return { released: true };
      })();
      try {
        return await review.release;
      } finally {
        review.release = undefined;
      }
    },
    subscribe(agentId: string, listener: Listener) {
      ensureActive();
      const group = listeners.get(agentId) ?? new Set();
      listeners.set(agentId, group);
      group.add(listener);
      listener(reviews.get(agentId)?.state ?? idle);
      return () => {
        group.delete(listener);
        if (!group.size && listeners.get(agentId) === group) listeners.delete(agentId);
      };
    },
    async dispose() {
      lifetime.abort();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const group of listeners.values()) group.clear();
      listeners.clear();
      reviews.clear();
      pendingTerminals.clear();
      await Promise.all([...inputRestorers].map((restore) => restore()));
      inputRestorers.clear();
    },
  };
}
