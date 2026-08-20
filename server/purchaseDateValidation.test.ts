import test from "node:test";
import assert from "node:assert/strict";
import { purchaseDateValidationError } from "./purchase-date-validation";

test("purchase date rejects future dates in supported input formats", () => {
  assert.equal(purchaseDateValidationError("2026-08-21", "2026-08-20"), "Purchase date cannot be in the future");
  assert.equal(purchaseDateValidationError("21-08-2026", "2026-08-20"), "Purchase date cannot be in the future");
  assert.equal(purchaseDateValidationError("21-Aug-2026", "2026-08-20"), "Purchase date cannot be in the future");
});

test("purchase date accepts today, past dates, and empty values", () => {
  assert.equal(purchaseDateValidationError("2026-08-20", "2026-08-20"), null);
  assert.equal(purchaseDateValidationError("19-Aug-2026", "2026-08-20"), null);
  assert.equal(purchaseDateValidationError(null, "2026-08-20"), null);
});

test("purchase date rejects malformed and impossible dates", () => {
  assert.match(purchaseDateValidationError("2026-02-30", "2026-08-20") ?? "", /valid/);
  assert.match(purchaseDateValidationError("tomorrow", "2026-08-20") ?? "", /valid/);
});