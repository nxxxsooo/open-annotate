import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const reviewPlacement = z.enum(["split", "cover"]);
export type ReviewPlacement = z.infer<typeof reviewPlacement>;

export const reviewSettings = defineSettings({
  id: "review",
  scope: "host",
  version: 1,
  schema: z.object({ placement: reviewPlacement.default("split") }),
});
