import { execFile } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { annotationCount } from "./delivery.mjs"
import { documentLanguage, readDocument, withinDirectory } from "./document.mjs"
import { reviewRPC } from "./review-rpc.mjs"
import { resolveTuiBinary } from "./tui/binary.mjs"

const execute = promisify(execFile)
const timeout = 15000
const maxBuffer = 8 * 1024 * 1024
const limit = 200

// The reviewer reports UTF-8 byte offsets; the document, DOM selections and notes use
// UTF-16 indexes. Build both directions once per call so astral characters stay exact.
function offsetTable(text) {
  const bytes = new Array(text.length + 1)
  const indexes = new Map()
  let offset = 0
  bytes[0] = 0
  indexes.set(0, 0)
  for (let index = 0; index < text.length;) {
    const code = text.codePointAt(index)
    offset += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    index += code > 0xffff ? 2 : 1
    bytes[index] = offset
    indexes.set(offset, index)
  }
  return { bytes, indexes }
}

function fromBytes(table, offset) {
  const index = table.indexes.get(offset)
  if (index === undefined) throw new Error(`Offset ${offset} is not a character boundary in the document.`)
  return index
}

function toBytes(table, offset) {
  const bytes = Number.isInteger(offset) ? table.bytes[offset] : undefined
  if (bytes === undefined) throw new Error(`Offset ${offset} is not a character boundary in the document.`)
  return bytes
}

const failure = error => error instanceof Error ? error.message : String(error)
const reject = (call, error) => call.error("rejected", failure(error), { message: failure(error) })

function snapshotName(snapshot) {
  const parts = snapshot.split(/[\\/]/)
  if (!snapshot || path.isAbsolute(snapshot) || parts.some(part => !part || part === "..")) {
    throw new Error("Choose a relative snapshot file name inside the review directory.")
  }
  return snapshot
}

export function createReviewHandlers({ binary, run = execute, tempRoot } = {}) {
  const temporary = () => mkdtemp(path.join(tempRoot ?? os.tmpdir(), "opencode-annotate-"))
  // Use a fresh store per invocation, and disable any inherited pane delivery.
  const options = (directory, signal) => ({
    cwd: directory, signal, timeout, maxBuffer,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        !key.startsWith("HERDR_") && !key.startsWith("PLANNOTATOR_TUI_"))),
      PLANNOTATOR_DATA_DIR: path.join(directory, "data"), PLANNOTATOR_FEEDBACK_HISTORY: "0",
    },
  })

  return {
    async document(input, call) {
      try {
        return await readDocument(input.path, () => input.directory, call.signal)
      } catch (error) {
        if (call.signal.aborted) throw error
        return reject(call, error)
      }
    },

    async eligible(input) {
      const root = await realpath(input.directory)
      const files = []
      for (const entry of input.paths) {
        if (files.length >= limit) break
        if (path.isAbsolute(entry) || !documentLanguage(entry)) continue
        const value = path.resolve(input.directory, entry)
        let resolved
        try {
          resolved = await realpath(value)
        } catch (error) {
          if (error.code === "ENOENT" || error.code === "ENOTDIR") continue
          throw error
        }
        if (!withinDirectory(root, resolved) || !documentLanguage(resolved)) continue
        files.push({ path: entry, value })
      }
      return { files }
    },

    async targets(input, call) {
      const table = offsetTable(input.text)
      const directory = await temporary()
      try {
        const file = path.join(directory, "document.md")
        await writeFile(file, input.text, { mode: 0o600 })
        let stdout
        try {
          ({ stdout } = await run(binary, ["--targets", file], options(directory, call.signal)))
        } catch (error) {
          return reject(call, error)
        }
        let targets
        try {
          targets = JSON.parse(stdout)
          if (!Array.isArray(targets)) throw new Error("The reviewer's target list is not an array.")
          targets = targets.map(target => ({
            ...target, start: fromBytes(table, target.start), end: fromBytes(table, target.end),
          }))
        } catch (error) {
          return reject(call, `Can't read the reviewer's target list: ${failure(error)}`)
        }
        return { targets }
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },

    async feedback(input, call) {
      let name, notes
      try {
        name = snapshotName(input.snapshot)
        const table = offsetTable(input.text)
        notes = input.notes.map(note => note.start === undefined ? note : ({
          ...note, start: toBytes(table, note.start), end: toBytes(table, note.end),
        }))
      } catch (error) {
        return reject(call, error)
      }
      const directory = await temporary()
      const file = path.join(directory, name)
      const data = path.join(directory, "data")
      try {
        await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
        await mkdir(data, { mode: 0o700 })
        await writeFile(file, input.text, { mode: 0o600 })
        const notesPath = path.join(directory, "notes.json")
        await writeFile(notesPath, JSON.stringify(notes), { mode: 0o600 })
        let stdout
        try {
          await run(binary, ["--import", file, notesPath], options(directory, call.signal))
          ;({ stdout } = await run(binary, ["--export", file], options(directory, call.signal)))
        } catch (error) {
          return reject(call, error)
        }
        const feedback = stdout.trim()
        // Upstream 0.9.4 emits this sentinel rather than empty stdout.
        if (!feedback || feedback === "No annotations.") return reject(call, "No annotations to send.")
        return { feedback, count: annotationCount(feedback) }
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  }
}

export async function registerReview(context) {
  return context.rpc.register(reviewRPC, createReviewHandlers({ binary: resolveTuiBinary(context.options.binary) }))
}
