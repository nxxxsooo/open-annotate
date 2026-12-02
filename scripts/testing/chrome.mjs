import { setTimeout as delay } from "node:timers/promises"
import { once } from "node:events"
import { readdir } from "node:fs/promises"
import path from "node:path"
import puppeteer from "puppeteer-core"

// The native host is registered in this same throwaway user-data directory.
export async function launchChrome({ profile, extension, viewport }) {
  const entries = await readdir(profile)
  if (entries.some(name => name !== "NativeMessagingHosts")) throw new Error("Expected a fresh test profile")
  const browser = await puppeteer.launch({ executablePath: process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome",
    pipe: true, headless: true, userDataDir: profile, defaultViewport: viewport,
    enableExtensions: true, args: ["--enable-unsafe-extension-debugging"] })
  try {
    const cdp = await browser.target().createCDPSession()
    const settings = await browser.newPage()
    await settings.goto("chrome://extensions")
    await settings.evaluate(() => new Promise(resolve => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, resolve)))
    await settings.close()
    const { id } = await cdp.send("Extensions.loadUnpacked", { path: extension })
    const workerTarget = target => target.type() === "service_worker" && target.url().startsWith(`chrome-extension://${id}/`)
    const worker = await (await browser.waitForTarget(workerTarget)).worker()
    function nextWorker() {
      const existing = new Set(browser.targets())
      return browser.waitForTarget(target => workerTarget(target) && !existing.has(target), { timeout: 15000 }).then(target => target.worker())
    }
    return { browser, cdp, worker, nextWorker }
  } catch (error) { await browser.close(); throw error }
}

export function nextPage(browser, url) {
  const existing = new Set(browser.targets())
  return browser.waitForTarget(target => !existing.has(target) && target.type() === "page" && (!url || target.url() === url)).then(async target => {
    const page = await target.page()
    const session = await page.createCDPSession()
    await session.send("Emulation.setFocusEmulationEnabled", { enabled: true })
    return page
  })
}

export async function nextDownload(cdp, directory) {
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: directory, eventsEnabled: true })
  const completed = async () => {
    const signal = AbortSignal.timeout(15000)
    for (;;) {
      const [event] = await once(cdp, "Browser.downloadProgress", { signal })
      if (event.state === "completed") return path.join(directory, event.guid)
      if (event.state === "canceled") throw new Error("Export download canceled")
    }
  }
  return { file: completed() }
}

export const named = (role, name) => `aria/${name}[role="${role}"]`
export const label = name => `aria/${name}`

// Poll DOM state even when the extension panel is a background tab.
export async function until(page, predicate, arg, options = {}) {
  const result = await page.waitForFunction(predicate, { polling: 25, timeout: 10000, ...options }, arg)
  await result.dispose()
}

export function control(frame, selector) {
  const locator = frame.locator(selector).setTimeout(10000)
  async function withElement(action, { visible = true, timeout = 10000 } = {}) {
    const end = Date.now() + timeout
    do {
      const element = await frame.$(selector)
      if (element) {
        try {
          if (!visible || await element.isVisible()) return await action(element)
        } finally { await element.dispose() }
      }
      await delay(25)
    } while (Date.now() < end)
    throw new Error(`Timed out waiting for ${selector} on ${frame.url()}`)
  }
  const read = (fn, ...args) => withElement(el => el.evaluate(fn, ...args), { visible: false })
  return {
    click: options => locator.click(options), fill: value => locator.fill(value), hover: () => locator.hover(),
    async waitFor({ state = "visible", timeout = 10000 } = {}) {
      if (state === "detached" || state === "hidden") return until(frame, ({selector, state}) => {
        const el = document.querySelector(selector); return !el || (state === "hidden" && !el.checkVisibility())
      }, { selector, state }, { timeout })
      return withElement(() => {}, { visible: state !== "attached", timeout })
    },
    evaluate: read, textContent: () => read(el => el.textContent), innerText: () => read(el => el.innerText),
    inputValue: () => read(el => el.value), getAttribute: name => read((el, key) => el.getAttribute(key), name),
    count: () => frame.$$eval(selector, els => els.length), allTextContents: () => frame.$$eval(selector, els => els.map(el => el.textContent)),
    isVisible: () => frame.$$eval(selector, els => !!els[0]?.checkVisibility()),
    isEnabled: () => read(el => !el.disabled), isDisabled: () => read(el => el.disabled),
    focus: () => frame.focus(selector), selectOption: value => frame.select(selector, value),
    press: key => withElement(el => el.press(key)),
    boundingBox: () => withElement(el => el.boundingBox()),
  }
}

export function waitText(frame, selector, text, timeout = 10000) {
  return until(frame, ({ selector, text, regex }) => [...document.querySelectorAll(selector)].some(el =>
    el.checkVisibility() && (regex ? new RegExp(text).test(el.textContent) : el.textContent.includes(text))),
  { selector, text: text instanceof RegExp ? text.source : text, regex: text instanceof RegExp }, { timeout })
}
