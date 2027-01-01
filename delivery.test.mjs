import assert from "node:assert/strict"
import { test } from "node:test"
import { annotationCount, feedbackInput, feedbackSubject, whatNote, whatSkills } from "./delivery.mjs"

test("feedback is delivered as a steered prompt that resumes by default", () => {
  assert.deepEqual(feedbackInput({ sessionID: "ses_1", id: "msg_1", text: "Feedback" }), {
    sessionID: "ses_1", id: "msg_1", text: "Feedback", delivery: "steer", resume: true,
  })
  assert.equal(feedbackInput({ resume: false }).resume, false)
})

test("the subject names the document snapshot, the selection or the reply", () => {
  assert.equal(feedbackSubject({ filePath: "/project/plan.md", sourceHash: "abc123" }),
    "Here are my annotations on the document \"/project/plan.md\". Please apply the feedback to that file.\nThe annotations are based on a snapshot taken when the document was opened (SHA-256: abc123). Re-read the file and check the quoted text before editing.")
  assert.equal(feedbackSubject({ selection: true }),
    "Here are my annotations on text I selected in this session. Please address the feedback.")
  assert.equal(feedbackSubject({ id: "msg_1", progress: true }),
    "Here are my annotations on your progress update msg_1. Please address the feedback.")
  assert.equal(feedbackSubject({ id: "msg_2" }),
    "Here are my annotations on your reply msg_2. Please address the feedback.")
})

test("annotationCount counts exported sections only", () => {
  assert.equal(annotationCount("# Annotations on plan.md\n\n## Annotation 1\nA\n\n## Annotation 2\nB\n"), 2)
  assert.equal(annotationCount("# Annotations on plan.md\n"), 0)
})

test("whatNote matches the explicit explanation request", () => {
  assert.equal(whatNote.test("## Annotation 1\nComment on: Alpha\n> what?"), true)
  assert.equal(whatNote.test("Comment on: Alpha\n> what"), false)
})

test("whatSkills resolves the explanation skill only for a what? note", async () => {
  const calls = []
  const client = {
    session: { async get(input, options) {
      calls.push(["session", input, options])
      return { location: { directory: "/project" } }
    } },
    skill: { async list(input, options) {
      calls.push(["skill", input, options])
      return { data: [{ id: "what" }, { id: "other" }] }
    } },
  }
  const note = "Comment on: Alpha\n> what?"
  const signal = new AbortController().signal
  assert.deepEqual(await whatSkills(client, undefined, note, "ses_1", signal), [{ id: "what" }])
  assert.deepEqual(calls[0][1], { sessionID: "ses_1" })
  assert.deepEqual(calls[1][1], { location: { directory: "/project" } })
  assert.equal(calls[1][2].signal, signal)
  assert.deepEqual(await whatSkills(client, "other", note, "ses_1", signal), [{ id: "other" }])
  assert.deepEqual(await whatSkills(client, false, note, "ses_1", signal), [])
  assert.deepEqual(await whatSkills(client, undefined, "Comment on: Alpha", "ses_1", signal), [])
  await assert.rejects(whatSkills(client, "missing", note, "ses_1", signal), /Can't find the "missing" skill/)
  await assert.rejects(whatSkills(client, " ", note, "ses_1", signal), /Set the whatSkill option/)
})

test("an unconfigured what? note stays silent when the default skill is absent", async () => {
  const client = {
    session: { async get() { return {} } },
    skill: { async list() { return { data: [] } } },
  }
  assert.deepEqual(await whatSkills(client, undefined, "Comment on: Alpha\n> what?", "ses_1", new AbortController().signal), [])
})
