type TimelineEntry = {
  seqEnd: number;
  turnId?: string;
  item: { type: string; text?: string; messageId?: string };
};

// Entries are chronological. Paseo merges adjacent deltas of a projected message,
// but providers can emit multiple assistant rows as tools and messages alternate.
export function latestReply(entries: readonly TimelineEntry[], activeTurnId?: string) {
  let latest: { id: number; text: string } | undefined;
  let current: { turnId?: string; messageId?: string; text: string } | undefined;
  for (const { item, turnId, seqEnd } of entries) {
    if (activeTurnId !== undefined && turnId === activeTurnId) continue;
    if (item.type === "user_message" || item.type === "tool_call") current = undefined;
    if (item.type !== "assistant_message" || typeof item.text !== "string") continue;
    if (!current || current.turnId !== turnId ||
        (item.messageId !== undefined && current.messageId !== item.messageId)) {
      current = { turnId, messageId: item.messageId, text: "" };
    }
    current.text += item.text;
    if (current.text.trim()) latest = { id: seqEnd, text: current.text };
  }
  return latest;
}
