import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { reviewPlacement } from "./settings.ts";

const agent = z.object({ agentId: z.string().min(1) });
const count = z.number().int().positive();
const terminalId = z.string().min(1);
const open = z.object({ status: z.literal("open"), terminalId });
const draft = z.object({
  status: z.literal("draft"), terminalId, text: z.string().min(1), directory: z.string(),
});
const state = z.discriminatedUnion("status", [
  z.object({ status: z.literal("idle"), terminalId: terminalId.optional() }),
  open,
  z.object({ status: z.literal("sent"), terminalId, count }),
  draft,
  z.object({ status: z.literal("failed"), terminalId, message: z.string(), directory: z.string() }),
]);

export type ReviewState = z.infer<typeof state>;

const color = z.string().min(1);
const theme = z.object({ colors: z.object({
  surface0: color,
  surface1: color,
  surface2: color,
  border: color,
  foreground: color,
  foregroundMuted: color,
  accent: color,
  accentForeground: color,
  statusSuccess: color,
  statusWarning: color,
  statusDanger: color,
}) });
export type ReviewTheme = z.infer<typeof theme>;

export const startReview = defineRpc({
  name: "review.start",
  input: agent.extend({ workspaceId: z.string().min(1), path: z.string().min(1).optional(), theme: theme.optional() }),
  output: z.discriminatedUnion("status", [open.extend({ placement: reviewPlacement }), draft]),
});

export const releaseReview = defineRpc({
  name: "review.release",
  input: agent.extend({ terminalId }),
  output: z.object({ released: z.boolean() }),
});

export const reviewStatus = defineSubscription({
  name: "review.status",
  input: agent,
  event: state,
});
