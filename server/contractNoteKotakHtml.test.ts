import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { parseContractNoteFile } from "./contract-note-parser";
import { parseKotakHtmlContractNote } from "./kotak-html-contract-note";

test("malformed whitespace-heavy HTML tags fail promptly instead of blocking the server", () => {
  const html = syntheticKotakHtml() + '<td ' + " ".repeat(100_000) + '"unterminated';
  const child = spawnSync(process.execPath, ["--import", "tsx", "-e", `
    const { parseKotakHtmlContractNote } = require("./server/kotak-html-contract-note.ts");
    const result = parseKotakHtmlContractNote(Buffer.from(process.argv[1]));
    if (result.parsed || !/unfinished tag/.test(result.reason || "")) process.exit(1);
  `, html], { timeout: 5_000 });
  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.status, 0, child.stderr?.toString());
});

test("HTML scanning preserves quoted greater-than signs and rejects unfinished comments", () => {
  const valid = syntheticKotakHtml().replace(/<table/gi, '<table data-label="a > b"');
  assert.ok(parseKotakHtmlContractNote(Buffer.from(valid)).parsed);
  const broken = parseKotakHtmlContractNote(Buffer.from(valid + "<!-- unfinished"));
  assert.equal(broken.parsed, null);
  assert.match(broken.reason || "", /unfinished comment/);
});

test("legacy MSHTML pseudo-style tags do not suppress the following main summary", async () => {
  const html = syntheticKotakHtml().replace(
    "<table><tr><td>BSE EQUITY",
    '<table><tr><td>Office address<td><style="padding-left: 10px; text-align: justify" align=top>Example broker office</table><table><tr><td>BSE EQUITY',
  );
  const result = parseKotakHtmlContractNote(Buffer.from(html));
  assert.ok(result.parsed, result.reason);
  assert.equal(result.detailRowCount, 2);
  assert.equal(result.summaryRowCount, 1);
  const parsed = await parseContractNoteFile(Buffer.from(html), "legacy.htm", "text/html");
  assert.equal(parsed.trades.length, 2);
  assert.equal(parsed.tradeDate, "2026-09-15");
  assert.equal(parsed.trades.reduce((sum, row) => sum + Number(row.quantity), 0), 3);
});

test("missing sections retain safe coverage diagnostics and a reader/file reference", async () => {
  const html = syntheticKotakHtml().replace("Exchange Code", "Unsupported exchange heading");
  const result = parseKotakHtmlContractNote(Buffer.from(html));
  assert.equal(result.parsed, null);
  assert.equal(result.mainSummaryFound, false);
  assert.equal(result.annexFound, true);
  assert.ok(result.tableCount && result.tableCount > 0);
  await assert.rejects(
    parseContractNoteFile(Buffer.from(html), "private-filename.htm", "text/html"),
    error => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Reader 3\.5\.2; file reference [a-f0-9]{16}/);
      assert.doesNotMatch(error.message, /private-filename|TEST CLIENT|EXAMPLE.*COMPANY/);
      return true;
    },
  );
});

test("the production-minified complete parser verifies legacy HTML and preserves rejection checks", async () => {
  // Use the actual production dependency allowlist and compilation flags.
  const script = await readFile("script/build.ts", "utf8");
  const allowlistSource = script.match(/const allowlist = (\[[\s\S]*?\]);/)?.[1];
  assert.ok(allowlistSource);
  const allowlist = new Function(`return ${allowlistSource}`)() as string[];
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  const dependencies = [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})];
  const output = await build({
    entryPoints: ["server/contract-note-parser.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    write: false,
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    external: dependencies.filter(name => !allowlist.includes(name)),
  });
  const module = { exports: {} as { parseContractNoteFile?: typeof parseContractNoteFile } };
  new Function("exports", "require", "module", output.outputFiles[0].text)(
    module.exports, createRequire(import.meta.url), module,
  );
  const compiledParse = module.exports.parseContractNoteFile;
  assert.ok(compiledParse);
  const html = syntheticKotakHtml().replace(
    "<table><tr><td>BSE EQUITY",
    '<table><tr><td>Office<td><style="text-align: justify" align=top>Example office</table><table><tr><td>BSE EQUITY',
  );
  const parsed = await compiledParse(Buffer.from(html), "legacy.htm", "text/html");
  assert.equal(parsed.parserVersion, "3.5.2");
  assert.equal(parsed.sourceMetadata.extractionVerification, "VERIFIED");
  assert.equal(parsed.summaryReconciliationComplete, true);
  assert.equal(parsed.trades.length, 2);
  assert.deepEqual(parsed.trades.map(row => [row.tradeId, row.quantity]), [["7001", 2], ["7002", 1]]);
  await assert.rejects(
    compiledParse(Buffer.from(syntheticKotakHtml({ removeSecondFill: true })), "incomplete.htm", "text/html"),
    /Reader 3\.5\.2; file reference [a-f0-9]{16}/,
  );
});

function syntheticKotakHtml(options: {
  summaryAmount?: string;
  removeSecondFill?: boolean;
  duplicateFirstFill?: boolean;
  noteDate?: string;
  annexDate?: string;
  summaryName?: string;
  annexName?: string;
  exchangeCode?: string;
  fillSymbol?: string;
  totalSymbol?: string;
  appendBalancedSecondSection?: boolean;
  appendUnsupportedTradeSection?: boolean;
  appendUnheadedTradeSection?: boolean;
  appendHeaderlessPhysicalFill?: boolean;
  insertPhysicalFillBeforeAnnexHeader?: boolean;
} = {}): string {
  const {
    summaryAmount = "(158.86)",
    removeSecondFill = false,
    duplicateFirstFill = false,
    noteDate = "15/09/2026",
    annexDate = noteDate,
    summaryName = "EXAMPLE &amp; COMPANY LTD",
    annexName = "EXAMPLE &amp; COMPANY",
    exchangeCode = "BSE",
    fillSymbol = "500001 X",
    totalSymbol = "500001 X",
    appendBalancedSecondSection = false,
    appendUnsupportedTradeSection = false,
    appendUnheadedTradeSection = false,
    appendHeaderlessPhysicalFill = false,
    insertPhysicalFillBeforeAnnexHeader = false,
  } = options;
  const fills = [
    `<tr><td>10<td>09:22:29<td>7001<td>${annexDate}10:36:51<td>${fillSymbol}<td>${annexName}<td>2<td>53.10<td>106.20<td>&nbsp;<td>&nbsp;<td>&nbsp;`,
    `<tr><td>11<td>09:23:29<td>7002<td>${annexDate}10:37:51<td>${fillSymbol}<td>${annexName}<td>1<td>52.90<td>52.90<td>&nbsp;<td>&nbsp;<td>&nbsp;`,
  ];
  const fillRows = removeSecondFill ? fills.slice(0, 1) : fills;
  if (duplicateFirstFill) fillRows.push(fills[0]);
  let html = `<!doctype html>
<html><head><meta http-equiv=Content-Type content="text/html; charset=utf-8">
<script>throw new Error("must not execute");</script></head><body>
<table><tr><td>CONTRACT NOTE NO.<br>TRADE DATE<br>SETTLEMENT NO<br>SETTLEMENT DATE
<td>V/R/123456<br>${noteDate}<br>999999<br>16/09/2026
<tr><td>Contract No.<td>:123456<td>Date<td>:${noteDate}</table>
<table><tr><td><a href="https://invalid.example/not-fetched" onclick="throw 1">KOTAK SECURITIES LTD. CONTRACT NOTE CUM TAX INVOICE</a>
<img src="https://invalid.example/not-fetched" onerror="throw 1"></table>
<table><tr><td>BSE EQUITY<td>MEMBER: BOMBAY STOCK EXCHANGE LIMITED.</table>
<table>
<tr><th>Exchange Code<th>Order No<th>Order Time<th>Trade No.<th>Trade Time
<th>Security/Contract Description<th>Buy/Sell<th>Quantity<th>Gross Rate/ Trade Price Per unit (Rs)
<th>Brokerage Rate per Unit (Rs)<th>Net Rate per Unit (Rs)<th>Net Total (Before Levies) (Rs)<th>Remarks<th>ISIN
<tr><td>${exchangeCode}<td>As Per Annex.<td>As Per Annex.<td>As Per Annex.<td>As Per Annex.
<td>${summaryName}<td>SELL<td>3<td>53.0333<td>0.0796<td>52.9537<td>${summaryAmount}<td><td>INE123A01016
</table>
<table>
<tr><th>ORDER NO<th>ORDER TIME<th>TRADE NO<th>TRADE TIME<th>SYMBOL<th>SCRIP NAME
<th>TRADE QTY<th>RATE<th>AMOUNT<th>PARTICIPANT CODE<th>CONTRACTED QTY<th>CONTRACTED AMOUNT
${fillRows.join("\n")}
<tr><td>&nbsp;<td>&nbsp;<td>Total<td>(S)<td>${totalSymbol}<td>${annexName}<td>3<td>53.0333
<td>159.10<td>&nbsp;<td>3<td>159.10
</table>
<table><tr><td>UCC CODE: TEST CLIENT</table>
</body></html>`;
  const strayPhysicalFill = fills[0].replace("<td>7001<td>", "<td>9003<td>");
  if (insertPhysicalFillBeforeAnnexHeader) {
    html = html.replace("<table>\n<tr><th>ORDER NO", `<table>\n${strayPhysicalFill}\n<tr><th>ORDER NO`);
  }
  const secondBalancedSection = `
<table>
<tr><th>Exchange Code<th>Order No<th>Order Time<th>Trade No.<th>Trade Time
<th>Security/Contract Description<th>Buy/Sell<th>Quantity<th>Gross Rate/ Trade Price Per unit (Rs)
<th>Brokerage Rate per Unit (Rs)<th>Net Rate per Unit (Rs)<th>Net Total (Before Levies) (Rs)<th>Remarks<th>ISIN
<tr><td>BSE<td>As Per Annex.<td>As Per Annex.<td>As Per Annex.<td>As Per Annex.
<td>SECOND EXAMPLE LTD<td>SELL<td>1<td>10.0000<td>0.0100<td>9.9900<td>(9.99)<td><td>INE999A01013
</table>
<table>
<tr><th>ORDER NO<th>ORDER TIME<th>TRADE NO<th>TRADE TIME<th>SYMBOL<th>SCRIP NAME
<th>TRADE QTY<th>RATE<th>AMOUNT<th>PARTICIPANT CODE<th>CONTRACTED QTY<th>CONTRACTED AMOUNT
<tr><td>20<td>10:00:00<td>8001<td>${noteDate}10:01:00<td>600002 X<td>SECOND EXAMPLE<td>1<td>10.00<td>10.00<td>&nbsp;<td>&nbsp;<td>&nbsp;
<tr><td>&nbsp;<td>&nbsp;<td>Total<td>(S)<td>600002 X<td>SECOND EXAMPLE<td>1<td>10.0000
<td>10.00<td>&nbsp;<td>1<td>10.00
</table>`;
  const extraUnsupportedSection = `
<table><tr><th>Side<th>Quantity<th>Price<th>Amount<th>ISIN
<tr><td>SELL<td>1<td>10.00<td>10.00<td>INE999A01013</table>`;
  const extraUnheadedSection = `<table><tr><td>21<td>10:00:00<td>SELL<td>1<td>10.00<td>10.00`;
  const sections = `${appendBalancedSecondSection ? secondBalancedSection : ""}` +
    `${appendUnsupportedTradeSection ? extraUnsupportedSection : ""}` +
    `${appendUnheadedTradeSection ? extraUnheadedSection : ""}` +
    `${appendHeaderlessPhysicalFill ? `<table>${strayPhysicalFill}</table>` : ""}`;
  return sections ? html.replace("</body>", `${sections}</body>`) : html;
}

function bufferOf(source: string, encoding: "utf8" | "latin1" = "utf8"): Buffer {
  return Buffer.from(source, encoding);
}

function namelessAnnexHtml(): string {
  let html = syntheticKotakHtml().replace(
    "SELL<td>3<td>53.0333<td>0.0796<td>52.9537<td>(158.86)",
    "BUY<td>477<td>3299.9769<td>4.9499<td>3304.9268<td>1576450.08",
  );
  const start = html.lastIndexOf("<table>", html.indexOf("<th>ORDER NO"));
  assert.ok(start >= 0);
  const end = html.indexOf("</table>", start) + "</table>".length;
  const quantities = [1, 1, 178, 25, 155, 67, 50];
  const fills = quantities.map((quantity, index) => {
    const price = index === 0 ? 3290 : index === 1 ? 3299 : 3300;
    return `<tr><td>BSE<td>${10 + index}<td>09:22:29<td>${7001 + index}<td>15/09/202610:36:51<td>500001 X<td>${quantity}<td>${price}<td>${quantity * price}<td><td><td>`;
  }).join("");
  const annex = `<table><tr><th>EXCHANGE CODE<th>ORDER NO<th>ORDER TIME<th>TRADE NO<th>TRADE TIME<th>SYMBOL<th>TRADE QTY<th>RATE<th>AMOUNT<th>PARTICIPANT CODE<th>CONTRACTED QTY<th>CONTRACTED AMOUNT
${fills}<tr><td><td><td><td>Total<td>(P)<td>500001 X<td>477<td>3299.9769<td>1574089.00<td><td>477<td>1574089.00</table>`;
  return html.slice(0, start) + annex + html.slice(end);
}

test("legacy exchange/symbol-only annex and purchase P retain every fill and printed settlement", async () => {
  const parsed = await parseContractNoteFile(bufferOf(namelessAnnexHtml()), "legacy.htm", "text/html");
  assert.equal(parsed.summaryReconciliationComplete, true);
  assert.equal(parsed.trades.length, 7);
  assert.equal(parsed.trades.reduce((sum, row) => sum + row.quantity, 0), 477);
  assert.equal(parsed.trades.reduce((sum, row) => sum + Math.round(row.netAmount * 100), 0), 157645008);
  assert.ok(parsed.trades.every(row => row.action === "BUY" && row.exchange === "BSE" && row.isin === "INE123A01016"));
  assert.deepEqual(parsed.trades.map(row => row.quantity), [1, 1, 178, 25, 155, 67, 50]);
});

test("nameless annex rejects conflicting symbols, exchanges and missing fills", () => {
  const html = namelessAnnexHtml();
  for (const broken of [
    html.replace("7001<td>15/09/202610:36:51<td>500001 X", "7001<td>15/09/202610:36:51<td>500002 X"),
    html.replace("<td>BSE<td>10", "<td>NSE<td>10"),
    html.replace(/<tr><td>BSE<td>10[\s\S]*?(?=<tr>)/, ""),
    html.replace("1576450.08", "1576460.08"),
  ]) {
    assert.equal(parseKotakHtmlContractNote(bufferOf(broken)).parsed, null);
  }
});

test("legacy Kotak HTML verifies physical fills against main and annex totals", async () => {
  const result = await parseContractNoteFile(
    bufferOf(syntheticKotakHtml()),
    "synthetic-note.HTM",
    "application/octet-stream",
  );
  assert.equal(result.sourceFormat, "html");
  assert.equal(result.broker, "Kotak Securities Ltd.");
  assert.equal(result.noteNumber, "123456");
  assert.equal(result.tradeDate, "2026-09-15");
  assert.equal(result.sourceMetadata.extractionComplete, true);
  assert.equal(result.sourceMetadata.extractionVerification, "VERIFIED");
  assert.equal(result.sourceMetadata.verificationMethod, "KOTAK_HTML_PHYSICAL_ANNEX_AND_MAIN_SUMMARY");
  assert.equal(result.summaryReconciliationComplete, true);
  assert.equal(result.trades.length, 2);
  assert.deepEqual(result.trades.map(row => [row.orderId, row.tradeId, row.action, row.quantity, row.price]), [
    ["10", "7001", "SELL", 2, 53.1],
    ["11", "7002", "SELL", 1, 52.9],
  ]);
  assert.equal(result.trades[0].exchange, "BSE");
  assert.equal(result.trades[0].isin, "INE123A01016");
  assert.match(result.trades[0].rawSourceText || "", /500001 X/);
  assert.equal(result.trades[0].sourceRows?.length, 1);
  assert.match(String(result.trades[0].rawIdentifiers?.mainSummaryRawSourceText), /53\.0333/);
  assert.equal(result.trades[1].sourceRowOrdinal, 1);
  assert.ok(result.trades[1].rowId);
  assert.equal(result.trades[0].rawIdentifiers?.mustNotExecute, undefined);
});

test("HTML/HTM detection and charset/entity handling work without rendering active markup", async () => {
  const cp1252 = syntheticKotakHtml({
    summaryName: "CAF\u00c9 &amp; COMPANY LTD",
    annexName: "CAF\u00c9 &amp; COMPANY",
  });
  const cp1252Bytes = bufferOf(cp1252.replace("charset=utf-8", "charset=windows-1252"), "latin1");
  const decoded = parseKotakHtmlContractNote(cp1252Bytes);
  assert.equal(decoded.charset, "windows-1252");
  assert.equal((decoded.parsed?.trades as any[])[0].name, "CAF\u00c9 & COMPANY");

  const utf8Html = syntheticKotakHtml({
    summaryName: "CAF&#201; &amp; COMPANY LTD",
    annexName: "CAF&#201; &amp; COMPANY",
  });
  const utf8Result = await parseContractNoteFile(bufferOf(utf8Html), "synthetic.html", "text/html");
  assert.equal(utf8Result.sourceFormat, "html");
  assert.equal(utf8Result.trades[0].name, "CAF\u00c9 & COMPANY");
  assert.doesNotMatch(utf8Result.trades[0].rawSourceText || "", /must not execute|https?:\/\//i);
});

test("missing, duplicate, conflicting, and ambiguous physical evidence fails closed", async () => {
  for (const [caseIndex, source] of [
    syntheticKotakHtml({ removeSecondFill: true }),
    syntheticKotakHtml({ duplicateFirstFill: true }),
    syntheticKotakHtml({ summaryAmount: "(158.00)" }),
    syntheticKotakHtml({ noteDate: "31/02/2026" }),
    syntheticKotakHtml({ annexDate: "16/09/2026" }),
    syntheticKotakHtml({ annexName: "UNRELATED SECURITY" }),
    syntheticKotakHtml({ fillSymbol: "500002 X" }),
    syntheticKotakHtml({ totalSymbol: "500002 X" }),
    syntheticKotakHtml({ exchangeCode: "MCX" }),
    syntheticKotakHtml({ exchangeCode: "NSE" }),
    syntheticKotakHtml({ appendBalancedSecondSection: true }),
    syntheticKotakHtml({ appendUnsupportedTradeSection: true }),
    syntheticKotakHtml({ appendUnheadedTradeSection: true }),
    syntheticKotakHtml({ appendHeaderlessPhysicalFill: true }),
    syntheticKotakHtml({ insertPhysicalFillBeforeAnnexHeader: true }),
  ].entries()) {
    const result = parseKotakHtmlContractNote(bufferOf(source));
    assert.equal(result.recognized, true);
    assert.equal(result.parsed, null, `rejection case ${caseIndex} must not verify`);
  }

  const unsupported = await assert.rejects(
    parseContractNoteFile(Buffer.from("<html><body><table><tr><td>not a Kotak note</td></tr></table></body></html>"),
      "statement.html", "text/html"),
    /Unsupported HTML contract-note layout/,
  );
  assert.equal(unsupported, undefined);
});

test("HTML never falls back to CSV parsing or AI extraction, and unsafe size is rejected", async () => {
  await assert.rejects(
    parseContractNoteFile(Buffer.from("date,action,quantity,price\n"), "statement.html", "text/html"),
    /Unsupported HTML contract-note layout/,
  );
  await assert.rejects(
    parseContractNoteFile(Buffer.alloc(5 * 1024 * 1024 + 1), "huge.htm", "text/html"),
    /exceeds the 5 MB safety limit/,
  );
});

test("ordinary text/plain is not misclassified as CSV", async () => {
  await assert.rejects(
    parseContractNoteFile(Buffer.from("A,B\n1,2\n"), "statement.txt", "text/plain"),
    /Unsupported contract-note file/,
  );
});