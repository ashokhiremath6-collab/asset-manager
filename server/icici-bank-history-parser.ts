import { bankCents, bankDecimal, mergeBankHistory, validBankDate, type BankStatementHistory, type BankHistoryTransaction } from "@shared/bank-statement-history";
import type { DbsPositionedPage } from "./dbs-consolidated-statement-parser";

const datePattern = /^([SC]\d+)\s+(\d{2})-(\d{2})-(\d{4})$/;
const separateDatePattern = /^(\d{2})-(\d{2})-(\d{4})$/;
const amountPattern = /^[\d,]+\.\d{2}$/;
const cents = (value: string) => bankCents(value.replace(/,/g, ""));

/** Positioned ICICI "Detailed Statement / Transactions List" pages, reconciled as one ledger. */
export function parseIciciHistoryPages(pages: DbsPositionedPage[]): BankStatementHistory {
  if (!pages.length) throw new Error("This ICICI PDF contains no transaction pages. Nothing was imported.");
  const lines = pages.flatMap(page => page.lines);
  const text = lines.map(line => line.line).join("\n");
  const heading = text.match(/Transactions List\s*-\s*-\s*(.+?)\s*\(INR\)\s*-\s*(\d{8,})/i);
  if (!/DETAILED STATEMENT/i.test(text) || !heading ||
    !lines.some(line => line.items.some(item => item.text === "No.") &&
      line.items.some(item => /Value Date/.test(item.text)) &&
      line.items.some(item => /Cr\/Dr/.test(item.text)))) {
    throw new Error("This is not a supported ICICI INR transaction table.");
  }
  const isRowStart = (line: DbsPositionedPage["lines"][number]) => line.items.some(item =>
    item.x >= 30 && item.x < 150 &&
    (datePattern.test(item.text) || separateDatePattern.test(item.text)));
  if (pages.some(page => !page.lines.some(isRowStart))) {
    throw new Error("An ICICI page has no recognizable transaction rows. Nothing was imported.");
  }
  const headings = lines.map(line =>
    line.line.match(/Transactions List\s*-\s*-\s*(.+?)\s*\(INR\)\s*-\s*(\d{8,})/i))
    .filter((match): match is RegExpMatchArray => !!match);
  if (headings.some(match => match[1].trim() !== heading[1].trim() || match[2] !== heading[2])) {
    throw new Error("ICICI pages identify different accounts or owners. Nothing was imported.");
  }
  const starts = lines.flatMap((line, index) =>
    isRowStart(line) ? [index] : []);
  if (!starts.length || starts.length > 200) throw new Error("ICICI statement must have 1–200 complete transaction rows.");
  const transactions: BankHistoryTransaction[] = [];
  for (const [rowIndex, start] of starts.entries()) {
    const segment = lines.slice(start, starts[rowIndex + 1] ?? lines.length);
    const headingItem = lines[start].items.find(item => item.x >= 30 && item.x < 150 &&
      (datePattern.test(item.text) || separateDatePattern.test(item.text)));
    const match = headingItem?.text.match(datePattern);
    const separateDate = headingItem?.text.match(separateDatePattern);
    const separateIds = segment.flatMap(line => line.items.filter(item =>
      item.x >= 30 && item.x < 150 && /^[SC]\d+$/.test(item.text)));
    const serials = segment.flatMap(line => line.items.filter(item => item.x < 30 && /^\d+$/.test(item.text)));
    const directions = segment.flatMap(line => line.items.filter(item => item.x >= 690 && item.x < 735 && /^(CR|DR)$/.test(item.text)));
    const amounts = segment.flatMap(line => line.items.filter(item => item.x >= 735 && item.x < 825 && amountPattern.test(item.text)));
    // Long balances wrap the final decimal digit onto the next line in this
    // export. Rejoin only tokens printed within the balance column.
    const balanceTokens = segment.flatMap(line => line.items.filter(item => item.x >= 825 && item.x < 900 && /^[\d,.]+$/.test(item.text)));
    const balanceText = balanceTokens.map(item => item.text).join("");
    const date = match ? `${match[4]}-${match[3]}-${match[2]}` :
      separateDate ? `${separateDate[3]}-${separateDate[2]}-${separateDate[1]}` : "";
    if (!validBankDate(date) || (match ? separateIds.length !== 0 : separateIds.length !== 1) ||
      serials.length !== 1 || Number(serials[0].text) !== rowIndex + 1 ||
      directions.length !== 1 || amounts.length !== 1 || !amountPattern.test(balanceText) ||
      (transactions.length > 0 && date < transactions[transactions.length - 1].date)) {
      throw new Error(`ICICI transaction row ${rowIndex + 1} is incomplete or out of order. Nothing was imported.`);
    }
    const amount = bankDecimal(cents(amounts[0].text));
    const balance = bankDecimal(cents(balanceText));
    transactions.push({
      sequence: rowIndex + 1, date,
      reference: match ? match[1] : separateIds[0].text,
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
  const reportWarnings: string[] = [];
  for (const row of transactions) {
    running += bankCents(row.credit) - bankCents(row.debit);
    if (running !== bankCents(row.balance)) reportWarnings.push(
      `Transaction ${row.sequence}: previous printed balance plus credits minus debits = INR ${bankDecimal(running)}; printed balance = INR ${row.balance}; difference = INR ${bankDecimal(bankCents(row.balance) - running)}.`);
    running = bankCents(row.balance);
  }
  const history: BankStatementHistory = {
    version: 1, bankName: "ICICI Bank Ltd.", coverageBasis: "LISTED_TRANSACTIONS",
    accountNumber: heading[2], accountHolder: heading[1].trim(), accountType: null, currency: "INR",
    // This PDF prints no statement period. Do not claim FY-wide coverage.
    startDate: first.date, endDate: last.date, completeThrough: last.date,
    openingBalance: bankDecimal(opening), closingBalance: last.balance, transactions,
    ...(reportWarnings.length ? { reportWarnings } : {}),
  };
  mergeBankHistory([history]);
  return history;
}