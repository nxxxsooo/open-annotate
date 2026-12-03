import type { PluginAgentCommandContext, PluginClientContext } from "@getpaseo/plugin/client";
import { clearFocusedTerminals, ReviewPanel } from "./client/review-panel.tsx";
import { startReview } from "./shared/review.ts";

const icon = "Highlighter";
const panelId = "review";

async function openReview({ agent, workspace, rpc, openPanel }: PluginAgentCommandContext, path?: string) {
  try {
    await rpc(startReview, { agentId: agent.id, workspaceId: workspace.id, ...(path ? { path } : {}) });
  } finally {
    openPanel(panelId);
  }
}

export default function contribute(client: PluginClientContext) {
  const removePanel = client.addAgentPanel({ id: panelId, title: "Annotate", icon, Component: ReviewPanel });
  const removeSlash = client.addSlashCommand({
    name: "annotate",
    description: "Annotate the latest reply or a local document",
    argumentHint: "[file]",
    context: "agent",
    onSubmit: (context) => openReview(context, context.args || undefined),
  });
  const removeCommand = client.addCommandCenterItem({
    id: "annotate-latest-reply",
    title: "Annotate latest reply",
    icon,
    context: "agent",
    onSelect: (context) => openReview(context),
  });
  return () => {
    removeCommand();
    removeSlash();
    removePanel();
    clearFocusedTerminals();
  };
}
