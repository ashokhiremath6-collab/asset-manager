import assert from "node:assert/strict";
import test from "node:test";
import { detectedRealEstateDocumentMime, REAL_ESTATE_DOCUMENT_CATEGORIES } from "./real-estate-vault";

test("real estate vault exposes the four fixed document categories", () => {
  assert.deepEqual(REAL_ESTATE_DOCUMENT_CATEGORIES, ["PURCHASE_DEED", "TITLE_PAPERS", "SALE_DEED", "OTHER"]);
});

test("property document validation requires matching content and extension", () => {
  const pdf = Buffer.from("%PDF-1.7\nsample");
  assert.equal(detectedRealEstateDocumentMime(pdf, "purchase-deed.pdf"), "application/pdf");
  assert.equal(detectedRealEstateDocumentMime(pdf, "purchase-deed.exe"), null);
  assert.equal(detectedRealEstateDocumentMime(Buffer.from("not a real PDF"), "purchase-deed.pdf"), null);
});

test("property document validation accepts supported image signatures", () => {
  assert.equal(detectedRealEstateDocumentMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "scan.jpeg"), "image/jpeg");
  assert.equal(detectedRealEstateDocumentMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "title.png"), "image/png");
});