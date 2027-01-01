// Interrupted turns retain the completed text visible in the transcript.
export function finishedAssistant(message) {
  if (message.type !== "assistant" || message.time.completed === undefined) return false
  if (message.error?.type === "aborted") return true
  return !message.error && message.finish !== "error"
}

export function selectReply(messages) {
  return eligibleReplies(messages)[0]
}

// Agents answer injected notices with a bare HTML comment, which renders as nothing.
const visible = text => text.replace(/<!--[\s\S]*?-->/g, "").trim() !== ""

// Completed assistant text, newest first. Mid-turn progress updates (finish "tool-calls")
// are text the user can read in the transcript, so pick and selection include them.
export function textMessages(messages) {
  const texts = []
  const newest = [...messages].sort((a, b) =>
    b.time.created - a.time.created || b.id.localeCompare(a.id),
  )
  for (const message of newest) {
    if (!finishedAssistant(message) || message.finish === "content-filter") continue
    const text = message.content.filter(part => part.type === "text").map(part => part.text).join("\n\n")
    if (visible(text)) {
      texts.push({ id: message.id, text, progress: message.finish === "tool-calls", created: message.time.created })
    }
  }
  return texts
}

export function eligibleReplies(messages) {
  return textMessages(messages).filter(message => !message.progress).map(({ id, text }) => ({ id, text }))
}

// OpenCode 2.2.0 compresses API responses at roughly 80 KB/s, so a page of long
// replies took 10–30 s; uncompressed, the same local page arrives in milliseconds.
export const uncompressed = { "accept-encoding": "identity" }

// Walk the session-scoped history newest first; the UI cache holds only a recent page.
export async function* history(client, sessionID, signal) {
  const seen = new Set()
  let cursor
  do {
    signal.throwIfAborted()
    const page = await client.message.list({
      sessionID, type: "assistant", limit: 50,
      ...(cursor ? { cursor } : { order: "desc" }),
    }, { signal, headers: uncompressed })
    yield page.data
    cursor = page.cursor?.next
    if (cursor && seen.has(cursor)) throw new Error("Session history returned a repeated page cursor.")
    seen.add(cursor)
  } while (cursor)
}

export async function latestReply(client, sessionID, signal) {
  for await (const page of history(client, sessionID, signal)) {
    const [reply] = eligibleReplies(page)
    if (reply) return reply
  }
}

export async function recentTexts(client, sessionID, signal, limit) {
  const texts = new Map()
  for await (const page of history(client, sessionID, signal)) {
    for (const message of textMessages(page)) {
      texts.set(message.id, message)
      if (texts.size >= limit) return [...texts.values()]
    }
  }
  return [...texts.values()]
}

// Rendered transcript text drops Markdown markers and rewraps lines, so compare letters
// and digits only.
export const compact = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
export const preview = (text, length) => {
  const line = text.replace(/[#*_`>]+/g, "").replace(/\s+/g, " ").trim()
  return line.length > length ? `${line.slice(0, length - 1)}…` : line
}
