import type { DbsPositionedPage } from "../dbs-consolidated-statement-parser";

/** Synthetic only: no private statements or personal account data in fixtures. */
export function classicPages(combined = false): DbsPositionedPage[] {
  return ["9000000001", "9000000002"].map((number, index) => {
    const dense = combined;
    const desc = dense ? 82 : 76, ref = dense ? 343 : 245;
    const rows: Array<{ y: number; items: Array<[number, string]> }> = [
      { y: 754, items: [[21, "Example Test Owner"], [375, "Period"], [480, ":"], [496, "01-08-2026 To 18-08-2026"]] },
      { y: 734, items: [[375, "Cust.Reln.No"], [480, ":"], [496, "900001"]] },
      { y: 714, items: [[375, "Account No"], [480, ":"], [496, number]] },
      { y: 694, items: [[375, "Currency"], [480, ":"], [496, "INR"]] },
      { y: 674, items: [[375, "Branch"], [480, ":"], [496, "Example Branch"]] },
      { y: 409, items: dense ? [[38, "Date"], [184, "Narration"], [359, "Chq/Ref No"], [612, "Balance"]]
        : [[35, "Date"], [138, "Narration"], [263, "Chq/Ref No"], [352, "Withdrawal (Dr)"], [468, "Deposit(Cr)"], [602, "Balance"]] },
      { y: 390, items: [[desc, "B/F"], [625, index ? "0.00(Cr)" : "100.00(Cr)"]] },
    ];
    if (!index) rows.push(
      { y: 370, items: [[15, "10-08-2026"], [desc, "Example debit"], [ref, "REF-1"], [dense ? 495 : 398, dense ? "150.00(Dr)" : "150.00"], [625, "50.00(Dr)"]] },
      { y: 346, items: [[15, "18-08-2026"], [desc, "Example credit"], [ref, "REF-2"], [495, dense ? "25.00(Cr)" : "25.00"], [625, "25.00(Dr)"]] },
    );
    rows.push({ y: 320, items: [[40, "Statement Summary"]] });
    const summary = [
      ["Opening Balance", index ? "0.00(Cr)" : "100.00(Cr)"],
      ["Total Withdrawal Amount", index ? "0.00(Dr)" : "150.00(Dr)"],
      ["Total Deposit Amount", index ? "0.00(Cr)" : "25.00(Cr)"],
      ["Closing Balance", index ? "0.00(Cr)" : "25.00(Dr)"],
      ["Withdrawal Count", index ? "0" : "1"], ["Deposit Count", index ? "0" : "1"],
    ];
    summary.forEach(([label, value], i) => rows.push({ y: 300 - i * 20, items: [[40, label], [182, ":"], [360, value]] }));
    return { page: index + 1, lines: rows.map(row => ({
      page: index + 1, y: row.y, items: row.items.map(([x, text]) => ({ x, text })),
      line: row.items.map(([, text]) => text).join(" "),
    })) };
  });
}

/** Minimal valid text PDF for real multipart route tests. */
export function classicPdf(pages = classicPages(), size: { width: number; height: number; fontSize?: number } = { width: 720, height: 840 }): Buffer {
  const fontId = 3 + 2 * pages.length;
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + 2 * i} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  ];
  for (let i = 0; i < pages.length; i++) {
    const content = pages[i].lines.flatMap(line => line.items.map(item =>
      `BT /F1 ${size.fontSize ?? 9} Tf ${item.x} ${line.y} Td (${item.text.replace(/([\\()])/g, "\\$1")}) Tj ET`,
    )).join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.width} ${size.height}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${4 + 2 * i} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}