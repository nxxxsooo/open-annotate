import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { closeReviewer, showReviewer } from "../client/review-layout.ts";

const split = { type: "split", paneId: "chat-pane", side: "right", size: 0.5 };
const cover = { type: "pane", paneId: "chat-pane" };
const chatTarget = { panelId: "paseo/agent", params: { agentId: "agent" } };
const terminalTarget = { panelId: "paseo/terminal", params: { terminalId: "terminal" } };

function workspace({ phone = false, autoAdded = false, autoAddedPane = "chat-pane" } = {}) {
  const calls: unknown[] = [];
  const chatPane = phone ? null : "chat-pane";
  const chat = { tabId: "chat", paneId: chatPane };
  let review = { tabId: "review", paneId: phone ? null : autoAddedPane };
  let reviewerOpen = autoAdded;
  let splitExists = false;
  const layout: PluginWorkspaceLayout = {
    workspaceId: "workspace",
    open(target, options) {
      calls.push(["open", target, options?.placement]);
      if (target.panelId === "paseo/agent") return chat;
      if (!reviewerOpen) {
        reviewerOpen = true;
        splitExists = options?.placement?.type === "split";
        review = { tabId: "review", paneId: splitExists ? "review-pane" : chatPane };
      }
      return review;
    },
    move(tabId, placement) {
      calls.push(["move", tabId, placement]);
      splitExists = placement.type === "split";
      review = { tabId, paneId: splitExists ? "review-pane" : chatPane };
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
          id: "review", paneId: review.paneId, ...terminalTarget,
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
    const location = showReviewer(layout, "agent", "terminal", "split");
    assert.deepEqual(calls, [
      ["open", chatTarget, undefined],
      ["open", terminalTarget, split],
      ...(autoAdded ? [["move", "review", split]] : []),
      ["focus", "review"],
    ]);
    closeReviewer(layout, "agent", "terminal", "split", location);
    assert.deepEqual(calls.slice(-2), [["close", "review"], ["closePane", "review-pane"]]);
  }
});

test("cover opens in the chat pane or reveals a terminal already there", () => {
  for (const autoAdded of [false, true]) {
    const { layout, calls } = workspace({ autoAdded });
    const location = showReviewer(layout, "agent", "terminal", "cover");
    assert.equal(location.paneId, "chat-pane");
    assert.deepEqual(calls, [
      ["open", chatTarget, undefined], ["open", terminalTarget, cover], ["focus", "review"],
    ]);
  }
});

test("cover moves a terminal from another pane and restores the chat after closing it", () => {
  const { layout, calls } = workspace({ autoAdded: true, autoAddedPane: "other-pane" });
  const location = showReviewer(layout, "agent", "terminal", "cover");
  assert.equal(location.paneId, "chat-pane");
  closeReviewer(layout, "agent", "terminal", "cover", location);
  assert.deepEqual(calls, [
    ["open", chatTarget, undefined], ["open", terminalTarget, cover],
    ["move", "review", cover], ["focus", "review"], ["close", "review"], ["open", chatTarget, undefined],
  ]);
});

test("phones use default placement and close only the terminal tab in both modes", () => {
  for (const mode of ["split", "cover"] as const) {
    const { layout, calls } = workspace({ phone: true, autoAdded: true });
    const location = showReviewer(layout, "agent", "terminal", mode);
    closeReviewer(layout, "agent", "terminal", mode, location);
    assert.deepEqual(calls, [
      ["open", chatTarget, undefined], ["open", terminalTarget, undefined], ["focus", "review"], ["close", "review"],
    ]);
  }
});
