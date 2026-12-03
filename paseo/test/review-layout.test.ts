import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { closeReviewer, showReviewer } from "../client/review-layout.ts";

const split = { type: "split", paneId: "chat-pane", side: "right", size: 0.5 };

function workspace({ phone = false, autoAdded = false } = {}) {
  const calls: unknown[] = [];
  const chatPane = phone ? null : "chat-pane";
  const reviewerPane = phone ? null : "review-pane";
  const chat = { tabId: "chat", paneId: chatPane };
  const review = { tabId: "review", paneId: reviewerPane };
  let reviewerOpen = autoAdded;
  let splitExists = false;
  const layout: PluginWorkspaceLayout = {
    workspaceId: "workspace",
    open(target, options) {
      calls.push(["open", target, options?.placement]);
      if (target.panelId === "paseo/agent") return chat;
      if (autoAdded) return { tabId: "review", paneId: chatPane };
      reviewerOpen = true;
      splitExists = !phone;
      return review;
    },
    move(tabId, placement) {
      calls.push(["move", tabId, placement]);
      splitExists = true;
      return review;
    },
    close(tabId) {
      calls.push(["close", tabId]);
      reviewerOpen = false;
    },
    closePane(id) { calls.push(["closePane", id]); },
    focus(id) { calls.push(["focus", id]); },
    get() {
      return {
        panes: splitExists ? [{ id: "review-pane", kind: "main", tabIds: reviewerOpen ? ["review"] : [], activeTabId: null }] : [],
        tabs: reviewerOpen ? [{
          id: "review", paneId: chatPane, panelId: "paseo/terminal", params: { terminalId: "terminal" },
          locations: ["workspace"], title: "Reviewer", modified: false,
        }] : [],
        focusedPaneId: chatPane, focusedTabId: "chat", explorer: { visible: false },
      };
    },
    explorer: { show() {}, hide() {}, toggle() {} },
    subscribe() { return () => {}; },
  };
  return { layout, calls };
}

test("desktop creates a split or moves the terminal that Paseo already added", () => {
  for (const autoAdded of [false, true]) {
    const { layout, calls } = workspace({ autoAdded });
    const location = showReviewer(layout, "agent", "terminal");
    assert.deepEqual(calls, [
      ["open", { panelId: "paseo/agent", params: { agentId: "agent" } }, undefined],
      ["open", { panelId: "paseo/terminal", params: { terminalId: "terminal" } }, split],
      ...(autoAdded ? [["move", "review", split]] : []),
      ["focus", "review"],
    ]);
    closeReviewer(layout, "terminal", location);
    assert.deepEqual(calls.slice(-2), [["close", "review"], ["closePane", "review-pane"]]);
  }
});

test("phones use default placement and close only the terminal tab", () => {
  const { layout, calls } = workspace({ phone: true, autoAdded: true });
  const location = showReviewer(layout, "agent", "terminal");
  closeReviewer(layout, "terminal", location);
  assert.deepEqual(calls, [
    ["open", { panelId: "paseo/agent", params: { agentId: "agent" } }, undefined],
    ["open", { panelId: "paseo/terminal", params: { terminalId: "terminal" } }, undefined],
    ["focus", "review"], ["close", "review"],
  ]);
});
