import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import { lstat, mkdir, mkdtemp, readdir, stat, unlink, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { openInBrowser } from "./browser-target.mjs"

const require = createRequire(import.meta.url)
const execute = promisify(execFile)
const attribute = text => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
const maxAge = 7 * 24 * 60 * 60 * 1000

async function prune(directory, now) {
  const entries = await Promise.all((await readdir(directory))
    .filter(name => /^review-[a-f0-9]{32}\.html$/.test(name))
    .map(async name => {
      const file = path.join(directory, name)
      return { file, mtime: (await stat(file).catch(() => null))?.mtimeMs ?? 0 }
    }))
  entries.sort((a, b) => b.mtime - a.mtime)
  for (const [index, entry] of entries.entries()) {
    if (index >= 49 || now - entry.mtime > maxAge) await unlink(entry.file).catch(() => {})
  }
}

async function privateDirectory() {
  // A symlink or previously created world-readable directory cannot receive snapshots.
  const root = path.join(tmpdir(), `open-annotate-mermaid-${process.getuid?.() ?? "user"}`)
  await mkdir(root, { mode: 0o700 }).catch(error => {
    if (error.code !== "EEXIST") throw error
  })
  const info = await lstat(root)
  if (info.isDirectory() && (process.platform === "win32" ||
      (info.uid === process.getuid() && !(info.mode & 0o077)))) return root
  return mkdtemp(path.join(tmpdir(), "open-annotate-mermaid-"))
}

export async function createMermaidPreview({ title, diagrams }, directory) {
  directory ??= await privateDirectory()
  await prune(directory, Date.now())
  const nonce = randomBytes(24).toString("base64")
  const renderer = pathToFileURL(require.resolve("mermaid/dist/mermaid.min.js")).href
  const app = new URL("./mermaid-preview-page.js", import.meta.url).href
  const data = JSON.stringify({ title, diagrams }).replaceAll("<", "\\u003c")
  const html = `<!doctype html>
<html lang="en" data-open-annotate-mermaid>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Mermaid review</title>
<style>
  :root { color-scheme: light dark; --bg: light-dark(#faf9f5,#20201f); --surface: light-dark(#fff,#292927);
    --text: light-dark(#27251f,#f2eee5); --muted: light-dark(#686257,#c2bbae); --line: light-dark(#ddd8ce,#49463f);
    --accent: light-dark(#944525,#f2ad90); }
  * { box-sizing: border-box }
  body { background: var(--bg); color: var(--text); font: 16px/1.5 system-ui,sans-serif; margin: 0 }
  main { width: min(100%, 1000px); padding: 28px 20px 48px; margin: auto; overflow-wrap: anywhere }
  h1 { font-size: 25px; margin: 0 0 6px }
  h2 { font-size: 17px; margin: 0 }
  p { color: var(--muted); margin: 4px 0 12px }
  section { padding: 16px; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; margin-block: 14px }
  .drawing { overflow: auto; text-align: center; padding: 12px 0 16px }
  .drawing svg { max-width: none !important; display: block; margin-inline: auto }
  .drawing .edgeLabel rect.background { fill: var(--surface) !important; opacity: 1 !important }
  details { border-top: 1px solid var(--line); padding-block: 9px; font-size: 14px }
  summary, [data-mermaid-anchor] { cursor: pointer }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px }
  .drawing [data-mermaid-anchor]:focus-visible { outline-offset: 0 }
  .drawing :is(path,line)[data-mermaid-anchor] { pointer-events: stroke }
  [data-mermaid-anchor]:hover { color: var(--accent) }
  ul { list-style: none; padding: 0; margin: 8px 0 0; display: flex; flex-wrap: wrap; gap: 6px }
  button { background: var(--bg); color: var(--text); border: 1px solid var(--line);
    font: inherit; border-radius: 5px; padding: 3px 7px; text-align: left; max-width: 100% }
  button:hover { border-color: var(--accent) }
  pre { margin: 8px 0 0; padding: 8px; background: var(--bg); overflow: auto; font-size: 13px }
  .source-line { display: block; white-space: pre; width: max-content; padding-inline: 4px; }
  .source-line::before { content: attr(data-line); display: inline-block; text-align: right;
    min-width: 3ch; margin-inline-end: 1ch; color: var(--muted); user-select: none }
</style>
<main><h1>Mermaid review</h1><p>Open the Annotate companion, choose the originating session, then click a diagram target or source line.</p></main>
<script id="snapshot" type="application/json" nonce="${nonce}">${data}</script>
<script defer nonce="${nonce}" src="${attribute(renderer)}"></script>
<script defer nonce="${nonce}" src="${attribute(app)}"></script>
</html>`
  const file = path.join(directory, `review-${randomBytes(16).toString("hex")}.html`)
  await writeFile(file, html, { mode: 0o600, flag: "wx" })
  return pathToFileURL(file)
}

async function run() {
  const chunks = []
  let length = 0
  for await (const chunk of process.stdin) {
    length += chunk.length
    if (length > 16 * 1024 * 1024) throw new Error("Mermaid snapshot exceeds the 16 MiB preview limit")
    chunks.push(chunk)
  }
  const url = (await createMermaidPreview(JSON.parse(Buffer.concat(chunks)))).href
  const browser = process.env.ANNOTATE_MERMAID_BROWSER
  if (process.platform === "darwin") {
    const guide = await openInBrowser(url, { browser })
    if (guide) return guide
  } else if (process.platform === "win32") {
    await execute("rundll32.exe", ["url.dll,FileProtocolHandler", url])
  } else {
    await execute("xdg-open", [url])
  }
  return "Opened Mermaid diagrams in browser"
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(await run()) }
  catch (error) {
    process.stderr.write(error.message)
    process.exitCode = 1
  }
}
