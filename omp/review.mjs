import { execFile, spawn } from "node:child_process"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { annotationCount, feedbackSubject } from "../delivery.mjs"
import { readDocument } from "../document.mjs"
import { archivedNotes } from "../drafts.mjs"
import { createInputSource } from "../input-source.mjs"
import { wantsBrowser } from "../targets.mjs"
import { resolveTuiBinary } from "../tui/binary.mjs"

const execute = promisify(execFile)

// The newest assistant reply on the active branch. Tool-call turns are progress and failed
// turns are not replies; an interrupted turn keeps the text it showed.
export function latestReply(entries) {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    if (entry.type !== "message" || entry.message?.role !== "assistant") continue
    const { stopReason, content } = entry.message
    if (stopReason === "toolUse" || stopReason === "error" || !Array.isArray(content)) continue
    const text = content.filter(block => block.type === "text").map(block => block.text).join("\n\n")
    if (text.trim()) return { id: entry.id, text }
  }
}

// The reviewer owns the terminal while omp is suspended; its exit status is the only result.
function interactive({ binary, file, cwd, env, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [file], { cwd, env, stdio: "inherit", signal })
    child.once("error", reject)
    child.once("close", (code, termination) => {
      if (code === 0) resolve()
      else reject(new Error(`Annotate TUI exited: ${termination ?? code}`))
    })
  })
}

// Hands the terminal to `run` through a view that exists only to borrow omp's suspend.
function suspended(ui, run) {
  return ui.custom((host, _theme, _keys, done) => {
    host.suspend(run).then(() => done({}), error => done({ error }))
    return { render: () => [] }
  }).then(({ error }) => {
    if (error) throw error
  })
}

// Returns the feedback prompt to send, or nothing; omp submits a custom command's returned
// text as the user's prompt to the session that ran it.
export function createOmpReview(options = {}) {
  const binary = resolveTuiBinary(options.binary)
  const runInteractive = options.interactive ?? interactive
  const borrowTerminal = options.suspend ?? suspended
  const inputSource = options.inputSource ?? createInputSource(options.inputSourceCommand)
  let active = false

  async function review(input, ctx, notice) {
    const target = input.trim()
    if (wantsBrowser(target)) return notice("Webpage review needs OpenCode or AGY; /annotate in omp reviews replies and local documents.", "warning")
    const source = target
      ? await readDocument(target, async () => ctx.cwd, AbortSignal.timeout(15000))
      : latestReply(ctx.sessionManager.getBranch())
    if (!source) return notice("This session has no completed assistant reply yet.")

    const directory = await mkdtemp(path.join(options.tempRoot ?? os.tmpdir(), "omp-annotate-"))
    let keepDraft = true
    try {
      const snapshot = source.snapshot ?? "last-reply.md"
      const file = path.join(directory, snapshot)
      const data = path.join(directory, "data")
      const title = ctx.sessionManager.getSessionName() || ctx.sessionManager.getSessionId()
      await mkdir(data, { mode: 0o700 })
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      await writeFile(file, source.text, { mode: 0o600 })
      await writeFile(path.join(directory, "review.json"), JSON.stringify({
        sessionID: ctx.sessionManager.getSessionId(), messageID: source.id, filePath: source.filePath,
        sourceHash: source.sourceHash, snapshot, title,
      }, null, 2), { mode: 0o600 })

      // A fresh store per review, and no inherited pane delivery: this session is the target.
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        !key.startsWith("HERDR_") && !key.startsWith("PLANNOTATOR_TUI_"),
      ))
      const intentPath = path.join(directory, "send-intent")
      Object.assign(env, {
        PLANNOTATOR_DATA_DIR: data,
        PLANNOTATOR_FEEDBACK_HISTORY: "0",
        PLANNOTATOR_TUI_SEND_INTENT: intentPath,
        ANNOTATE_MERMAID_TITLE: [source.filePath ?? snapshot, title].filter(Boolean).join(" · "),
      })
      // Review keys are single letters an input method would swallow: browse in ASCII.
      const textSource = await inputSource.ascii()
      if (inputSource.command && textSource) {
        env.PLANNOTATOR_TUI_INPUT_SOURCE = inputSource.command
        env.PLANNOTATOR_TUI_TEXT_INPUT_SOURCE = textSource
      }
      try {
        await borrowTerminal(ctx.ui, () => runInteractive({ binary, file, cwd: directory, env }))
      } finally {
        await inputSource.select(textSource)
      }

      const { stdout } = await execute(binary, ["--export", file], {
        cwd: directory, env, timeout: 15000, maxBuffer: 8 * 1024 * 1024,
      })
      const feedback = stdout.trim()
      const archived = await archivedNotes(data)
      const retained = archived ? `\n${archived} archived ${archived === 1 ? "note was" : "notes were"} kept in ${directory}.` : ""
      if (!feedback || feedback === "No annotations.") {
        keepDraft = archived > 0
        return notice(archived ? `No annotations to send.${retained}` : "No annotations. Returned to the session.", archived ? "warning" : "info")
      }
      if (!feedback.startsWith("# Annotations on ")) throw new Error("Can't recognize the TUI annotation export format.")
      const text = `${feedbackSubject(source)}\n\n${feedback}`
      await writeFile(path.join(directory, "feedback.md"), text, { mode: 0o600 })
      const count = annotationCount(feedback)
      const intent = await readFile(intentPath, "utf8").catch(error => {
        if (error.code === "ENOENT") return ""
        throw error
      })
      // Sending from the reviewer is the explicit confirmation; quitting asks here.
      const label = `${count} ${count === 1 ? "annotation" : "annotations"}`
      const confirmed = intent.trim() === "send" || await ctx.ui.confirm(
        "Send annotations?",
        `${source.filePath ? `Document: ${source.filePath}\n` : ""}Send ${label} to this session and let the assistant continue?`,
      )
      if (confirmed !== true) {
        keepDraft = archived > 0
        return notice(`Sending cancelled.${retained}`)
      }
      keepDraft = archived > 0
      notice(`Sent ${label}.${retained}`)
      return text
    } catch (error) {
      const detail = error?.code === "ENOENT"
        ? "Can't find Annotate TUI. Run npm run build:tui in the checkout, or reinstall the package."
        : error instanceof Error ? error.message : String(error)
      notice(`${detail}\nThe draft was kept in ${directory}. If it was exported, the feedback is in feedback.md.`, "error")
    } finally {
      if (!keepDraft) await rm(directory, { recursive: true, force: true }).catch(() => {})
    }
  }

  // Only the feedback prompt may be returned: omp would submit any other string.
  return async (input, ctx) => {
    const notice = (message, level = "info") => {
      ctx.ui.notify(message, level)
    }
    if (ctx.mode !== "tui") return notice("Run /annotate in the omp terminal interface.", "warning")
    if (active) return notice("An annotation is already in progress.", "warning")
    active = true
    try {
      return await review(input, ctx, notice)
    } catch (error) {
      notice(error instanceof Error ? error.message : String(error), "error")
    } finally {
      active = false
    }
  }
}
