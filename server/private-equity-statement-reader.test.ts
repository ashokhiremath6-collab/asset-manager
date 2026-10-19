import assert from "node:assert/strict";
import test from "node:test";
import { readPrivateEquityPdfText } from "./private-equity-statement-reader";

function statementPdf(pages: Array<string | Array<{ x: number; y: number; text: string }>>): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((text, i) => {
      const items = typeof text === "string" ? [{ x: 50, y: 700, text }] : text;
      const stream = items.map(item =>
        `BT /F1 12 Tf ${item.x} ${item.y} Td (${item.text}) Tj ET`).join("\n");
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
        `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
      ];
    }),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

test("PE PDFs do not require stock-holding columns or an intermediate workbook", async () => {
  const text = await readPrivateEquityPdfText(statementPdf([
    "Sample Fund Scheme I Commitment 10000000 Called 3365900 Distribution 0",
  ]));
  assert.match(text, /Commitment 10000000 Called 3365900 Distribution 0/);
  assert.doesNotMatch(text, /NAV/);
});

test("reads every page, including statements longer than thirty pages", async () => {
  const text = await readPrivateEquityPdfText(statementPdf(
    Array.from({ length: 31 }, (_, i) => `Fund evidence on page ${i + 1}`),
  ));
  assert.match(text, /Fund evidence on page 1\b/);
  assert.match(text, /Fund evidence on page 31\b/);
});

test("table column positions, not PDF drawing order, associate due and transaction dates", async () => {
  const text = await readPrivateEquityPdfText(statementPdf([[
    { x: 250, y: 700, text: "TRANSACTION DATE" },
    { x: 50, y: 700, text: "DUE DATE" },
    { x: 250, y: 680, text: "14-Aug-2026" },
    { x: 50, y: 680, text: "21-Aug-2026" },
  ]]));
  assert.match(text, /DUE DATE\tTRANSACTION DATE\n21-Aug-2026\t14-Aug-2026/);
});

test("empty and damaged PDFs produce explicit errors instead of an empty fund list", async () => {
  await assert.rejects(readPrivateEquityPdfText(statementPdf([""])), /no readable text/);
  await assert.rejects(readPrivateEquityPdfText(Buffer.from("not a PDF")));
});
