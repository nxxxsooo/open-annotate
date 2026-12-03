import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearReviewRequests, enqueueReview, pendingReview, requestKey, subscribeToReviewRequests, takeReview,
} from "../client/review-requests.ts";

test("a panel can consume a command request only once and only on its own host", (t) => {
  t.after(clearReviewRequests);
  const key = requestKey("host-a", "agent");
  const otherHost = requestKey("host-b", "agent");
  const request = { path: "notes with spaces.md" };
  enqueueReview(key, request);
  assert.equal(pendingReview(otherHost), undefined);
  assert.equal(pendingReview(key), request);

  const snapshots: unknown[] = [];
  const unsubscribe = subscribeToReviewRequests(() => snapshots.push(pendingReview(key)));
  const latest = {};
  enqueueReview(key, latest);
  assert.equal(takeReview(key, request), false);
  assert.equal(takeReview(key, latest), true);
  assert.equal(takeReview(key, latest), false);
  unsubscribe();
  enqueueReview(key, request);
  assert.deepEqual(snapshots, [latest, undefined]);
});
