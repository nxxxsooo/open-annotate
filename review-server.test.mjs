import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { reviewRPC } from "./review-rpc.mjs"
import { createReviewHandlers, registerReview } from "./review-server.mjs"
import { resolveTuiBinary } from "./tui/binary.mjs"

const binary = resolveTuiBinary()

async function root(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "annotate-rpc-test-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

function call() {
  return {
    signal: new AbortController().signal,
    error(type, message, data) { return { error: { type, message, data } } },
  }
}

function rejected(result) {
  assert.equal(result?.error?.type, "rejected")
  assert.equal(result.error.data.message, result.error.message)
  return result.error.data.message
}

test("the review contract declares four methods with the rejected error and no imports", async () => {
  assert.equal(reviewRPC.id, "annotate.review")
  assert.deepEqual(Object.keys(reviewRPC.methods), ["document", "eligible", "targets", "feedback"])
  assert.deepEqual(reviewRPC.events, {})
  for (const method of Object.values(reviewRPC.methods)) {
    const error = method.errors.rejected
    assert.equal(error.type, "object")
    assert.deepEqual(error.required, ["message"])
    assert.equal(error.additionalProperties, false)
    assert.equal(error.properties.message.type, "string")
  }
  // The desktop window bundles this file; a Node import would break it.
  const source = await readFile(new URL("./review-rpc.mjs", import.meta.url), "utf8")
  assert.doesNotMatch(source, /^\s*import\s/m)
})

test("registerReview registers the contract with the configured reviewer", async () => {
  let handlers
  const result = await registerReview({
    options: { binary: "/custom/annotate-tui" },
    rpc: { async register(definition, created) {
      assert.equal(definition, reviewRPC)
      handlers = created
      return "registered"
    } },
  })
  assert.equal(result, "registered")
  assert.deepEqual(Object.keys(handlers), ["document", "eligible", "targets", "feedback"])
})

test("document reads an eligible file and rejects unsupported or missing ones", async t => {
  const directory = await root(t)
  const text = "# Plan\n\nAlpha paragraph.\n"
  await writeFile(path.join(directory, "plan.md"), text)
  await writeFile(path.join(directory, ".env.local"), "SECRET=1")
  const handlers = createReviewHandlers({ binary: "/fake/annotate-tui" })
  const source = await handlers.document({ directory, path: "plan.md" }, call())
  assert.deepEqual(Object.keys(source), ["text", "filePath", "sourceHash", "snapshot"])
  assert.equal(source.text, text)
  assert.equal(source.filePath, path.join(directory, "plan.md"))
  assert.equal(source.snapshot, "source/plan.md")
  assert.match(source.sourceHash, /^[a-f0-9]{64}$/)
  assert.match(rejected(await handlers.document({ directory, path: ".env.local" }, call())),
    /Choose a supported text or config file/)
  assert.match(rejected(await handlers.document({ directory, path: "missing.md" }, call())), /file not found/)
})

test("eligible keeps supported files inside the directory and skips vanishing ones", async t => {
  const directory = await root(t)
  const outside = await root(t)
  await mkdir(path.join(directory, "config"))
  await writeFile(path.join(directory, "notes.md"), "# Notes")
  await writeFile(path.join(directory, "config", "settings.yml"), "value: 1")
  await writeFile(path.join(directory, "credentials.json"), "{}")
  await writeFile(path.join(directory, "main.ts"), "export {}")
  await writeFile(path.join(directory, ".env.local"), "SECRET=1")
  await writeFile(path.join(outside, "secret.txt"), "Outside")
  await symlink(path.join(outside, "secret.txt"), path.join(directory, "escape.md"), "file")
  await symlink(path.join(directory, "notes.md"), path.join(directory, "link.md"), "file")
  const handlers = createReviewHandlers({ binary: "/fake/annotate-tui" })
  const { files } = await handlers.eligible({ directory, paths: [
    "notes.md", "config/settings.yml", "missing.md", "main.ts", ".env.local", "credentials.json",
    path.join(directory, "notes.md"), "escape.md", "link.md",
  ] }, call())
  assert.deepEqual(files, [
    { path: "notes.md", value: path.join(directory, "notes.md") },
    { path: "config/settings.yml", value: path.join(directory, "config", "settings.yml") },
    { path: "link.md", value: path.join(directory, "link.md") },
  ])
  const many = await handlers.eligible({ directory, paths: Array.from({ length: 205 }, () => "notes.md") }, call())
  assert.equal(many.files.length, 200)
})

test("targets converts byte offsets back to UTF-16 for Chinese and emoji", async t => {
  const tempRoot = await root(t)
  const text = "# 地图 🗺️\n\n```mermaid\nflowchart LR\n  A[开始] --> B[结束 🎉]\n```\n"
  const start = text.indexOf("结束")
  const end = start + "结束 🎉".length
  const byteStart = Buffer.byteLength(text.slice(0, start))
  const byteEnd = Buffer.byteLength(text.slice(0, end))
  const calls = []
  const run = async (file, args, options) => {
    calls.push({ file, args, options })
    assert.equal(args[0], "--targets")
    assert.equal(await readFile(args[1], "utf8"), text)
    assert.equal((await stat(args[1])).mode & 0o777, 0o600)
    return { stdout: JSON.stringify([{ index: 0, kind: "node", id: "B", label: "结束 🎉", start: byteStart, end: byteEnd }]) }
  }
  const handlers = createReviewHandlers({ binary: "/fake/annotate-tui", run, tempRoot })
  const { targets } = await handlers.targets({ text }, call())
  assert.deepEqual(targets, [{ index: 0, kind: "node", id: "B", label: "结束 🎉", start, end }])
  assert.notEqual(byteStart, start)
  assert.equal(text.slice(targets[0].start, targets[0].end), "结束 🎉")
  assert.equal(calls[0].file, "/fake/annotate-tui")
  assert.ok(calls[0].options.signal instanceof AbortSignal)
  assert.equal(calls[0].options.timeout, 15000)
  assert.equal(calls[0].options.maxBuffer, 8 * 1024 * 1024)
  assert.deepEqual(await readdir(tempRoot), [])
})

test("targets rejects malformed reviewer output and removes the temporary directory", async t => {
  const tempRoot = await root(t)
  const text = "😀 Flow"
  const replies = [
    async () => ({ stdout: "not json" }),
    async () => ({ stdout: JSON.stringify([{ index: 0, kind: "node", start: 1, end: 2 }]) }),
    async () => { throw new Error("reviewer exited: 1") },
  ]
  for (const reply of replies) {
    const handlers = createReviewHandlers({ binary: "/fake/annotate-tui", run: reply, tempRoot })
    rejected(await handlers.targets({ text }, call()))
    assert.deepEqual(await readdir(tempRoot), [])
  }
})

test("feedback writes the snapshot and byte notes, then exports the reviewer's feedback", async t => {
  const tempRoot = await root(t)
  const text = "# 地图 🗺️\n\nAlpha 段落。\n"
  const start = text.indexOf("段落")
  const end = start + "段落".length
  const inherited = { HERDR_PANE: process.env.HERDR_PANE, PLANNOTATOR_TUI_THEME: process.env.PLANNOTATOR_TUI_THEME }
  t.after(() => {
    for (const [key, value] of Object.entries(inherited)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  process.env.HERDR_PANE = "pane-1"
  process.env.PLANNOTATOR_TUI_THEME = "light"
  const calls = []
  const run = async (file, args, options) => {
    calls.push({ file, args, options })
    assert.equal(options.timeout, 15000)
    assert.equal(options.maxBuffer, 8 * 1024 * 1024)
    assert.ok(options.signal instanceof AbortSignal)
    if (args[0] === "--import") {
      const review = path.dirname(options.env.PLANNOTATOR_DATA_DIR)
      assert.equal(review, options.cwd)
      assert.equal(await readFile(args[1], "utf8"), text)
      assert.deepEqual(JSON.parse(await readFile(args[2], "utf8")), [
        { start: Buffer.byteLength(text.slice(0, start)), end: Buffer.byteLength(text.slice(0, end)), kind: "comment", body: "补充例子" },
        { target: 0, kind: "looks_good", body: "" },
      ])
      assert.equal((await stat(options.env.PLANNOTATOR_DATA_DIR)).mode & 0o777, 0o700)
      assert.equal(options.env.PLANNOTATOR_FEEDBACK_HISTORY, "0")
      assert.equal(options.env.HERDR_PANE, undefined)
      assert.equal(options.env.PLANNOTATOR_TUI_THEME, undefined)
      assert.equal(options.env.PATH, process.env.PATH)
      return { stdout: "" }
    }
    assert.deepEqual(args, ["--export", path.join(options.cwd, "source", "plan.md")])
    return { stdout: "# Annotations on plan.md\n\n## Annotation 1\n\n## Annotation 2\n" }
  }
  const handlers = createReviewHandlers({ binary: "/fake/annotate-tui", run, tempRoot })
  const result = await handlers.feedback({
    snapshot: "source/plan.md", text,
    notes: [
      { start, end, kind: "comment", body: "补充例子" },
      { target: 0, kind: "looks_good", body: "" },
    ],
  }, call())
  assert.equal(result.error, undefined)
  assert.equal(result.count, 2)
  assert.match(result.feedback, /^# Annotations on plan\.md/)
  assert.deepEqual(calls.map(entry => entry.args[0]), ["--import", "--export"])
  assert.deepEqual(await readdir(tempRoot), [])
})

test("feedback rejects unsafe snapshot names, empty exports and reviewer failures", async t => {
  const tempRoot = await root(t)
  const text = "Alpha paragraph.\n"
  let invocations = 0
  const handlers = createReviewHandlers({
    binary: "/fake/annotate-tui", tempRoot,
    run: async () => { invocations++; return { stdout: "No annotations.\n" } },
  })
  for (const snapshot of ["", "/tmp/escape.md", "../escape.md", "source/../../escape.md"]) {
    rejected(await handlers.feedback({ snapshot, text, notes: [] }, call()))
  }
  assert.equal(invocations, 0, "no reviewer runs for an invalid snapshot")
  assert.deepEqual(await readdir(tempRoot), [])
  rejected(await handlers.feedback({ snapshot: "last-reply.md", text, notes: [] }, call()))
  const failing = createReviewHandlers({
    binary: "/fake/annotate-tui", tempRoot,
    run: async (file, args) => {
      if (args[0] === "--import") throw new Error("reviewer exited: 1")
      return { stdout: "# Annotations on last-reply.md\n" }
    },
  })
  rejected(await failing.feedback({ snapshot: "last-reply.md", text, notes: [] }, call()))
  assert.deepEqual(await readdir(tempRoot), [])
})

test("the bundled reviewer lists Mermaid targets that convert back to their source", async t => {
  const tempRoot = await root(t)
  const text = "这是一段中文说明，用来错开字节与字符的位置。\n\n```mermaid\nflowchart LR\n  A[开始] --> B[结束]\n```\n"
  const handlers = createReviewHandlers({ binary, tempRoot })
  const { targets } = await handlers.targets({ text }, call())
  const node = targets.find(target => target.id === "A")
  assert.equal(text.slice(node.start, node.end), "A[开始]")
  const edge = targets.find(target => target.kind === "edge")
  assert.equal(text.slice(edge.start, edge.end), " --> B[结束]")
  assert.notEqual(Buffer.byteLength(text.slice(0, node.start)), node.start)
  assert.deepEqual(await readdir(tempRoot), [])
})

test("the bundled reviewer exports one range note plus one target note", async t => {
  const tempRoot = await root(t)
  const text = "这是一段中文说明，用来错开字节与字符的位置。\n\n```mermaid\nflowchart LR\n  A[开始] --> B[结束]\n```\n"
  const start = text.indexOf("开始")
  const handlers = createReviewHandlers({ binary, tempRoot })
  const result = await handlers.feedback({
    snapshot: "last-reply.md", text,
    notes: [
      { start, end: start + "开始".length, kind: "comment", body: "补充例子" },
      { target: 0, kind: "looks_good", body: "" },
    ],
  }, call())
  assert.equal(result.error, undefined)
  assert.equal(result.feedback.startsWith("# Annotations on last-reply.md"), true)
  assert.equal(result.count, 2)
  assert.deepEqual(await readdir(tempRoot), [])
})
