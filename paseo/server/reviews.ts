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

type Draft = { directory: string; count: number; text: string };
type Listener = (state: ReviewState) => void;
type Review = {
  state: ReviewState;
  start?: Promise<{ terminalId: string }>;
  draft?: Draft;
  resolvingDraft?: boolean;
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
    if (state.status === "idle") reviews.delete(agentId);
    for (const listener of listeners.get(agentId) ?? []) listener(state);
  }

  function fail(agentId: string, review: Review, error: unknown, directory?: string) {
    const message = error instanceof Error ? error.message : String(error);
    update(agentId, review, { status: "failed", message, ...(directory ? { directory } : {}) });
  }

  async function deliver(agentId: string, review: Review, draft: Draft, paseo: ReviewPaseo) {
    ensureActive();
    await paseo.agents.ref(agentId).send(draft.text, { activeTurnBehavior: "queue" });
    review.draft = undefined;
    try {
      await rm(draft.directory, { recursive: true, force: true });
    } catch (error) {
      throw new Error("Notes were sent, but the review directory could not be removed.", { cause: error });
    }
    update(agentId, review, { status: "sent", count: draft.count });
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
      update(agentId, review, { status: "open", terminalId: terminal.id, subject: source.subject?.path ?? "Latest reply" });
      schedule();
      return { terminalId: terminal.id };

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
            update(agentId, review, idle);
            return;
          }
          const draft = {
            directory: reviewDir,
            count: feedback.count,
            text: feedbackMessage(source.subject, feedback.markdown),
          };
          await writeFile(join(reviewDir, "feedback.md"), draft.text, { mode: 0o600 });
          if ((await sendIntent(reviewEnv.PLANNOTATOR_TUI_SEND_INTENT)).trim() === "send") {
            await deliver(agentId, review, draft, paseo);
          } else {
            review.draft = draft;
            update(agentId, review, { status: "unsent", count: draft.count, directory: reviewDir });
          }
        } catch (error) {
          await restoreInput();
          fail(agentId, review, error, reviewDir);
        }
      }
    } catch (error) {
      await restoreInput();
      fail(agentId, review, error, directory);
      throw error;
    }
  }

  async function withDraft(agentId: string, action: (review: Review, draft: Draft) => Promise<void>) {
    ensureActive();
    const review = reviews.get(agentId);
    if (!review?.draft) throw new Error("There are no unsent notes for this agent.");
    if (review.resolvingDraft) throw new Error("The unsent notes are already being handled.");
    const draft = review.draft;
    review.resolvingDraft = true;
    try {
      await action(review, draft);
      return draft.count;
    } catch (error) {
      review.draft = undefined;
      fail(agentId, review, error, draft.directory);
      throw error;
    } finally {
      review.resolvingDraft = false;
    }
  }

  return {
    async start(input: StartInput, paseo: ReviewPaseo) {
      ensureActive();
      const { agentId } = input;
      const review: Review = reviews.get(agentId) ?? { state: idle };
      if (review.start) return review.start;
      if (review.state.status === "open") return { terminalId: review.state.terminalId };
      if (review.resolvingDraft) throw new Error("The unsent notes are already being handled.");
      if (review.draft) throw new Error("Send or discard the unsent notes in the Annotate panel first.");
      reviews.set(agentId, review);
      review.start = open(input, review, paseo);
      try {
        return await review.start;
      } finally {
        review.start = undefined;
      }
    },
    async send(agentId: string, paseo: ReviewPaseo) {
      const count = await withDraft(agentId, (review, draft) => deliver(agentId, review, draft, paseo));
      return { count };
    },
    async discard(agentId: string) {
      await withDraft(agentId, async (review, draft) => {
        await rm(draft.directory, { recursive: true, force: true });
        update(agentId, review, idle);
      });
      return { discarded: true } as const;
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
