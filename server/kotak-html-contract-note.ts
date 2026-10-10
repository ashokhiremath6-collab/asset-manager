type HtmlTable = { rows: string[][] };

type KotakHtmlParse = {
  recognized: boolean;
  parsed: Record<string, unknown> | null;
  charset?: string;
  tableCount?: number;
  detailRowCount?: number;
  summaryRowCount?: number;
  mainSummaryFound?: boolean;
  annexFound?: boolean;
  reason?: string;
};

type HtmlSectionCoverage = {
  tableCount?: number;
  mainSummaryFound?: boolean;
  annexFound?: boolean;
};

type MainSecurity = {
  name: string;
  isin: string;
  exchange: string;
  action: "BUY" | "SELL";
  quantity: number;
  grossRate: number;
  brokerageRate: number;
  netRate: number;
  signedNetAmount: number;
  raw: string;
};

type AnnexFill = {
  exchange?: string;
  orderId: string;
  orderTime: string;
  tradeId: string;
  tradeTime: string;
  tradeDate: string | null;
  symbol: string;
  name: string;
  quantity: number;
  price: number;
  grossAmount: number;
  raw: string;
};

type AnnexTotal = {
  exchange?: string;
  side: "BUY" | "SELL";
  symbol: string;
  name: string;
  quantity: number;
  rate: number;
  amount: number;
  contractedQuantity: number;
  contractedAmount: number;
  raw: string;
};

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_TABLES = 500;
const MAX_ROWS = 25_000;
const MAX_CELLS = 100_000;
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_CELL_TEXT = 16_384;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: "\"",
  nbsp: "\u00a0",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  pound: "\u00a3",
  yen: "\u00a5",
  euro: "\u20ac",
  bull: "\u2022",
  hellip: "\u2026",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z][a-z0-9]+);/gi, (entity, code: string) => {
    if (code[0] !== "#") return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
    const hex = /^#x/i.test(code);
    const point = Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
    if (!Number.isInteger(point) || point <= 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) {
      return "\ufffd";
    }
    return String.fromCodePoint(point);
  });
}

function decodeHtml(buffer: Buffer): { html: string; charset: string } {
  if (buffer.length > MAX_HTML_BYTES) throw new Error("HTML contract note exceeds the 5 MB safety limit.");
  const utf8Bom = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  const utf16LeBom = buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe;
  const utf16BeBom = buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff;
  let charset: string | null = utf8Bom ? "utf-8" : utf16LeBom ? "utf-16le" : utf16BeBom ? "utf-16be" : null;

  if (!charset) {
    const prefix = buffer.subarray(0, Math.min(buffer.length, 8192)).toString("latin1");
    const declared = prefix.match(/\bcharset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;"'\s/>]+))/i);
    const label = (declared?.[1] || declared?.[2] || declared?.[3] || "").toLowerCase();
    if (label) {
      if (/^(?:utf-8|utf8)$/.test(label)) charset = "utf-8";
      else if (/^(?:windows-1252|cp1252|iso-8859-1|latin1|us-ascii)$/.test(label)) charset = "windows-1252";
      else if (/^(?:utf-16le|utf-16)$/.test(label)) charset = "utf-16le";
      else if (/^utf-16be$/.test(label)) charset = "utf-16be";
      else throw new Error(`Unsupported HTML character encoding "${label}".`);
    }
  }

  if (!charset) {
    try {
      const html = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      return { html, charset: "utf-8" };
    } catch {
      charset = "windows-1252";
    }
  }

  try {
    return { html: new TextDecoder(charset, { fatal: true }).decode(buffer), charset };
  } catch {
    throw new Error(`HTML could not be decoded as ${charset}.`);
  }
}

/**
 * Extract table-cell text without rendering HTML or interpreting attributes.
 * Links, CSS, scripts, forms, and other active content are never followed or
 * executed. The small tokenizer also tolerates common MSHTML omitted tags.
 */
function* htmlTokens(html: string): Generator<{ index: number; raw: string }> {
  let cursor = 0;
  while (cursor < html.length) {
    const start = html.indexOf("<", cursor);
    if (start < 0) return;
    cursor = start + 1;
    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", cursor + 3);
      if (end < 0) throw new Error("HTML contract note contains an unfinished comment.");
      cursor = end + 3;
      yield { index: start, raw: html.slice(start, cursor) };
      continue;
    }
    const nameStart = html[cursor] === "/" ? cursor + 1 : cursor;
    if (html[cursor] !== "!" && !/[a-z]/i.test(html[nameStart] || "")) continue;
    let quote: string | null = null;
    let end = cursor;
    for (; end < html.length; end++) {
      const char = html[end];
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") {
        break;
      }
    }
    if (end === html.length) {
      throw new Error("HTML contract note contains an unfinished tag or quoted attribute. Upload the complete HTML file or a PDF/CSV export.");
    }
    cursor = end + 1;
    yield { index: start, raw: html.slice(start, cursor) };
  }
}

function extractTables(html: string): HtmlTable[] {
  const tables: HtmlTable[] = [];
  const tableStack: Array<{
    table: HtmlTable;
    row: string[] | null;
    cell: string[] | null;
    cellLength: number;
  }> = [];
  let totalRows = 0;
  let totalCells = 0;
  let totalText = 0;
  let skipTag: string | null = null;
  let cursor = 0;

  const finishCell = (state: (typeof tableStack)[number]) => {
    if (state.cell == null) return;
    const value = state.cell.join("").replace(/[\u00a0\t\r\n ]+/g, " ").trim();
    if (value.length > MAX_CELL_TEXT) throw new Error("HTML table cell exceeds the 16 KB safety limit.");
    state.row ||= [];
    state.row.push(value);
    state.cell = null;
    state.cellLength = 0;
    totalCells += 1;
    if (totalCells > MAX_CELLS) throw new Error("HTML contract note contains too many table cells.");
  };
  const finishRow = (state: (typeof tableStack)[number]) => {
    finishCell(state);
    if (state.row == null) return;
    state.table.rows.push(state.row);
    state.row = null;
    totalRows += 1;
    if (totalRows > MAX_ROWS) throw new Error("HTML contract note contains too many table rows.");
  };
  const appendText = (source: string) => {
    if (!tableStack.length || skipTag) return;
    const state = tableStack[tableStack.length - 1];
    if (state.cell == null) return;
    const text = decodeEntities(source);
    state.cellLength += text.length;
    totalText += text.length;
    if (state.cellLength > MAX_CELL_TEXT || totalText > MAX_TEXT) {
      throw new Error("HTML contract note contains too much extracted text.");
    }
    state.cell.push(text);
  };

  for (const token of htmlTokens(html)) {
    appendText(html.slice(cursor, token.index));
    cursor = token.index + token.raw.length;
    const raw = token.raw;
    if (raw.startsWith("<!--") || /^<!/i.test(raw)) continue;
    const isClosing = /^<\//.test(raw);
    // Legacy MSHTML emits pseudo-tags such as <style="..."> in cells.
    // They are not STYLE elements and must not hide following trade sections.
    const tagName = raw.match(/^<\/?([a-z][\w:-]*)(?=[\s/>])/i)?.[1]?.toLowerCase();
    if (!tagName) continue;

    if (skipTag) {
      if (isClosing && tagName === skipTag) skipTag = null;
      continue;
    }
    if (!isClosing && /^(?:script|style|iframe|object|embed|noscript|svg|math)$/.test(tagName)) {
      if (!/\/\s*>$/.test(raw)) skipTag = tagName;
      continue;
    }

    if (!isClosing && tagName === "table") {
      if (tables.length >= MAX_TABLES || tableStack.length >= 32) {
        throw new Error("HTML contract note exceeds the table/nesting safety limit.");
      }
      const table = { rows: [] as string[][] };
      tables.push(table);
      tableStack.push({ table, row: null, cell: null, cellLength: 0 });
      continue;
    }
    if (!tableStack.length) continue;
    const state = tableStack[tableStack.length - 1];
    if (tagName === "table" && isClosing) {
      finishRow(state);
      tableStack.pop();
      continue;
    }
    if (tagName === "tr") {
      if (isClosing) finishRow(state);
      else {
        finishRow(state);
        state.row = [];
      }
      continue;
    }
    if (tagName === "td" || tagName === "th") {
      if (isClosing) finishCell(state);
      else {
        finishCell(state);
        state.row ||= [];
        state.cell = [];
        state.cellLength = 0;
      }
      continue;
    }
    if (!isClosing && tagName === "br" && state.cell != null) appendText("\n");
    else if (!isClosing && /^(?:p|div|li)$/.test(tagName) && state.cell != null) appendText(" ");
  }
  appendText(html.slice(cursor));
  while (tableStack.length) {
    const state = tableStack.pop()!;
    finishRow(state);
  }
  return tables;
}

function normalizeLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function rawRow(row: string[]): string {
  return row.map(cell => cell.trim()).join(" | ");
}

function parseNumber(value: string, label: string, allowNegative = true): number {
  let source = value.trim().replace(/^(?:rs\.?|inr|₹)\s*/i, "").replace(/\s/g, "");
  let sign = 1;
  if (/^\(.*\)$/.test(source)) {
    if (!allowNegative) throw new Error(`Invalid ${label} in Kotak HTML contract note.`);
    sign = -1;
    source = source.slice(1, -1);
  }
  if (/^-/.test(source)) {
    if (!allowNegative) throw new Error(`Invalid ${label} in Kotak HTML contract note.`);
    sign *= -1;
    source = source.slice(1);
  } else if (source.startsWith("+")) source = source.slice(1);
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(source)) {
    throw new Error(`Missing or ambiguous ${label} in Kotak HTML contract note.`);
  }
  const number = sign * Number(source.replace(/,/g, ""));
  if (!Number.isFinite(number)) throw new Error(`Invalid ${label} in Kotak HTML contract note.`);
  return number;
}

function parseDate(value: string): string {
  const match = value.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  if (!match) throw new Error("Missing printed trade date in Kotak HTML contract note.");
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) {
    throw new Error("Invalid printed trade date in Kotak HTML contract note.");
  }
  return iso;
}

function parseNoteNumber(value: string): string {
  const tokens = value.match(/\d+/g) || [];
  const note = tokens.at(-1);
  if (!note) throw new Error("Missing printed contract note number in Kotak HTML contract note.");
  return note;
}

function normalizedSymbol(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function isPhysicalFillEvidenceRow(row: string[]): boolean {
  const isNumeric = (value: string) =>
    /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value.trim());
  for (let start = 0; start + 8 < row.length; start += 1) {
    const [orderId, orderTime, tradeId, tradeTime, symbol, name, quantity, rate, amount] =
      row.slice(start, start + 9).map(value => value.trim());
    const timeMatch = tradeTime.match(/^(?:\d{2}\/\d{2}\/\d{4})?((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/);
    if (/^\d+$/.test(orderId) && validTime(orderTime) && /^\d+$/.test(tradeId) &&
        timeMatch && validTime(timeMatch[1]) && Boolean(symbol) && Boolean(name) &&
        !isNumeric(name) && isNumeric(quantity) && Number(quantity.replace(/,/g, "")) > 0 &&
        isNumeric(rate) && Number(rate.replace(/,/g, "")) > 0 &&
        isNumeric(amount) && Number(amount.replace(/,/g, "")) > 0) {
      return true;
    }
  }
  return false;
}

function inspectTradeSections(tables: HtmlTable[]): { mainTable: number; annexTable: number } {
  const mainTables: number[] = [];
  const annexTables: number[] = [];
  for (const [tableIndex, table] of tables.entries()) {
    for (const row of table.rows) {
      const header = row.map(normalizeLabel);
      const has = (pattern: RegExp) => header.some(label => pattern.test(label));
      const isMainHeader =
        has(/^exchangecode$/) && has(/^orderno$/) && has(/^traden[o.]*$/) &&
        has(/^(?:securitycontractdescription|securitydescription|scripname)$/) &&
        has(/^(?:buysell|buysellindicator)$/) && has(/^quantity$/) &&
        has(/^(?:grossratetradepriceperunitrs|grossrate|tradepriceperunitrs)$/) &&
        has(/^brokeragerateperunitrs$/) && has(/^netrateperunitrs$/) &&
        has(/^nettotalbeforeleviesrs$/) && has(/^isin$/);
      const isAnnexHeader =
        has(/^orderno$/) && has(/^ordertime$/) && has(/^tradeno$/) && has(/^tradetime$/) &&
        has(/^symbol$/) && (has(/^scripname$/) || has(/^exchangecode$/)) && has(/^tradeqty$/) && has(/^rate$/) &&
        has(/^amount$/) && has(/^contractedqty$/) && has(/^contractedamount$/);
      if (isMainHeader) mainTables.push(tableIndex);
      if (isAnnexHeader) annexTables.push(tableIndex);
    }
  }
  if (mainTables.length > 1 || annexTables.length > 1) {
    throw new Error("Additional or repeated Kotak trade-summary/annex sections are unsupported; nothing was imported.");
  }
  return {
    mainTable: mainTables[0] ?? -1,
    annexTable: annexTables[0] ?? -1,
  };
}

function hasUnsupportedTradeTable(tables: HtmlTable[], mainTable: number, annexTable: number): boolean {
  const annexHeaderIndex = annexTable >= 0
    ? tables[annexTable].rows.findIndex(row => {
      const header = row.map(normalizeLabel);
      const has = (pattern: RegExp) => header.some(label => pattern.test(label));
      return has(/^orderno$/) && has(/^ordertime$/) && has(/^tradeno$/) &&
        has(/^tradetime$/) && has(/^symbol$/) && (has(/^scripname$/) || has(/^exchangecode$/)) &&
        has(/^tradeqty$/) && has(/^rate$/) && has(/^amount$/) &&
        has(/^contractedqty$/) && has(/^contractedamount$/);
    })
    : -1;
  for (const [tableIndex, table] of tables.entries()) {
    for (const [rowIndex, row] of table.rows.entries()) {
      if (!isPhysicalFillEvidenceRow(row)) continue;
      if (tableIndex !== annexTable || rowIndex <= annexHeaderIndex) return true;
    }
  }

  return tables.some((table, tableIndex) => {
    if (tableIndex === mainTable || tableIndex === annexTable) return false;
    const headers = table.rows.flatMap(row => row.map(normalizeLabel));
    const hasHeader = (pattern: RegExp) => headers.some(value => pattern.test(value));
    const hasSideHeader = hasHeader(/^(?:side|action|buysell|transactiontype)$/);
    const hasQuantityHeader = hasHeader(/^(?:quantity|qty|tradeqty|units)$/);
    const hasRateHeader = hasHeader(/^(?:rate|price|grossrate|tradeprice|tradepriceperunit)$/);
    const hasIdentityHeader = hasHeader(/^(?:isin|symbol|security|securityname|scrip|scripname|instrument)$/);
    const hasTradeIdHeader = hasHeader(/^(?:orderno|orderid|traden[o.]*|tradeid|transactionid)$/);
    const hasTradeLikeData = table.rows.some(row => {
      const numericCells = row.filter(cell =>
        /^(?:\(?-?[\d,]+(?:\.\d+)?\)?|[BS])$/i.test(cell.trim())).length;
      const exactSide = row.some(cell => /^(?:BUY|SELL|B|S|\((?:B|S)\))$/i.test(cell.trim()));
      return numericCells >= 2 && (exactSide || hasTradeIdHeader);
    });
    const hasUnheadedFillEvidence = table.rows.some(row => {
      const numericCells = row.filter(cell => /^(?:\(?-?[\d,]+(?:\.\d+)?\)?)$/.test(cell.trim())).length;
      return numericCells >= 3 &&
        row.some(cell => /^(?:BUY|SELL|B|S|\((?:B|S)\))$/i.test(cell.trim()));
    });
    if (hasUnheadedFillEvidence) return true;
    return hasTradeLikeData &&
      ((hasSideHeader && hasQuantityHeader && hasRateHeader) ||
       (hasQuantityHeader && hasRateHeader && hasIdentityHeader) ||
       (hasTradeIdHeader && hasQuantityHeader && hasRateHeader));
  });
}

function findMainRows(tables: HtmlTable[], defaultExchange: string): {
  rows: MainSecurity[];
  found: boolean;
} {
  for (const table of tables) {
    for (let headerIndex = 0; headerIndex < table.rows.length; headerIndex += 1) {
      const header = table.rows[headerIndex].map(normalizeLabel);
      const find = (pattern: RegExp) => header.findIndex(label => pattern.test(label));
      const indexes = {
        exchange: find(/^exchangecode$/),
        order: find(/^orderno$/),
        trade: find(/^traden[o.]*$/),
        name: find(/^(?:securitycontractdescription|securitydescription|scripname)$/),
        side: find(/^(?:buysell|buysellindicator)$/),
        quantity: find(/^quantity$/),
        grossRate: find(/^(?:grossratetradepriceperunitrs|grossrate|tradepriceperunitrs)$/),
        brokerageRate: find(/^brokeragerateperunitrs$/),
        netRate: find(/^netrateperunitrs$/),
        netAmount: find(/^nettotalbeforeleviesrs$/),
        isin: find(/^isin$/),
      };
      if (Object.values(indexes).some(index => index < 0)) continue;

      const rows: MainSecurity[] = [];
      const candidates: string[][] = [];
      for (const row of table.rows.slice(headerIndex + 1)) {
        const sideText = row[indexes.side] || "";
        const hasSummaryIdentity = Boolean((row[indexes.name] || "").trim() || (row[indexes.isin] || "").trim());
        const hasSummaryEconomics = [
          row[indexes.quantity], row[indexes.grossRate], row[indexes.brokerageRate],
          row[indexes.netRate], row[indexes.netAmount],
        ].some(value => Boolean((value || "").trim()));
        if (/\b(?:buy|sell)\b/i.test(sideText) || (hasSummaryIdentity && hasSummaryEconomics)) candidates.push(row);
      }
      if (!candidates.length) return { rows, found: true };
      for (const row of candidates) {
        if (!/\b(?:buy|sell)\b/i.test(row[indexes.side] || "")) {
          throw new Error("A Kotak HTML main-summary security row has a missing or ambiguous side.");
        }
        const action = /\bbuy\b/i.test(row[indexes.side]) ? "BUY" : "SELL";
        if (/\b(?:buy|sell)\b/i.test(row[indexes.side]) &&
            /\bbuy\b/i.test(row[indexes.side]) && /\bsell\b/i.test(row[indexes.side])) {
          throw new Error("Ambiguous side in Kotak HTML contract-note summary.");
        }
        const name = (row[indexes.name] || "").trim();
        const isin = (row[indexes.isin] || "").trim().toUpperCase();
        if (!name || !/^IN[A-Z0-9]{10}$/.test(isin)) {
          throw new Error("Missing security name or ISIN in Kotak HTML contract-note summary.");
        }
        const exchangeSource = (row[indexes.exchange] || "").trim().toUpperCase();
        if (exchangeSource && !/^(?:NSE|BSE)$/.test(exchangeSource)) {
          throw new Error(`Unsupported explicit exchange code "${exchangeSource}" in Kotak HTML summary.`);
        }
        const exchange = exchangeSource || defaultExchange;
        if (!exchange) throw new Error("Missing or ambiguous exchange in Kotak HTML contract-note summary.");
        if (exchangeSource && defaultExchange && exchangeSource !== defaultExchange) {
          throw new Error("Kotak HTML exchange column conflicts with the printed cash-equity segment.");
        }
        const quantity = parseNumber(row[indexes.quantity] || "", "summary quantity", false);
        const grossRate = parseNumber(row[indexes.grossRate] || "", "summary gross rate", false);
        const brokerageRate = parseNumber(row[indexes.brokerageRate] || "", "summary brokerage rate", false);
        const netRate = parseNumber(row[indexes.netRate] || "", "summary net rate", false);
        const signedNetAmount = parseNumber(row[indexes.netAmount] || "", "summary net amount");
        if (!Number.isInteger(quantity) || quantity <= 0 || grossRate <= 0 || netRate <= 0 ||
            (action === "BUY" ? signedNetAmount <= 0 : signedNetAmount >= 0)) {
          throw new Error("Invalid quantity, rate, or side-signed amount in Kotak HTML contract-note summary.");
        }
        const expectedRate = grossRate + (action === "BUY" ? 1 : -1) * brokerageRate;
        if (Math.abs(expectedRate - netRate) > 0.00015 ||
            Math.abs(quantity * netRate - Math.abs(signedNetAmount)) > quantity * 0.00005 + 0.011) {
          throw new Error("Kotak HTML summary gross, brokerage, net rate, and amount disagree.");
        }
        rows.push({
          name, isin, exchange, action, quantity, grossRate, brokerageRate,
          netRate, signedNetAmount, raw: rawRow(row),
        });
      }
      if (rows.length !== candidates.length) throw new Error("Kotak HTML summary rows could not be fully read.");
      if (new Set(rows.map(row => row.isin)).size !== rows.length) {
        throw new Error("Duplicate or ambiguous ISIN rows in Kotak HTML contract-note summary.");
      }
      return { rows, found: true };
    }
  }
  return { rows: [], found: false };
}

function validTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value.trim());
}

function normalizedName(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function namesCompatible(left: string, right: string): boolean {
  const a = normalizedName(left);
  const b = normalizedName(right);
  return a.length >= 5 && b.length >= 5 && (a === b || a.startsWith(b) || b.startsWith(a));
}

function extractAnnex(tables: HtmlTable[]): {
  fills: AnnexFill[];
  totals: AnnexTotal[];
  found: boolean;
} {
  for (const table of tables) {
    for (let headerIndex = 0; headerIndex < table.rows.length; headerIndex += 1) {
      const header = table.rows[headerIndex].map(normalizeLabel);
      const find = (pattern: RegExp) => header.findIndex(label => pattern.test(label));
      const indexes = {
        orderId: find(/^orderno$/),
        orderTime: find(/^ordertime$/),
        tradeId: find(/^tradeno$/),
        tradeTime: find(/^tradetime$/),
        symbol: find(/^symbol$/),
        name: find(/^scripname$/),
        quantity: find(/^tradeqty$/),
        rate: find(/^rate$/),
        amount: find(/^amount$/),
        contractedQuantity: find(/^contractedqty$/),
        contractedAmount: find(/^contractedamount$/),
      };
      const exchangeIndex = find(/^exchangecode$/);
      if (Object.entries(indexes).some(([key, index]) => key !== "name" && index < 0) ||
          (indexes.name < 0 && exchangeIndex < 0)) continue;
      const fills: AnnexFill[] = [];
      const totals: AnnexTotal[] = [];
      for (const row of table.rows.slice(headerIndex + 1)) {
        if (!row.some(cell => cell.trim())) continue;
        const tradeIdText = (row[indexes.tradeId] || "").trim();
        if (/^total$/i.test(tradeIdText)) {
          const sideCell = (row[indexes.tradeTime] || "").trim();
          const side = /^\(?\s*[BP]\s*\)?$/i.test(sideCell) ? "BUY" :
            /^\(?\s*S\s*\)?$/i.test(sideCell) ? "SELL" : null;
          if (!side) throw new Error("Missing or ambiguous side in Kotak HTML annex total.");
          const symbol = (row[indexes.symbol] || "").trim();
          const name = indexes.name < 0 ? "" : (row[indexes.name] || "").trim();
          const exchange = exchangeIndex < 0 ? undefined : (row[exchangeIndex] || "").trim().toUpperCase();
          if (exchange && !/^(?:BSE|NSE)$/.test(exchange)) throw new Error("Invalid exchange in Kotak HTML annex.");
          const quantity = parseNumber(row[indexes.quantity] || "", "annex total quantity", false);
          const rate = parseNumber(row[indexes.rate] || "", "annex total rate", false);
          const amount = parseNumber(row[indexes.amount] || "", "annex total amount", false);
          const contractedQuantity = parseNumber(row[indexes.contractedQuantity] || "", "contracted quantity", false);
          const contractedAmount = parseNumber(row[indexes.contractedAmount] || "", "contracted amount", false);
          if ((indexes.name >= 0 && !name) || !symbol || !Number.isInteger(quantity) || quantity <= 0 ||
              Math.abs(quantity - contractedQuantity) > 0.000001) {
            throw new Error("Invalid or conflicting Kotak HTML annex total row.");
          }
          totals.push({
            exchange, side, symbol, name, quantity, rate, amount, contractedQuantity, contractedAmount, raw: rawRow(row),
          });
          continue;
        }
        const candidateFields = [
          indexes.orderId, indexes.orderTime, indexes.tradeId, indexes.tradeTime, indexes.symbol,
          indexes.name, indexes.quantity, indexes.rate, indexes.amount,
        ].map(index => (row[index] || "").trim());
        const candidateCount = candidateFields.filter(Boolean).length;
        if (!candidateCount) continue;
        if (candidateCount < (indexes.name < 0 ? 6 : 7)) {
          throw new Error("Incomplete physical fill row in Kotak HTML annex.");
        }
        const [orderId, orderTime, tradeId, tradeTime, symbol, name] = candidateFields;
        const exchange = exchangeIndex < 0 ? undefined : (row[exchangeIndex] || "").trim().toUpperCase();
        if (exchangeIndex >= 0 && !/^(?:BSE|NSE)$/.test(exchange || "")) throw new Error("Invalid exchange in Kotak HTML annex.");
        const quantity = parseNumber(row[indexes.quantity] || "", "annex fill quantity", false);
        const price = parseNumber(row[indexes.rate] || "", "annex fill rate", false);
        const grossAmount = parseNumber(row[indexes.amount] || "", "annex fill gross amount", false);
        const timeDate = tradeTime.match(/^(\d{2}\/\d{2}\/\d{4})(.*)$/);
        const actualTradeTime = timeDate ? timeDate[2].trim() : tradeTime;
        if (!/^\d+$/.test(orderId) || !/^\d+$/.test(tradeId) ||
            !validTime(orderTime) || !validTime(actualTradeTime) || !symbol || (indexes.name >= 0 && !name) ||
            !Number.isInteger(quantity) || quantity <= 0 || price <= 0 || grossAmount <= 0 ||
            Math.abs(quantity * price - grossAmount) > quantity * 0.00005 + 0.011) {
          throw new Error("Invalid physical fill evidence in Kotak HTML annex.");
        }
        fills.push({
          exchange, orderId, orderTime, tradeId, tradeTime: actualTradeTime,
          tradeDate: timeDate ? timeDate[1] : null,
          symbol, name,
          quantity, price, grossAmount, raw: rawRow(row),
        });
      }
      return { fills, totals, found: true };
    }
  }
  return { fills: [], totals: [], found: false };
}

function parsePrintedHeader(tables: HtmlTable[], allText: string): { noteNumber: string; tradeDate: string } {
  const noteNumbers: string[] = [];
  const tradeDates: string[] = [];
  for (const table of tables) {
    for (const row of table.rows) {
      const joined = row.join(" | ");
      if (/contract\s+note\s+no\.?/i.test(joined) && /trade\s+date/i.test(joined)) {
        const labelCell = row.findIndex(cell => /contract\s+note\s+no\.?/i.test(cell));
        const valueCell = row[labelCell + 1] || "";
        const noteDate = valueCell.match(/(\d+)[^\d]+(\d{2}\/\d{2}\/\d{4})/);
        if (noteDate) {
          noteNumbers.push(noteDate[1]);
          tradeDates.push(parseDate(noteDate[2]));
        } else {
          const possibleNote = valueCell.match(/\d+/);
          const possibleDate = valueCell.match(/\d{2}\/\d{2}\/\d{4}/);
          if (possibleNote) noteNumbers.push(possibleNote[1]);
          if (possibleDate) tradeDates.push(parseDate(possibleDate[0]));
        }
      }
      const contractLabelIndex = row.findIndex(cell => /^contract\s+no\.?$/i.test(cell.trim()));
      const dateLabelIndex = row.findIndex(cell => /^date$/i.test(cell.trim()));
      if (contractLabelIndex >= 0 && row[contractLabelIndex + 1]) {
        const noteValue = row[contractLabelIndex + 1].replace(/^\s*:\s*/, "");
        const match = noteValue.match(/\d+/);
        if (match) noteNumbers.push(match[0]);
      }
      if (dateLabelIndex >= 0 && row[dateLabelIndex + 1]) {
        const date = row[dateLabelIndex + 1].match(/\d{2}\/\d{2}\/\d{4}/);
        if (date) tradeDates.push(parseDate(date[0]));
      }
    }
  }
  if (!noteNumbers.length) {
    const match = allText.match(/contract\s+note\s+no\.?\s*:?\s*([^\n|]{1,80})/i);
    if (match) noteNumbers.push(parseNoteNumber(match[1]));
  }
  if (!tradeDates.length) {
    const match = allText.match(/trade\s+date\s*:?\s*([^\n|]{1,80})/i);
    if (match) tradeDates.push(parseDate(match[1]));
  }
  if (!noteNumbers.length || !tradeDates.length ||
      new Set(noteNumbers).size !== 1 || new Set(tradeDates).size !== 1) {
    throw new Error("Missing, conflicting, or ambiguous printed note number/date in Kotak HTML contract note.");
  }
  return { noteNumber: noteNumbers[0], tradeDate: tradeDates[0] };
}

function verifyHtmlDocument(
  tables: HtmlTable[],
  allText: string,
  coverage: HtmlSectionCoverage,
): Record<string, unknown> {
  if (!/KOTAK\s+SECURITIES\s+LTD/i.test(allText) ||
      !/CONTRACT\s+NOTE(?:\s+CUM\s+TAX\s+INVOICE)?/i.test(allText)) {
    throw new Error("HTML contract-note layout is not a supported Kotak contract note.");
  }
  const exchangeLabels = Array.from(allText.matchAll(/\b(NSE|BSE)\s+EQUITY\b/gi), match => match[1].toUpperCase());
  const distinctExchanges = Array.from(new Set(exchangeLabels));
  const defaultExchange = distinctExchanges.length === 1 ? distinctExchanges[0] : "";
  const tradeSections = inspectTradeSections(tables);
  coverage.mainSummaryFound = tradeSections.mainTable >= 0;
  coverage.annexFound = tradeSections.annexTable >= 0;
  if (tradeSections.mainTable < 0 || tradeSections.annexTable < 0) {
    throw new Error("Kotak HTML contract note is missing its supported main-summary or annex section.");
  }
  if (hasUnsupportedTradeTable(tables, tradeSections.mainTable, tradeSections.annexTable)) {
    throw new Error("An additional unsupported trade-bearing HTML section was found; nothing was imported.");
  }
  const main = findMainRows(tables, defaultExchange);
  const annex = extractAnnex(tables);
  if (!main.found || !main.rows.length || !annex.found || !annex.fills.length || !annex.totals.length) {
    throw new Error("Kotak HTML contract note is missing its main security summary, physical annex fills, or annex totals.");
  }
  const { noteNumber, tradeDate } = parsePrintedHeader(tables, allText);
  // Older annexes identify fills by exchange/symbol without repeating the name.
  // Bind only a single, fully reconciled security; never guess between summaries.
  if (annex.totals.some(total => !total.name)) {
    if (main.rows.length !== 1 || annex.totals.length !== 1 ||
        annex.fills.some(fill => fill.exchange !== main.rows[0].exchange ||
          normalizedSymbol(fill.symbol) !== normalizedSymbol(annex.totals[0].symbol)) ||
        (annex.totals[0].exchange && annex.totals[0].exchange !== main.rows[0].exchange)) {
      throw new Error("Ambiguous security association in Kotak HTML annex without scrip names.");
    }
    annex.totals[0].name = main.rows[0].name;
    for (const fill of annex.fills) fill.name = main.rows[0].name;
  }
  if (new Set(main.rows.map(row => row.exchange)).size !== 1) {
    throw new Error("Mixed or ambiguous exchange rows are not supported in this Kotak HTML contract note.");
  }

  const fillKeys = annex.fills.map(fill =>
    `${main.rows[0].exchange}:${fill.orderId}:${fill.tradeId}`);
  if (new Set(fillKeys).size !== fillKeys.length ||
      new Set(annex.fills.map(fill => fill.raw)).size !== annex.fills.length) {
    throw new Error("Duplicate physical fill rows or order/trade identifiers in Kotak HTML annex.");
  }

  const mappedTotals = new Set<AnnexTotal>();
  const parsedTrades: Record<string, unknown>[] = [];
  const summaryRows: Record<string, unknown>[] = [];
  for (const security of main.rows) {
    const matchingTotals = annex.totals.filter(total =>
      total.side === security.action && namesCompatible(security.name, total.name));
    if (matchingTotals.length !== 1) {
      throw new Error("Kotak HTML annex total cannot be matched unambiguously to one main summary security.");
    }
    const total = matchingTotals[0];
    mappedTotals.add(total);
    const matchingFills = annex.fills.filter(fill => namesCompatible(security.name, fill.name));
    if (!matchingFills.length || matchingFills.some(fill =>
      !namesCompatible(fill.name, total.name) ||
      !fill.symbol.trim() ||
      normalizedSymbol(fill.symbol) !== normalizedSymbol(total.symbol))) {
      throw new Error("Kotak HTML physical fill cannot be matched unambiguously to a main summary security.");
    }
    if (matchingFills.some(fill => fill.tradeDate && parseDate(fill.tradeDate) !== tradeDate)) {
      throw new Error("Kotak HTML annex trade date conflicts with the printed contract-note date.");
    }
    const quantity = matchingFills.reduce((sum, fill) => sum + fill.quantity, 0);
    const gross = matchingFills.reduce((sum, fill) => sum + fill.grossAmount, 0);
    const signedNet = matchingFills.reduce((sum, fill) => {
      const signedRate = fill.price + (security.action === "BUY" ? 1 : -1) * security.brokerageRate;
      if (signedRate <= 0) throw new Error("Invalid net rate for a physical fill in Kotak HTML annex.");
      return sum + (security.action === "BUY" ? 1 : -1) * fill.quantity * signedRate;
    }, 0);
    const tolerance = quantity * 0.00005 + 0.011;
    if (quantity !== security.quantity || quantity !== total.quantity ||
        Math.abs(gross - security.quantity * security.grossRate) > tolerance ||
        Math.abs(gross - total.amount) > tolerance ||
        Math.abs(gross - total.quantity * total.rate) > tolerance ||
        Math.abs(total.contractedAmount - gross) > 0.02 ||
        Math.abs(signedNet - security.signedNetAmount) > tolerance) {
      throw new Error("Kotak HTML physical annex quantities or gross/net totals conflict with the main summary.");
    }
    const signedQuantity = security.action === "BUY" ? quantity : -quantity;
    summaryRows.push({
      name: security.name,
      originalName: security.name,
      isin: security.isin,
      exchange: security.exchange,
      buyQuantity: security.action === "BUY" ? quantity : 0,
      sellQuantity: security.action === "SELL" ? quantity : 0,
      rawSourceText: security.raw,
      rawIdentifiers: {
        netQuantity: signedQuantity,
        netObligation: security.signedNetAmount,
        grossRate: security.grossRate,
        brokerageRate: security.brokerageRate,
        netRate: security.netRate,
        totalValue: Math.abs(security.signedNetAmount),
        annexTotalRawSourceText: total.raw,
        deterministicExtractor: "KOTAK_HTML_MAIN_SUMMARY_V1",
      },
    });
    let allocatedNetCents = 0;
    const summaryNetCents = Math.round(Math.abs(security.signedNetAmount) * 100);
    for (const [fillIndex, fill] of matchingFills.entries()) {
      const netRate = fill.price + (security.action === "BUY" ? 1 : -1) * security.brokerageRate;
      const calculatedNetAmount = Math.abs(fill.quantity * netRate);
      // Printed per-unit rates are rounded. Preserve the verified printed
      // settlement total, recording the residual allocation in the evidence.
      const netCents = fillIndex === matchingFills.length - 1
        ? summaryNetCents - allocatedNetCents
        : Math.round(calculatedNetAmount * 100);
      allocatedNetCents += netCents;
      if (netCents <= 0) throw new Error("Invalid reconciled native amount in Kotak HTML annex.");
      parsedTrades.push({
        name: fill.name,
        originalName: fill.name,
        action: security.action,
        quantity: fill.quantity,
        price: fill.price,
        netAmount: netCents / 100,
        charges: fill.quantity * security.brokerageRate,
        exchange: security.exchange,
        orderId: fill.orderId,
        tradeId: fill.tradeId,
        isin: security.isin,
        confidence: 1,
        rawSourceText: fill.raw,
        sourceRows: [fill.raw, security.raw, total.raw],
        rawIdentifiers: {
          orderTime: fill.orderTime,
          tradeTime: fill.tradeTime,
          symbol: fill.symbol,
          grossAmount: fill.grossAmount,
          brokeragePerUnit: security.brokerageRate,
          netRate,
          signedNetAmount: (security.action === "BUY" ? 1 : -1) * netCents / 100,
          calculatedNetAmount,
          summaryRoundingAdjustment: netCents / 100 - calculatedNetAmount,
          mainSummaryRawSourceText: security.raw,
          annexTotalRawSourceText: total.raw,
          deterministicExtractor: "KOTAK_HTML_ANNEX_FILL_V1",
        },
      });
    }
  }
  if (mappedTotals.size !== annex.totals.length ||
      parsedTrades.length !== annex.fills.length ||
      new Set(parsedTrades.map(row => `${row.exchange}:${row.orderId}:${row.tradeId}`)).size !== parsedTrades.length) {
    throw new Error("Kotak HTML note has unmatched, missing, or ambiguous annex rows.");
  }
  const header = parsePrintedHeader(tables, allText);
  return {
    documentType: "CONTRACT_NOTE",
    documentConfidence: 1,
    broker: "Kotak Securities Ltd.",
    noteNumber: header.noteNumber,
    tradeDate: header.tradeDate,
    clientName: null,
    equitySummary: summaryRows,
    trades: parsedTrades,
  };
}

export function parseKotakHtmlContractNote(buffer: Buffer): KotakHtmlParse {
  let decoded: { html: string; charset: string };
  const coverage: HtmlSectionCoverage = {};
  try {
    decoded = decodeHtml(buffer);
    const tables = extractTables(decoded.html);
    coverage.tableCount = tables.length;
    const allText = tables.flatMap(table => table.rows.flatMap(row => row)).join("\n");
    if (!/KOTAK\s+SECURITIES\s+LTD/i.test(allText)) {
      return { recognized: false, parsed: null, charset: decoded.charset, tableCount: tables.length };
    }
    const parsed = verifyHtmlDocument(tables, allText, coverage);
    return {
      recognized: true,
      parsed,
      charset: decoded.charset,
      tableCount: tables.length,
      detailRowCount: (parsed.trades as unknown[]).length,
      summaryRowCount: (parsed.equitySummary as unknown[]).length,
      mainSummaryFound: coverage.mainSummaryFound,
      annexFound: coverage.annexFound,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Kotak HTML extraction failed.";
    return { recognized: true, parsed: null, reason: message, ...coverage };
  }
}