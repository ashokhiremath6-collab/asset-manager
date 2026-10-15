import { spawn } from "node:child_process";
import { assetDateToIso } from "../shared/asset-date";

export async function readPmsPdfLayout(buffer: Buffer, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("pdftotext", ["-layout", "-", "-"], {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.resume();
    child.stdin.on("error", () => { /* child error/close owns the result */ });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(output) :
      reject(new Error("Could not read the complete Mastertrust snapshot layout.")));
    child.stdin.end(buffer);
  });
}

// Deliberately supports only the complete, selectable summary layout. Unknown
// tables, image-only pages and continuation/history pages must not be guessed.
export function extractMastertrustSnapshot(text: string, pageCount: number): any | null {
  if (!/Master Portfolio Services Ltd\./i.test(text) || !/Portfolio Snapshot/.test(text)) return null;
  const pages = text.split("\f").filter(page => page.trim());
  if (pages.length !== pageCount || pageCount !== 3 ||
      !/Portfolio Allocation/.test(pages[0]) || !/Portfolio Summary/.test(pages[0]) ||
      !/Returns of Client Portfolio \(TWRR Unitised\)/.test(pages[1]) ||
      !/Performance of the Investment Approach - XIRR/.test(pages[2])) {
    throw new Error("This Mastertrust snapshot layout needs review. No partial figures were accepted.");
  }
  const periods = pages.map(page => page.match(/Period\s+(\d{2}-[A-Za-z]{3}-\d{2})\s+To\s+(\d{2}-[A-Za-z]{3}-\d{2})/));
  if (periods.some(period => !period || period[2] !== periods[0]![2]))
    throw new Error("The Mastertrust snapshot pages do not have one consistent reporting period.");
  const compactDate = periods[0]![2];
  const year = Number(compactDate.slice(-2));
  const endDate = assetDateToIso(`${compactDate.slice(0, -2)}${year >= 70 ? 1900 + year : 2000 + year}`);
  const money = (value: string) => Number(value.replace(/,/g, "").replace(/[()]/g, "")) * (value.includes("(") ? -1 : 1);
  const amountAtLabel = (label: string): number => {
    const matches = [...pages[0].matchAll(new RegExp(`${label}\\s+([\\d,]+\\.\\d{2}|\\([\\d,]+\\.\\d{2}\\))`, "g"))];
    if (matches.length !== 1) throw new Error("Mastertrust snapshot summary amounts could not be read unambiguously.");
    return money(matches[0][1]);
  };
  const totals = [...pages[0].matchAll(/^\s*Total\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s+100\.00\b/gm)];
  const name = pages[0].match(/Investment Approach\s*-\s*(Master Trust[^\n]+)/)?.[1]?.trim();
  if (!name || !endDate || totals.length !== 1)
    throw new Error("Mastertrust snapshot identity, reporting date or complete allocation total is missing.");
  const cost = money(totals[0][1]);
  const value = amountAtLabel("Portfolio Value at the end of Period");
  const gain = amountAtLabel("Unrealised Gain/Loss");
  if (Math.abs(money(totals[0][2]) - value) > 0.01 || Math.abs(cost + gain - value) > 0.01)
    throw new Error("Mastertrust snapshot totals do not reconcile. No figures were accepted.");
  const returnNumber = String.raw`(?:\(-?\d+\.\d+\)|-?\d+\.\d+)`;
  const twrrRow = pages[1].match(new RegExp(
    String.raw`Returns of Client Portfolio \(TWRR Unitised\)[ \t]+(${returnNumber}(?:[ \t]+${returnNumber})+)[ \t]*$`, "m"));
  const twrrValues = twrrRow?.[1].match(new RegExp(returnNumber, "g"));
  const xirrTable = pages[2].split("Performance of the Investment Approach - XIRR")[1]?.split("NOTES:")[0];
  // These are aggregate manager statistics, not this client's return or dated
  // transactions. Validate the known row without promoting it to account XIRR.
  const approachRowPattern = new RegExp(
    String.raw`^[ \t]*Master Trust India Growth Investment Approach[ \t]+(${returnNumber})[ \t]+(${returnNumber})[ \t]+(${returnNumber})[ \t]+(${returnNumber})[ \t]*$`, "gm");
  const approachRows = [...(xirrTable || "").matchAll(approachRowPattern)];
  const hasApproachFigures = /\d/.test(xirrTable || "");
  const unexplainedFigures = (xirrTable || "").replace(approachRowPattern, "");
  if (!twrrValues || !xirrTable ||
      (hasApproachFigures && (approachRows.length !== 1 || /\d/.test(unexplainedFigures))) ||
      /\bCapital (?:Contribution|Movement)|Transaction Date/i.test(text))
    throw new Error("Mastertrust snapshot includes an unsupported performance or cash-flow table; review the complete source.");
  const investmentApproachXirr = approachRows.length === 1 ? {
    reported: money(approachRows[0][1]), minimum: money(approachRows[0][2]),
    maximum: money(approachRows[0][3]), median: money(approachRows[0][4]),
  } : null;
  const activationDate = pages[0].match(/Active Date\s+(\d{2}-[A-Za-z]{3}-\d{4})/)?.[1];
  return {
    isPmsDocument: true, mastertrustSummary: {
      activationDate: activationDate ? assetDateToIso(activationDate) : null,
      openingValue: amountAtLabel("Portfolio Value at the beginning of Period/ Activation"),
      periodCapitalInflow: amountAtLabel("Capital Inflow"),
      periodCapitalOutflow: amountAtLabel("Capital Outflow"),
      reportedPeriodTwrr: money(twrrValues[0]),
      reportedSinceInceptionTwrr: money(twrrValues[twrrValues.length - 1]),
      investmentApproachXirr,
      pagesReviewed: [1, 2, 3],
    },
    statementKind: "account_performance", fundName: name, asOfDate: endDate,
    initialInvestment: null, initialInvestmentLabel: null,
    holdingsCost: cost, unrealizedGain: gain,
    currentValue: value, currentValueLabel: "Portfolio Value at the end of Period",
    irrPct: null, r1m: null, r3m: null, r1y: null, r3y: null, r5y: null, rSI: null,
    capitalFlows: [],
  };
}
