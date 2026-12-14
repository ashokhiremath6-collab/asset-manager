import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVerifiedKotakText, extractKotakDetailedTrades } from "./contract-note-parser";

const fixture = [
  "KOTAK SECURITIES LTD.",
  "Contract Note No. : 123456 Trade Date 15/09/2026",
  "UCC Code : TEST Branch Code : TEST",
  "SYNTHETIC TEST CLIENT",
  "Equity Segment Summary",
  "CHOLAMANDALA 12 1,510.0000 1.5100 1,508.4900 18,101.88 -12 -18,101.88",
  "Exch Order",
  "NSE 1000000002997340 09:22:292683890 10:36:51 CHOLAMANDALAM FINANC S 12 1,510.0000 1.5100 1,508.4900 -18,101.88",
  "INE149A01033",
].join("\n");

test("verified Kotak path accepts short trade IDs, validates totals and parses headers", () => {
  const result = parseVerifiedKotakText(fixture)!;
  assert.ok(result);
  assert.equal(result.documentConfidence, 1);
  assert.equal(result.tradeDate, "2026-09-15");
  assert.equal(result.noteNumber, "123456");
  assert.equal((result.trades as any[])[0].tradeId, "2683890");
  assert.equal((result.trades as any[])[0].isin, "INE149A01033");
});

test("Kotak Equity / EGR headings use the verified reader with all fills retained", () => {
  for (const heading of ["Equity / EGR Segment Summary", "Equity/EGR Segment Summary", "Equity / EGR\nSegment Summary"]) {
    const source = syntheticNote({ count: 318 }).replace("Equity Segment Summary", heading);
    const result = parseVerifiedKotakText(source);
    assert.ok(result, heading);
    assert.equal((result.trades as any[]).length, 318);
    assert.equal((result.trades as any[]).reduce((sum, row) => sum + row.quantity, 0), 318);
    assert.equal((result.trades as any[])[0].isin, "INE149A01033");
    assert.equal(parseVerifiedKotakText(source.replace("318 100.0000", "319 100.0000")), null,
      "the alternative heading must not bypass quantity reconciliation");
  }
});

function syntheticNote(options: { exchange?: string; id?: string; side?: string; count?: number } = {}) {
  const { exchange = "NSE", id = "1234567", side = "S", count = 1 } = options;
  const rate = side === "S" ? 99 : 101;
  const sign = side === "S" ? -1 : 1;
  return [
    "KOTAK SECURITIES LTD.",
    "Contract Note No. : 456 Trade Date 15/09/2026",
    "Equity Segment Summary",
    `INE149A01033 EXAMPLE STOCK ${count} 100.0000 1.0000 ${rate.toFixed(4)} ${(count * rate).toFixed(2)} ${sign * count} ${(sign * count * rate).toFixed(2)}`,
    "Exch Order",
    ...Array.from({ length: count }, (_, i) => [
      ...(i && i % 25 === 0 ? ["-- Page break --", "\fExch Order"] : []),
      `${exchange} 987654321 09:22:29${BigInt(id) + BigInt(i)} 10:36:51 EXAMPLE STOCK ${side} 1 100.0000 1.0000 ${rate.toFixed(4)} ${(sign * rate).toFixed(2)}`,
    ]).flat(),
  ].join("\n");
}

for (const exchange of ["NSE", "BSE"]) {
  for (const side of ["B", "S"]) {
    for (const id of ["7", "1234567", "12345678901234567890"]) {
      test(`format matrix: ${exchange}, ${side}, ${id.length}-digit trade IDs`, () => {
        const source = syntheticNote({ exchange, side, id });
        for (const text of [
          source,
          source.replaceAll(" ", "\t"),
          source.replaceAll(" ", "\u00a0").replaceAll("\n", "\r\n"),
          source.split("\n").map(line => `   ${line}  `).join("\n"),
          source.replaceAll("Exch Order", "Exch\nOrder"),
        ]) {
          const result = parseVerifiedKotakText(text)!;
          assert.ok(result);
          const row = (result.trades as any[])[0];
          assert.equal(row.tradeId, id);
          assert.equal(row.exchange, exchange);
          assert.equal(row.action, side === "B" ? "BUY" : "SELL");
        }
      });
    }
  }
}

test("hundreds of fills across page boundaries retain every source fill", () => {
  const result = parseVerifiedKotakText(syntheticNote({ count: 600 }))!;
  assert.ok(result);
  const rows = result.trades as any[];
  assert.equal(rows.length, 600);
  assert.equal(new Set(rows.map(row => row.tradeId)).size, 600);
  assert.equal(rows.reduce((sum, row) => sum + row.quantity, 0), 600);
});

test("mixed buy and sell securities reconcile independently", () => {
  const buy = syntheticNote({ side: "B" }).split("\n");
  const sell = syntheticNote({ side: "S", id: "999" }).replaceAll("EXAMPLE STOCK", "SECOND STOCK").replace("INE149A01033", "INE549A01026").split("\n");
  const text = [...buy.slice(0, 3), buy[3], sell[3], "Exch Order", buy[5], sell[5]].join("\n");
  const result = parseVerifiedKotakText(text)!;
  assert.ok(result);
  assert.deepEqual((result.trades as any[]).map(row => [row.action, row.isin]), [
    ["BUY", "INE149A01033"], ["SELL", "INE549A01026"],
  ]);
});

test("invalid dates, times and cash signs cannot pass; readable arithmetic can be reviewed", () => {
  for (const [before, after] of [
    ["15/09/2026", "31/02/2026"],
    ["09:22:29", "29:22:29"],
    ["10:36:51", "10:66:51"],
    ["99.0000 -99.00", "99.0000 99.00"],
  ]) {
    assert.equal(parseVerifiedKotakText(syntheticNote().replace(before, after)), null, `${before} -> ${after}`);
  }
  const reviewed = parseVerifiedKotakText(syntheticNote().replace("1 100.0000 1.0000", "1 200.0000 1.0000"))!;
  assert.ok((reviewed.reportWarnings as string[]).length);
});

test("conflicting fills sharing IDs remain visible but cannot verify", () => {
  const source = syntheticNote({ count: 2 }).replaceAll("1234568", "1234567").replace("10:36:51 EXAMPLE", "10:36:50 EXAMPLE");
  assert.equal(extractKotakDetailedTrades(source).length, 2);
  assert.equal(parseVerifiedKotakText(source), null);
});

test("extra orphan ISINs cannot be assigned by position", () => {
  assert.equal(parseVerifiedKotakText(fixture + "\nINE549A01026"), null);
});

test("separated time and ID columns are supported too", () => {
  const result = parseVerifiedKotakText(fixture.replace("09:22:292683890", "09:22:29 2683890"));
  assert.ok(result);
});

test("missing, duplicate, unmatched and financially inconsistent fills never earn verified status", () => {
  const fill = fixture.split("\n").find(line => line.startsWith("NSE "))!;
  assert.equal(parseVerifiedKotakText(fixture.replace(fill, "")), null);
  assert.equal(parseVerifiedKotakText(fixture + "\n" + fill), null);
  assert.equal(parseVerifiedKotakText(fixture + "\nNSE 123 09:22:2912345 unreadable fill"), null);
  assert.equal(parseVerifiedKotakText(fixture.replace("S 12", "S 11")), null);
  assert.ok((parseVerifiedKotakText(fixture.replace("-18,101.88\nINE", "-18,100.88\nINE"))!.reportWarnings as string[]).length);
  assert.ok((parseVerifiedKotakText(fixture.replace("1,508.4900 -18", "1,500.4900 -18"))!.reportWarnings as string[]).length);
  assert.equal(parseVerifiedKotakText(fixture.replace("INE149A01033", "UNKNOWN")), null);
});

test("ambiguous summary identity is not assigned to a physical fill", () => {
  const rows = extractKotakDetailedTrades(fixture, {
    equitySummary: [
      { name: "CHOLAMANDALA", isin: "INE149A01033" },
      { name: "CHOLAMANDALA", isin: "INE549A01026" },
    ],
  });
  assert.equal(rows[0].isin, null);
});

test("same-group stocks resolve uniquely and summary-block ISINs beat execution-order detail ISINs", () => {
  const note = [
    "KOTAK SECURITIES LTD.",
    "Contract Note No. : 27540839 Trade Date 11/12/2026",
    "UCC Code : TEST Branch Code : TEST",
    "SYNTHETIC TEST CLIENT",
    "Equity / EGR Segment Summary",
    "ADANI ENTERPRIS 10 2,473.1000 2.4730 2,470.6270 24,706.27 -10 -24,706.27",
    "ADANI PORTS AN 5 1,870.3000 1.8703 1,872.1703 9,360.85 5 9,360.85",
    "BAJAJ AUTO LTD. 2 10,469.0000 10.4694 10,458.5306 20,917.06 -2 -20,917.06",
    "BAJAJ FINSERV LT 4 1,865.8150 1.8658 1,863.9492 7,455.80 -4 -7,455.80",
    "Page: 1 of 2",
    "INE423A01024",
    "INE742F01042",
    "INE917I01010",
    "INE918I01026",
    "Exch Order",
    // Detail section intentionally in different (execution) order from alphabetical summary
    "NSE 1000000001 15:12:001001 15:12:00 BAJAJ FINSERV LTD. S 4 1,865.8150 1.8658 1,863.9492 -7,455.80",
    "ISIN INE918I01026",
    "NSE 1000000002 15:13:001002 15:13:00 ADANI PORTS AND SPEC B 5 1,870.3000 1.8703 1,872.1703 9,360.85",
    "ISIN INE742F01042",
    "NSE 1000000003 15:14:001003 15:14:00 BAJAJ AUTO LTD. S 2 10,469.0000 10.4694 10,458.5306 -20,917.06",
    "ISIN INE917I01010",
    "NSE 1000000004 15:15:001004 15:15:00 ADANI ENTERPRISES LT S 10 2,473.1000 2.4730 2,470.6270 -24,706.27",
    "ISIN INE423A01024",
  ].join("\n");
  const result = parseVerifiedKotakText(note)!;
  assert.ok(result, "same-group Kotak note should verify cleanly");
  const byName = Object.fromEntries((result.trades as any[]).map(t => [t.originalName, t.isin]));
  assert.deepEqual(byName, {
    "ADANI ENTERPRISES LT": "INE423A01024",
    "ADANI PORTS AND SPEC": "INE742F01042",
    "BAJAJ AUTO LTD.": "INE917I01010",
    "BAJAJ FINSERV LTD.": "INE918I01026",
  });
});

test("short summary sharing page 1 with Exch Order resolves ISINs from detail blocks", () => {
  const note = [
    "KOTAK SECURITIES LTD.",
    "Contract Note No. : 26885972 Trade Date 07/12/2026",
    "UCC Code : TEST Branch Code : TEST",
    "SYNTHETIC TEST CLIENT",
    "Equity / EGR Segment Summary",
    "KOTAKMAMC - KO 6,075 1,135.7100 0.0114 1,135.7214 68,99,507.51 6,075 68,99,507.51",
    "TRIVENI ENGINEE 200 280.2500 0.2800 279.9700 55,994.00 -200 -55,994.00",
    "Exch Order",
    "NSE 1200000084094505 15:29:18408297324 15:29:18 KOTAKMAMC - KOTAKLIQ B 6,075 1,135.7100 0.0114 1,135.7214 68,99,507.51",
    "ISIN INF174KA1LV5",
    "NSE 1300000010034043 09:30:26601144026 09:30:26 TRIVENI ENGINEERING S 100 280.2500 0.2800 279.9700 -27,997.00",
    "Page: 1 of 2",
    "INF174KA1LV5",
    "INE256C01024",
    "NSE 1300000010034043 09:30:26601144027 09:30:26 TRIVENI ENGINEERING S 100 280.2500 0.2800 279.9700 -27,997.00",
    "ISIN INE256C01024",
  ].join("\n");
  const result = parseVerifiedKotakText(note)!;
  assert.ok(result, "short summary note sharing page 1 with Exch Order should verify cleanly");
  assert.deepEqual(
    (result.trades as any[]).map(t => [t.originalName, t.isin, t.action, t.quantity]),
    [
      ["KOTAKMAMC - KOTAKLIQ", "INF174KA1LV5", "BUY", 6075],
      ["TRIVENI ENGINEERING", "INE256C01024", "SELL", 100],
      ["TRIVENI ENGINEERING", "INE256C01024", "SELL", 100],
    ],
  );
});