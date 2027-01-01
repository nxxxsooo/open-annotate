// Explicitly sent feedback starts an idle session or reaches a running turn's next
// processing boundary. Queueing based on cached status can leave it waiting for a
// later turn. Tests may suppress execution while exercising the real API.
export function feedbackInput(input) {
  return { ...input, delivery: "steer", resume: input.resume ?? true }
}

export function feedbackSubject(source) {
  return source.filePath
    ? `Here are my annotations on the document ${JSON.stringify(source.filePath)}. Please apply the feedback to that file.\nThe annotations are based on a snapshot taken when the document was opened (SHA-256: ${source.sourceHash}). Re-read the file and check the quoted text before editing.`
    : source.selection
      ? "Here are my annotations on text I selected in this session. Please address the feedback."
      : `Here are my annotations on your ${source.progress ? "progress update" : "reply"} ${source.id}. Please address the feedback.`
}

export const annotationCount = feedback => (feedback.match(/^## Annotation /gm) ?? []).length

// A "what?" note asks for an explanation. The configured skill (default: what) can hold
// pending work while the agent explains; without it, the TUI's instruction stands alone.
export const whatNote = /^Comment on: .*\n> what\?$/m

export async function whatSkills(client, option, feedback, sessionID, signal) {
  if (option === false || !whatNote.test(feedback)) return []
  if (option !== undefined && (typeof option !== "string" || !option.trim())) {
    throw new Error('Set the whatSkill option to a skill ID or false.')
  }
  const id = option?.trim() ?? "what"
  const session = await client.session.get({ sessionID }, { signal })
  const directory = session.location?.directory
  const { data } = await client.skill.list(directory ? { location: { directory } } : {}, { signal })
  if (data.some(skill => skill.id === id)) return [{ id }]
  if (option !== undefined) throw new Error(`Can't find the "${id}" skill set as whatSkill. Install it, or set whatSkill to false.`)
  return []
}
