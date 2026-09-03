import assert from "node:assert/strict";
import test from "node:test";
import { selectPmsInceptionDate } from "./pms-inception";

test("PMS statement uploads preserve the portfolio inception date", () => {
  assert.equal(selectPmsInceptionDate("2023-10-05", [null, "2024-01-01"]), "2023-10-05");
});

test("PMS statement uploads recover the newest corrected holding inception date", () => {
  assert.equal(selectPmsInceptionDate(null, [null, "2023-10-05", "2022-01-01"]), "2023-10-05");
});