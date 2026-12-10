import assert from "node:assert/strict"
import { test } from "node:test"
import {
  addNote, createReview, editNote, exported, glyph, markSent, ordered, pending, presetFor, presets, prune, removeNote,
  snapshotName, sourceKey, title,
} from "./notes.mjs"

const note = (id, start, extra = {}) => ({ id, start, end: start + 3, kind: "comment", body: "x", created: start, ...extra })

test("the presets are the reviewer's toolbar, in its order and with its keys", () => {
  assert.deepEqual(presets.map(preset => [preset.glyph, preset.key, preset.kind, preset.body]), [
    ["👍", "a", "looks_good", ""], ["💬", "c", "comment", undefined], ["✅", "Enter", "comment", "done"],
    ["👌", "g", "comment", "get"], ["❓", "w", "comment", "what?"], ["✗", "d", "delete", ""], ["⧉", "y", undefined, undefined],
  ])
  assert.equal(presetFor({ key: "W" }).id, "what")
  assert.equal(presetFor({ key: "Enter" }).id, "done")
  assert.equal(presetFor({ key: "a", metaKey: true }), undefined)
  assert.equal(presetFor({ key: "a", isComposing: true }), undefined, "an input method keeps its keys")
  assert.equal(presetFor({ key: "x" }), undefined)
})

test("a saved note shows its preset's glyph", () => {
  assert.deepEqual(
    [note("a", 0, { kind: "looks_good", body: "" }), note("b", 0, { kind: "delete" }), note("c", 0, { body: "done" }),
      note("d", 0, { body: " get " }), note("e", 0, { body: "what?" }), note("f", 0, { body: "anything else" })].map(glyph),
    ["👍", "✗", "✅", "👌", "❓", "💬"],
  )
})

test("a review is keyed by its reply, document version or selected text and named as the reviewer names it", () => {
  const reply = { id: "msg_1", text: "## Plan\n\nBody" }
  const document = { text: "x", filePath: "/work/docs/plan.md", sourceHash: "abc", snapshot: "source/plan.md" }
  assert.equal(sourceKey(reply), "reply:msg_1")
  assert.equal(sourceKey(document), "document:/work/docs/plan.md:abc")
  assert.equal(sourceKey({ text: "picked", selection: true }), "selection:picked")
  assert.deepEqual([reply, { ...reply, progress: true }, { text: "t", selection: true }, document].map(snapshotName),
    ["last-reply.md", "progress-update.md", "selection.md", "source/plan.md"])
  const review = createReview(document, { id: "r1", now: 5 })
  assert.deepEqual(review, {
    id: "r1", key: "document:/work/docs/plan.md:abc", opened: 5, snapshot: "source/plan.md", text: "x",
    source: { filePath: "/work/docs/plan.md", sourceHash: "abc" }, notes: [],
  })
  assert.equal(title(review), "plan.md")
  assert.equal(title(createReview(reply, { id: "r2", now: 5 })), "Plan")
  assert.equal(title(createReview({ id: "m", text: "A very long first line that keeps going on" }, { id: "r3", now: 5 })), "A very long first line that…")
})

test("notes keep document order; editing a sent note makes it pending again", () => {
  const review = createReview({ id: "m", text: "0123456789" }, { id: "r", now: 1 })
  addNote(review, note("late", 6))
  addNote(review, note("early", 1))
  addNote(review, { ...note("diagram", 3), target: 2, label: "node A" })
  assert.deepEqual(ordered(review.notes).map(item => item.id), ["early", "diagram", "late"])
  markSent(review, [{ id: "early", body: "x" }, { id: "late", body: "edited while sending" }])
  assert.deepEqual(pending(review.notes).map(item => item.id), ["diagram", "late"])
  markSent(review, [{ id: "late", body: "x" }])
  assert.deepEqual(pending(review.notes).map(item => item.id), ["diagram"])
  editNote(review, "early", "changed")
  assert.deepEqual(pending(review.notes).map(item => [item.id, item.body]), [["early", "changed"], ["diagram", "x"]])
  assert.deepEqual(exported(pending(review.notes)), [
    { start: 1, end: 4, kind: "comment", body: "changed" }, { target: 2, kind: "comment", body: "x" },
  ])
  removeNote(review, "early")
  assert.deepEqual(review.notes.map(item => item.id), ["late", "diagram"])
})

test("closing keeps reviews with unsent notes, newest first, and drops the rest", () => {
  const review = (id, opened, notes) => ({ id, opened, notes })
  const reviews = [
    review("open-empty", 1, []), review("closed-empty", 2, []), review("closed-sent", 3, [note("s", 0, { sent: true })]),
    review("closed-old", 4, [note("o", 0)]), review("closed-new", 5, [note("n", 0)]),
  ]
  prune(reviews, ["open-empty"], 1)
  assert.deepEqual(reviews.map(item => item.id), ["open-empty", "closed-new"])
})
