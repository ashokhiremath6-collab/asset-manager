import { PDFParse } from "pdf-parse";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface IiflHistoricalHolding {
  name: string;
  identifier: string | null;
  category: string;
  quantity: number | null;
  holdingCost: number | null;
  marketValue: number;
  priceDate: string | null;
}

export interface IiflHistoricalTransaction {
  date: string;
  type: string;
  amount: number;
  holdingName: string | null;
}

export interface IiflHistoricalCashFlow {
  date: string;
  amount: number;
  ledgerName: string;
  narration: string | null;
}

export interface IiflHistoricalReport {
  reportDate: string;
  periodFrom: string | null;
  periodTo: string | null;
  holdings: IiflHistoricalHolding[];
  transactions: IiflHistoricalTransaction[];
  cashFlows: IiflHistoricalCashFlow[];
  cashFlowCoverage: "not_provided" | "printed_no_data" | "rows_present";
  warnings: string[];
  portfolioTotal: number | null;
}

interface PositionedItem {
  text: string;
  x: number;
  y: number;
  width: number;
}

interface PositionedLine {
  y: number;
  items: PositionedItem[];
  text: string;
}

interface PositionedPage {
  number: number;
  text: string;
  lines: PositionedLine[];
}

const DATE_PATTERN = /^(?:\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4}|\d{1,2}-[A-Za-z]{3}-\d{2,4})$/;
const AMOUNT_PATTERN = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;

function unsupported(message: string): never {
  throw new Error(`Unsupported or malformed IIFL historical report: ${message}`);
}

function normalizeSpaces(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeDate(value: string): string | null {
  const match = value.trim().match(/^(\d{1,2})[\s-]+([A-Za-z]{3})[\s-]+(\d{2,4})$/);
  if (!match) return null;
  const month = new Map([
    ["jan", "01"], ["feb", "02"], ["mar", "03"], ["apr", "04"],
    ["may", "05"], ["jun", "06"], ["jul", "07"], ["aug", "08"],
    ["sep", "09"], ["oct", "10"], ["nov", "11"], ["dec", "12"],
  ]).get(match[2].toLowerCase());
  if (!month) return null;

  const day = Number(match[1]);
  const year = Number(match[3].length === 2 ? `20${match[3]}` : match[3]);
  const iso = `${year.toString().padStart(4, "0")}-${month}-${String(day).padStart(2, "0")}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

function parseDateItems(items: PositionedItem[]): { item: PositionedItem; iso: string } | null {
  for (const item of items) {
    if (!DATE_PATTERN.test(item.text)) continue;
    const iso = normalizeDate(item.text);
    if (iso) return { item, iso };
  }
  return null;
}

function parseNumberText(value: string): number | null {
  const compact = value.replace(/,/g, "").replace(/\s/g, "");
  if (!compact || compact === "-" || compact === "—" || compact.toUpperCase() === "NA") return null;
  if (!AMOUNT_PATTERN.test(compact)) return null;
  const amount = Number(compact);
  return Number.isFinite(amount) ? amount : null;
}

function groupItems(items: PositionedItem[]): PositionedLine[] {
  const ordered = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: PositionedLine[] = [];
  for (const item of ordered) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.2);
    if (!line) {
      line = { y: item.y, items: [], text: "" };
      lines.push(line);
    }
    line.items.push(item);
    line.y = line.items.reduce((sum, entry) => sum + entry.y, 0) / line.items.length;
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = normalizeSpaces(line.items.map((item) => item.text).join(" "));
  }
  return lines.sort((a, b) => a.y - b.y);
}

function lineContains(lines: PositionedLine[], pattern: RegExp): PositionedLine | undefined {
  return lines.find((line) => pattern.test(line.text));
}

function center(item: PositionedItem): number {
  return item.x + item.width / 2;
}

function exactHeaderCenter(items: PositionedItem[], pattern: RegExp, description: string, matchedTextOnly = false): number {
  const matches = items.filter((item) => pattern.test(normalizeSpaces(item.text)));
  if (!matches.length) unsupported(`the ${description} column heading was not recognized`);
  return matches.reduce((total, item) => {
    if (!matchedTextOnly) return total + center(item);
    // PDF readers can combine adjacent "Value *" and "Holding %" labels
    // into one item. Its whole-item center is not the percentage column:
    // that shifts the boundary left and drops a right-aligned wrapped digit.
    const text = normalizeSpaces(item.text);
    const match = text.match(pattern)!;
    return total + item.x + item.width *
      ((match.index! + match[0].length / 2) / text.length);
  }, 0) / matches.length;
}

function headerItemsNear(lines: PositionedLine[], rootPattern: RegExp): PositionedItem[] {
  const root = lineContains(lines, rootPattern);
  if (!root) unsupported("a required statement table header was not recognized");
  return lines
    .filter((line) => Math.abs(line.y - root.y) <= 22)
    .flatMap((line) => line.items);
}

function between(centerValue: number, previous: number, current: number, next: number): boolean {
  return centerValue >= (previous + current) / 2 && centerValue < (current + next) / 2;
}

interface NumericFragment {
  text: string;
  start: number;
  center: number;
  y: number;
}

function numericFragments(lines: PositionedLine[]): NumericFragment[] {
  const fragments: NumericFragment[] = [];
  const numericToken = /-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?/g;
  for (const line of lines) {
    for (const item of line.items) {
      const matches = [...item.text.matchAll(numericToken)];
      for (const match of matches) {
        const offset = match.index ?? 0;
        const width = item.width * (match[0].length / Math.max(1, item.text.length));
        const start = item.x + item.width * (offset / Math.max(1, item.text.length));
        fragments.push({
          text: match[0],
          start,
          center: start + width / 2,
          y: item.y,
        });
      }
    }
  }
  return fragments;
}

function numberFromFragments(fragments: NumericFragment[]): number | null {
  if (!fragments.length) return null;
  const ordered = [...fragments].sort((a, b) => a.y - b.y || a.center - b.center);
  return parseNumberText(ordered.map((fragment) => fragment.text).join(""));
}

function fragmentsForColumn(
  fragments: NumericFragment[],
  previous: number,
  current: number,
  next: number,
): NumericFragment[] {
  return fragments.filter((fragment) => between(fragment.center, previous, current, next));
}

function textFromColumn(
  lines: PositionedLine[],
  previous: number,
  current: number,
  next: number,
): string {
  return normalizeSpaces(lines.flatMap((line) => line.items)
    .filter((item) => between(center(item), previous, current, next))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((item) => item.text)
    .join(" "));
}

function makePositionedPage(
  pageNumber: number,
  text: string,
  rawItems: Array<{ str?: string; transform?: number[]; width?: number }>,
  viewportTransform: number[],
): PositionedPage {
  const items: PositionedItem[] = [];
  for (const item of rawItems) {
    const value = item.str?.trim();
    if (!value || !item.transform || item.transform.length < 6) continue;
    const x = viewportTransform[0] * item.transform[4] +
      viewportTransform[2] * item.transform[5] + viewportTransform[4];
    const y = viewportTransform[1] * item.transform[4] +
      viewportTransform[3] * item.transform[5] + viewportTransform[5];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    items.push({ text: value, x, y, width: Number.isFinite(item.width) ? item.width! : 0 });
  }
  return { number: pageNumber, text, lines: groupItems(items) };
}

function statementPeriod(pages: PositionedPage[], heading: RegExp): { from: string; to: string } | null {
  const datePart = String.raw`(\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4})`;
  const pattern = new RegExp(`${heading.source}\\s+From\\s+${datePart}\\s+to\\s+${datePart}`, "i");
  const periods: Array<{ from: string; to: string }> = [];
  for (const page of pages) {
    const match = normalizeSpaces(page.text).match(pattern);
    if (!match) continue;
    const from = normalizeDate(match[1]);
    const to = normalizeDate(match[2]);
    if (!from || !to) unsupported("the report period contains an invalid date");
    periods.push({ from, to });
  }
  if (!periods.length) return null;
  if (periods.some((period) => period.from !== periods[0].from || period.to !== periods[0].to)) {
    unsupported("repeated section headings disagree on the report period");
  }
  return periods[0];
}

function parseReportDate(firstPage: PositionedPage): string {
  const label = firstPage.lines.flatMap((line) => line.items)
    .find((item) => /Report\s+As\s+On\s+Date/i.test(item.text));
  if (!label) unsupported("the first page does not contain a report as-of date label");
  const candidates = firstPage.lines.flatMap((line) => line.items)
    .filter((item) => Math.abs(item.y - label.y) <= 34 && item.x >= label.x - 20 && item.x < label.x + 220)
    .map((item) => ({ item, date: normalizeDate(item.text) }))
    .filter((candidate): candidate is { item: PositionedItem; date: string } => candidate.date != null)
    .sort((a, b) => Math.abs(a.item.y - label.y) - Math.abs(b.item.y - label.y));
  if (!candidates.length) unsupported("the first page does not contain a valid date beside its report as-of date label");
  return candidates[0].date;
}

function cleanHoldingName(
  rawName: string,
  baseCategory = "MANAGED ACCOUNTS EQUITY",
): { name: string; identifier: string | null; category: string } {
  let name = normalizeSpaces(rawName);
  const identifierMatch = name.match(/\[([A-Z0-9_-]+)\]\s*$/i);
  const identifier = identifierMatch?.[1] ?? null;
  if (identifierMatch) name = name.slice(0, identifierMatch.index).trim();

  const categoryMatch = name.match(/\((AIF CATEGORY [^)]+)\)\s*$/i);
  const rowCategory = categoryMatch?.[1]?.toUpperCase() ?? null;
  if (categoryMatch) name = name.slice(0, categoryMatch.index).trim();
  if (!name) unsupported("a holding has no name");
  const category = rowCategory
    ? `${baseCategory} — ${rowCategory}`
    : baseCategory;
  return { name, identifier, category };
}

interface HoldingTableLayout {
  headerY: number;
  nameLimit: number;
  manager: number;
  quantity: number;
  holdingCost: number;
  marketValue: number;
  holdingPercent: number;
}

function holdingTableLayout(lines: PositionedLine[]): HoldingTableLayout {
  const headers = headerItemsNear(lines, /Instrument Name/i);
  const instrument = exactHeaderCenter(headers, /^Instrument Name$/i, "instrument name");
  const manager = exactHeaderCenter(headers, /^Portfolio Manager$/i, "portfolio manager");
  const quantity = exactHeaderCenter(headers, /^Quantity$/i, "quantity");
  const holdingCost = exactHeaderCenter(headers, /^Holding Cost\s*\*?$/i, "holding cost");
  const marketValue = exactHeaderCenter(headers, /^Net Asset$/i, "net asset value");
  const holdingPercent = exactHeaderCenter(headers, /Holding\s*%/i, "holding percentage", true);
  const headerLine = lineContains(lines, /Instrument Name/i)!;
  if (!(instrument < manager && manager < quantity && quantity < holdingCost && holdingCost < marketValue && marketValue < holdingPercent)) {
    unsupported("the detailed holding table columns are in an unsupported order");
  }
  return {
    headerY: headerLine.y,
    nameLimit: (instrument + manager) / 2,
    manager,
    quantity,
    holdingCost,
    marketValue,
    holdingPercent,
  };
}

function holdingColumnValues(
  fragments: NumericFragment[],
  layout: HoldingTableLayout,
): { quantity: number | null; holdingCost: number | null; marketValue: number | null } {
  return {
    quantity: numberFromFragments(fragmentsForColumn(
      fragments, layout.manager, layout.quantity, layout.holdingCost,
    )),
    holdingCost: numberFromFragments(fragmentsForColumn(
      fragments, layout.quantity, layout.holdingCost, layout.marketValue,
    )),
    marketValue: numberFromFragments(fragmentsForColumn(
      fragments, layout.holdingCost, layout.marketValue, layout.holdingPercent,
    )),
  };
}

function unlistedHoldingColumnValues(
  fragments: NumericFragment[],
  layout: HoldingTableLayout,
  holdingCostStartLimit: number,
  marketValueStartLimit: number,
): { quantity: number | null; holdingCost: number | null; marketValue: number | null } {
  return {
    quantity: numberFromFragments(fragmentsForColumn(
      fragments, layout.manager, layout.quantity, layout.holdingCost,
    )),
    holdingCost: numberFromFragments(fragments.filter((fragment) =>
      between(fragment.center, layout.quantity, layout.holdingCost, layout.marketValue) &&
      fragment.start < holdingCostStartLimit,
    )),
    marketValue: numberFromFragments(fragments.filter((fragment) =>
      between(fragment.center, layout.holdingCost, layout.marketValue, layout.holdingPercent) &&
      fragment.start < marketValueStartLimit,
    )),
  };
}

// A physical page may contain several differently shaped tables. Keep each
// section's headings, rows and subtotal together instead of using its first header.
function holdingSections(pages: PositionedPage[]): PositionedPage[] {
  return pages.flatMap((page) => {
    const starts = page.lines.flatMap((line, index) =>
      line.items.some((item) =>
        /^(?:MANAGED ACCOUNTS (?:EQUITY|DEBT)|DIRECT EQUITY|UNLISTED EQUITY|CASH AND CASH EQUIVALENTS?)$/i.test(item.text.trim()),
      ) ? [index] : []);
    const boundaries = [...new Set([0, ...starts, page.lines.length])];
    return boundaries.slice(0, -1).map((start, index) => ({
      ...page,
      lines: page.lines.slice(start, boundaries[index + 1]),
    }));
  });
}

function parseHoldings(
  pages: PositionedPage[],
  reportDate: string,
  warnings: string[],
  includeDebt: boolean,
): IiflHistoricalHolding[] {
  const holdings: IiflHistoricalHolding[] = [];
  const printedSubtotals: Array<{ quantity: number; holdingCost: number; marketValue: number }> = [];
  let layout: HoldingTableLayout | null = null;
  let inDetailedStatement = false;
  let activeCategory: "MANAGED ACCOUNTS EQUITY" | "MANAGED ACCOUNTS DEBT" | null = null;
  let activeTable = false;
  let sawDetailedHeading = false;
  let sawManagedAccountsTable = false;

  for (const page of holdingSections(pages)) {
    const detailedHeading = lineContains(page.lines, /Detailed Holding Statement as on/i);
    if (detailedHeading) {
      inDetailedStatement = true;
      sawDetailedHeading = true;
      const match = normalizeSpaces(page.text).match(
        /Detailed Holding Statement as on\s+(\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4})/i,
      );
      const statementDate = match ? normalizeDate(match[1]) : null;
      if (!statementDate) unsupported("a detailed holdings section has no readable as-on date");
      if (statementDate !== reportDate) {
        unsupported("the detailed holdings as-on date does not match the cover report date");
      }
    }
    if (!inDetailedStatement) continue;
    if (lineContains(page.lines, /MANAGED ACCOUNTS EQUITY/i)) {
      activeCategory = "MANAGED ACCOUNTS EQUITY";
    } else if (includeDebt && lineContains(page.lines, /MANAGED ACCOUNTS DEBT/i)) {
      activeCategory = "MANAGED ACCOUNTS DEBT";
    }
    if (lineContains(page.lines, /^(?:UNLISTED|DIRECT) EQUITY$/i)) {
      activeTable = false;
      continue;
    }
    if (lineContains(page.lines, /CASH AND CASH EQUIVALENT|Transaction Statement Report From/i)) {
      activeTable = false;
      inDetailedStatement = false;
    }

    const headerLine = lineContains(page.lines, /Instrument Name/i);
    if (headerLine) {
      if (!activeCategory) {
        unsupported("the detailed holdings table is missing its Managed Accounts section label");
      }
      if (activeCategory === "MANAGED ACCOUNTS DEBT" && !includeDebt) {
        unsupported("the detailed holdings table is in an unsupported category");
      }
      layout = holdingTableLayout(page.lines);
      activeTable = true;
      sawManagedAccountsTable = true;
    }
    if (!activeTable || !layout) continue;

    const subtotalLine = page.lines.find((line) =>
      line.y > layout!.headerY &&
      line.items.some((item) => center(item) < layout!.nameLimit && /^total\b/i.test(item.text.trim())),
    );
    const tableLines = page.lines.filter((line) =>
      line.y > layout!.headerY && (!subtotalLine || line.y < subtotalLine.y),
    );
    const candidateRows: PositionedLine[] = [];
    for (const line of tableLines) {
      const instrumentItems = line.items.filter((item) => center(item) < layout!.nameLimit);
      const name = normalizeSpaces(instrumentItems.map((item) => item.text).join(" "));
      if (!name || /^total\b/i.test(name)) continue;
      const hasManagerText = line.items.some((item) =>
        center(item) >= layout!.nameLimit &&
        center(item) < layout!.quantity &&
        parseNumberText(item.text) == null);
      const fragments = numericFragments([line]);
      const hasCostOrMarket = fragments.some((fragment) =>
        between(fragment.center, layout!.quantity, layout!.holdingCost, layout!.marketValue) ||
        between(fragment.center, layout!.holdingCost, layout!.marketValue, layout!.holdingPercent));
      const quantityFragments = fragments.filter((fragment) =>
        between(fragment.center, layout!.manager, layout!.quantity, layout!.holdingCost));
      const hasInitialQuantity = quantityFragments.some((fragment) => fragment.start <= layout!.quantity);
      const onlyQuantityContinuation = quantityFragments.length > 0 &&
        quantityFragments.every((fragment) => fragment.start > layout!.quantity);
      const previousRow = candidateRows[candidateRows.length - 1];
      const separatedFromPreviousRow = !previousRow || line.y - previousRow.y > 36;
      if (hasCostOrMarket || hasInitialQuantity ||
        (hasManagerText && !onlyQuantityContinuation && separatedFromPreviousRow)) {
        candidateRows.push(line);
      }
    }

    for (let index = 0; index < candidateRows.length; index++) {
      const row = candidateRows[index];
      const nextRowY = candidateRows[index + 1]?.y ?? subtotalLine?.y ?? Infinity;
      const rowLines = page.lines.filter((line) => line.y >= row.y - 2.5 && line.y < nextRowY - 2.5);
      const rawName = normalizeSpaces(rowLines.flatMap((line) => line.items)
        .filter((item) => center(item) < layout!.nameLimit)
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map((item) => item.text)
        .join(" "));
      if (!rawName || /^total\b/i.test(rawName)) unsupported("a detected holding row has no readable instrument name");

      const values = holdingColumnValues(numericFragments(rowLines), layout);
      if (values.quantity == null || values.quantity < 0 ||
        values.holdingCost == null || values.holdingCost < 0 ||
        values.marketValue == null || values.marketValue < 0) {
        unsupported(`a detected holding row at baseline ${row.y.toFixed(1)} is missing a valid quantity, holding cost, or market value`);
      }
      const cleaned = cleanHoldingName(rawName, activeCategory ?? "MANAGED ACCOUNTS EQUITY");
      const rowDate = includeDebt
        ? parseDateItems(rowLines.flatMap((line) => line.items))?.iso ?? null
        : null;
      holdings.push({ ...cleaned, ...values, marketValue: values.marketValue, priceDate: rowDate });
    }

    if (subtotalLine) {
      const subtotalLines = page.lines.filter((line) =>
        line.y >= subtotalLine.y - 2.5 && line.y <= subtotalLine.y + 24,
      );
      const subtotal = holdingColumnValues(numericFragments(subtotalLines), layout);
      if (subtotal.quantity == null || subtotal.holdingCost == null || subtotal.marketValue == null ||
        subtotal.quantity < 0 || subtotal.holdingCost < 0 || subtotal.marketValue < 0) {
        unsupported("a printed detailed holdings subtotal has unreadable quantity, holding-cost, or market-value figures");
      }
      printedSubtotals.push({
        quantity: subtotal.quantity,
        holdingCost: subtotal.holdingCost,
        marketValue: subtotal.marketValue,
      });
      activeTable = false;
    }
  }

  if (!sawDetailedHeading) unsupported("the detailed holding statement section is missing");
  if (!sawManagedAccountsTable) unsupported("the Managed Accounts Equity holdings table was not found");
  if (!holdings.length) unsupported("no individual managed-account holdings were recognized");

  if (printedSubtotals.length) {
    const sumQuantity = holdings.reduce((sum, holding) => sum + holding.quantity!, 0);
    const reportedQuantity = printedSubtotals.reduce((sum, subtotal) => sum + subtotal.quantity, 0);
    if (Math.abs(sumQuantity - reportedQuantity) > 0.01) {
      unsupported("individual holding quantities do not reconcile to the printed detailed-holdings subtotal");
    }
    const sumMarketValue = holdings.reduce((sum, holding) => sum + holding.marketValue, 0);
    const reportedMarketValue = printedSubtotals.reduce((sum, subtotal) => sum + subtotal.marketValue, 0);
    if (Math.abs(sumMarketValue - reportedMarketValue) > 0.01) {
      unsupported("individual holding market values do not reconcile to the printed detailed-holdings subtotal");
    }
    const sumHoldingCost = holdings.reduce((sum, holding) => sum + holding.holdingCost!, 0);
    const reportedHoldingCost = printedSubtotals.reduce((sum, subtotal) => sum + subtotal.holdingCost, 0);
    if (Math.abs(sumHoldingCost - reportedHoldingCost) > 0.01) {
      unsupported("individual holding costs do not reconcile to the printed detailed-holdings subtotal");
    }
  } else {
    warnings.push("No detailed-holdings subtotal was available to independently reconcile the extracted positions.");
  }
  return holdings;
}

function parseMonthlyShareHoldings(pages: PositionedPage[]): IiflHistoricalHolding[] {
  const holdings: IiflHistoricalHolding[] = [];
  let sawUnlistedTable = false;

  for (const page of holdingSections(pages)) {
    const heading = page.lines.find((line) =>
      line.items.some((item) => /^(?:UNLISTED|DIRECT) EQUITY$/i.test(item.text.trim())) &&
      line.items.some((item) => center(item) > 500),
    );
    if (!heading) continue;
    const directEquity = /DIRECT EQUITY/i.test(heading.text);

    const headerLine = page.lines
      .filter((line) => line.y > heading.y && line.items.some((item) => /^Instrument Name$/i.test(item.text.trim())))
      .sort((a, b) => a.y - b.y)[0];
    if (!headerLine) continue;
    sawUnlistedTable = true;

    const headers = page.lines
      .filter((line) => Math.abs(line.y - headerLine.y) <= (directEquity ? 36 : 22))
      .flatMap((line) => line.items);
    const instrument = exactHeaderCenter(headers, /^Instrument Name$/i, "unlisted instrument name");
    const quantity = exactHeaderCenter(headers, directEquity ? /^Gross Qty$/i : /^Quantity$/i, "share quantity");
    const holdingCost = exactHeaderCenter(headers, /^Cost\s*\*?$/i, "unlisted holding cost");
    const marketValue = exactHeaderCenter(headers, /^Market Value\s*\*?$/i, "unlisted market value");
    const priceUnit = exactHeaderCenter(headers, /^Price\s*\/?\s*Unit$/i, "unlisted price-unit");
    const averageCostUnitHeader = headers.find((item) =>
      /^Avg\.\s*Cost\s*\/?\s*Unit$/i.test(normalizeSpaces(item.text)),
    );
    const holdingCostHeader = headers.find((item) => /^Cost\s*\*?$/i.test(normalizeSpaces(item.text)));
    const marketValueHeader = headers.find((item) => /^Market Value\s*\*?$/i.test(normalizeSpaces(item.text)));
    const priceUnitHeader = headers.find((item) => /^Price\s*\/?\s*Unit$/i.test(normalizeSpaces(item.text)));
    if (!averageCostUnitHeader || !holdingCostHeader || !marketValueHeader || !priceUnitHeader) {
      unsupported("the unlisted-equity average-cost, cost, value, and price-unit columns were not recognized");
    }
    const holdingCostStartLimit = (averageCostUnitHeader.x + holdingCostHeader.x) / 2;
    const marketValueStartLimit = (marketValueHeader.x + priceUnitHeader.x) / 2;
    if (!(instrument < quantity && quantity < holdingCost && holdingCost < marketValue && marketValue < priceUnit)) {
      unsupported("the unlisted-equity table columns are in an unsupported order");
    }
    const layout: HoldingTableLayout = {
      headerY: headerLine.y,
      nameLimit: (instrument + quantity) / 2,
      manager: instrument,
      quantity,
      holdingCost,
      marketValue,
      holdingPercent: priceUnit,
    };

    const subtotalLine = page.lines.find((line) =>
      line.y > layout.headerY &&
      line.items.some((item) => center(item) < layout.nameLimit && /^total\b/i.test(item.text.trim())),
    );
    if (!subtotalLine) unsupported("the unlisted-equity table has no printed subtotal");
    const tableLines = page.lines.filter((line) =>
      line.y > layout.headerY && (!subtotalLine || line.y < subtotalLine.y),
    );
    const candidateRows: PositionedLine[] = [];
    for (const line of tableLines) {
      const name = normalizeSpaces(line.items
        .filter((item) => center(item) < layout.nameLimit)
        .map((item) => item.text)
        .join(" "));
      if (!name || /^total\b/i.test(name)) continue;
      const fragments = numericFragments([line]);
      const hasCostOrMarket = fragments.some((fragment) =>
        between(fragment.center, layout.quantity, layout.holdingCost, layout.marketValue) ||
        (between(fragment.center, layout.holdingCost, layout.marketValue, layout.holdingPercent) &&
          fragment.start < marketValueStartLimit));
      const quantityFragments = fragments.filter((fragment) =>
        between(fragment.center, layout.manager, layout.quantity, layout.holdingCost));
      const hasInitialQuantity = quantityFragments.some((fragment) => fragment.start <= layout.quantity);
      const previousRow = candidateRows[candidateRows.length - 1];
      const separatedFromPreviousRow = !previousRow || line.y - previousRow.y > 36;
      if (hasInitialQuantity || (hasCostOrMarket && separatedFromPreviousRow)) candidateRows.push(line);
    }

    const tableHoldings: IiflHistoricalHolding[] = [];
    for (let index = 0; index < candidateRows.length; index++) {
      const row = candidateRows[index];
      const nextRowY = candidateRows[index + 1]?.y ?? subtotalLine?.y ?? Infinity;
      const rowLines = page.lines.filter((line) =>
        line.y >= row.y - 2.5 && line.y < nextRowY - 2.5,
      );
      const rawName = normalizeSpaces(rowLines.flatMap((line) => line.items)
        .filter((item) => center(item) < layout.nameLimit)
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map((item) => item.text)
        .join(" "));
      const values = unlistedHoldingColumnValues(
        numericFragments(rowLines),
        layout,
        holdingCostStartLimit,
        marketValueStartLimit,
      );
      if (!rawName || values.quantity == null || values.holdingCost == null ||
        values.marketValue == null || values.quantity < 0 || values.holdingCost < 0 || values.marketValue < 0) {
        unsupported("a detected unlisted-equity row has a missing name, quantity, cost, or market value");
      }
      const cleaned = cleanHoldingName(rawName, directEquity ? "DIRECT EQUITY" : "UNLISTED EQUITY");
      tableHoldings.push({
        ...cleaned,
        quantity: values.quantity,
        holdingCost: values.holdingCost,
        marketValue: values.marketValue,
        priceDate: parseDateItems(rowLines.flatMap((line) => line.items))?.iso ?? null,
      });
    }

    if (!tableHoldings.length) {
      unsupported("the unlisted-equity table contains no readable individual position");
    }
    const subtotalLines = page.lines.filter((line) =>
      line.y >= subtotalLine.y - 2.5 && line.y <= subtotalLine.y + 24,
    );
    const subtotal = unlistedHoldingColumnValues(
      numericFragments(subtotalLines),
      layout,
      holdingCostStartLimit,
      marketValueStartLimit,
    );
    if (subtotal.holdingCost == null || subtotal.marketValue == null ||
      subtotal.holdingCost < 0 || subtotal.marketValue < 0) {
      unsupported("the unlisted-equity subtotal has unreadable cost or market-value figures");
    }
    const sumHoldingCost = tableHoldings.reduce((sum, holding) => sum + (holding.holdingCost ?? 0), 0);
    if (Math.abs(sumHoldingCost - subtotal.holdingCost) > 0.01) {
      unsupported("unlisted-equity holding costs do not reconcile to the printed subtotal");
    }
    const sumMarketValue = tableHoldings.reduce((sum, holding) => sum + holding.marketValue, 0);
    if (Math.abs(sumMarketValue - subtotal.marketValue) > 0.01) {
      unsupported("unlisted-equity market values do not reconcile to the printed subtotal");
    }
    if (subtotal.quantity != null) {
      const sumQuantity = tableHoldings.reduce((sum, holding) => sum + (holding.quantity ?? 0), 0);
      if (Math.abs(sumQuantity - subtotal.quantity) > 0.01) {
        unsupported("unlisted-equity quantities do not reconcile to the printed subtotal");
      }
    }
    holdings.push(...tableHoldings);
  }

  if (sawUnlistedTable && !holdings.length) {
    unsupported("the unlisted-equity table contains no readable individual position");
  }
  return holdings;
}

interface TransactionTableLayout {
  date: number;
  type: number;
  quantity: number;
  accrued: number;
  transactionValue: number;
  stt: number;
}

function transactionTableLayout(lines: PositionedLine[]): TransactionTableLayout {
  const headers = headerItemsNear(lines, /Scrip\/Portfolio Name/i);
  const date = exactHeaderCenter(headers, /^Date$/i, "transaction date");
  const type = exactHeaderCenter(headers, /^Type$/i, "transaction type");
  const quantity = exactHeaderCenter(headers, /^Quantity$/i, "transaction quantity");
  const accrued = exactHeaderCenter(headers, /^Accrued$/i, "accrued interest");
  const transactionValue = exactHeaderCenter(headers, /^Value\s*\*?$/i, "transaction value");
  const stt = exactHeaderCenter(headers, /^STT$/i, "STT");
  if (!(date < type && type < quantity && quantity < accrued && accrued < transactionValue && transactionValue < stt)) {
    unsupported("the transaction table columns are in an unsupported order");
  }
  return { date, type, quantity, accrued, transactionValue, stt };
}

function fundNameNearMarker(
  lines: PositionedLine[],
  marker: PositionedLine,
  dateColumn: number,
): string | null {
  const text = lines
    .filter((line) => Math.abs(line.y - marker.y) <= 17)
    .flatMap((line) => line.items)
    .filter((item) =>
      center(item) > center(marker.items[0]) &&
      center(item) < (dateColumn + center(marker.items[0])) / 2 &&
      Math.abs(item.y - marker.y) <= 17,
    )
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((item) => item.text)
    .join(" ");
  const normalized = normalizeSpaces(text);
  if (!normalized) return null;
  return cleanHoldingName(normalized).name;
}

function parseTransactions(
  pages: PositionedPage[],
  warnings: string[],
  allowNoDataWithoutTable: boolean,
): IiflHistoricalTransaction[] {
  const transactions: IiflHistoricalTransaction[] = [];
  let sectionActive = false;
  let activeHolding: string | null = null;
  let layout: TransactionTableLayout | null = null;
  let sawNoDataNotice = false;
  let sawSection = false;

  for (const page of pages) {
    const heading = lineContains(page.lines, /Transaction Statement Report From/i);
    const nextSectionHeading = lineContains(
      page.lines,
      /Cash Flow Statement From|Corporate Action Statement From/i,
    );
    if (heading) {
      const wasActive = sectionActive;
      sectionActive = true;
      sawSection = true;
      if (!wasActive) {
        activeHolding = null;
        layout = null;
      }
    }
    if (!sectionActive) continue;
    const hasNoDataNotice = normalizeSpaces(page.text).match(/No data available to generate Transaction Statement/i) != null;
    if (hasNoDataNotice) sawNoDataNotice = true;
    if (lineContains(page.lines, /Scrip\/Portfolio Name/i)) {
      layout = transactionTableLayout(page.lines);
    }
    if (!layout) {
      if (allowNoDataWithoutTable && hasNoDataNotice) {
        if (nextSectionHeading) sectionActive = false;
        continue;
      }
      unsupported("the transaction table headings could not be located for its dated rows");
    }

    const startY = heading?.y ?? -Infinity;
    const endY = nextSectionHeading?.y ?? Infinity;

    const relevantLines = page.lines.filter((line) => line.y > startY && line.y < endY);
    const ordered = [...relevantLines].sort((a, b) => a.y - b.y);
    for (const line of ordered) {
      const dateLikeItems = line.items.filter((item) =>
        /\b\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4}\b/.test(item.text));
      const dateResult = parseDateItems(line.items);
      if (dateLikeItems.length && !dateResult) {
        unsupported("a transaction row contains an invalid transaction date");
      }

      const marker = line.items.some((item) =>
        item.text.trim() === ">" && center(item) < (layout!.date + layout!.type) / 2);
      if (marker) {
        activeHolding = fundNameNearMarker(page.lines, line, layout.date);
        continue;
      }
      if (!dateResult) continue;
      const type = textFromColumn([line], layout.date, layout.type, layout.quantity);
      const amount = numberFromFragments(fragmentsForColumn(
        numericFragments([line]),
        layout.accrued,
        layout.transactionValue,
        layout.stt,
      ));
      if (!type || amount == null) {
        unsupported("a dated transaction row is missing its type or signed transaction value");
      }
      transactions.push({
        date: dateResult.iso,
        type,
        amount,
        holdingName: activeHolding,
      });
    }

    if (nextSectionHeading) sectionActive = false;
  }

  if (!sawSection) unsupported("the transaction statement section is missing");
  if (!transactions.length && !sawNoDataNotice) {
    unsupported("the transaction table contains neither transaction rows nor a no-data notice");
  }
  if (sawNoDataNotice) {
    warnings.push("The report prints a no-data notice alongside the transaction section; any dated rows below the table heading were still extracted.");
  }
  if (transactions.some((transaction) => /^opening balance$/i.test(transaction.type))) {
    warnings.push("Opening Balance transactions are retained as statement evidence and are not treated as external cash flows.");
  }
  return transactions;
}

interface CashFlowTableLayout {
  date: number;
  ledger: number;
  portfolio: number;
  narration: number;
  inflow: number;
  outflow: number;
  cumulative: number;
}

function cashFlowTableLayout(lines: PositionedLine[]): CashFlowTableLayout {
  const headers = headerItemsNear(lines, /Ledger Name/i);
  const date = exactHeaderCenter(headers, /^Date$/i, "cash-flow date");
  const ledger = exactHeaderCenter(headers, /^Ledger Name$/i, "cash-flow ledger");
  const portfolio = exactHeaderCenter(headers, /^Portfolio Name$/i, "cash-flow portfolio");
  const narration = exactHeaderCenter(headers, /^Narration$/i, "cash-flow narration");
  const inflow = exactHeaderCenter(headers, /^Inflow\s*\*?$/i, "cash-flow inflow");
  const outflow = exactHeaderCenter(headers, /^Outflow\s*\*?$/i, "cash-flow outflow");
  const cumulative = exactHeaderCenter(headers, /^Cumulative$/i, "cash-flow cumulative amount");
  if (!(date < ledger && ledger < portfolio && portfolio < narration &&
    narration < inflow && inflow < outflow && outflow < cumulative)) {
    unsupported("the cash-flow table columns are in an unsupported order");
  }
  return { date, ledger, portfolio, narration, inflow, outflow, cumulative };
}

function parseCashFlows(
  pages: PositionedPage[],
  warnings: string[],
  allowMissingSection: boolean,
): { cashFlows: IiflHistoricalCashFlow[]; coverage: IiflHistoricalReport["cashFlowCoverage"] } {
  const cashFlows: IiflHistoricalCashFlow[] = [];
  let sectionActive = false;
  let layout: CashFlowTableLayout | null = null;
  let sawNoDataNotice = false;
  let sawSection = false;

  for (const page of pages) {
    const heading = lineContains(page.lines, /Cash Flow Statement From/i);
    const nextHeading = lineContains(page.lines, /Corporate Action Statement From/i);
    if (heading) {
      // A repeated title on a continuation/total page is not a new table.
      if (!sectionActive) layout = null;
      sectionActive = true;
      sawSection = true;
    }
    if (!sectionActive) continue;
    const startY = heading?.y ?? -Infinity;
    const endY = nextHeading?.y ?? Infinity;
    const sectionLines = page.lines.filter((row) => row.y > startY && row.y < endY);
    const noDataPattern = /No data available to generate Cash Flow Report/i;
    if (sectionLines.some((line) => noDataPattern.test(line.text))) {
      sawNoDataNotice = true;
    }
    if (lineContains(page.lines, /Ledger Name/i)) {
      layout = cashFlowTableLayout(page.lines);
    }
    // Monthly and annual reports may start this section with only a title,
    // a no-data notice and footers. Keep reading subsequent pages: a no-data
    // template notice can coexist with actual rows. Never skip dated rows or
    // unidentified content merely because that notice was printed.
    if (!layout && sectionLines.every((line) =>
      !parseDateItems(line.items) &&
      /^(?:No data available to generate Cash Flow Report\s*$|\d+\s+of\s+\d+|PORTFOLIO ANALYSIS\s+REPORT\b|Relationship Manager\s*:)/i.test(line.text),
    )) {
      if (nextHeading) sectionActive = false;
      continue;
    }
    if (!layout) unsupported("the cash-flow table headings could not be located for its dated rows");

    for (const line of sectionLines) {
      const dateLikeItems = line.items.filter((item) =>
        /\b\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4}\b/.test(item.text));
      const dateResult = parseDateItems(line.items);
      if (dateLikeItems.length && !dateResult) {
        unsupported("a cash-flow row contains an invalid transaction date");
      }
      if (!dateResult) continue;

      const ledgerName = textFromColumn([line], layout.date, layout.ledger, layout.portfolio);
      const narration = textFromColumn([line], layout.portfolio, layout.narration, layout.inflow) || null;
      if (!ledgerName) unsupported("a dated cash-flow row is missing its ledger name");
      const fragments = numericFragments([line]);
      const inflow = numberFromFragments(fragmentsForColumn(
        fragments, layout.narration, layout.inflow, layout.outflow,
      ));
      const outflow = numberFromFragments(fragmentsForColumn(
        fragments, layout.inflow, layout.outflow, layout.cumulative,
      ));
      if (inflow == null && outflow == null) {
        unsupported("a dated cash-flow row has an unreadable or missing signed inflow/outflow value");
      }
      if (inflow != null && outflow != null && inflow !== 0 && outflow !== 0) {
        unsupported("a dated cash-flow row contains both non-zero inflow and outflow values");
      }
      const amount = inflow != null && inflow !== 0 ? inflow : outflow ?? inflow;
      if (amount == null) unsupported("a dated cash-flow row contains an unreadable signed value");
      cashFlows.push({ date: dateResult.iso, amount, ledgerName, narration });
    }

    if (nextHeading) sectionActive = false;
  }

  if (!sawSection) {
    if (!allowMissingSection) unsupported("the cash-flow statement section is missing");
    warnings.push(
      "The cash-flow section was not provided; this absence does not establish zero flows or complete cash-flow coverage.",
    );
    return { cashFlows, coverage: "not_provided" };
  }
  if (!cashFlows.length && !sawNoDataNotice) {
    unsupported("the cash-flow table contains neither dated entries nor a no-data notice");
  }
  if (sawNoDataNotice) {
    warnings.push("The report prints a no-data notice alongside the cash-flow section; any dated rows below the table heading were still extracted.");
  }
  warnings.push("Cash-flow values retain their printed signs; this reader does not infer TDS, gross distributions, or net payouts.");
  return {
    cashFlows,
    coverage: cashFlows.length ? "rows_present" : "printed_no_data",
  };
}

function parsePortfolioTotal(pages: PositionedPage[]): number | null {
  const page = pages.find((candidate) => lineContains(candidate.lines, /Total Portfolio Value/i));
  if (!page) return null;
  const title = lineContains(page.lines, /Total Portfolio Value/i)!;
  const matchingValue = page.lines
    .filter((line) => line.y > title.y && line.y <= title.y + 48)
    .flatMap((line) => line.items)
    .filter((item) => item.x >= 850 && item.x < 1060)
    .map((item) => parseNumberText(item.text))
    .find((value): value is number => value != null);
  return matchingValue ?? null;
}

function hasSupportedMonthlyLayout(
  pages: PositionedPage[],
  reportDate: string,
  transactionPeriod: { from: string; to: string } | null,
): boolean {
  if (!transactionPeriod || transactionPeriod.to !== reportDate) return false;
  const date = new Date(`${reportDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return false;
  const monthFrom = `${reportDate.slice(0, 7)}-01`;
  const monthEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
    .toISOString().slice(0, 10);
  if (transactionPeriod.from !== monthFrom || transactionPeriod.to !== monthEnd) return false;

  const allText = normalizeSpaces(pages.map((page) => page.text).join(" "));
  const twoDigitTransactionPeriod = /Transaction Statement Report From\s+\d{1,2}\s+[A-Za-z]{3}\s+\d{2}\s+to\s+\d{1,2}\s+[A-Za-z]{3}\s+\d{2}\b/i
    .test(allText);
  const hasDetailedHoldings = pages.some((page) =>
    lineContains(page.lines, /Detailed Holding Statement as on/i),
  );
  const hasPriceAsOn = pages.some((page) =>
    page.lines.some((line) => line.items.some((item) => /^Price As on$/i.test(item.text.trim()))),
  );
  return twoDigitTransactionPeriod && hasDetailedHoldings && hasPriceAsOn;
}

function cashSummaryTotal(pages: PositionedPage[]): number {
  const totals = pages.flatMap((page) => page.lines)
    .filter((line) => /Cash and Cash Equivalents?/i.test(line.text))
    .map((line) => numberFromFragments(numericFragments([line]).filter((fragment) =>
      fragment.center >= 200 && fragment.center < 350,
    )))
    .filter((value): value is number => value != null);
  if (!totals.length) unsupported("the monthly report's cash-and-cash-equivalents total could not be read");
  if (totals.some((value) => Math.abs(value - totals[0]) > 0.01)) {
    unsupported("repeated cash-and-cash-equivalents totals disagree");
  }
  return totals[0];
}

function numericBankAccountLabel(line: PositionedLine): string | null {
  const label = normalizeSpaces(line.items
    .filter((item) => center(item) < 200)
    .map((item) => item.text)
    .join(" "));
  const compact = label.replace(/[\s-]/g, "");
  return /^\d{8,24}$/.test(compact) ? compact : null;
}

function parseMonthlyCashHoldings(pages: PositionedPage[]): IiflHistoricalHolding[] {
  const summaryTotal = cashSummaryTotal(pages);
  const holdings: IiflHistoricalHolding[] = [];
  const readAmount = (row: PositionedLine): number | null =>
    numberFromFragments(numericFragments([row]).filter((fragment) =>
      fragment.center >= 950 && fragment.center < 1250,
    ));
  const brokerRows = pages.flatMap((page) => page.lines
    .filter((line) => /360 ONE WEALTH BROKER/i.test(line.text))
    .map((line) => ({ page, line })));

  if (brokerRows.length > 1) {
    unsupported("the monthly cash section contains multiple broker-cash rows");
  }
  if (brokerRows.length === 1) {
    const { page, line: brokerLine } = brokerRows[0];
    const brokerAmount = readAmount(brokerLine);
    if (brokerAmount == null) unsupported("the broker-cash row has no readable signed value");
    holdings.push({
      name: "Broker cash",
      identifier: null,
      category: "BROKER CASH",
      quantity: null,
      holdingCost: null,
      marketValue: brokerAmount,
      priceDate: null,
    });

    const totalLine = page.lines.find((row) =>
      row.y > brokerLine.y && row.y <= brokerLine.y + 120 &&
      row.items.some((item) => center(item) < 200 && /^total\b/i.test(item.text.trim())),
    );
    if (!totalLine) unsupported("the broker-cash section has no nearby printed total");
    const printedTotal = readAmount(totalLine);
    if (printedTotal == null) unsupported("the cash-section total has no readable value");

    const bankRows = page.lines
      .filter((row) => row.y > brokerLine.y + 2.5 && row.y < totalLine.y - 2.5)
      .map((row) => ({ row, amount: readAmount(row) }))
      .filter((entry): entry is { row: PositionedLine; amount: number } => entry.amount != null);
    const unrecognizedLabeledRows = page.lines.filter((row) =>
      row.y > brokerLine.y + 2.5 && row.y < totalLine.y - 2.5 &&
      row.items.some((item) => center(item) < 200 && item.text.trim()) &&
      !bankRows.some((entry) => entry.row === row),
    );
    if (unrecognizedLabeledRows.length) {
      unsupported("the monthly cash section contains an unrecognized labeled row between broker cash and its printed total");
    }
    if (bankRows.length > 1) {
      unsupported("the monthly cash section contains unrecognized rows between broker cash and its printed total");
    }
    for (const bank of bankRows) {
      const accountIdentifier = numericBankAccountLabel(bank.row);
      if (!accountIdentifier) {
        unsupported("a cash-balance row between broker cash and its printed total has no identifiable numeric bank-account label");
      }
      holdings.push({
        name: "Bank balance",
        identifier: accountIdentifier,
        category: "BANK",
        quantity: null,
        holdingCost: null,
        marketValue: bank.amount,
        priceDate: null,
      });
    }

    const detailTotal = holdings.reduce((sum, holding) => sum + holding.marketValue, 0);
    if (Math.abs(detailTotal - printedTotal) > 0.01) {
      unsupported("the printed broker-cash and bank rows do not reconcile to their cash-section total");
    }
  } else {
    const cashSections = holdingSections(pages).filter((page) =>
      lineContains(page.lines, /^CASH AND CASH EQUIVALENTS?$/i));
    if (cashSections.length !== 1) {
      unsupported("the monthly cash total has no separately identifiable broker-cash account row");
    }
    const section = cashSections[0];
    const heading = lineContains(section.lines, /^CASH AND CASH EQUIVALENTS?$/i)!;
    const totalLine = section.lines.find((row) =>
      row.y > heading.y &&
      row.items.some((item) => center(item) < 200 && /^total$/i.test(item.text.trim())));
    if (!totalLine) unsupported("the bank-only cash section has no printed subtotal");
    const printedTotal = readAmount(totalLine);
    if (printedTotal == null) unsupported("the bank-only cash subtotal has no readable signed value");

    const body = section.lines.filter((row) => row.y > heading.y && row.y < totalLine.y);
    const bankRows = body.filter((row) => !row.items.every((item) =>
      /^(?:Particulars|Amount\s*\*?)$/i.test(item.text.trim())));
    if (!bankRows.length) unsupported("the bank-only cash section has no identifiable account rows");
    const identifiers = new Set<string>();
    for (const row of bankRows) {
      const identifier = numericBankAccountLabel(row);
      const amount = readAmount(row);
      if (!identifier || amount == null) {
        unsupported("a bank-only cash row is missing its numeric account label or signed balance");
      }
      if (identifiers.has(identifier)) unsupported("the bank-only cash section repeats an account label");
      identifiers.add(identifier);
      holdings.push({
        name: "Bank balance",
        identifier,
        category: "BANK",
        quantity: null,
        holdingCost: null,
        marketValue: amount,
        priceDate: null,
      });
    }
    if (Math.abs(holdings.reduce((sum, holding) => sum + holding.marketValue, 0) - printedTotal) > 0.01) {
      unsupported("the bank-only cash rows do not reconcile to their printed subtotal");
    }
  }

  const extractedTotal = holdings.reduce((sum, holding) => sum + holding.marketValue, 0);
  if (Math.abs(extractedTotal - summaryTotal) > 0.01) {
    unsupported("the signed broker-cash and bank rows do not reconcile to the printed cash total");
  }
  return holdings;
}

/**
 * Deterministically reads the dated holdings and statement rows from the
 * 360 ONE Portfolio Analysis Report layout. No AI, XIRR, tax, net-payout,
 * or opening-balance interpretation is applied.
 */
export async function parseIiflHistoricalReport(buffer: Buffer): Promise<IiflHistoricalReport> {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
    unsupported("the uploaded file is not a PDF");
  }

  const pdfParser = new PDFParse({ data: buffer });
  let pdfDocument: any = null;
  try {
    const extractedText = await pdfParser.getText();
    if (extractedText.pages.length < 8) unsupported("the report has fewer than eight pages");
    const normalizedTexts = extractedText.pages.map((page) => page.text || "");

    const documentTask = getDocument({ data: new Uint8Array(buffer) });
    pdfDocument = await documentTask.promise;
    if (pdfDocument.numPages !== extractedText.pages.length) {
      unsupported("the PDF text and page-index readers disagree on the document length");
    }

    const pages: PositionedPage[] = [];
    for (let number = 1; number <= pdfDocument.numPages; number++) {
      const page = await pdfDocument.getPage(number);
      const content = await page.getTextContent();
      pages.push(makePositionedPage(
        number,
        normalizedTexts[number - 1] || "",
        content.items as Array<{ str?: string; transform?: number[]; width?: number }>,
        page.getViewport({ scale: 1 }).transform,
      ));
      page.cleanup();
    }

    const reportPage = pages[0];
    if (!reportPage) unsupported("the report is missing its cover page");
    const reportDate = parseReportDate(reportPage);

    const transactionPeriod = statementPeriod(pages, /Transaction Statement Report/);
    const cashFlowPeriod = statementPeriod(pages, /Cash Flow Statement/);
    const supportedMonthlyLayout = hasSupportedMonthlyLayout(pages, reportDate, transactionPeriod);
    if (!transactionPeriod || (!cashFlowPeriod && !supportedMonthlyLayout)) {
      unsupported("both transaction and cash-flow statement periods must be present");
    }
    if (cashFlowPeriod &&
      (transactionPeriod.from !== cashFlowPeriod.from || transactionPeriod.to !== cashFlowPeriod.to)) {
      unsupported("transaction and cash-flow section periods do not match");
    }

    const warnings: string[] = [];
    const holdings = parseHoldings(pages, reportDate, warnings, supportedMonthlyLayout);
    if (supportedMonthlyLayout) {
      const shareHoldings = parseMonthlyShareHoldings(pages);
      const firstDebtIndex = holdings.findIndex((holding) => holding.category.startsWith("MANAGED ACCOUNTS DEBT"));
      holdings.splice(firstDebtIndex < 0 ? holdings.length : firstDebtIndex, 0, ...shareHoldings);
      holdings.push(...parseMonthlyCashHoldings(pages));
    }
    const transactions = parseTransactions(pages, warnings, supportedMonthlyLayout);
    const parsedCashFlows = parseCashFlows(pages, warnings, supportedMonthlyLayout);
    const portfolioTotal = parsePortfolioTotal(pages);
    if (portfolioTotal == null) {
      unsupported("the total portfolio value could not be read");
    }
    if (supportedMonthlyLayout) {
      const holdingsTotal = holdings.reduce((sum, holding) => sum + holding.marketValue, 0);
      if (Math.abs(holdingsTotal - portfolioTotal) > 0.01) {
        unsupported("the monthly equity, debt, unlisted-equity, cash, and bank rows do not reconcile to the printed portfolio total");
      }
      if (holdings.some((holding) => holding.priceDate && holding.priceDate !== reportDate)) {
        warnings.push("Printed position Price As on dates are retained and may differ from the report as-of date.");
      }
    }
    if (reportDate !== transactionPeriod.to) {
      warnings.push("The report as-of date differs from the transaction/cash-flow period end; both printed dates are retained.");
    }
    warnings.push("Reported XIRR values are not imported or recalculated.");
    if (supportedMonthlyLayout) {
      warnings.push("The monthly holdings include individual Managed Accounts Equity and Debt rows, direct/unlisted-equity positions, and separate signed broker-cash/bank rows; table subtotals are excluded.");
    } else {
      warnings.push("Holdings contain individual Managed Accounts Equity rows only; cash equivalents and table subtotals are excluded. Portfolio total includes the statement's other portfolio components.");
    }

    return {
      reportDate,
      periodFrom: transactionPeriod.from,
      periodTo: transactionPeriod.to,
      holdings,
      transactions,
      cashFlows: parsedCashFlows.cashFlows,
      cashFlowCoverage: parsedCashFlows.coverage,
      warnings,
      portfolioTotal,
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Unsupported or malformed IIFL historical report:")) {
      throw error;
    }
    throw new Error("Unsupported or malformed IIFL historical report: PDF text could not be read reliably");
  } finally {
    await pdfParser.destroy().catch(() => undefined);
    if (pdfDocument) await pdfDocument.destroy().catch(() => undefined);
  }
}