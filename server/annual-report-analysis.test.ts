import assert from "node:assert/strict";
import test from "node:test";
import { analyzeAnnualReport, annualReportChunks, extractAnnualReportPages, selectAnnualReportPages, validateAnnualFindings } from "./annual-report-analysis";
import { annualPdfLinks, annualReportCompanyProfiles, annualReportsProfileLinks, annualSearchResults, fetchAnnualReportSource } from "./annual-report-fetch";
import { annualReportSessionScopeMatches } from "./annual-report-routes";
import type { AnnualFinding } from "@shared/annual-reports";

const pages = [
  { page: 1, text: "Example Industries Limited Annual Report 2025. Revenue was INR 100 crore and operating cash flow was INR 80 crore." },
  { page: 2, text: "Independent auditor report. The financial statements present a true and fair view. Borrowings were INR 20 crore." },
];
const finding: AnnualFinding = {
  section: "performance", fact: "Reported revenue was INR 100 crore.", implication: "Check whether growth translated into sustainable cash generation.",
  significance: 5, tone: "neutral", citations: [{ page: 1, quote: "Revenue was INR 100 crore" }],
};

test("findings need an excerpt on the correct physical PDF page", () => {
  const result = validateAnnualFindings([
    finding,
    { ...finding, citations: [{ page: 2, quote: "Revenue was INR 100 crore" }] },
    { ...finding, citations: [{ page: 1, quote: "Revenue was INR 900 crore" }] },
    { ...finding, citations: [{ page: 99, quote: "Revenue was INR 100 crore" }] },
  ], pages);
  assert.equal(result.findings.length, 1);
  assert.equal(result.omitted, 3);
  assert.equal(validateAnnualFindings([{ ...finding, citations: [{ page: 1, quote: "Revenue was INR\n 100 crore" }] }], pages).findings.length, 1);
});

test("annual report search extracts direct sources and rejects nonannual or insecure links", () => {
  const url = "https://issuer.example/investors/annual-2025.pdf";
  const redirect = `https://r.search.yahoo.com/_ylt=test/RU=${encodeURIComponent(url)}/RK=2/RS=x`;
  const html = `<div class="compTitle"><a href="${redirect}"><h3 class="title">Example annual report 2025</h3></a></div>
    <div class="compTitle"><a href="https://issuer.example/prices"><h3>Example share price</h3></a></div>
    <div class="compTitle"><a href="http://issuer.example/a.pdf"><h3>Annual report</h3></a></div>`;
  assert.deepEqual(annualSearchResults(html), [{ title: "Example annual report 2025", url, domain: "issuer.example" }]);
  assert.deepEqual(annualPdfLinks('<a href="/pdf/report.pdf">Annual Report 2025</a><a href="mailto:admin">Contact</a>', "https://issuer.example/reports"),
    [{ title: "Annual Report 2025", url: "https://issuer.example/pdf/report.pdf", domain: "issuer.example" }]);
  assert.equal(annualReportCompanyProfiles('<a href="/Company/apple-hospitality">Apple Hospitality REIT Inc</a><a href="/Company/apple-inc">Apple Inc.</a>', "Apple Inc.")[0].url,
    "https://www.annualreports.com/Company/apple-inc");
  const recent = annualReportsProfileLinks('<a href="/Click/123" class="btn_download" onclick="open_rating(123, \'Apple Inc. 2025 Annual Report - (PDF)\')">View PDF</a><a href="/Click/456" class="btn_form_10k">HTML</a>', "https://www.annualreports.com/Company/apple-inc");
  assert.equal(recent.length, 1);
  assert.equal(recent[0].url, "https://www.annualreports.com/Click/123");
});

test("public report retrieval rejects private networks and credentials before any download", async () => {
  for (const url of ["http://example.com/report.pdf", "https://127.0.0.1/report.pdf", "https://[::1]/report.pdf", "https://user:password@example.com/report.pdf"]) {
    await assert.rejects(() => fetchAnnualReportSource(url), /HTTPS|Private or local|credentials/);
  }
});

test("source sessions cannot cross user, tenant, company or expiry boundaries", () => {
  const scope = { tenantId: "workspace-a", userId: "analyst-a", companyId: "company-a" };
  const session = { ...scope, expires: 100 };
  assert.equal(annualReportSessionScopeMatches(session, scope, 50), true);
  for (const changed of [
    { ...scope, tenantId: "workspace-b" }, { ...scope, userId: "analyst-b" }, { ...scope, companyId: "company-b" },
  ]) assert.equal(annualReportSessionScopeMatches(session, changed, 50), false);
  assert.equal(annualReportSessionScopeMatches(session, scope, 100), false);
});

test("large-report selection keeps real page identities and bounded chunks", () => {
  const input = Array.from({ length: 25 }, (_, index) => ({ page: index + 1, text: (index === 18 ? "Cash flow operating activities " : "Sustainability section ") + "x".repeat(800) }));
  const selected = selectAnnualReportPages(input, 6000);
  assert.ok(selected.some(page => page.page === 19));
  assert.ok(selected.reduce((sum, page) => sum + page.text.length, 0) <= 6000);
  assert.ok(selected.length < input.length);
  assert.ok(annualReportChunks(selected).join("").includes("[PDF PAGE 19]"));
  assert.equal(annualReportChunks(pages).length, 1);
});

test("analysis separates interpretations, keeps verified citations and drops unsupported findings", async () => {
  const report = await analyzeAnnualReport({ pages, totalPages: 3, companyName: "Example Industries", financialYear: "2025" }, async () => ({
    reportedCompany: "Example Industries Limited", reportedPeriod: "2025", documentType: "Annual report",
    findings: [finding, finding, { ...finding, fact: "Invented figure", citations: [{ page: 1, quote: "Revenue was INR 900 crore" }] }],
    limitations: ["The income statement is not in this excerpt."],
  }));
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].implication, finding.implication);
  assert.deepEqual(report.pagesRead, [1, 2]);
  assert.ok(report.limitations.some(text => text.includes("omitted")));
  assert.ok(report.limitations.some(text => text.includes("no extractable text")));
  assert.ok(!report.limitations.some(text => text.includes("not in this excerpt")));
  await assert.rejects(() => analyzeAnnualReport({ pages, totalPages: 2, companyName: "Example", financialYear: "2025" }, async () => ({
    reportedCompany: null, reportedPeriod: null, documentType: null, findings: [], limitations: [],
  })), /verifiable page-cited/);
});

test("long report metadata does not reject analysis or truncate its descriptions", async () => {
  const metadata = {
    reportedCompany: "Example Industries Limited and its consolidated subsidiaries ".repeat(6),
    reportedPeriod: "Financial year ended 31 March 2025 with comparative financial statements for the preceding reporting period. ".repeat(3),
    documentType: "Integrated annual report including standalone and consolidated financial statements and the independent auditor reports. ".repeat(3),
  };
  const report = await analyzeAnnualReport(
    { pages, totalPages: 2, companyName: "Example Industries", financialYear: "2024–25" },
    async () => ({ ...metadata, findings: [finding], limitations: [] }),
  );
  assert.equal(report.reportedCompany, metadata.reportedCompany);
  assert.equal(report.reportedPeriod, metadata.reportedPeriod);
  assert.equal(report.documentType, metadata.documentType);
  assert.deepEqual(report.findings, [finding]);
});

test("extra or verbose excerpt limitation notes do not reject verified findings", async () => {
  const notes = Array.from({ length: 9 }, (_, index) =>
    `Excerpt-only note ${index}: ${"This excerpt does not establish whole-report coverage. ".repeat(12)}`);
  const report = await analyzeAnnualReport(
    { pages, totalPages: 3, companyName: "Example Industries", financialYear: "2025" },
    async () => ({
      reportedCompany: "Example Industries", reportedPeriod: "2025", documentType: "Annual report",
      findings: [finding], limitations: notes,
    }),
  );
  assert.deepEqual(report.findings, [finding]);
  assert.ok(report.limitations.every(note => !note.includes("Excerpt-only note")));
  assert.ok(report.limitations.some(note => note.includes("no extractable text")));
  await assert.rejects(() => analyzeAnnualReport(
    { pages, totalPages: 2, companyName: "Example Industries", financialYear: "2025" },
    async () => ({
      reportedCompany: null, reportedPeriod: null, documentType: null,
      findings: [{ ...finding, citations: [{ page: 2, quote: "Revenue was INR 100 crore" }] }],
      limitations: notes,
    }),
  ), /verifiable page-cited/);
});

test("a readable PDF is extracted with real physical page numbers", async () => {
  const content = `BT /F1 11 Tf 40 750 Td (${("Example Industries annual report 2025 revenue and cash flow. ").repeat(12)}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  // PDF.js clips text outside a page, so use separate short lines.
  const line = "Example Industries annual report 2025 revenue and cash flow.";
  const visibleContent = "BT /F1 11 Tf 40 750 Td " + Array.from({ length: 12 }, (_, i) => `${i ? "0 -15 Td " : ""}(${line}) Tj`).join(" ") + " ET";
  // Rebuild with the visible content and correct stream/xref byte offsets.
  objects[4] = `<< /Length ${visibleContent.length} >>\nstream\n${visibleContent}\nendstream`;
  pdf = "%PDF-1.4\n"; offsets.splice(1);
  for (const [index, object] of objects.entries()) { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const actualXref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${actualXref}\n%%EOF`;
  const extracted = await extractAnnualReportPages(Buffer.from(pdf));
  assert.equal(extracted.totalPages, 1);
  assert.equal(extracted.pages[0].page, 1);
  assert.match(extracted.pages[0].text, /Example Industries annual report 2025/);
  await assert.rejects(() => extractAnnualReportPages(Buffer.from("<html>Access denied</html>")), /did not return a PDF/);
});
