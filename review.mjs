import { spawn, execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { createWebReview } from "./web-review.mjs"
import { annotationCount, feedbackInput, feedbackSubject, whatSkills } from "./delivery.mjs"
import { documentLanguage, readDocument, withinDirectory } from "./document.mjs"
import { compact, finishedAssistant, latestReply, preview, recentTexts, selectReply, uncompressed } from "./replies.mjs"
import { wantsBrowser } from "./targets.mjs"
import { prepareTheme } from "./theme.mjs"
import { createInputSource } from "./input-source.mjs"
import { findFiles } from "./files.mjs"
import { resolveTuiBinary } from "./tui/binary.mjs"

const execute = promisify(execFile)

export { finishedAssistant, selectReply }

async function sessionDirectory(client, sessionID, signal) {
  const session = await client.session.get({ sessionID }, { signal })
  const directory = session.location?.directory
  if (!directory) throw new Error("Can't determine the current session's working directory.")
  return directory
}

async function archivedNotes(data) {
  let count = 0
  for (const name of await readdir(data, { recursive: true })) {
    if (path.basename(name) !== "annotations.json") continue
    const record = JSON.parse(await readFile(path.join(data, name), "utf8"))
    count += record.archived?.length ?? 0
  }
  return count
}

async function interactive({ binary, file, cwd, env, signal }) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Run /annotate in the full OpenCode terminal interface.")
  }
  await new Promise((resolve, reject) => {
    const child = spawn(binary, [file], { cwd, env, stdio: "inherit", signal })
    child.once("error", reject)
    child.once("close", (code, termination) => {
      if (code === 0) resolve()
      else reject(new Error(`Annotate TUI exited: ${termination ?? code}`))
    })
  })
}

export function createReviewCommand(context, options = {}) {
  const web = createWebReview(context, options.web)
  const binary = resolveTuiBinary(options.binary ?? context.options.binary)
  const runInteractive = options.interactive ?? interactive
  const inputSource = options.inputSource ?? createInputSource(context.options.inputSource)
  let active
  let disposed = false
  const notice = (message, variant = "info") => context.ui.toast.show({
    title: "Annotate", message, variant, duration: variant === "error" ? 15000 : 5000,
  })

  let selection
  const remember = current => {
    const text = current?.getSelectedText?.() ?? ""
    const route = context.ui.router.current()
    if (text.trim() && route.type === "session") selection = { text, sessionID: route.sessionID }
  }
  // OpenCode copies a mouse selection and clears it on release, before any command can
  // run, so keep the last one per session.
  context.renderer.on("selection", remember)

  async function start(resolve, { automatic, home = false, sessionID: capturedSessionID } = {}) {
    if (disposed) return
    if (automatic && (active || !automatic())) return
    if (active) return notice("An annotation is already in progress.")
    // Capture before the first await: changing tabs must never redirect a review.
    const route = context.ui.router.current()
    if (capturedSessionID === undefined && route.type !== "session" && !(home && route.type === "home")) return notice("Open a session first.")
    const sessionID = capturedSessionID ?? (route.type === "session" ? route.sessionID : undefined)
    const controller = new AbortController()
    active = controller
    let directory
    let keepDraft = false
    try {
      const source = await resolve({ sessionID, signal: controller.signal })
      if (controller.signal.aborted || !source) return
      if (automatic && !automatic()) return
      const title = context.data.session.get(sessionID)?.title ?? sessionID

      directory = await mkdtemp(path.join(options.tempRoot ?? os.tmpdir(), "opencode-annotate-"))
      keepDraft = true
      const snapshot = source.snapshot ?? (source.selection ? "selection.md" : source.progress ? "progress-update.md" : "last-reply.md")
      const file = path.join(directory, snapshot)
      const data = path.join(directory, "data")
      const promptID = `msg_${randomUUID().replaceAll("-", "")}`
      await mkdir(data, { mode: 0o700 })
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      await writeFile(file, source.text, { mode: 0o600 })
      await writeFile(path.join(directory, "review.json"), JSON.stringify({
        sessionID, messageID: source.id, filePath: source.filePath,
        sourceHash: source.sourceHash, snapshot, promptID, title,
      }, null, 2), { mode: 0o600 })

      // Use a fresh store per invocation, and disable any inherited pane delivery.
      // The OpenCode confirmation is the sole authority for sending feedback.
      let env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        !key.startsWith("HERDR_") && !key.startsWith("PLANNOTATOR_TUI_"),
      ))
      Object.assign(env, {
        PLANNOTATOR_DATA_DIR: data,
        PLANNOTATOR_FEEDBACK_HISTORY: "0",
        PLANNOTATOR_TUI_THEME: context.themeMode === "light" ? "light" : "dark",
        ANNOTATE_MERMAID_TITLE: [source.filePath ?? snapshot, title].filter(Boolean).join(" · "),
        ANNOTATE_MERMAID_BROWSER: options.browser ?? "Chrome",
      })
      if ((options.inheritTheme ?? context.options.inheritTheme) === true) {
        env = await prepareTheme({
          binary, theme: context.theme, mode: context.themeMode, directory, env, signal: controller.signal,
        })
      }
      // The reviewer writes "send" here when q or Ctrl+S quits with notes.
      const intentPath = path.join(directory, "send-intent")
      env.PLANNOTATOR_TUI_SEND_INTENT = intentPath
      if (automatic && !automatic()) {
        keepDraft = false
        return
      }
      context.ui.dialog.clear()
      // Review keys are single letters an input method would swallow: browse in ASCII, and
      // let a capable binary switch back to the user's source while a comment is written.
      const textSource = await inputSource.ascii()
      if (inputSource.command && textSource) {
        env.PLANNOTATOR_TUI_INPUT_SOURCE = inputSource.command
        env.PLANNOTATOR_TUI_TEXT_INPUT_SOURCE = textSource
      }
      if (automatic && !automatic()) {
        await inputSource.select(textSource)
        keepDraft = false
        return
      }
      // OpenCode 2.1.1+ suspends and resumes asynchronously; resume forces a full repaint.
      await context.renderer.suspend()
      try {
        if (automatic && !automatic()) {
          keepDraft = false
          return
        }
        await runInteractive({ binary, file, cwd: directory, env, signal: controller.signal })
      } finally {
        await inputSource.select(textSource)
        await context.renderer.resume()
        context.renderer.requestRender()
      }
      if (controller.signal.aborted) return
      const { stdout } = await execute(binary, ["--export", file], {
        cwd: directory, env, signal: controller.signal, timeout: 15000, maxBuffer: 8 * 1024 * 1024,
      })
      const feedback = stdout.trim()
      const archived = await archivedNotes(data)
      const retainedArchive = archived ? `\n${archived} archived ${archived === 1 ? "note was" : "notes were"} kept in ${directory}.` : ""
      // Upstream 0.9.4 emits this sentinel rather than empty stdout.
      if (!feedback || feedback === "No annotations.") {
        keepDraft = archived > 0
        return notice(archived ? `No annotations to send.${retainedArchive}` : "No annotations. Returned to the session.", archived ? "warning" : "info")
      }
      if (!feedback.startsWith("# Annotations on ")) throw new Error("Can't recognize the TUI annotation export format.")
      const subject = feedbackSubject(source)
      const text = `${subject}\n\n${feedback}`
      const feedbackPath = path.join(directory, "feedback.md")
      await writeFile(feedbackPath, text, { mode: 0o600 })
      const count = annotationCount(feedback)
      const skills = await whatSkills(context.client, context.options.whatSkill, feedback, sessionID, controller.signal)
      const intent = await readFile(intentPath, "utf8").catch(error => {
        if (error.code === "ENOENT") return ""
        throw error
      })
      // Pressing send in the TUI is the explicit confirmation; quitting asks here.
      const confirmed = intent.trim() === "send" || await context.ui.dialog.confirm({
        title: "Send annotations?",
        message: `${source.filePath ? `Document: ${source.filePath}\n` : ""}Send ${count} ${count === 1 ? "annotation" : "annotations"} to "${title}" and let the assistant continue?`,
        label: { confirm: "Send and continue", cancel: "Cancel" },
      })
      if (controller.signal.aborted) return
      if (confirmed !== true) {
        keepDraft = archived > 0
        return notice(`Sending cancelled.${retainedArchive}`)
      }
      await context.client.session.prompt(feedbackInput({ sessionID, id: promptID, text, ...(skills.length ? { skills } : {}) }))
      keepDraft = archived > 0
      const delivered = `Sent ${count} ${count === 1 ? "annotation" : "annotations"}.`
      notice(`${delivered}${retainedArchive}`, "success")
    } catch (error) {
      if (!disposed) {
        const detail = error?.code === "ENOENT"
          ? "Can't find Annotate TUI. Run npm run build:tui in the checkout, or reinstall the package. Check any custom binary option."
          : error instanceof Error ? error.message : String(error)
        const recovery = keepDraft && directory
          ? `\nThe draft was kept in ${directory}. If it was exported, the feedback is in feedback.md.`
          : ""
        notice(`${detail}${recovery}`, "error")
      }
    } finally {
      if (directory && !keepDraft) {
        await rm(directory, { recursive: true, force: true }).catch(() => {})
      }
      active = undefined
    }
  }

  const run = (input = "") => {
    const target = input.trim(), browser = wantsBrowser(target)
    return start(async ({ sessionID, signal }) => {
      if (/^\d+$/.test(target)) throw new Error("Numbered replies are retired. Use /annotate-pick to choose earlier text.")
      if (browser) { await web.run(target, sessionID, signal); return }
      if (target) return readDocument(target, () => sessionDirectory(context.client, sessionID, signal), signal)
      const reply = await latestReply(context.client, sessionID, signal)
      if (!reply) notice("This session has no completed assistant reply yet.")
      return reply
    }, { home: browser })
  }

  const auto = (sessionID, messageID, threshold, current = () => true) => start(async ({ signal }) => {
    const message = await context.client.session.message.get({ sessionID, messageID }, { signal, headers: uncompressed })
    const source = selectReply([message])
    // Count Unicode characters, including Markdown, rather than bytes or UTF-16 units.
    if (source && [...source.text.trim()].length > threshold) return source
  }, { automatic: () => {
    const route = context.ui.router.current()
    return current() && route.type === "session" && route.sessionID === sessionID
      && context.data.session.status(sessionID) === "idle"
  } })

  const pick = () => start(async ({ sessionID, signal }) => {
    const texts = await recentTexts(context.client, sessionID, signal, 30)
    if (!texts.length) {
      notice("This session has no completed assistant text yet.")
      return
    }
    const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" })
    const chosen = await context.ui.dialog.select({
      title: "Annotate text",
      options: texts.map(text => ({
        title: preview(text.text, 60), value: text.id,
        description: `${text.progress ? "Progress update" : "Reply"} · ${time.format(text.created)}`,
      })),
    })
    return texts.find(text => text.id === chosen)
  })

  const file = (query = "") => start(async ({ sessionID, signal }) => {
    const directory = await sessionDirectory(context.client, sessionID, signal)
    const { location, data } = await findFiles(context.client, directory, query.trim(), signal)
    if (signal.aborted) return
    const options = data.flatMap(entry => {
      if (entry.type !== "file" || path.isAbsolute(entry.path) || !documentLanguage(entry.path)) return []
      const value = path.resolve(location.directory, entry.path)
      if (!withinDirectory(directory, value)) return []
      return [{ title: entry.path, value, description: path.dirname(entry.path) }]
    })
    if (!options.length) {
      notice("No eligible text or config files found in this session's directory.")
      return
    }
    const chosen = await context.ui.dialog.select({ title: "Annotate file", options })
    if (chosen === undefined || signal.aborted) return
    // The search result is a relative name, but a symlink can still leave the tree.
    const [root, resolved] = await Promise.all([realpath(directory), realpath(chosen)])
    if (!withinDirectory(root, resolved) || !documentLanguage(resolved)) {
      throw new Error("Choose a supported text or config file inside this session's directory.")
    }
    return readDocument(chosen, () => sessionDirectory(context.client, sessionID, signal), signal)
  })

  const annotateSelection = () => start(async ({ sessionID, signal }) => {
    const selected = selection?.sessionID === sessionID ? selection.text : ""
    const needle = compact(selected)
    if (!needle) {
      notice("Select text in this session first, then run /annotate-selection.")
      return
    }
    const texts = await recentTexts(context.client, sessionID, signal, 200)
    return texts.find(text => compact(text.text).includes(needle)) ?? { text: selected, selection: true }
  })

  return {
    run, auto, pick, file, selection: annotateSelection, webReady: web.ready,
    dispose() {
      context.renderer.off("selection", remember)
      disposed = true
      active?.abort()
      return web.dispose()
    },
  }
}
