import assert from "node:assert/strict";
import { test } from "node:test";
import { feedbackMessage, parseFeedback } from "../server/feedback.ts";
import { resolveReviewer, reviewLaunch } from "../server/reviewer.ts";
import { latestReply } from "../server/timeline.ts";

test("latest reply joins text chunks after the tools and last user message", () => {
  assert.deepEqual(latestReply([
    { seqEnd: 1, item: { type: "assistant_message", text: "Previous" } },
    { seqEnd: 2, item: { type: "user_message", text: "Now do this" } },
    { seqEnd: 3, item: { type: "assistant_message", text: "I'll check." } },
    { seqEnd: 4, item: { type: "tool_call" } },
    { seqEnd: 5, item: { type: "assistant_message", messageId: "final", text: "Result: " } },
    { seqEnd: 6, item: { type: "reasoning", text: "private reasoning" } },
    { seqEnd: 7, item: { type: "assistant_message", messageId: "final", text: "done." } },
    { seqEnd: 8, item: { type: "assistant_message", messageId: "empty", text: " " } },
  ]), { id: 7, text: "Result: done." });
});

test("latest completed reply is available during the next turn", () => {
  assert.deepEqual(latestReply([
    { seqEnd: 5, turnId: "finished", item: { type: "assistant_message", text: "Finished." } },
    { seqEnd: 6, turnId: "running", item: { type: "user_message", text: "Try another." } },
    { seqEnd: 7, turnId: "running", item: { type: "assistant_message", text: "Still streaming" } },
  ], "running"), { id: 5, text: "Finished." });
});

test("latest reply is absent for an empty, reasoning-only, or tool-only timeline", () => {
  assert.equal(latestReply([]), undefined);
  assert.equal(latestReply([
    { seqEnd: 1, item: { type: "user_message", text: "Look this up" } },
    { seqEnd: 2, item: { type: "reasoning", text: "Private" } },
    { seqEnd: 3, item: { type: "tool_call" } },
    { seqEnd: 4, item: { type: "assistant_message", text: "\n " } },
  ]), undefined);
});

test("reply and document feedback use the exported Markdown and document snapshot hash", () => {
  const markdown = "# Annotations on example\n\n## Annotation 1\n\nA note.";
  assert.deepEqual(parseFeedback(`\n${markdown}\n`), { count: 1, markdown });
  assert.equal(parseFeedback("No annotations.\n"), null);
  assert.throws(() => parseFeedback("Unexpected output"), /export format/);
  assert.throws(() => parseFeedback("# Annotations on example"), /export format/);
  assert.equal(feedbackMessage(null, markdown),
    `Here are my annotations on your latest reply. Please address the feedback.\n\n${markdown}`);
  assert.equal(feedbackMessage({ path: '/work/with "quotes".md', hash: "abc" }, markdown),
    `Here are my annotations on the document "/work/with \\"quotes\\".md". Please apply the feedback to that file.\nThe annotations are based on a snapshot taken when the document was opened (SHA-256: abc). Re-read the file and check the quoted text before editing.\n\n${markdown}`);
});

test("reviewer launch passes only the reviewer binary and the snapshot path", () => {
  assert.deepEqual(reviewLaunch("/my tools/annotate-tui", "/review dir/snapshot/a b.md"), {
    command: "/my tools/annotate-tui",
    args: ["/review dir/snapshot/a b.md"],
    name: "Annotate",
  });
});

test("reviewer resolution checks manifest IDs, prefers the checkout, then the installed package, then PATH", async () => {
  const plugins = {
    unrelated: { path: "/other/paseo" },
    broken: { path: "/broken/paseo" },
    renamed: { path: "/checkout/paseo" },
  };
  const bundled = "/checkout/tui/bin/linux-arm64/annotate-tui";
  const fromPath = "/local/bin/annotate-tui";
  const options = {
    platform: "linux", arch: "arm64", path: "/usr/bin:/local/bin",
    readManifest: async (file: string) => file.startsWith("/broken/") ? "{bad" :
      JSON.stringify({ id: file.startsWith("/checkout/") ? "open-annotate" : "other" }),
    executable: async (file: string) => ["/other/tui/bin/linux-arm64/annotate-tui", bundled, fromPath].includes(file),
  };
  assert.equal(await resolveReviewer(plugins, options), bundled);
  const installed = "/checkout/paseo/node_modules/@nxxxsooo/open-annotate/tui/bin/linux-arm64/annotate-tui";
  assert.equal(await resolveReviewer(plugins, { ...options, executable: async (file) => [installed, fromPath].includes(file) }), installed);
  assert.equal(await resolveReviewer(plugins, { ...options, executable: async (file) => file === fromPath }), fromPath);
  await assert.rejects(resolveReviewer(plugins, { ...options, executable: async () => false }), /npm run build:tui.*PATH/);
  await assert.rejects(resolveReviewer(plugins, { ...options, platform: "win32" }), /macOS or Linux/);
});
