import type {
  PluginAgentCommandContext, PluginClientContext, PluginComposerItemProps, PluginTabLocation,
} from "@getpaseo/plugin/client";
import { useToast, type ToastApi } from "@getpaseo/plugin/client/ui";
import { useEffect } from "react";
import { closeReviewer, showReviewer, stageFeedback } from "./client/review-layout.ts";
import { ReviewSettings } from "./client/review-settings.tsx";
import { releaseReview, reviewStatus, startReview, type ReviewState, type ReviewTheme } from "./shared/review.ts";

let theme: ReviewTheme | undefined;

export default function contribute(client: PluginClientContext) {
  let toast: ToastApi | undefined;
  let active = true;
  type AgentId = PluginAgentCommandContext["agent"]["id"];
  const opening = new Set<AgentId>();
  type Watching = { stop: () => void; focus: () => void };
  const watching = new Map<string, Watching>();

  function CaptureTheme({ theme: current }: PluginComposerItemProps) {
    const currentToast = useToast();
    useEffect(() => {
      theme = current;
      toast = currentToast;
    }, [current, currentToast]);
    return null;
  }

  function reportError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    if (toast) toast.error(message);
    else console.error("Open Annotate:", message);
  }

  function getComposer(agentId: string) {
    const [composer] = client.composers({ agentId });
    if (!composer) throw new Error("The agent’s composer is unavailable.");
    return composer;
  }

  async function recover(agentId: string, draft: Extract<ReviewState, { status: "draft" }>) {
    try {
      await getComposer(agentId).focus();
      stageFeedback(getComposer(agentId), draft.text);
      await client.rpc(releaseReview, { agentId, terminalId: draft.terminalId });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${reason}\nReview kept in ${draft.directory}`, { cause: error });
    }
  }

  async function openReview({ agent, workspace, workspaceLayout: layout, rpc }: PluginAgentCommandContext, path?: string) {
    const agentId = agent.id;
    if (opening.has(agentId)) return;
    const existing = watching.get(agentId);
    if (existing) {
      existing.focus();
      return;
    }
    opening.add(agentId);
    let finishing = false;
    try {
      const input = { agentId, workspaceId: workspace.id, ...(path ? { path } : {}), ...(theme ? { theme } : {}) };
      let review = await rpc(startReview, input);
      if (!active) return;
      if (review.status === "draft") {
        await recover(agentId, review);
        if (!active) return;
        review = await rpc(startReview, input);
      }
      if (!active) return;
      if (review.status !== "open") throw new Error("Another client has a review draft waiting.");
      const { terminalId, placement } = review;
      let location: PluginTabLocation | undefined;
      let disposed = false;
      const controller = new AbortController();
      const watch: Watching = {
        stop() {
          disposed = true;
          controller.abort();
          if (watching.get(agentId) === watch) watching.delete(agentId);
        },
        focus() {
          if (location && layout.get().tabs.some(({ id }) => id === location?.tabId)) {
            layout.focus(location.tabId);
          } else {
            location = showReviewer(layout, agentId, terminalId, placement);
          }
        },
      };
      watching.set(agentId, watch);
      try {
        const subscription = client.subscribe(reviewStatus, { agentId }, (state) => {
          if (disposed || state.terminalId !== terminalId || state.status === "open") return;
          finishing = true;
          watch.stop();
          opening.add(agentId);
          void (async () => {
            try {
              closeReviewer(layout, agentId, terminalId, placement, location);
            } finally {
              if (state.status === "draft") await recover(agentId, state);
              else await getComposer(agentId).focus();
            }
          })().catch(reportError).finally(() => opening.delete(agentId));
        }, {
          signal: controller.signal,
          onClosed({ error }) {
            if (disposed) return;
            watch.stop();
            if (error) reportError(error);
          },
        });
        void subscription.ready.catch((error) => {
          if (disposed) return;
          watch.stop();
          reportError(error);
        });
      } catch (error) {
        watch.stop();
        throw error;
      }
      if (!disposed) watch.focus();
    } finally {
      if (!finishing) opening.delete(agentId);
    }
  }

  const icon = "Highlighter";
  const removeCapture = client.addComposerItem({ id: "annotate-theme", Component: CaptureTheme });
  const removeSettings = client.addSettingsScreen({ id: "review", title: "Review", icon, Component: ReviewSettings });
  const removeSlash = client.addSlashCommand({
    name: "annotate", description: "Annotate the latest reply or a local document",
    argumentHint: "[file]", context: "agent",
    onSubmit: (context) => openReview(context, context.args || undefined),
  });
  const removeCommand = client.addCommandCenterItem({
    id: "annotate-latest-reply", title: "Annotate latest reply", icon, context: "agent",
    onSelect: (context) => openReview(context),
  });
  return async () => {
    active = false;
    for (const watch of watching.values()) watch.stop();
    await removeCommand();
    await removeSlash();
    await removeSettings();
    await removeCapture();
  };
}
