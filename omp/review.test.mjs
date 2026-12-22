import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { createOmpReview, latestReply } from "./review.mjs"

const assistant = (id, text, stopReason = "stop", extra = []) => ({
  type: "message", id,
  message: { role: "assistant", stopReason, content: [{ type: "thinking", thinking: "x" }, ...extra, ...(text ? [{ type: "text", text }] : [])] },
})
const user = (id, text) => ({ type: "message", id, message: { role: "user", content: text } })

test("latest reply skips tool-call progress, failures and empty turns, keeping interrupted text", () => {
  const entries = [
    assistant("old", "Earlier"),
    user("u", "next"),
    assistant("interrupted", "Partial plan", "aborted"),
    assistant("progress", "Checking files", "toolUse", [{ type: "toolCall", id: "t" }]),
    assistant("failed", "Oops", "error"),
    assistant("silent", "", "stop"),
    { type: "custom_message", id: "c" },
  ]
  assert.deepEqual(latestReply(entries), { id: "interrupted", text: "Partial plan" })
  assert.deepEqual(latestReply(entries.slice(0, 2)), { id: "old", text: "Earlier" })
  assert.equal(latestReply([user("u", "hi")]), undefined)
})

async function harness(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "omp-annotate-test-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const notices = [], confirms = [], suspends = []
  const ctx = {
    mode: options.mode ?? "tui",
    cwd: options.cwd ?? root,
    sessionManager: {
      getSessionId: () => "session-1",
      getSessionName: () => "Fixture session",
      getBranch: () => options.entries ?? [assistant("reply-1", "# Review fixture\n\nAlpha paragraph.\n")],
    },
    ui: {
      notify: (message, level = "info") => notices.push({ message, level }),
      confirm: async (title, message) => (confirms.push({ title, message }), options.confirm ?? false),
    },
  }
  let snapshot
  const review = createOmpReview({
    tempRoot: root,
    inputSource: { command: undefined, ascii: async () => undefined, select: async () => {} },
    suspend: async (ui, run) => {
      assert.equal(ui, ctx.ui)
      suspends.push("suspend")
      await run()
    },
    interactive: async input => {
      snapshot = await readFile(input.file, "utf8")
      assert.equal(input.env.HERDR_PANE_ID, undefined, "no inherited pane delivery")
      if (options.note !== false) {
        execFileSync(input.binary, ["--annotate", input.file, options.quote ?? "Alpha paragraph.", "请补充具体例子。", "comment"], {
          env: input.env, cwd: input.cwd,
        })
      }
      if (options.sendIntent) await writeFile(input.env.PLANNOTATOR_TUI_SEND_INTENT, "send\n")
    },
  })
  // omp submits a custom command's returned text as the user's prompt.
  const sent = []
  const handler = async (input, context) => {
    const prompt = await review(input, context)
    if (prompt !== undefined) sent.push(prompt)
  }
  return { root, ctx, handler, sent, notices, confirms, suspends, snapshot: () => snapshot }
}

const drafts = async root => (await readdir(root)).filter(name => name.startsWith("omp-annotate-"))

test("sending from the reviewer delivers the reply feedback to this session", async t => {
  process.env.HERDR_PANE_ID = "w1:p1"
  t.after(() => delete process.env.HERDR_PANE_ID)
  const h = await harness(t, { sendIntent: true })
  await h.handler("", h.ctx)
  assert.deepEqual(h.suspends, ["suspend"])
  assert.equal(h.confirms.length, 0, "the reviewer's send is the confirmation")
  assert.equal(h.sent.length, 1)
  assert.match(h.sent[0], /^Here are my annotations on your reply reply-1\. Please address the feedback\.\n\n# Annotations on /)
  assert.match(h.sent[0], /请补充具体例子。/)
  assert.deepEqual(h.notices.at(-1), { message: "Sent 1 annotation.", level: "info" })
  assert.deepEqual(await drafts(h.root), [], "a delivered review leaves no draft")
})

test("quitting without sending asks, and declining sends nothing", async t => {
  const h = await harness(t, { confirm: false })
  await h.handler("", h.ctx)
  assert.equal(h.confirms.length, 1)
  assert.match(h.confirms[0].message, /Send 1 annotation to this session/)
  assert.deepEqual(h.sent, [])
  assert.equal(h.notices.at(-1).message, "Sending cancelled.")
})

test("a relative document resolves against the session cwd and asks for edits to that file", async t => {
  const h = await harness(t, { sendIntent: true, quote: "Beta line." })
  const file = path.join(h.root, "notes.md")
  await writeFile(file, "# Notes\n\nBeta line.\n")
  await h.handler("notes.md", h.ctx)
  assert.equal(h.snapshot(), "# Notes\n\nBeta line.\n")
  assert.match(h.sent[0], new RegExp(`^Here are my annotations on the document ${JSON.stringify(file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))
})

test("no reply, no notes, webpages and non-TUI modes never open the reviewer", async t => {
  const empty = await harness(t, { entries: [user("u", "hi")] })
  await empty.handler("", empty.ctx)
  assert.equal(empty.notices.at(-1).message, "This session has no completed assistant reply yet.")

  const web = await harness(t)
  await web.handler("https://example.com", web.ctx)
  assert.match(web.notices.at(-1).message, /Webpage review needs OpenCode or AGY/)

  const rpc = await harness(t, { mode: "rpc" })
  await rpc.handler("", rpc.ctx)
  assert.match(rpc.notices.at(-1).message, /omp terminal interface/)

  for (const h of [empty, web, rpc]) assert.deepEqual(h.suspends, [])

  const quiet = await harness(t, { note: false })
  await quiet.handler("", quiet.ctx)
  assert.equal(quiet.notices.at(-1).message, "No annotations. Returned to the session.")
  assert.deepEqual(quiet.sent, [])
  assert.deepEqual(await drafts(quiet.root), [])
})
