import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { createServerTargets } from "./server-targets.mjs"
import { listTargets } from "./bridge/receiver.mjs"
import { request } from "./bridge/wire.mjs"

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check) {
  for (let attempt = 0; attempt < 400; attempt++) {
    const result = await check()
    if (result) return result
    await delay(5)
  }
  throw new Error("Timed out waiting for browser targets")
}
const review = () => ({ version: 2, annotations: [{ page: { url: "https://example.test/", title: "Page" },
  id: "note-1", revision: 1, kind: "comment", comment: "Tighten this paragraph", createdAt: new Date().toISOString(),
  anchor: { type: "text", quote: "Alpha", selector: "#alpha" } }] })

async function fixture(t, options = {}) {
  // Keep Unix socket paths below macOS's 104-byte limit and out of the live registry.
  const base = path.join(os.homedir(), ".cache")
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(path.join(base, "oa-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const sessions = new Map(), prompts = [], waiting = [], queued = []
  let failures = options.failures ?? 0, subscriptions = 0
  const emit = event => {
    if (waiting.length) waiting.shift()({ value: event, done: false })
    else queued.push(event)
  }
  const context = {
    location: { directory: "/workspace", ...options.location },
    session: {
      get: async ({ sessionID }) => {
        const session = sessions.get(sessionID)
        if (!session) throw new Error("Session not found")
        return session
      },
      prompt: async input => { prompts.push(input); return { id: input.id } },
    },
    event: { subscribe: ({ signal } = {}) => ({ [Symbol.asyncIterator]: () => ({ next: () => {
      subscriptions++
      if (failures > 0) { failures--; return Promise.reject(new Error("Event stream failed")) }
      if (queued.length) return Promise.resolve({ value: queued.shift(), done: false })
      if (signal?.aborted) return Promise.resolve({ done: true, value: undefined })
      return new Promise(resolve => {
        waiting.push(resolve)
        signal?.addEventListener("abort", () => resolve({ done: true, value: undefined }), { once: true })
      })
    } }) }) },
  }
  const targets = createServerTargets(context, { receiver: { root, resume: false }, retry: 5, limit: options.limit })
  t.after(() => targets.dispose())
  const live = () => listTargets(root).then(list => list.filter(target => target.sessionID))
  return {
    root, prompts, emit, targets, live, subscriptions: () => subscriptions,
    session(sessionID, value = {}) {
      sessions.set(sessionID, { id: sessionID, title: sessionID, location: { directory: "/workspace" }, ...value })
      emit({ type: "session.execution.started", data: { sessionID } })
    },
    async registered(sessionID) {
      return until(() => live().then(targets => targets.find(target => target.sessionID === sessionID)))
    },
  }
}

test("the server plugin registers an executing top-level session for feedback", async t => {
  const h = await fixture(t)
  assert.deepEqual(await h.live(), [], "historical sessions are not destinations")
  h.session("ses_desktop", { title: "Desktop session" })
  const target = await h.registered("ses_desktop")
  assert.equal(target.title, "Desktop session")
  assert.equal(target.directory, "/workspace")
  assert.equal(target.kind, "session")
  assert.equal(target.provider, "opencode")
  const batch = { action: "send", targetID: target.id, batchID: randomUUID(), review: review() }
  const receipt = await request(target.socket, batch)
  assert.equal(receipt.state, "admitted", JSON.stringify(receipt))
  assert.equal(h.prompts.length, 1)
  assert.equal(h.prompts[0].sessionID, "ses_desktop")
  assert.equal(h.prompts[0].resume, false)
  assert.equal(h.prompts[0].delivery, "steer")
})

test("a subagent child session is never a destination", async t => {
  const h = await fixture(t)
  h.session("ses_child", { parentID: "ses_parent", title: "Child" })
  h.session("ses_parent", { title: "Parent" })
  const target = await h.registered("ses_parent")
  assert.equal(target.sessionID, "ses_parent")
  assert.deepEqual((await h.live()).map(target => target.sessionID), ["ses_parent"])
})

test("only the plugin instance of the session's location registers it", async t => {
  const h = await fixture(t)
  h.session("ses_elsewhere", { location: { directory: "/other" } })
  h.session("ses_workspace", { location: { directory: "/workspace", workspaceID: "wrk_1" } })
  h.session("ses_here")
  await h.registered("ses_here")
  assert.deepEqual((await h.live()).map(target => target.sessionID), ["ses_here"])
  const scoped = await fixture(t, { location: { directory: "/workspace", workspaceID: "wrk_1" } })
  scoped.session("ses_here")
  scoped.session("ses_workspace", { location: { directory: "/workspace", workspaceID: "wrk_1" } })
  await scoped.registered("ses_workspace")
  assert.deepEqual((await scoped.live()).map(target => target.sessionID), ["ses_workspace"])
})

test("a failed event stream is resubscribed", async t => {
  const h = await fixture(t, { failures: 2 })
  h.session("ses_late")
  await h.registered("ses_late")
  assert.ok(h.subscriptions() >= 3)
})

test("a session that runs again is not the oldest to close", async t => {
  const h = await fixture(t, { limit: 2 })
  for (const sessionID of ["ses_a", "ses_b"]) {
    h.session(sessionID)
    await h.registered(sessionID)
    await delay(5)
  }
  h.emit({ type: "session.execution.started", data: { sessionID: "ses_a" } })
  h.session("ses_c")
  const targets = await until(() => h.live().then(targets =>
    targets.length === 2 && targets.every(target => target.sessionID !== "ses_b") && targets))
  assert.deepEqual(targets.map(target => target.sessionID).sort(), ["ses_a", "ses_c"])
})

test("deleting a session closes its receiver", async t => {
  const h = await fixture(t)
  h.session("ses_doomed")
  const target = await h.registered("ses_doomed")
  h.emit({ type: "session.deleted", data: { sessionID: "ses_doomed" } })
  await until(() => h.live().then(targets => targets.length === 0))
  await assert.rejects(request(target.socket, {}))
})

test("the oldest running session is closed once the cap is reached", async t => {
  const h = await fixture(t, { limit: 2 })
  const ids = ["ses_a", "ses_b", "ses_c"]
  for (const sessionID of ids) {
    h.session(sessionID)
    await h.registered(sessionID)
  }
  const targets = await until(() => h.live().then(targets =>
    targets.length === 2 && targets.every(target => target.sessionID !== "ses_a") && targets))
  assert.deepEqual(targets.map(target => target.sessionID).sort(), ["ses_b", "ses_c"])
})

test("dispose closes every receiver", async t => {
  const h = await fixture(t)
  h.session("ses_one")
  h.session("ses_two")
  await h.registered("ses_one")
  await h.registered("ses_two")
  await h.targets.dispose()
  assert.deepEqual(await h.live(), [])
})
