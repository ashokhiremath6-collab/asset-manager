import { bankCents, bankDecimal, mergeBankHistory, validBankDate, type BankStatementHistory, type BankHistoryTransaction } from "@shared/bank-statement-history";
import type { DbsPositionedPage } from "./dbs-consolidated-statement-parser";

const datePattern = /^S(\d+)\s+(\d{2})-(\d{2})-(\d{4})$/;
const amountPattern = /^[\d,]+\.\d{2}$/;
const cents = (value: string) => bankCents(value.replace(/,/g, ""));

/** Only the positioned, single-page ICICI "Detailed Statement / Transactions List" layout. */
export function parseIciciHistoryPages(pages: DbsPositionedPage[]): BankStatementHistory {
  if (pages.length !== 1) throw new Error("This ICICI layout needs a single-page transaction table. Nothing was imported.");
  const lines = pages[0].lines;
  const text = lines.map(line => line.line).join("\n");
  const heading = text.match(/Transactions List\s*-\s*-\s*(.+?)\s*\(INR\)\s*-\s*(\d{8,})/i);
  if (!/DETAILED STATEMENT/i.test(text) || !heading ||
    !lines.some(line => line.items.some(item => item.text === "No.") &&
      line.items.some(item => /Value Date/.test(item.text)) &&
      line.items.some(item => /Cr\/Dr/.test(item.text)))) {
    throw new Error("This is not a supported ICICI INR transaction table.");
  }
  const starts = lines.flatMap((line, index) =>
    line.items.some(item => item.x >= 30 && item.x < 150 && datePattern.test(item.text)) ? [index] : []);
  if (!starts.length || starts.length > 200) throw new Error("ICICI statement must have 1–200 complete transaction rows.");
  const transactions: BankHistoryTransaction[] = [];
  for (const [rowIndex, start] of starts.entries()) {
    const segment = lines.slice(start, starts[rowIndex + 1] ?? lines.length);
    const headingItem = lines[start].items.find(item => item.x >= 30 && item.x < 150 && datePattern.test(item.text));
    const match = headingItem?.text.match(datePattern);
    const serials = segment.flatMap(line => line.items.filter(item => item.x < 30 && /^\d+$/.test(item.text)));
    const directions = segment.flatMap(line => line.items.filter(item => item.x >= 690 && item.x < 735 && /^(CR|DR)$/.test(item.text)));
    const amounts = segment.flatMap(line => line.items.filter(item => item.x >= 735 && item.x < 825 && amountPattern.test(item.text)));
    // Long balances wrap the final decimal digit onto the next line in this
    // export. Rejoin only tokens printed within the balance column.
    const balanceTokens = segment.flatMap(line => line.items.filter(item => item.x >= 825 && item.x < 900 && /^[\d,.]+$/.test(item.text)));
    const balanceText = balanceTokens.map(item => item.text).join("");
    const date = match ? `${match[4]}-${match[3]}-${match[2]}` : "";
    if (!validBankDate(date) || serials.length !== 1 || Number(serials[0].text) !== rowIndex + 1 ||
      directions.length !== 1 || amounts.length !== 1 || !amountPattern.test(balanceText) ||
      (transactions.length > 0 && date < transactions[transactions.length - 1].date)) {
      throw new Error(`ICICI transaction row ${rowIndex + 1} is incomplete or out of order. Nothing was imported.`);
    }
    const amount = bankDecimal(cents(amounts[0].text));
    const balance = bankDecimal(cents(balanceText));
    transactions.push({
      sequence: rowIndex + 1, date,
      reference: `S${match![1]}`,
      description: segment.flatMap(line => line.items.filter(item => item.x >= 390 && item.x < 690)
        .map(item => item.text)).join(" ").trim(),
      debit: directions[0].text === "DR" ? amount : "0.00",
      credit: directions[0].text === "CR" ? amount : "0.00",
      balance,
    });
    if (!transactions[rowIndex].description) throw new Error(`ICICI transaction row ${rowIndex + 1} has no description.`);
  }
  const first = transactions[0], last = transactions[transactions.length - 1];
  const opening = bankCents(first.balance) - bankCents(first.credit) + bankCents(first.debit);
  let running = opening;
  for (const row of transactions) {
    running += bankCents(row.credit) - bankCents(row.debit);
    if (running !== bankCents(row.balance)) throw new Error(`ICICI transaction ${row.sequence} does not reconcile. Nothing was imported.`);
  }
  const history: BankStatementHistory = {
    version: 1, bankName: "ICICI Bank Ltd.", coverageBasis: "LISTED_TRANSACTIONS",
    accountNumber: heading[2], accountHolder: heading[1].trim(), accountType: null, currency: "INR",
    // This PDF prints no statement period. Do not claim FY-wide coverage.
    startDate: first.date, endDate: last.date, completeThrough: last.date,
    openingBalance: bankDecimal(opening), closingBalance: last.balance, transactions,
  };
  mergeBankHistory([history]);
  return history;
}