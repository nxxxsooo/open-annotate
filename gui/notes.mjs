// Review and note records as the session store holds them. Offsets are UTF-16 indices
// into the review's snapshot text; a diagram note also carries its `--targets` index.

export const WHAT = "what?"

// The reviewer's toolbar, in its order and with its keys. An entry without `kind` saves no note.
export const presets = [
  { id: "good", glyph: "👍", key: "a", kind: "looks_good", body: "" },
  { id: "comment", glyph: "💬", key: "c", kind: "comment" },
  { id: "done", glyph: "✅", key: "Enter", kind: "comment", body: "done" },
  { id: "get", glyph: "👌", key: "g", kind: "comment", body: "get" },
  { id: "what", glyph: "❓", key: "w", kind: "comment", body: WHAT },
  { id: "delete", glyph: "✗", key: "d", kind: "delete", body: "" },
  { id: "copy", glyph: "⧉", key: "y" },
]

export function presetFor(event) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
  return presets.find(preset => preset.key === event.key || preset.key === event.key.toLowerCase())
}

// The glyph a saved note shows: its preset's when the body is a preset body.
export function glyph(note) {
  if (note.kind === "looks_good") return "👍"
  if (note.kind === "delete") return "✗"
  return presets.find(preset => preset.kind === "comment" && preset.body === note.body.trim())?.glyph ?? "💬"
}

// One review per reply, selection or document version in a session.
export function sourceKey(source) {
  if (source.filePath) return `document:${source.filePath}:${source.sourceHash}`
  if (source.selection) return `selection:${source.text}`
  return `reply:${source.id}`
}

export function snapshotName(source) {
  return source.snapshot ?? (source.selection ? "selection.md" : source.progress ? "progress-update.md" : "last-reply.md")
}

export function createReview(source, { id, now }) {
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

export const ordered = notes => [...notes].sort((a, b) => a.start - b.start || a.end - b.end || a.created - b.created)
export const pending = notes => ordered(notes).filter(note => !note.sent)

export function addNote(review, note) {
  review.notes.push({ ...note, body: note.body ?? "" })
}

export function editNote(review, id, body) {
  const note = review.notes.find(note => note.id === id)
  if (!note) return
  note.body = body
  // An edited note is new feedback, as in the reviewer.
  note.sent = false
}

export function removeNote(review, id) {
  const index = review.notes.findIndex(note => note.id === id)
  if (index >= 0) review.notes.splice(index, 1)
}

// Mark what was delivered: a note edited while the send was under way stays pending.
export function markSent(review, sent) {
  for (const note of review.notes) if (sent.some(item => item.id === note.id && item.body === note.body)) note.sent = true
}

// The RPC's note shape, in document order.
export function exported(notes) {
  return notes.map(note => note.target === undefined
    ? { start: note.start, end: note.end, kind: note.kind, body: note.body }
    : { target: note.target, kind: note.kind, body: note.body })
}

// Closed reviews keep unsent notes for recovery; a session retains the newest `limit` of them.
export function prune(reviews, open, limit = 12) {
  const closed = reviews.filter(review => !open.includes(review.id)).sort((a, b) => b.opened - a.opened)
  const dropped = new Set([
    ...closed.filter(review => !review.notes.some(note => !note.sent)),
    ...closed.filter(review => review.notes.some(note => !note.sent)).slice(limit),
  ].map(review => review.id))
  for (let index = reviews.length - 1; index >= 0; index--) if (dropped.has(reviews[index].id)) reviews.splice(index, 1)
}

export function title(review) {
  if (review.source.filePath) return review.source.filePath.split(/[\\/]/).pop()
  const line = review.text.split("\n").map(line => line.replace(/[#*_`>]+/g, "").trim()).find(Boolean) ?? ""
  return line.length > 28 ? `${line.slice(0, 27)}…` : line || "Annotate"
}
