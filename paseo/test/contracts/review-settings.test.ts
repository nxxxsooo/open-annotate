import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewSettings } from "../../shared/settings.ts";
import { startReview } from "../../shared/review.ts";

test("review placement defaults to split and accepts cover as a saved override", () => {
  assert.deepEqual(reviewSettings.schema.parse({}), { placement: "split" });
  assert.deepEqual(reviewSettings.schema.parse({ placement: "cover" }), { placement: "cover" });
  assert.equal(reviewSettings.schema.safeParse({ placement: "modal" }).success, false);
});

test("review start returns the resolved placement with the open terminal", () => {
  const terminal = { status: "open", terminalId: "terminal" };
  for (const values of [{}, { placement: "cover" }]) {
    const result = { ...terminal, ...reviewSettings.schema.parse(values) };
    assert.deepEqual(startReview.output.parse(result), result);
  }
  assert.equal(startReview.output.safeParse(terminal).success, false);
});
