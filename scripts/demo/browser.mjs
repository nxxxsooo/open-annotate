// Run from the repository root; uses only the extracted 0.13.0 package and an isolated profile.
import { createServer } from "node:http"
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import assert from "node:assert/strict"
import { installBridge } from "../../.local/demo-release/package/scripts/install-bridge.mjs"
import { createReceiver } from "../../.local/demo-release/package/bridge/receiver.mjs"

import { launchChrome, nextPage, label, named, control, waitText } from "../testing/chrome.mjs"
const temp = await mkdtemp(path.join(os.homedir(), ".cache/oa-demo-"))
const html = await readFile(new URL("product.html", import.meta.url))
const server = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end(html) })
let context, receiver
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
  const targetsDirectory = path.join(temp, "t")
  const installation = await installBridge({ profileDirectory: path.join(temp, "chrome"), installRoot: path.join(temp, "host"), targetsDirectory })
  receiver = await createReceiver({ root: targetsDirectory, sessionID: "ses_synthetic_demo", title: "Project search review", directory: "/demo/fieldnotes", resume: false,
    client: { session: { get: async () => ({}), prompt: async () => { throw new Error("Demo must never send feedback") } } } })
  const driver = await launchChrome({ profile: path.join(temp, "chrome"), extension: installation.extensionDirectory,
    viewport: { width: 1200, height: 800 } })
  context = driver.browser
  const { cdp, worker } = driver
  await worker.evaluate(async () => {
    const deadline = Date.now() + 5000
    while (!chrome.action.onClicked.hasListeners()) {
      if (Date.now() > deadline) throw new Error("Extension did not initialize")
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  })
  const page = await context.newPage()
  await page.goto(`http://127.0.0.1:${server.address().port}/projects`)
  await page.bringToFront() // Isolated headless profile only.
  const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab", exclude: false }, { exclude: true }] })
  const target = targetInfos.find(t => t.url === page.url())
  await cdp.send("Extensions.triggerAction", { id: installation.extensionID, targetId: target.targetId })
  await page.waitForSelector("[data-opencode-annotate]")
  const opened = nextPage(context, `chrome-extension://${installation.extensionID}/panel.html`)
  await worker.evaluate(() => chrome.tabs.create({ url: chrome.runtime.getURL("panel.html"), active: false }))
  const panel = await opened
  await panel.setViewport({ width: 440, height: 740 })
  await waitText(panel, "#page-title", "Project search · Fieldnotes")
  await waitText(panel, "#paired", "Project search review")
  await control(panel, named("button", "Pick element")).click()
  await control(panel, named("button", "Cancel pick (Esc)")).waitFor()
  await control(page, "#empty").click()
  await waitText(panel, "#quote", "No projects match your search.")
  await control(panel, label("Your feedback")).fill("Add a Clear search action so people can recover without retyping.")
  await control(panel, named("button", "Add note")).click()
  await waitText(panel, "#count", "1 note")
  assert.match(await control(panel, "#notes").innerText(), /Clear search/)
  assert.equal(await control(panel, "#send").isEnabled(), true)
  assert.match(await control(panel, "#send-label").innerText(), /Send/)
  await mkdir("docs/assets", { recursive: true })
  await panel.screenshot({ path: "docs/assets/browser-review.png" })
  console.log("Captured published 0.13.0 extension: 1 saved synthetic note; no send invoked.")
} finally {
  await context?.close()
  await receiver?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(temp, { recursive: true, force: true })
}
