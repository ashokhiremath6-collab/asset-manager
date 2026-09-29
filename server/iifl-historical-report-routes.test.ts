import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprintPdf, isPdfBuffer } from "./iifl-historical-report-routes";

test("recognizes only the PDF signature and fingerprints the exact uploaded bytes", () => {
  const valid = Buffer.from("%PDF-1.7\nstatement");
  assert.equal(isPdfBuffer(valid), true);
  assert.equal(isPdfBuffer(Buffer.from("a PDF file")), false);
  assert.equal(fingerprintPdf(valid), "a961a296f806770c917ade39c738c4d149e0e0ed71792803a481f1d5d8145d63");
  assert.notEqual(fingerprintPdf(valid), fingerprintPdf(Buffer.from("%PDF-1.7\nother")));
});