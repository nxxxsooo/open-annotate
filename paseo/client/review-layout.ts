import type {
  PluginComposer, PluginTabLocation, PluginWorkspaceLayout,
} from "@getpaseo/plugin/client";
import type { ReviewPlacement } from "../shared/settings.ts";

const chatPanel = "paseo/agent";
const terminalPanel = "paseo/terminal";

function reviewerTab(layout: PluginWorkspaceLayout, terminalId: string) {
  return layout.get().tabs.find((tab) => tab.panelId === terminalPanel && tab.params.terminalId === terminalId);
}

export function showReviewer(layout: PluginWorkspaceLayout, agentId: string, terminalId: string, mode: ReviewPlacement) {
  const chat = layout.open({ panelId: chatPanel, params: { agentId } });
  const placement = !chat.paneId ? undefined : mode === "cover"
    ? { type: "pane", paneId: chat.paneId } as const
    : { type: "split", paneId: chat.paneId, side: "right", size: 0.5 } as const;
  const existing = reviewerTab(layout, terminalId);
  const opened = layout.open({ panelId: terminalPanel, params: { terminalId } }, { placement });
  const location = existing && placement && (placement.type === "split" || opened.paneId !== placement.paneId)
    ? layout.move(opened.tabId, placement) : opened;
  layout.focus(location.tabId);
  return location;
}

export function closeReviewer(
  layout: PluginWorkspaceLayout, agentId: string, terminalId: string, mode: ReviewPlacement, location?: PluginTabLocation,
) {
  const tab = reviewerTab(layout, terminalId);
  if (tab) layout.close(tab.id);
  if (mode === "cover") {
    if (location?.paneId) layout.open({ panelId: chatPanel, params: { agentId } });
    return;
  }
  // Paseo normally prunes the empty split. Only remove our own pane if it remains empty.
  const pane = layout.get().panes.find(({ id }) => id === location?.paneId);
  if (pane?.kind === "main" && pane.tabIds.length === 0) layout.closePane(pane.id);
}

export function stageFeedback(composer: Pick<PluginComposer, "prompt" | "setPrompt">, text: string) {
  const prompt = composer.prompt;
  // A retry after the text was inserted but before the release RPC can reuse this draft.
  if (prompt.trimEnd() === text || prompt.trimEnd().endsWith(`\n\n${text}`)) return;
  const separator = prompt.endsWith("\n\n") ? "" : prompt.endsWith("\n") ? "\n" : "\n\n";
  composer.setPrompt(prompt.trim() ? `${prompt}${separator}${text}` : text);
}
