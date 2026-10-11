import assert from "node:assert/strict";
import test from "node:test";
import { detectedRealEstateDocumentMime, REAL_ESTATE_DOCUMENT_CATEGORIES, propertyCloudLinkContent, propertyDocumentMetadata } from "./real-estate-vault";
import { normalizePropertyCloudUrl, PROPERTY_CLOUD_LINK_MIME } from "@shared/property-cloud-link";
import type { RealEstateDocument } from "@shared/schema";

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

test("cloud references preserve provider share links and store no cloud file bytes", () => {
  const url = "https://drive.google.com/file/d/example/view?usp=sharing";
  const content = propertyCloudLinkContent(`  ${url}  `, "Large title deed");
  assert.equal(content.mimeType, PROPERTY_CLOUD_LINK_MIME);
  assert.equal(content.fileData.toString(), url);
  assert.ok(content.fileSize < 1000);
  assert.equal(content.fileSize, Buffer.byteLength(url));
  const metadata = propertyDocumentMetadata({ ...content, title: "Large title deed" } as RealEstateDocument);
  assert.equal(metadata.externalUrl, url);
  assert.ok(!("fileData" in metadata));
  const upload = propertyDocumentMetadata({ ...content, mimeType: "application/pdf" } as RealEstateDocument);
  assert.equal(upload.externalUrl, null);
});

test("cloud links reject unsafe schemes, credentials, local targets and malformed inputs", () => {
  for (const value of [
    "javascript:alert(1)", "data:text/html,bad", "http://drive.google.com/file",
    "https://user:password@drive.google.com/file", "https://127.0.0.1/file",
    "https://localhost/file", "https://server.local/file", "https://[::1]/file",
    "/relative/path", "not a link", "https://example.com/\nfile", null, {},
    `https://example.com/${"x".repeat(8192)}`,
  ]) assert.throws(() => normalizePropertyCloudUrl(value));
  assert.throws(() => propertyCloudLinkContent("https://example.com/file", " "));
  for (const url of ["https://1drv.ms/b/example", "https://company.sharepoint.com/document", "https://www.dropbox.com/s/example?dl=0"]) {
    assert.equal(normalizePropertyCloudUrl(url), url);
  }
});