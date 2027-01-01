// The desktop review panel against a private OpenCode server: its own data, state, cache
// and config directories, a loopback port, a fixture session imported without a model, and
// headless Chrome. OpenCode loads third-party GUI bundles only through the desktop app's
// main process, so the web client (same window runtime) gets a stand-in for that bridge.
// Every prompt is recorded with its production intent, then sent with resume: false.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import puppeteer from "puppeteer-core"

const project = fileURLToPath(new URL("../", import.meta.url))
const artifacts = path.join(project, ".local/gui-test")
const installed = path.join(os.homedir(), ".opencode/bin/opencode")
const opencode = process.env.OPENCODE_BIN ?? (existsSync(installed) ? installed : "opencode")
const bridgeMarker = "platform:{platform:`web`,"
const password = "gui-test"
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const passed = []
const step = name => { passed.push(name); console.log(`ok ${passed.length} ${name}`) }

await mkdir(artifacts, { recursive: true })
const root = await mkdtemp(path.join(os.tmpdir(), "oa-gui-"))
const work = path.join(root, "work")
await mkdir(work)
await mkdir(path.join(root, "config"))
// A prompt that slipped past the guard below could still reach a local model; it gets no tools.
await writeFile(path.join(root, "config/opencode.json"), JSON.stringify({
  plugins: [{ package: project, options: { autoAnnotate: false } }],
  permissions: [{ action: "*", resource: "*", effect: "deny" }],
}))
await writeFile(path.join(work, "plan.md"), "# Plan doc\n\nShip the **login page** first.\n\n- step `one`\n- step two\n")
await writeFile(path.join(work, "config.json"), '{\n  "name": "demo",\n  "port": 8080\n}\n')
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
  OPENCODE_PASSWORD: password, OPENCODE_DISABLE_AUTOUPDATE: "1",
  // No credentials and no free models: a stray prompt has nothing to run on.
  OPENCODE_DISABLE_FREE_MODELS: "1",
})
const server = spawn(opencode, ["serve", "--port", String(port)], { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] })
let serverLog = ""
for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { serverLog += chunk })

const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`
async function api(method, route, data) {
  const response = await fetch(base + route, {
    method, headers: { authorization, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${route} → ${response.status} ${text.slice(0, 400)}`)
  return text ? JSON.parse(text) : undefined
}

let browser
try {
  for (let attempt = 0; ; attempt++) {
    if (await api("GET", "/api/info").then(() => true, () => false)) break
    if (attempt > 150 || server.exitCode !== null) throw new Error(`OpenCode did not start:\n${serverLog.slice(-2000)}`)
    await sleep(200)
  }
  // Plugins load with the first request for the location.
  let plugin
  for (let attempt = 0; !plugin && attempt < 100; attempt++) {
    plugin = (await api("GET", "/api/plugin")).data.find(item => item.id === "opencode-annotate")
    if (!plugin) await sleep(200)
  }
  assert.deepEqual(plugin?.features, { server: true, tui: true, gui: true }, "the server lists the GUI part")
  assert.equal(plugin.state.status, "active")
  step("the isolated server loads the package with its GUI part")

  const message = (id, text, created, finish = "stop") => ({
    id, type: "assistant", agent: "build", model: { providerID: "fixture", id: "fixture" }, finish,
    time: { created, completed: created + 1 }, content: [{ type: "text", text }],
  })
  const info = (await api("POST", "/api/session", { title: "GUI review fixture", location: { directory: work } })).data
  await api("DELETE", `/api/session/${info.id}`)
  const messages = [
    message("msg_gui_old", "An earlier reply about the rollout order.", 1000),
    message("msg_gui_progress", "Progress update: reading the plan.", 2000, "tool-calls"),
    message("msg_gui_latest", replyText, 3000),
  ]
  await api("POST", "/api/experimental/session/import", { info, location: { directory: work }, messages })
  const other = (await api("POST", "/api/session", { title: "Other session fixture", location: { directory: work } })).data
  await api("DELETE", `/api/session/${other.id}`)
  await api("POST", "/api/experimental/session/import", { info: other, location: { directory: work }, messages: [message("msg_gui_other", "A reply in another session.", 500)] })
  const sessionMessages = async () => (await api("GET", `/api/session/${info.id}/message`)).data.filter(item => item.type === "assistant" || item.type === "user").length
  const inbox = async () => (await api("GET", `/api/session/${info.id}/inbox`)).data

  browser = await puppeteer.launch({
    executablePath: process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome",
    pipe: true, headless: true, userDataDir: path.join(root, "chrome"), defaultViewport: { width: 1500, height: 950 },
  })
  await browser.defaultBrowserContext().overridePermissions(base, ["clipboard-read", "clipboard-write"])
  const [page] = await browser.pages()
  await page.setBypassCSP(true)
  const cdp = await page.createCDPSession()
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true })
  await cdp.send("Network.enable")
  await cdp.send("Network.setBypassServiceWorker", { bypass: true })
  await page.setCacheEnabled(false)
  const problems = []
  page.on("console", entry => { if (/\[plugin\]/.test(entry.text())) problems.push(entry.text()) })
  page.on("pageerror", error => problems.push(String(error)))
  await page.evaluateOnNewDocument(() => {
    const listeners = new Set()
    window.__annotateBridge = {
      packaged: false,
      call: async () => { throw Object.assign(new Error("no main process"), { code: "unavailable" }) },
      subscribe: async () => ({ available: false }),
      on(listener) { listeners.add(listener); return () => listeners.delete(listener) },
      embed: async () => {}, capture: async () => undefined, runMenubarItem: async () => {}, configure: async () => {},
      async pluginGuis() {
        const plugins = []
        for (const plugin of (await (await fetch("/api/plugin")).json()).data) {
          if (plugin.source.type === "builtin" || plugin.state.status !== "active" || !plugin.features.gui) continue
          const gui = (await (await fetch(`/api/plugin/gui?id=${encodeURIComponent(plugin.id)}`)).json()).data
          plugins.push({ id: plugin.id, revision: gui.revision, code: gui.code, options: gui.options ?? {} })
        }
        window.__annotateGuis = plugins.map(plugin => plugin.id)
        return { plugins, reserved: [] }
      },
      manager: { initial: Promise.resolve([]), list: async () => [], enable: async () => {}, disable: async () => {}, reload: async () => {} },
    }
  })
  const prompts = []
  let bridged = false
  // A test can hold one RPC method in flight, to change the route while it is pending.
  const hold = { method: undefined, held: undefined, arrived: undefined }
  await cdp.send("Fetch.enable", { patterns: [
    { urlPattern: "*/_assets/index-*.js", requestStage: "Response" },
    { urlPattern: "*/api/session/*/prompt*", requestStage: "Request" },
    { urlPattern: "*/api/rpc/annotate.review/*", requestStage: "Request" },
  ] })
  cdp.on("Fetch.requestPaused", async event => {
    if (event.request.url.includes("/api/rpc/")) {
      if (!hold.method || !event.request.url.endsWith(`/${hold.method}`)) return cdp.send("Fetch.continueRequest", { requestId: event.requestId })
      hold.method = undefined
      hold.held = event.requestId
      return hold.arrived()
    }
    if (event.responseStatusCode === undefined) {
      const body = JSON.parse(event.request.postData ?? "{}")
      prompts.push({ ...body, url: new URL(event.request.url).pathname })
      return cdp.send("Fetch.continueRequest", { requestId: event.requestId, postData: Buffer.from(JSON.stringify({ ...body, resume: false })).toString("base64") })
    }
    const { body, base64Encoded } = await cdp.send("Fetch.getResponseBody", { requestId: event.requestId })
    const text = base64Encoded ? Buffer.from(body, "base64").toString("utf8") : body
    bridged ||= text.includes(bridgeMarker)
    await cdp.send("Fetch.fulfillRequest", {
      requestId: event.requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "text/javascript" }],
      body: Buffer.from(text.replace(bridgeMarker, "platform:{plugins:window.__annotateBridge,platform:`web`,")).toString("base64"),
    })
  })
  const { code } = await api("POST", "/api/pair", {})
  await page.goto(`${base}/auth/connect/${code}`, { waitUntil: "networkidle2", timeout: 60000 })
  assert.ok(bridged, "The OpenCode web client changed where it builds its platform; update the bridge stand-in in tests/gui.mjs.")
  const route = id => `${base}/server/${Buffer.from(base).toString("base64").replace(/=+$/, "")}/session/${id}`
  // Visit both sessions so each has a shell tab to switch to without a reload.
  await page.goto(route(other.id), { waitUntil: "networkidle2", timeout: 60000 })
  await page.waitForSelector("[data-component=composer-editor]")
  await page.goto(route(info.id), { waitUntil: "networkidle2", timeout: 60000 })
  const until = (predicate, arg, timeout = 15000) => page.waitForFunction(predicate, { polling: 50, timeout }, arg).then(handle => handle.dispose())
  await until(() => window.__annotateGuis?.includes("opencode-annotate"))
  await page.waitForSelector("[data-component=composer-editor]")
  step("the window runtime evaluates the bundle")

  const composer = () => page.$eval("[data-component=composer-editor]", element => element.textContent ?? "")
  async function slash(text) {
    await page.click("[data-component=composer-editor]")
    assert.equal((await composer()).trim(), "", "the prompt must hold only the command")
    await page.keyboard.type(text, { delay: 10 })
    await sleep(350)
    await page.keyboard.press("Enter")
    await sleep(350)
    // A command that takes arguments is first completed in the prompt; the second Enter runs it.
    if ((await composer()).trim() === text.trim()) await page.keyboard.press("Enter")
    await until(() => !(document.querySelector("[data-component=composer-editor]")?.textContent ?? "").trim())
  }
  const tabs = () => page.$$eval("[data-slot=tabs-trigger-wrapper] [role=tab]", items => items.map(item => item.textContent.trim()))
  // Commands open a floating dialog; the panel steps dock it into a side-panel tab first.
  const dock = async () => {
    if (!await page.$("[role=dialog] [data-annotate-review]")) return
    await page.click("[role=dialog] .oa-dock button")
    await until(() => !document.querySelector("[role=dialog] [data-annotate-review]"))
  }
  const openTab = async name => {
    await until(name => document.querySelector("[role=dialog] [data-annotate-review]") || [...document.querySelectorAll("[data-slot=tabs-trigger-wrapper] [role=tab]")].some(tab => tab.textContent.trim() === name && tab.getAttribute("aria-selected") === "true"), name)
    await dock()
    await opened(name)
  }
  const opened = name => until(name => [...document.querySelectorAll("[data-slot=tabs-trigger-wrapper] [role=tab]")].some(tab => tab.textContent.trim() === name && tab.getAttribute("aria-selected") === "true"), name)
  const closeTab = name => page.evaluate(name => [...document.querySelectorAll("[data-slot=tabs-trigger-wrapper]")].find(tab => tab.textContent.trim() === name).querySelector("[data-slot=tabs-close-button]").click(), name)
  const source = () => page.$eval(".oa-source", element => element.textContent.trim())
  const notes = () => page.$$eval(".oa-note", items => items.map(item => [
    item.querySelector(".oa-note-mark").textContent, item.querySelector(".oa-note-quote").textContent,
    item.querySelector(".oa-note-body")?.textContent ?? "", item.hasAttribute("data-sent") ? "sent" : "pending",
  ].join(" | ")))
  const toast = text => until(text => document.body.innerText.includes(text), text)
  // The side region animates open and diagrams draw late; coordinates are only good once they rest.
  const settled = () => until(() => {
    const box = JSON.stringify((document.querySelector("[role=dialog] .oa-doc") ?? document.querySelector(".oa-doc"))?.getBoundingClientRect())
    const same = box === window.__box && performance.now() - window.__boxAt > 250
    if (box !== window.__box) { window.__box = box; window.__boxAt = performance.now() }
    return same
  })
  // Drag across the rendered text, as a reader does.
  async function select(text) {
    await settled()
    const box = await page.evaluate(text => {
      const root = document.querySelector("[role=dialog] .oa-doc") ?? document.querySelector(".oa-doc")
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const nodes = []
      let full = ""
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement.closest(".oa-doc svg, .oa-doc button, .oa-doc [data-slot]")) continue
        nodes.push([node, full.length])
        full += node.data
      }
      const at = full.indexOf(text)
      if (at < 0) return
      const locate = offset => { for (let index = nodes.length - 1; index >= 0; index--) if (nodes[index][1] <= offset) return [nodes[index][0], offset - nodes[index][1]] }
      const range = document.createRange()
      range.setStart(...locate(at))
      const [node, offset] = locate(at + text.length - 1)
      range.setEnd(node, offset + 1)
      range.startContainer.parentElement.scrollIntoView({ block: "center" })
      const rects = [...range.getClientRects()].filter(rect => rect.width > 0)
      return { x1: rects[0].left + 0.5, y1: rects[0].top + rects[0].height / 2, x2: rects.at(-1).right - 0.5, y2: rects.at(-1).top + rects.at(-1).height / 2 }
    }, text)
    assert.ok(box, `rendered text not found: ${text}`)
    await page.mouse.move(box.x1, box.y1)
    await page.mouse.down()
    await page.mouse.move((box.x1 + box.x2) / 2, box.y2, { steps: 4 })
    await page.mouse.move(box.x2, box.y2, { steps: 4 })
    await page.mouse.up()
    await page.waitForSelector("[data-annotate-toolbar]")
  }
  const preset = async id => {
    await page.click(`[data-annotate-toolbar] [data-preset="${id}"]`)
    if (id !== "copy" && id !== "comment") await until(() => !document.querySelector("[data-annotate-toolbar]"))
  }
  const key = async name => {
    await page.keyboard.press(name)
    await until(() => !document.querySelector("[data-annotate-toolbar] [data-preset]"))
  }
  async function drawn(selector) {
    await settled()
    await page.$eval(`.oa-doc ${selector}`, element => element.scrollIntoView({ block: "center" }))
    await sleep(150)
    const point = await page.$eval(`.oa-doc ${selector}`, element => { const box = element.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2] })
    await page.mouse.click(...point)
    await page.waitForSelector("[data-annotate-toolbar]")
  }
  const shot = name => page.screenshot({ path: path.join(artifacts, `${name}.png`) })

  const shellTab = async title => {
    const point = await page.evaluate(title => {
      const tab = [...document.querySelectorAll("*")].find(item => item.children.length === 0 && item.textContent.trim() === title && item.getBoundingClientRect().top < 45)
      const box = tab.getBoundingClientRect()
      return [box.x + box.width / 2, box.y + box.height / 2]
    }, title)
    await page.mouse.click(...point)
  }
  const selectInTimeline = async text => {
    const paragraph = await page.evaluate(text => {
      const paragraph = [...document.querySelectorAll("p")].find(item => !item.closest("[data-annotate-review]") && item.textContent.includes(text))
      paragraph.scrollIntoView({ block: "center" })
      const box = paragraph.getBoundingClientRect()
      return { x: box.x, y: box.y + box.height / 2 }
    }, text)
    await page.mouse.move(paragraph.x + 2, paragraph.y)
    await page.mouse.down()
    await page.mouse.move(paragraph.x + 90, paragraph.y, { steps: 6 })
    await page.mouse.up()
  }

  await selectInTimeline("Final paragraph")
  await slash("/annotate-selection")
  await openTab("Release plan")
  assert.equal(await source(), "Reply")
  assert.match(await page.$eval(".oa-doc", doc => doc.innerText), /Release plan[\s\S]*Final paragraph\./, "the whole message opens, not the selected words")
  step("/annotate-selection opens the message holding the timeline selection")

  await slash("/annotate")
  await openTab("Release plan")
  assert.deepEqual(await tabs(), ["Release plan"], "the same reply reuses its review")
  assert.equal(await source(), "Reply")
  await page.waitForSelector(".oa-doc svg.pele-sequence")
  assert.equal(await sessionMessages(), 3, "a command starts no turn")
  step("/annotate opens the latest reply, and its dialog docks it as a side-panel tab")

  await select("bold paragraph with code")
  assert.equal(await page.$eval("[data-annotate-toolbar]", bar => bar.textContent), "👍💬✅👌❓✗⧉")
  await shot("presets")
  await preset("copy")
  await toast("Copied 30 characters")
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "**bold** paragraph with `code`")
  await preset("good")
  await select("nested bullet two")
  await preset("done")
  await select("Third step")
  await key("g")
  await select("Quoted line one")
  await key("w")
  await select("return `hello ${name}`")
  await key("d")
  await select("中文段落")
  await preset("comment")
  await page.waitForSelector("[data-annotate-toolbar] textarea")
  await page.keyboard.type("这里再具体一点")
  await page.keyboard.down("Shift")
  await page.keyboard.press("Enter")
  await page.keyboard.up("Shift")
  await page.keyboard.type("second line")
  await page.keyboard.press("Enter")
  await until(() => document.querySelectorAll(".oa-note").length === 6)
  assert.deepEqual(await notes(), [
    "1👍 | **bold** paragraph with `code` |  | pending",
    "2💬 | 中文段落 | 这里再具体一点\nsecond line | pending",
    "3✅ | nested bullet two | done | pending",
    "4👌 | Third step | get | pending",
    "5❓ | Quoted line one | what? | pending",
    "6✗ | return `hello ${name}` |  | pending",
  ])
  step("every preset saves its note, by button and by key")

  await drawn(".pele-flowchart .pele-node[data-id=B]")
  await key("a")
  await drawn(".pele-flowchart .pele-edge-label[data-id=L_A_B_0]")
  await key("w")
  await drawn(".pele-flowchart .pele-cluster[data-id=backend] text")
  await key("d")
  await drawn(".pele-sequence .pele-edge-label[data-id=i1]")
  await page.keyboard.press("c")
  await page.waitForSelector("[data-annotate-toolbar] textarea")
  await page.keyboard.type("Say more")
  await page.keyboard.press("Enter")
  await until(() => document.querySelectorAll(".oa-note").length === 10)
  assert.deepEqual((await notes()).slice(6), [
    "7❓ | edge A → B (“Read”) | what? | pending",
    "8👍 | node B (“Store”) |  | pending",
    "9✗ | subgraph backend (“Backend”) |  | pending",
    "10💬 | edge Bob → Alice (“Hi”) | Say more | pending",
  ])
  assert.equal(await page.$$eval(".oa-doc svg.pele [data-oa-note]", marked => marked.length), 6)
  await shot("notes")
  step("drawn Mermaid nodes, edges, subgraphs and messages take presets")

  await page.hover(".oa-note:nth-of-type(4)")
  await page.click(".oa-note:nth-of-type(4) [aria-label=Edit]")
  await page.waitForSelector(".oa-note textarea")
  await page.keyboard.type(" — after the bullets")
  await page.keyboard.press("Enter")
  await until(() => /done — after the bullets/.test(document.querySelector(".oa-rail").textContent))
  await page.hover(".oa-note:nth-of-type(5)")
  await page.click(".oa-note:nth-of-type(5) [aria-label=Remove]")
  await until(() => document.querySelectorAll(".oa-note").length === 9)
  step("a saved note can be edited and removed")

  const expected = await readFile(path.join(project, "tests/fixtures/gui-feedback.md"), "utf8").catch(() => undefined)
  assert.deepEqual(await inbox(), [])
  await page.click(".oa-actions button")
  await toast("Sent 9 annotations.")
  assert.equal(prompts.length, 1)
  const { text: sentText, ...intent } = prompts[0]
  assert.match(intent.id, /^msg_[0-9a-f]{32}$/)
  assert.deepEqual({ ...intent, id: "" }, { url: `/api/session/${info.id}/prompt`, id: "", delivery: "steer", resume: true })
  const delivered = await inbox()
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].payload.text, sentText)
  await writeFile(path.join(artifacts, "feedback.md"), sentText)
  assert.equal(sentText, expected, "feedback differs from tests/fixtures/gui-feedback.md (compare .local/gui-test/feedback.md)")
  assert.ok((await notes()).every(note => note.endsWith("| sent")))
  assert.equal(await page.$eval(".oa-actions button", button => button.disabled), true)
  assert.equal(await sessionMessages(), 3, "no model turn ran")
  await shot("sent")
  step("Send delivers the reviewer's feedback text to the review's session and marks the notes sent")

  await slash("/annotate plan.md")
  await openTab("plan.md")
  assert.equal(await source(), "plan.md")
  await select("login page")
  await preset("delete")
  await page.reload({ waitUntil: "networkidle2" })
  await openTab("plan.md")
  await until(() => document.querySelectorAll(".oa-note").length === 1)
  await closeTab("plan.md")
  await until(() => ![...document.querySelectorAll("[role=tab]")].some(tab => tab.textContent.trim() === "plan.md"))
  await closeTab("Release plan")
  await until(() => !document.querySelector("[data-annotate-review]"))
  await slash("/annotate plan.md")
  await openTab("plan.md")
  await until(() => document.querySelectorAll(".oa-note").length === 1)
  assert.deepEqual(await notes(), ["1✗ | **login page** |  | pending"])
  await page.click(".oa-actions [aria-label=More]")
  await page.locator("[role=menuitem] ::-p-text(Copy feedback)").click()
  await toast("Feedback copied")
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  assert.ok(copied.startsWith(`Here are my annotations on the document ${JSON.stringify(path.join(work, "plan.md"))}. Please apply the feedback to that file.\nThe annotations are based on a snapshot taken when the document was opened (SHA-256: `), copied)
  assert.ok(copied.endsWith("# Annotations on plan.md\n\n## Annotation 1 (line 3)\nRemove this:\n```\n**login page**\n```\n> I don't want this."), copied)
  step("a document review survives a reload and a closed tab, and copies its feedback")

  // Hold the feedback request, route to another session, then let the send finish.
  const arrived = new Promise(resolve => { hold.arrived = resolve })
  hold.method = "feedback"
  await page.click(".oa-actions button")
  await arrived
  await shellTab("Other session fixture")
  await until(id => location.pathname.endsWith(`/session/${id}`), other.id)
  await cdp.send("Fetch.continueRequest", { requestId: hold.held })
  await toast("Sent 1 annotation.")
  assert.equal(prompts.length, 2)
  assert.equal(prompts[1].url, `/api/session/${info.id}/prompt`, "the review's session receives the notes, not the routed one")
  assert.deepEqual((await api("GET", `/api/session/${other.id}/inbox`)).data, [])
  assert.equal((await inbox()).length, 2)
  await shellTab("GUI review fixture")
  await until(id => location.pathname.endsWith(`/session/${id}`), info.id)
  await openTab("plan.md")
  assert.deepEqual(await notes(), ["1✗ | **login page** |  | sent"])
  step("a send in flight still reaches the session the review was opened from after the route changes")

  await select("step two")
  await key("c")
  await page.waitForSelector("[data-annotate-toolbar] textarea")
  await page.keyboard.type("Split this step")
  await page.keyboard.down("Control")
  await page.keyboard.press("s")
  await page.keyboard.up("Control")
  await until(() => document.querySelectorAll(".oa-note[data-sent]").length === 2)
  assert.equal(prompts.length, 3)
  assert.ok(prompts[2].text.endsWith("# Annotations on plan.md\n\n## Annotation 1 (line 6)\nComment on: \"step two\"\n> Split this step"), prompts[2].text)
  step("the comment box saves and sends with Ctrl+S")

  // The side panel's + menu offers the review after the host's own launchers.
  const plus = await page.evaluateHandle(() => [...document.querySelectorAll("button")].find(button => /new tab|add tab|open tab/i.test(button.getAttribute("aria-label") ?? "")))
  await plus.asElement().click()
  await page.waitForSelector("[role=menuitem]")
  const launchers = await page.$$eval("[role=menuitem]", items => items.map(item => item.textContent.trim().replace(/[⌃⌥⌘⇧].*$/, "")))
  assert.deepEqual(launchers.filter(item => /Annotate|Review/.test(item)), ["Review", "Annotate reply or document"])
  await page.keyboard.press("Escape")
  await until(() => !document.querySelector("[role=menuitem]"))
  step("the side panel's + menu lists the review")

  await slash("/annotate-file")
  await page.waitForSelector("[role=dialog]")
  await until(() => /plan\.md/.test(document.querySelector("[role=dialog]").innerText) && /config\.json/.test(document.querySelector("[role=dialog]").innerText))
  await page.keyboard.type("config")
  await sleep(300)
  await page.keyboard.press("Enter")
  await openTab("config.json")
  assert.equal(await page.$eval(".oa-doc code", code => code.textContent.trim()), '{\n  "name": "demo",\n  "port": 8080\n}')
  await select('"port": 8080')
  await preset("what")
  assert.deepEqual(await notes(), ['1❓ | "port": 8080 | what? | pending'])
  step("/annotate-file picks an eligible file and reviews its source")

  await slash("/annotate-pick")
  await page.waitForSelector("[role=dialog]")
  const offered = await page.$eval("[role=dialog]", dialog => dialog.innerText)
  assert.match(offered, /Release plan[\s\S]*Progress update: reading the plan\.[\s\S]*An earlier reply about the rollout order\./)
  await page.keyboard.type("earlier")
  await sleep(300)
  await page.keyboard.press("Enter")
  await openTab("An earlier reply about the …")
  step("/annotate-pick opens an earlier reply")

  // The timeline keeps only nearby messages mounted; the sent feedback is the text on screen,
  // and no assistant message holds it.
  await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement.closest("[data-annotate-review]") || !node.data.includes("Split this step")) continue
      return getSelection().setBaseAndExtent(node, node.data.indexOf("Split this step"), node, node.data.indexOf("Split this step") + 15)
    }
  })
  await sleep(100)
  await slash("/annotate-selection")
  await openTab("Split this step")
  assert.equal(await source(), "Selected text")
  assert.equal(await page.$eval(".oa-doc", doc => doc.innerText.trim()), "Split this step")
  step("/annotate-selection reviews selected text that no reply holds")

  await slash("/annotate https://example.com")
  await toast("Webpage review runs in the browser companion.")
  await slash("/annotate 3")
  await toast("Numbered replies are retired.")
  assert.equal(prompts.length, 3, "only the three reviews were sent")
  assert.equal(await sessionMessages(), 3, "no model turn ran")
  assert.deepEqual(problems, [])
  step("webpage and numbered targets are declined with a notice")

  const tabsBefore = await tabs()
  await slash("/annotate")
  await page.waitForSelector("[role=dialog] [data-annotate-review] .oa-doc svg.pele-sequence")
  assert.deepEqual(await tabs(), tabsBefore, "the dialog opens no tab")
  await shot("dialog")
  await page.keyboard.press("q")
  await until(() => !document.querySelector("[role=dialog]"))
  assert.equal(prompts.length, 3, "q without pending notes only closes")
  await slash("/annotate")
  await page.waitForSelector("[role=dialog] [data-annotate-review]")
  await select("Third step")
  await key("a")
  await page.keyboard.press("q")
  await toast("Sent 1 annotation.")
  await until(() => !document.querySelector("[role=dialog]"))
  assert.equal(prompts.length, 4)
  assert.equal(prompts[3].url, `/api/session/${info.id}/prompt`)
  assert.match(prompts[3].text, /Third step/)
  assert.equal(await sessionMessages(), 3, "no model turn ran")
  assert.deepEqual(problems, [])
  step("the floating dialog sends its pending notes and closes on q")

  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }])
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, "language", { get: () => "zh-CN" })
    Object.defineProperty(navigator, "languages", { get: () => ["zh-CN", "zh"] })
  })
  await page.setViewport({ width: 1040, height: 900 })
  await page.reload({ waitUntil: "networkidle2" })
  await slash("/annotate plan.md")
  await openTab("plan.md")
  await until(() => document.querySelectorAll(".oa-note").length === 2)
  await select("step one")
  assert.equal(await page.$eval(".oa-rail-title", title => title.firstElementChild.textContent), "批注")
  assert.equal(await page.$eval(".oa-actions button", button => button.textContent.trim()), "发送")
  assert.match((await notes())[1], /已发送|sent/)
  const [docBox, railBox] = await page.evaluate(() => [".oa-scroller", ".oa-rail"].map(selector => document.querySelector(selector).getBoundingClientRect().toJSON()))
  assert.ok(railBox.top >= docBox.bottom - 1 && railBox.width > 300, "a narrow panel stacks the notes under the document")
  await shot("light-zh-narrow")
  assert.deepEqual(problems, [])
  step("the panel follows the light theme, the Chinese locale and a narrow side region")

  console.log(`GUI review panel: ${passed.length} steps passed; screenshots in ${path.relative(project, artifacts)}`)
} catch (error) {
  if (browser) await (await browser.pages())[0]?.screenshot({ path: path.join(artifacts, "failure.png") }).catch(() => {})
  if (browser) console.error(await (await browser.pages())[0]?.evaluate(() => document.body.innerText.slice(-400)).catch(() => {}))
  console.error(serverLog.split("\n").filter(line => /level=(ERROR|WARN)/.test(line)).slice(-8).join("\n"))
  throw error
} finally {
  await browser?.close().catch(() => {})
  server.kill()
  await rm(root, { recursive: true, force: true })
}
