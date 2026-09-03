import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { isPdfUpload } from "./pdf-unlock";

test("PDF upload detection accepts valid filename and MIME metadata", () => {
  assert.equal(isPdfUpload("WEALTH REGISTER.PDF", "application/octet-stream"), true);
  assert.equal(isPdfUpload("statement.xlsx", "application/pdf"), true);
});

test("PDF upload detection does not call string methods on malformed filename metadata", () => {
  assert.equal(isPdfUpload(20260903, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), false);
  assert.equal(isPdfUpload(null, "application/vnd.ms-excel"), false);
  assert.equal(isPdfUpload({ name: "statement.pdf" }, undefined), false);
});

test("the LRS upload route passes filename metadata rather than the whole file object", () => {
  const routes = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  assert.match(routes, /const pdf = isPdfUpload\(file\.originalname, file\.mimetype\)/);
  assert.doesNotMatch(routes, /const pdf = isPdfUpload\(file\);/);
});