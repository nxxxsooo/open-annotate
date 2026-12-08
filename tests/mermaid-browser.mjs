import assert from "node:assert/strict"
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createReceiver } from "../bridge/receiver.mjs"
import { installBridge } from "../scripts/install-bridge.mjs"
import { createMermaidPreview } from "../scripts/mermaid-preview.mjs"
import { control, label, launchChrome, named, nextPage, waitText } from "../scripts/testing/chrome.mjs"

const artifacts = fileURLToPath(new URL("../.local/browser-test/", import.meta.url))
const temp = await mkdtemp(path.join(homedir(), ".cache/oa-mermaid-"))
const node = (block, line, id, label) => ({ kind: "node", block, line, id, label })
const edge = (block, line, from, to, label) => ({ kind: "edge", block, line, from, to, label })
const subgraph = (block, line, id, label) => ({ kind: "subgraph", block, line, id, label })
const diagrams = [
  { block: 1, line: 4, source: "flowchart LR\n  API[Public API] -->|Read inventory| DB[(Store)]",
    targets: [node(1, 5, "API", "Public API"), edge(1, 5, "API", "DB", "Read inventory"), node(1, 5, "DB", "Store")] },
  { block: 2, line: 9, source: "sequenceDiagram\n  participant API as Public API\n  participant DB as Inventory Store\n  API->>DB: Look up part\n  DB-->>API: Return stock",
    targets: [node(2, 10, "API", "Public API"), node(2, 11, "DB", "Inventory Store"),
      edge(2, 12, "API", "DB", "Look up part"), edge(2, 13, "DB", "API", "Return stock")] },
  { block: 3, line: 17, source: "pie\n  \"Remaining\" : 40", targets: [] },
  { block: 4, line: 22,
    source: 'flowchart LR\nsubgraph backend ["Backend"]\n  subgraph Shared tools\n    A[API] & B -->|Read| C & D\n  end\nend',
    targets: [subgraph(4, 23, "backend", "Backend"), subgraph(4, 24, "Shared tools", "Shared tools"),
      { ...node(4, 25, "A", "API"), context: ["Subgraph: backend / Shared tools", "Outgoing: C (“Read”), D (“Read”)"] },
      ...["B", "C", "D"].map(id => node(4, 25, id, id)),
      ...["A", "B"].flatMap(from => ["C", "D"].map(to => ({
        ...edge(4, 25, from, to, "Read"), context: ["Subgraph: backend / Shared tools"],
      })))],
  },
]
let browser, receiver
try {
  await mkdir(artifacts, { recursive: true })
  const root = path.join(temp, "targets")
  const profile = path.join(temp, "chrome")
  const installation = await installBridge({ profileDirectory: profile, installRoot: path.join(temp, "host"), targetsDirectory: root })
  const extension = path.join(temp, "extension")
  await cp(installation.extensionDirectory, extension, { recursive: true })
  const driver = await launchChrome({ profile, extension, viewport: { width: 1000, height: 920 } })
  const { cdp, worker } = driver
  browser = driver.browser
  const settings = await browser.newPage()
  await settings.goto("chrome://extensions")
  await settings.evaluate(extensionId => new Promise((resolve, reject) => {
    chrome.developerPrivate.updateExtensionConfiguration({ extensionId, fileAccess: true }, () => {
      const error = chrome.runtime.lastError
      if (error) reject(new Error(error.message)); else resolve()
    })
  }), installation.extensionID)
  await settings.close()

  const delivered = []
  receiver = await createReceiver({ root, sessionID: "ses_mermaid_test", title: "Mermaid review fixture", directory: "/isolated-test",
    resume: false, client: { session: { get: async () => ({}), prompt: async input => { delivered.push(input); return { id: input.id } } } } })
  const page = await browser.newPage()
  const requests = []
  const errors = []
  page.on("request", request => requests.push(request.url()))
  page.on("pageerror", error => errors.push(error.message))
  const url = await createMermaidPreview({ title: "Inventory reply", diagrams }, temp)
  await page.goto(url.href)
  await page.bringToFront()
  await page.waitForSelector("[data-preview-ready=true]")
  assert.equal(await control(page, ".drawing svg").count(), 3)
  assert.equal(await control(page, "section:nth-of-type(3) details[open]").count(), 1, "unsupported diagram shows its source")
  assert.equal(requests.every(url => url.startsWith("file:")), true)
  assert.deepEqual(errors, [])
  const graphic = (block, target) => `section:nth-of-type(${block}) svg [data-mermaid-target${target}]`
  assert.equal(await control(page, graphic(1, '="1-0"')).count(), 1, "flowchart node is targetable")
  assert.equal(await control(page, graphic(1, '="1-1-line"')).count(), 1, "flowchart edge is targetable")
  assert.equal(await control(page, graphic(2, '^="2-0-actor"')).count(), 1, "sequence actor is targetable")
  assert.equal(await control(page, graphic(2, '="2-2-label"')).count(), 1, "sequence message is targetable")
  assert.equal(await control(page, graphic(4, '="4-0"')).count(), 1, "named subgraph is targetable")
  assert.equal(await control(page, graphic(4, '="4-1"')).count(), 1, "implicit subgraph with spaces is targetable")
  for (const [index, from, to] of [[6, "A", "C"], [7, "A", "D"], [8, "B", "C"], [9, "B", "D"]]) {
    const anchor = await control(page, graphic(4, `="4-${index}-line"`))
      .evaluate(path => JSON.parse(path.dataset.mermaidAnchor))
    assert.deepEqual([anchor.from, anchor.to], [from, to])
  }
  if (!process.env.SKIP_SCREENSHOTS) {
    await page.screenshot({ path: path.join(artifacts, "mermaid-review.png"), fullPage: true })
    const section = await page.waitForSelector("section:nth-of-type(2)")
    await section.screenshot({ path: path.join(artifacts, "mermaid-sequence.png") })
    await section.dispose()
  }

  const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab", exclude: false }, { exclude: true }] })
  const tab = targetInfos.find(target => target.url === url.href)
  await cdp.send("Extensions.triggerAction", { id: installation.extensionID, targetId: tab.targetId })
  await page.waitForSelector("[data-opencode-annotate]")
  const panelEvent = nextPage(browser, `chrome-extension://${installation.extensionID}/panel.html`)
  const activeWorker = (await browser.waitForTarget(target => target.type() === "service_worker" && target.url().startsWith(`chrome-extension://${installation.extensionID}/`)))
  await (await activeWorker.worker() ?? worker).evaluate(async () => { await chrome.tabs.create({ url: chrome.runtime.getURL("panel.html"), active: false }) })
  const panel = await panelEvent
  await panel.setViewport({ width: 400, height: 920 })
  await panel.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" })
    document.dispatchEvent(new Event("visibilitychange"))
  })
  await waitText(panel, "#paired", "Mermaid review fixture")
  await waitText(panel, "#page-title", "Inventory reply")
  async function save(quote, comment) {
    await waitText(panel, "#quote", quote)
    await control(panel, label("Your feedback")).fill(comment)
    await control(panel, named("button", "Add note")).click()
    await control(panel, "#composer").waitFor({ state: "hidden" })
  }
  await control(page, graphic(1, '="1-0"')).click()
  await save("Public API", "Clarify what the API exposes.")
  const edgePoint = await control(page, graphic(1, '="1-1-line"')).evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() / 3).matrixTransform(path.getScreenCTM())
    return [point.x, point.y]
  })
  await page.mouse.click(...edgePoint)
  await save("Read inventory", "Show what is read.")
  await control(page, graphic(2, '="2-2-label"')).evaluate(node => node.focus())
  await page.keyboard.press("Enter")
  await save("Look up part", "Include the part number.")
  await control(page, "#source-3-1").press("Enter")
  await save('"Remaining"', "Explain this source line.")
  await control(page, `${graphic(4, '="4-0"')} .cluster-label`).click()
  await save("Backend", "Explain this boundary.")
  await control(page, graphic(4, '="4-7-label"')).evaluate(node => node.focus())
  await page.keyboard.press("Enter")
  await save("Read", "Describe what goes to D.")
  await control(page, graphic(4, '="4-2"')).click()
  await save("API", "Describe the API.")
  await waitText(panel, ".note", "Mermaid block 1 · edge API → DB")
  if (!process.env.SKIP_SCREENSHOTS) await panel.screenshot({ path: path.join(artifacts, "mermaid-notes.png"), fullPage: true })
  await control(panel, "#send").click()
  await waitText(panel, "#status", "Sent")
  assert.equal(delivered.length, 1)
  const feedback = delivered[0].text
  assert.match(feedback, /Annotation 1[\s\S]*Mermaid block 1 · node API \(“Public API”\) · source line 5/)
  assert.match(feedback, /Annotation 2[\s\S]*Mermaid block 1 · edge API → DB \(“Read inventory”\) · source line 5/)
  assert.match(feedback, /Annotation 3[\s\S]*Mermaid block 2 · edge API → DB \(“Look up part”\) · source line 12/)
  assert.match(feedback, /Annotation 4[\s\S]*Mermaid block 3 · source line 18/)
  assert.match(feedback, /Annotation 5[\s\S]*Mermaid block 4 · subgraph backend \(“Backend”\) · source line 23/)
  assert.match(feedback, /Annotation 6[\s\S]*Mermaid block 4 · edge A → D \(“Read”\) · source line 25\nSubgraph: backend \/ Shared tools/)
  assert.match(feedback, /Annotation 7[\s\S]*Mermaid block 4 · node A \(“API”\) · source line 25\nSubgraph: backend \/ Shared tools\nOutgoing: C \(“Read”\), D \(“Read”\)/)
  console.log(`Mermaid preview, SVG and source targeting, and native feedback passed. Screenshots: ${artifacts}`)
} finally {
  await browser?.close()
  await receiver?.close()
  await rm(temp, { recursive: true, force: true })
}
