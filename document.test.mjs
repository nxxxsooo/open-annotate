import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import {
  documentLanguage, documentSnapshot, maxDocumentBytes, readDocument, withinDirectory,
} from "./document.mjs"

async function folder(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "annotate-document-test-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

const signal = () => new AbortController().signal

test("documentLanguage accepts text and config files and excludes credentials", () => {
  assert.equal(documentLanguage("plan.md"), "markdown")
  assert.equal(documentLanguage("notes.mdx"), "markdown")
  assert.equal(documentLanguage("settings.yml"), "yaml")
  assert.equal(documentLanguage("notes.txt"), "text")
  assert.equal(documentLanguage("data.csv"), "csv")
  assert.equal(documentLanguage("license.plist"), "xml")
  assert.equal(documentLanguage(".editorconfig"), "ini")
  assert.equal(documentLanguage("Makefile"), "makefile")
  for (const name of [".env", ".env.example.json", "credentials.json", "secrets.yml", "id_rsa.txt",
    "server.pem.txt", "private.key.md", "main.ts", "image.png"]) {
    assert.equal(documentLanguage(name), undefined, name)
  }
})

test("documentSnapshot passes Markdown through and fences everything else", () => {
  assert.equal(documentSnapshot("# Plan\n", "markdown"), "# Plan\n")
  assert.equal(documentSnapshot("value: 1", "yaml"), "```yaml\nvalue: 1\n```\n")
  assert.equal(documentSnapshot("a ``` b\n", "text"), "````text\na ``` b\n````\n")
})

test("withinDirectory rejects the directory itself and paths outside it", () => {
  assert.ok(withinDirectory("/project", "/project/plan.md"))
  assert.ok(withinDirectory("/project", "/project/config/plan.md"))
  assert.equal(withinDirectory("/project", "/project"), "")
  assert.equal(withinDirectory("/project", "/project/../outside.md"), false)
  assert.equal(withinDirectory("/project", "/other/plan.md"), false)
})

test("readDocument resolves a relative path through the session directory only when needed", async t => {
  const directory = await folder(t)
  const file = path.join(directory, "plan.md")
  await writeFile(file, "# Plan\n")
  let calls = 0
  const source = await readDocument("plan.md", async () => (calls++, directory), signal())
  assert.equal(calls, 1)
  assert.equal(source.text, "# Plan\n")
  assert.equal(source.filePath, file)
  assert.equal(source.snapshot, "source/plan.md")
  assert.match(source.sourceHash, /^[a-f0-9]{64}$/)
  await readDocument(file, () => { throw new Error("must not resolve") }, signal())
  assert.equal(calls, 1)
})

test("readDocument rejects oversized, binary and non-UTF-8 files with the existing messages", async t => {
  const directory = await folder(t)
  const relative = name => path.join(directory, name)
  await writeFile(relative("large.txt"), "x".repeat(maxDocumentBytes + 1))
  await writeFile(relative("binary.txt"), Buffer.from([65, 0, 66]))
  await writeFile(relative("latin1.txt"), Buffer.from([0x41, 0xff, 0x42]))
  await mkdir(relative("directory.md"))
  for (const [name, message] of [
    ["large.txt", /larger than 2 MiB/],
    ["binary.txt", /binary content/],
    ["latin1.txt", /Use a UTF-8 text file/],
    ["directory.md", /not a file/],
    ["missing.md", /file not found/],
    ["main.ts", /Choose a supported text or config file/],
  ]) {
    await assert.rejects(readDocument(name, () => directory, signal()), message)
  }
})

test("readDocument rejects remote targets before touching the filesystem", async () => {
  await assert.rejects(readDocument("https://example.com/plan.md", () => "/project", signal()), /Use a local file path/)
})

test("readDocument unwraps a quoted target", async t => {
  const directory = await folder(t)
  await writeFile(path.join(directory, "plan.md"), "# Quoted\n")
  const source = await readDocument('"plan.md"', () => directory, signal())
  assert.equal(source.text, "# Quoted\n")
})
