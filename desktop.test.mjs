import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import { createRequire } from "node:module"
import test from "node:test"
import { render, target } from "./scripts/build-desktop.mjs"

const require = createRequire(import.meta.url)
const review = require("./desktop/lib/review.js")
const { query } = require("./desktop/lib/client.js")

test("desktop/lib/shared.js matches the root modules", async () => {
  assert.equal(await readFile(target, "utf8"), await render(), "run node scripts/build-desktop.mjs")
})

test("every locale has the English keys", async () => {
  const en = JSON.parse(await readFile(new URL("./desktop/locales/en.json", import.meta.url), "utf8"))
  for (const file of await readdir(new URL("./desktop/locales/", import.meta.url))) {
    const catalog = JSON.parse(await readFile(new URL(`./desktop/locales/${file}`, import.meta.url), "utf8"))
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort(), file)
  }
})

test("blocks keep fences whole and headings alone", () => {
  const text = "# Title\nIntro line\nsecond line\n\n```mermaid\nflowchart LR\n\n  A --> B\n```\n\n- one\n- two\n"
  const blocks = review.blocks(text)
  assert.deepEqual(blocks.map(block => [block.kind, block.text]), [
    ["heading", "# Title"],
    ["text", "Intro line\nsecond line"],
    ["mermaid", "```mermaid\nflowchart LR\n\n  A --> B\n```"],
    ["text", "- one\n- two"],
  ])
  for (const block of blocks) assert.equal(text.slice(block.start, block.end), block.text)
})

test("an unclosed fence runs to the end", () => {
  const blocks = review.blocks("text\n\n```sh\necho hi\n")
  assert.deepEqual(blocks.map(block => block.kind), ["text", "code"])
  assert.equal(blocks[1].text, "```sh\necho hi\n")
})

test("range takes the selection or the trimmed block", () => {
  const [, block] = review.blocks("# H\n\n  body text  \n")
  assert.deepEqual(review.range(block, { start: 2, end: 6 }), { start: block.start + 2, end: block.start + 6 })
  assert.deepEqual(review.range(block, { start: 3, end: 3 }), { start: block.start + 2, end: block.start + 11 })
})

test("highlights clamp to the block and count UTF-8 bytes", () => {
  const text = "中文 😀 ab\n\nnext"
  const [first, second] = review.blocks(text)
  const notes = [
    { id: "n1", start: 3, end: 5 },
    { id: "n2", start: 6, end: 14 },
    { id: "n3", target: 0 },
  ]
  assert.deepEqual(review.highlights(first, notes, "n2"), [
    { start: 7, end: 11, kind: "match" },
    { start: 12, end: 14, kind: "current" },
  ])
  assert.deepEqual(review.highlights(second, notes), [{ start: 0, end: 4, kind: "match" }])
})

test("notesIn places diagram notes by their target", () => {
  const blocks = review.blocks("a\n\nb")
  const notes = [{ id: "x", target: 0 }, { id: "y", start: 0, end: 1 }]
  assert.deepEqual(review.notesIn(blocks[1], notes, [{ start: 3 }]).map(note => note.id), ["x"])
  assert.deepEqual(review.notesIn(blocks[0], notes, [{ start: 3 }]).map(note => note.id), ["y"])
})

test("prune keeps the open review and the newest unsent closed ones", () => {
  const make = (id, opened, sent) => ({ id, opened, notes: [{ sent }] })
  const kept = review.prune([make("open", 0, true), make("old", 1, false), make("new", 2, false), make("done", 3, true)], ["open"], 1)
  assert.deepEqual(kept.map(item => item.id), ["open", "new"])
})

test("presets resolve by key", () => {
  assert.equal(review.presetForKey("A").id, "good")
  assert.equal(review.presetForKey("Enter").id, "done")
  assert.equal(review.presetForKey("x"), undefined)
})

test("query encodes location as the server reads it", () => {
  assert.equal(query({ query: "a b", limit: 5, cursor: undefined, location: { directory: "/w d" } }),
    "?query=a%20b&limit=5&location[directory]=%2Fw%20d")
})
