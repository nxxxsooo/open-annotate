import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const agent = z.object({ agentId: z.string().min(1) });
const count = z.number().int().positive();
const state = z.discriminatedUnion("status", [
  z.object({ status: z.literal("idle") }),
  z.object({ status: z.literal("open"), terminalId: z.string(), subject: z.string() }),
  z.object({ status: z.literal("sent"), count }),
  z.object({ status: z.literal("unsent"), count, directory: z.string() }),
  z.object({ status: z.literal("failed"), message: z.string(), directory: z.string().optional() }),
]);

export type ReviewState = z.infer<typeof state>;

export const startReview = defineRpc({
  name: "review.start",
  input: agent.extend({ workspaceId: z.string().min(1), path: z.string().min(1).optional() }),
  output: z.object({ terminalId: z.string() }),
});

export const sendReview = defineRpc({
  name: "review.send",
  input: agent,
  output: z.object({ count }),
});

export const discardReview = defineRpc({
  name: "review.discard",
  input: agent,
  output: z.object({ discarded: z.literal(true) }),
});

export const reviewStatus = defineSubscription({
  name: "review.status",
  input: agent,
  event: state,
});
