import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const markdownExtensions = new Set(["md", "mdx", "markdown"])
const documentLanguages = new Set([
  "txt", "rst", "adoc", "org", "tex", "csv", "tsv", "log",
  "json", "jsonc", "json5", "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "xml", "plist",
])
const documentNames = new Map([
  [".editorconfig", "ini"], [".gitignore", "text"], [".gitattributes", "text"],
  [".dockerignore", "text"], ["dockerfile", "dockerfile"], ["makefile", "makefile"],
])
const languageAliases = { txt: "text", log: "text", yml: "yaml", plist: "xml" }
export const maxDocumentBytes = 2 * 1024 * 1024

export function documentLanguage(file) {
  const name = path.basename(file).toLowerCase()
  if (name.startsWith(".env") ||
      /(?:^|[._-])(?:credentials?|secrets?|passwords?|private[._-]?keys?|id_(?:rsa|dsa|ecdsa|ed25519)|pem|key|p12|pfx|ppk)(?:[._-]|$)/.test(name)) return
  const extension = path.extname(name).slice(1)
  if (markdownExtensions.has(extension)) return "markdown"
  if (documentLanguages.has(extension)) return languageAliases[extension] ?? extension
  return documentNames.get(name)
}

export function documentSnapshot(text, language) {
  if (language === "markdown") return text
  // Let the Markdown reviewer display the source literally, even if it contains fences.
  let length = 3
  for (const run of text.matchAll(/`{3,}/g)) length = Math.max(length, run[0].length + 1)
  const fence = "`".repeat(length)
  return `${fence}${language}\n${text}${text.endsWith("\n") ? "" : "\n"}${fence}\n`
}

export function withinDirectory(directory, file) {
  const relative = path.relative(directory, file)
  return relative && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`)
}

// `directory` resolves a relative target lazily, so an absolute target never needs it.
export async function readDocument(target, directory, signal) {
  let file = target.trim()
  if ((file.startsWith('"') && file.endsWith('"')) || (file.startsWith("'") && file.endsWith("'"))) {
    file = file.slice(1, -1)
  }
  const language = documentLanguage(file)
  if (!language) throw new Error("Choose a supported text or config file. Credential files are excluded.")
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(file)) throw new Error("Use a local file path.")
  if (file.startsWith("~/")) file = path.join(os.homedir(), file.slice(2))
  const filePath = path.isAbsolute(file)
    ? path.normalize(file)
    : path.resolve(await directory(), file)
  try {
    const info = await stat(filePath)
    if (!info.isFile()) throw new Error("The target is not a file.")
    if (info.size > maxDocumentBytes) throw new Error("The file is larger than 2 MiB. Choose a smaller document.")
    const bytes = await readFile(filePath, { signal })
    if (bytes.length > maxDocumentBytes) throw new Error("The file is larger than 2 MiB.")
    if (bytes.includes(0)) throw new Error("The file contains binary content.")
    let text
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    } catch {
      throw new Error("Use a UTF-8 text file.")
    }
    return {
      text: documentSnapshot(text, language), filePath,
      sourceHash: createHash("sha256").update(bytes).digest("hex"),
      snapshot: path.join("source", path.basename(filePath)),
    }
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error(`Can't read document "${filePath}": ${error.code === "ENOENT" ? "file not found." : error.message}`)
  }
}
