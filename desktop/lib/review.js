// Review and note records as the session store holds them, and the document's blocks.
// Offsets are UTF-16 indices into the review's snapshot text; a diagram note also
// carries its `--targets` index. Pure: Node tests require this file directly.

const WHAT = "what?"

// The reviewer's toolbar, in its order and with its keys. An entry without `kind` saves no note.
const presets = [
  { id: "good", glyph: "👍", key: "a", kind: "looks_good", body: "" },
  { id: "comment", glyph: "💬", key: "c", kind: "comment" },
  { id: "done", glyph: "✅", key: "Enter", kind: "comment", body: "done" },
  { id: "get", glyph: "👌", key: "g", kind: "comment", body: "get" },
  { id: "what", glyph: "❓", key: "w", kind: "comment", body: WHAT },
  { id: "delete", glyph: "✗", key: "d", kind: "delete", body: "" },
  { id: "copy", glyph: "⧉", key: "y" },
]

const presetForKey = key => presets.find(preset => preset.key === key || preset.key === String(key).toLowerCase())

// The glyph a saved note shows: its preset's when the body is a preset body.
function glyph(note) {
  if (note.kind === "looks_good") return "👍"
  if (note.kind === "delete") return "✗"
  return presets.find(preset => preset.kind === "comment" && preset.body === note.body.trim())?.glyph ?? "💬"
}

// One review per reply, selection or document version in a session.
function sourceKey(source) {
  if (source.filePath) return `document:${source.filePath}:${source.sourceHash}`
  if (source.selection) return `selection:${source.text}`
  return `reply:${source.id}`
}

function snapshotName(source) {
  return source.snapshot ?? (source.selection ? "selection.md" : source.progress ? "progress-update.md" : "last-reply.md")
}

function createReview(source, { id, now }) {
  return {
    id, key: sourceKey(source), opened: now, snapshot: snapshotName(source), text: source.text,
    source: {
      ...(source.id ? { id: source.id } : {}),
      ...(source.filePath ? { filePath: source.filePath, sourceHash: source.sourceHash } : {}),
      ...(source.selection ? { selection: true } : {}),
      ...(source.progress ? { progress: true } : {}),
    },
    notes: [],
  }
}

const ordered = notes => [...notes].sort((a, b) => a.start - b.start || a.end - b.end || a.created - b.created)
const pending = notes => ordered(notes).filter(note => !note.sent)

function addNote(review, note) {
  review.notes.push({ ...note, body: note.body ?? "" })
}

function editNote(review, id, body) {
  const note = review.notes.find(note => note.id === id)
  if (!note) return
  note.body = body
  // An edited note is new feedback, as in the reviewer.
  note.sent = false
}

function removeNote(review, id) {
  const index = review.notes.findIndex(note => note.id === id)
  if (index >= 0) review.notes.splice(index, 1)
}

// Mark what was delivered: a note edited while the send was under way stays pending.
function markSent(review, sent) {
  for (const note of review.notes) if (sent.some(item => item.id === note.id && item.body === note.body)) note.sent = true
}

// The RPC's note shape, in document order.
function exported(notes) {
  return notes.map(note => note.target === undefined
    ? { start: note.start, end: note.end, kind: note.kind, body: note.body }
    : { target: note.target, kind: note.kind, body: note.body })
}

// Closed reviews keep unsent notes for recovery; a session retains the newest `limit` of them.
function prune(reviews, open, limit = 12) {
  const closed = reviews.filter(review => !open.includes(review.id)).sort((a, b) => b.opened - a.opened)
  const dropped = new Set([
    ...closed.filter(review => !review.notes.some(note => !note.sent)),
    ...closed.filter(review => review.notes.some(note => !note.sent)).slice(limit),
  ].map(review => review.id))
  return reviews.filter(review => !dropped.has(review.id))
}

function title(review) {
  if (review.source.filePath) return review.source.filePath.split(/[\\/]/).pop()
  const line = review.text.split("\n").map(line => line.replace(/[#*_`>]+/g, "").trim()).find(Boolean) ?? ""
  return line.length > 40 ? `${line.slice(0, 39)}…` : line || "Annotate"
}

// Top-level Markdown blocks with their source ranges: a fenced block is one block even
// across blank lines, a heading stands alone, and other lines group until a blank line.
function blocks(text) {
  const lines = []
  for (let start = 0; start <= text.length;) {
    const newline = text.indexOf("\n", start)
    const end = newline < 0 ? text.length : newline
    lines.push({ start, end, text: text.slice(start, end) })
    if (newline < 0) break
    start = newline + 1
  }
  const result = []
  let current
  const close = () => {
    if (current) result.push(current)
    current = undefined
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const fence = /^ {0,3}(`{3,}|~{3,})\s*([\w-]*)/.exec(line.text)
    if (fence) {
      close()
      const marker = fence[1]
      let last = index
      while (++last < lines.length) {
        if (new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[last].text)) break
      }
      last = Math.min(last, lines.length - 1)
      result.push({ start: line.start, end: lines[last].end, kind: fence[2] === "mermaid" ? "mermaid" : "code" })
      index = last
      continue
    }
    if (!line.text.trim()) {
      close()
      continue
    }
    if (/^ {0,3}#{1,6}(\s|$)/.test(line.text)) {
      close()
      result.push({ start: line.start, end: line.end, kind: "heading" })
      continue
    }
    if (current) current.end = line.end
    else current = { start: line.start, end: line.end, kind: "text" }
  }
  close()
  return result.map((block, index) => ({ ...block, index, text: text.slice(block.start, block.end) }))
}

// UTF-8 byte length of a UTF-16 slice: the host's Markdown highlights count bytes.
function utf8Length(text) {
  let bytes = 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code < 0xdc00 && index + 1 < text.length) { bytes += 4; index++ }
    else bytes += 3
  }
  return bytes
}

// The block's highlight ranges for its range notes, clamped to the block, in its bytes.
/** @returns {{ start: number, end: number, kind: "match" | "current" }[]} */
function highlights(block, notes, active) {
  const ranges = []
  for (const note of notes) {
    if (note.target !== undefined) continue
    const start = Math.max(note.start, block.start), end = Math.min(note.end, block.end)
    if (start >= end) continue
    const from = utf8Length(block.text.slice(0, start - block.start))
    ranges.push({ start: from, end: from + utf8Length(block.text.slice(start - block.start, end - block.start)), kind: /** @type {"match" | "current"} */ (note.id === active ? "current" : "match") })
  }
  return ranges
}

const notesIn = (block, notes, targets = []) => notes.filter(note => note.target === undefined
  ? note.start < block.end && note.end > block.start
  : targets[note.target] !== undefined && targets[note.target].start >= block.start && targets[note.target].start < block.end)

// A selection inside a block's source; without one, the block's text minus outer whitespace.
function range(block, selection) {
  if (selection && selection.end > selection.start) {
    return { start: block.start + selection.start, end: block.start + selection.end }
  }
  const lead = block.text.length - block.text.trimStart().length
  return { start: block.start + lead, end: block.start + block.text.trimEnd().length }
}

function lineOf(text, offset) {
  let line = 1
  for (let index = text.indexOf("\n"); index >= 0 && index < offset; index = text.indexOf("\n", index + 1)) line++
  return line
}

module.exports = {
  WHAT, presets, presetForKey, glyph, sourceKey, snapshotName, createReview, ordered, pending,
  addNote, editNote, removeNote, markSent, exported, prune, title, blocks, utf8Length, highlights,
  notesIn, range, lineOf,
}
