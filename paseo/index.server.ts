import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createReviews } from "./server/reviews.ts";
import { terminalReviewEnvironment, type TerminalLaunches } from "./server/terminal-hook.ts";
import { releaseReview, reviewStatus, startReview } from "./shared/review.ts";
import { reviewSettings } from "./shared/settings.ts";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(reviewSettings);
  const pendingTerminals: TerminalLaunches = new Map();
  const reviews = createReviews({
    pendingTerminals,
    async notifyFailure(agentId, { terminalId, message, directory }) {
      await server.notifications.send({
        title: "Open Annotate review failed",
        body: `${message}\nReview kept in ${directory}`,
        key: `review-failed:${terminalId}`,
        open: { type: "agent", agentId },
      });
    },
  });
  const removeTerminalHook = server.addHook("terminal.create.before", async ({ request }) =>
    terminalReviewEnvironment(pendingTerminals, request));
  server.handle(startReview, async (input, { paseo }) => {
    const current = await settings.read();
    if (current.status !== "ready") throw new Error(`Open Annotate settings: ${current.error}`);
    const review = await reviews.start(input, paseo);
    return review.status === "open" ? { ...review, placement: current.values.placement } : review;
  });
  server.handle(releaseReview, ({ agentId, terminalId }) => reviews.release(agentId, terminalId));
  server.handle(reviewStatus, ({ agentId }, { signal, push }) => {
    if (signal.aborted) return;
    const stop = reviews.subscribe(agentId, (state) => {
      void push(state).catch((error) => {
        if (!signal.aborted) console.error("Could not send the review status:", error);
      });
    });
    signal.addEventListener("abort", stop, { once: true });
  });
  return async () => {
    removeTerminalHook();
    await reviews.dispose();
  };
}
