import assert from "node:assert/strict"
import { test } from "node:test"
import {
  compact, eligibleReplies, finishedAssistant, latestReply, preview, recentTexts, selectReply,
  textMessages, uncompressed,
} from "./replies.mjs"

function reply(id, text, extra = {}) {
  return {
    id, type: "assistant", time: { created: 100, completed: 101 },
    agent: "build", model: { providerID: "fixture", id: "fixture" },
    finish: "stop", content: [{ type: "text", text }], ...extra,
  }
}

function client(pages) {
  const requests = []
  return {
    requests,
    message: { async list(input, options) {
      requests.push({ input, options })
      return pages[requests.length - 1]
    } },
  }
}

const signal = () => new AbortController().signal

test("finished replies are eligible and selectReply ignores streaming, intermediate and failed output", () => {
  const messages = [
    reply("msg_old", "Older", { time: { created: 1, completed: 2 } }),
    reply("msg_final", "First", { content: [
      { type: "reasoning", text: "Private reasoning" },
      { type: "text", text: "First" }, { type: "text", text: "第二段" },
    ] }),
    reply("msg_tools", "Working…", { time: { created: 200, completed: 201 }, finish: "tool-calls" }),
    reply("msg_error", "Broken", { time: { created: 300, completed: 301 }, finish: "error", error: {} }),
    reply("msg_live", "Not finished", { time: { created: 400 } }),
  ]
  assert.deepEqual(selectReply(messages), { id: "msg_final", text: "First\n\n第二段" })
  assert.equal(selectReply([messages.at(-1)]), undefined)
  assert.equal(finishedAssistant(reply("progress", "Text", { finish: "tool-calls" })), true)
  assert.equal(finishedAssistant(reply("aborted", "Text", { finish: "error", error: { type: "aborted" } })), true)
  assert.equal(finishedAssistant({ type: "user", text: "Text" }), false)
})

test("textMessages keeps readable progress updates newest first while eligibleReplies drops them", () => {
  const messages = [
    reply("msg_a", "Older"),
    reply("msg_b", "Progress", { finish: "tool-calls", time: { created: 200, completed: 201 } }),
    reply("msg_c", "Filtered", { finish: "content-filter", time: { created: 300, completed: 301 } }),
    reply("msg_d", "Newest", { time: { created: 400, completed: 401 } }),
    reply("msg_e", "   ", { time: { created: 500, completed: 501 } }),
  ]
  assert.deepEqual(textMessages(messages).map(text => text.id), ["msg_d", "msg_b", "msg_a"])
  assert.equal(textMessages(messages)[1].progress, true)
  assert.deepEqual(eligibleReplies(messages), [{ id: "msg_d", text: "Newest" }, { id: "msg_a", text: "Older" }])
})

test("replies holding only HTML comments are skipped and other comments stay in the text", async () => {
  const silent = reply("msg_silent", "<!-- -->", { time: { created: 200, completed: 201 } })
  const mixed = reply("msg_mixed", "<!-- note -->\nDone", { time: { created: 150, completed: 151 } })
  assert.equal(selectReply([silent]), undefined)
  assert.equal(selectReply([reply("msg_multi", "<!-- a\nb -->\n\n<!-- -->")]), undefined)
  assert.deepEqual(textMessages([silent, mixed]).map(text => text.id), ["msg_mixed"])
  assert.deepEqual(selectReply([silent, mixed]), { id: "msg_mixed", text: "<!-- note -->\nDone" })
  const fixture = client([{ data: [silent], cursor: { next: "page_2" } }, { data: [reply("msg_final", "Done")] }])
  assert.deepEqual(await latestReply(fixture, "ses_1", signal()), { id: "msg_final", text: "Done" })
})

test("latestReply pages the session history newest first with identity encoding", async () => {
  const fixture = client([
    { data: [reply("msg_progress", "Working", { finish: "tool-calls" })], cursor: { next: "page_2" } },
    { data: [reply("msg_final", "Done")] },
  ])
  assert.deepEqual(await latestReply(fixture, "ses_1", signal()), { id: "msg_final", text: "Done" })
  assert.equal(fixture.requests.length, 2)
  assert.deepEqual(fixture.requests[0].input, { sessionID: "ses_1", type: "assistant", limit: 50, order: "desc" })
  assert.equal(fixture.requests[1].input.cursor, "page_2")
  for (const request of fixture.requests) assert.deepEqual(request.options.headers, uncompressed)
})

test("recentTexts follows cursors, keeps the newest per id and stops at the limit", async () => {
  const fixture = client([
    { data: [
      reply("msg_a", "One", { time: { created: 10, completed: 11 } }),
      reply("msg_b", "Two", { time: { created: 20, completed: 21 } }),
    ], cursor: { next: "page_2" } },
    { data: [
      reply("msg_b", "Two again", { time: { created: 20, completed: 21 } }),
      reply("msg_c", "Three", { time: { created: 30, completed: 31 } }),
    ] },
  ])
  const texts = await recentTexts(fixture, "ses_1", signal(), 3)
  assert.deepEqual(texts.map(text => text.id), ["msg_b", "msg_a", "msg_c"])
})

test("a repeated history cursor fails instead of looping", async () => {
  const fixture = client([
    { data: [reply("msg_a", "One", { finish: "tool-calls" })], cursor: { next: "page_2" } },
    { data: [reply("msg_b", "Two", { finish: "tool-calls" })], cursor: { next: "page_2" } },
  ])
  await assert.rejects(latestReply(fixture, "ses_1", signal()), /repeated page cursor/)
})

test("compact and preview compare rendered text without Markdown noise", () => {
  assert.equal(compact("ＡＢ c-1!"), "abc1")
  assert.equal(compact("**粗体** 与 emoji 🎉"), "粗体与emoji")
  assert.equal(preview("## Hello   *world*", 60), "Hello world")
  assert.equal(preview("x".repeat(20), 10), "xxxxxxxxx…")
})
