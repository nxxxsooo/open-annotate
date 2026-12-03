import type { PluginAgentCommandContext, PluginClientContext } from "@getpaseo/plugin/client";
import { clearFocusedTerminals, ReviewPanel } from "./client/review-panel.tsx";
import { clearReviewRequests, enqueueReview, requestKey, takeReview } from "./client/review-requests.ts";

const icon = "Highlighter";
const panelId = "review";

function openReview({ agent, openPanel }: PluginAgentCommandContext, path?: string) {
  const key = requestKey(agent.hostId, agent.id);
  const request = { path };
  enqueueReview(key, request);
  try {
    openPanel(panelId);
  } catch (error) {
    takeReview(key, request);
    throw error;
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
    clearReviewRequests();
  };
}
