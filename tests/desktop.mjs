// The desktop plugin against a private OpenCode server: its own data, state, cache and
// config directories, a loopback port and a fixture session imported without a model.
// The native window runtime cannot run headless, so this drives everything below the
// drawing: the GUI descriptor and files, the SDK adapter the window uses, the review RPC,
// note ranges from source selections, and delivery. Prompts are sent with resume: false.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const { createClient } = require("../desktop/lib/client.js")
const review = require("../desktop/lib/review.js")
const shared = require("../desktop/lib/shared.js")

const project = fileURLToPath(new URL("../", import.meta.url))
const artifacts = path.join(project, ".local/desktop-test")
// The native app runs the CLI it bundles; prefer that one.
const cliRoot = path.join(os.homedir(), "Library/Application Support/rune-opencode.stable/cli")
const bundled = existsSync(cliRoot)
  ? readdirSync(cliRoot).sort().map(name => path.join(cliRoot, name, "opencode-cli")).filter(existsSync).at(-1)
  : undefined
const opencode = process.env.OPENCODE_BIN ?? bundled ?? "opencode"
const password = "desktop-test"
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const passed = []
const step = name => { passed.push(name); console.log(`ok ${passed.length} ${name}`) }

await mkdir(artifacts, { recursive: true })
// The server keys locations by real path; /var is a symlink on macOS.
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "oa-desktop-")))
const work = path.join(root, "work")
await mkdir(work)
await mkdir(path.join(root, "config"))
await writeFile(path.join(root, "config/opencode.json"), JSON.stringify({
  plugins: [{ package: project, options: { autoAnnotate: false } }],
  permissions: [{ action: "*", resource: "*", effect: "deny" }],
}))
await writeFile(path.join(work, "plan.md"), "# Plan doc\n\nShip the **login page** first.\n")
await writeFile(path.join(work, "config.json"), '{\n  "name": "demo"\n}\n')
await writeFile(path.join(work, "image.png"), "")
const replyText = await readFile(path.join(project, "tests/fixtures/gui-reply.md"), "utf8")

const port = await new Promise(resolve => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address()
    probe.close(() => resolve(port))
  })
})
const base = `http://127.0.0.1:${port}`
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("OPENCODE")))
Object.assign(env, {
  OPENCODE_CONFIG_DIR: path.join(root, "config"), XDG_CONFIG_HOME: path.join(root, "xdg-config"),
  XDG_DATA_HOME: path.join(root, "data"), XDG_STATE_HOME: path.join(root, "state"), XDG_CACHE_HOME: path.join(root, "cache"),
  OPENCODE_PASSWORD: password, OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_FREE_MODELS: "1",
})
const server = spawn(opencode, ["serve", "--port", String(port)], { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] })
let serverLog = ""
for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { serverLog += chunk })

const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`
// Server.RequestAsync's response shape, so the adapter runs as it does in the window.
// Every prompt is recorded with its production intent, then sent with resume: false.
const prompts = []
async function request(method, route, body) {
  if (method === "POST" && /\/prompt$/.test(route)) {
    prompts.push(body)
    body = { ...body, resume: false }
  }
  const response = await fetch(base + route, {
    method, headers: { authorization, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let json
  try { json = text ? JSON.parse(text) : undefined } catch {}
  return { ok: response.ok, status: response.status, json, text }
}
async function api(method, route, body) {
  const res = await request(method, route, body)
  if (!res.ok) throw new Error(`${method} ${route} → ${res.status} ${res.text.slice(0, 400)}`)
  return res.json
}
const rpc = async (method, input) => (await api("POST", `/api/rpc/annotate.review/${method}?location[directory]=${encodeURIComponent(work)}`, { input })).output

try {
  for (let attempt = 0; ; attempt++) {
    if (await api("GET", "/api/info").then(() => true, () => false)) break
    if (attempt > 150 || server.exitCode !== null) throw new Error(`OpenCode did not start:\n${serverLog.slice(-2000)}`)
    await sleep(200)
  }
  let plugin
  for (let attempt = 0; !plugin && attempt < 100; attempt++) {
    plugin = (await api("GET", "/api/plugin")).data.find(item => item.id === "opencode-annotate")
    if (!plugin) await sleep(200)
  }
  assert.deepEqual(plugin?.features, { server: true, tui: true, gui: true }, "the server lists the GUI part")
  assert.equal(plugin.state.status, "active")
  assert.doesNotMatch(serverLog, /gui-experimental/, "the server warned about the GUI export")
  step("the isolated server loads the package with its GUI part")

  const gui = (await api("GET", "/api/plugin/gui?id=opencode-annotate&include=files")).data
  assert.equal(gui.manifest, path.join(project, "desktop/plugin.toml"))
  const served = gui.files.map(file => file.path ?? file.name ?? file).sort()
  for (const file of ["plugin.toml", "init.js", "lib/review.js", "lib/shared.js", "lib/client.js", "locales/en.json", "locales/zh.json"]) {
    assert.ok(served.includes(file), `the GUI folder serves ${file} (got ${served.join(", ")})`)
  }
  assert.ok(!served.some(file => file.includes("node_modules")), "the GUI folder holds no node_modules")
  step("the GUI descriptor serves the plugin folder")

  const message = (id, text, created, finish = "stop") => ({
    id, type: "assistant", agent: "build", model: { providerID: "fixture", id: "fixture" }, finish,
    time: { created, completed: created + 1 }, content: [{ type: "text", text }],
  })
  const info = (await api("POST", "/api/session", { title: "Desktop review fixture", location: { directory: work } })).data
  await api("DELETE", `/api/session/${info.id}`)
  await api("POST", "/api/experimental/session/import", {
    info, location: { directory: work }, messages: [
      message("msg_gui_old", "An earlier reply about the rollout order.", 1000),
      message("msg_gui_progress", "Progress update: reading the plan.", 2000, "tool-calls"),
      message("msg_gui_latest", replyText, 3000),
    ],
  })
  const client = createClient(request)
  const signal = new AbortController().signal
  const latest = await shared.latestReply(client, info.id, signal)
  assert.equal(latest.id, "msg_gui_latest")
  assert.equal(latest.text, replyText)
  const recent = await shared.recentTexts(client, info.id, signal, 30)
  assert.deepEqual(recent.map(text => [text.id, text.progress]), [["msg_gui_latest", false], ["msg_gui_progress", true], ["msg_gui_old", false]])
  step("the adapter reads the latest reply and recent texts")

  const found = await shared.findFiles(client, work, "", signal)
  const { files } = await rpc("eligible", { directory: found.location?.directory ?? work, paths: found.data.map(entry => entry.path) })
  assert.deepEqual(files.map(file => file.path).sort(), ["config.json", "plan.md"])
  const document = await rpc("document", { directory: work, path: "plan.md" })
  assert.equal(document.text, "# Plan doc\n\nShip the **login page** first.\n")
  step("the file picker finds eligible documents and the RPC reads one")

  // Notes as the window makes them: a selection inside an expanded block's source.
  const blocks = review.blocks(replyText)
  const select = (needle, kind, body) => {
    const at = replyText.indexOf(needle)
    const block = blocks.find(block => at >= block.start && at < block.end)
    return { ...review.range(block, { start: at - block.start, end: at - block.start + needle.length }), kind, body }
  }
  const { targets } = await rpc("targets", { text: replyText })
  const target = (block, kind, match) => targets.findIndex(item => item.block === block && item.kind === kind && match(item))
  const notes = [
    select("**bold** paragraph with `code`", "looks_good", ""),
    select("中文段落", "comment", "这里再具体一点\nsecond line"),
    select("nested bullet two", "comment", "done — after the bullets"),
    select("Quoted line one", "comment", "what?"),
    select("return `hello ${name}`", "delete", ""),
    { target: target(1, "edge", item => item.from === "A"), kind: "comment", body: "what?" },
    { target: target(1, "node", item => item.id === "B"), kind: "looks_good", body: "" },
    { target: target(1, "subgraph", item => item.id === "backend"), kind: "delete", body: "" },
    { target: target(2, "edge", item => item.from === "Bob"), kind: "comment", body: "Say more" },
  ]
  assert.ok(notes.every(note => note.target === undefined || note.target >= 0), "every diagram target resolves")
  const source = review.createReview({ id: latest.id, text: replyText }, { id: "r1", now: 1 })
  const { feedback, count } = await rpc("feedback", { snapshot: source.snapshot, text: replyText, notes: review.exported(notes) })
  assert.equal(count, 9)
  const text = `${shared.feedbackSubject({ ...source.source, text: replyText })}\n\n${feedback}`
  await writeFile(path.join(artifacts, "feedback.md"), text)
  const expected = await readFile(path.join(project, "tests/fixtures/gui-feedback.md"), "utf8")
  assert.equal(text, expected, "feedback differs from tests/fixtures/gui-feedback.md (compare .local/desktop-test/feedback.md)")
  step("source selections and diagram targets compose the reviewer's feedback")

  const skills = await shared.whatSkills(client, undefined, feedback, info.id, signal)
  assert.deepEqual(skills, [])
  await client.session.prompt(shared.feedbackInput({ sessionID: info.id, id: "msg_desktop_send", text }))
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].delivery, "steer")
  assert.equal(prompts[0].resume, true, "production intent resumes the session")
  let inbox = []
  for (let attempt = 0; attempt < 50 && !inbox.length; attempt++) {
    inbox = (await api("GET", `/api/session/${info.id}/inbox`)).data
    if (!inbox.length) await sleep(100)
  }
  assert.equal(inbox.length, 1)
  assert.equal(JSON.stringify(inbox[0]).includes("Annotation 9"), true)
  step("sending delivers one steer prompt to the session inbox")

  console.log(`\n${passed.length} passed`)
} finally {
  server.kill()
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
