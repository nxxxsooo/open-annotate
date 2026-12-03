import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createReviews } from "./server/reviews.ts";
import { discardReview, reviewStatus, sendReview, startReview } from "./shared/review.ts";

export default function contribute(server: PluginServerContext) {
  const reviews = createReviews();
  server.handle(startReview, (input, { paseo }) => reviews.start(input, paseo));
  server.handle(sendReview, ({ agentId }, { paseo }) => reviews.send(agentId, paseo));
  server.handle(discardReview, ({ agentId }) => reviews.discard(agentId));
  server.handle(reviewStatus, ({ agentId }, { signal, push }) => {
    if (signal.aborted) return;
    const stop = reviews.subscribe(agentId, (state) => {
      void push(state).catch((error) => {
        if (!signal.aborted) console.error("Could not send the review status:", error);
      });
    });
    signal.addEventListener("abort", stop, { once: true });
  });
  return reviews.dispose;
}
