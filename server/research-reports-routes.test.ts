import assert from "node:assert/strict";
import test from "node:test";
import {
  assertSafePublicHttpsUrl,
  isPrivateNetworkAddress,
  looksRestrictedHtml,
  parseYahooResearchSearchResults,
  validateProprietaryPdf,
} from "./research-reports-routes";

function pdfFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  const buffer = Buffer.from("%PDF-1.7\nminimal test document");
  return {
    fieldname: "file",
    originalname: "research.pdf",
    encoding: "7bit",
    mimetype: "application/pdf",
    size: buffer.length,
    destination: "",
    filename: "",
    path: "",
    buffer,
    stream: undefined as any,
    ...overrides,
  };
}

test("private and special-purpose network addresses are rejected", () => {
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.2",
    "169.254.1.1",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::7f00:1",
  ]) {
    assert.equal(isPrivateNetworkAddress(address), true, address);
  }
  assert.equal(isPrivateNetworkAddress("8.8.8.8"), false);
  assert.equal(isPrivateNetworkAddress("2606:4700:4700::1111"), false);
  assert.equal(isPrivateNetworkAddress("::ffff:808:808"), false);
});

test("public report URLs must be HTTPS and cannot contain credentials", async () => {
  await assert.rejects(() => assertSafePublicHttpsUrl("http://example.com/report.pdf"), /HTTPS/);
  await assert.rejects(() => assertSafePublicHttpsUrl("https://user:pass@example.com/report.pdf"), /credentials/);
  await assert.rejects(() => assertSafePublicHttpsUrl("https://127.0.0.1/report.pdf"), /Private or local/);
});

test("HTML inspection recognizes login, paywall, and anti-bot responses", () => {
  assert.equal(looksRestrictedHtml("<title>Subscribe to continue reading</title>", new URL("https://publisher.example/report")), true);
  assert.equal(looksRestrictedHtml("<p>Sign in to access this report</p>", new URL("https://publisher.example/report")), true);
  assert.equal(looksRestrictedHtml("<title>Just a moment...</title><p>Verify you are human</p>", new URL("https://publisher.example/report")), true);
  assert.equal(looksRestrictedHtml("<title>Open research report</title><article>Public analysis</article>", new URL("https://publisher.example/report")), false);
});

test("public discovery extracts original HTTPS publisher URLs, not search redirects", () => {
  const target = "https://research.example.com/reports/company-note.pdf";
  const redirect = `https://r.search.yahoo.com/_ylt=test/RV=2/RU=${encodeURIComponent(target)}/RK=2/RS=test`;
  const html = `<div class="compTitle options-toggle"><a href="${redirect}"><h3 class="title"><span>Company Equity Research Report</span></h3></a></div>`;
  assert.deepEqual(parseYahooResearchSearchResults(html), [{
    title: "Company Equity Research Report",
    url: target,
  }]);
});

test("proprietary PDF validation requires matching extension, MIME, and signature", () => {
  assert.match(validateProprietaryPdf(pdfFile()).sha256, /^[a-f0-9]{64}$/);
  assert.throws(() => validateProprietaryPdf(pdfFile({ originalname: "research.txt" })), /Only PDF/);
  assert.throws(() => validateProprietaryPdf(pdfFile({ mimetype: "text/plain" })), /Only PDF/);
  const badBuffer = Buffer.from("not a PDF");
  assert.throws(() => validateProprietaryPdf(pdfFile({ buffer: badBuffer, size: badBuffer.length })), /signature/);
});

test("proprietary PDF validation rejects unsafe names and oversized files", () => {
  assert.throws(() => validateProprietaryPdf(pdfFile({ originalname: "../research.pdf" })), /filename/);
  assert.throws(() => validateProprietaryPdf(pdfFile({ size: 20 * 1024 * 1024 + 1 })), /20 MB/);
});