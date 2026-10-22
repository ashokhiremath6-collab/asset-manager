import { extractDbsPositionedPages, type DbsPositionedPage } from "./dbs-consolidated-statement-parser";
import { parseKotakClassicPages } from "./kotak-classic-history-parser";
import { parseIciciHistoryPages } from "./icici-bank-history-parser";
import { bankCents, bankDecimal, nextBankDate, validBankDate, mergeBankHistory,
  type BankStatementHistory, type BankHistoryTransaction } from "@shared/bank-statement-history";

function iso(value: string): string {
  const match = value.match(/^(\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})$/);
  if (!match) throw new Error("Unsupported statement date");
  const month = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].indexOf(match[2]) + 1;
  const date = `${match[3]}-${String(month).padStart(2, "0")}-${match[1]}`;
  if (!validBankDate(date)) throw new Error("Invalid statement date");
  return date;
}
const amountPattern = /^-?[\d,]+\.\d{2}$/;
const money = (value: string) => bankDecimal(bankCents(value.replace(/,/g, "")));

export function parseKotakHistoryPages(pages: DbsPositionedPage[]): BankStatementHistory {
  const text = pages.map(p => p.lines.map(l => l.line).join("\n")).join("\n");
  if (!/Kotak Mahindra Bank Ltd/.test(text) || !/Currency\s+INDIAN RUPEE/.test(text)) {
    throw new Error("Use an INR Kotak account statement with transaction tables. Other layouts are not supported by history import yet.");
  }
  const first = pages[0].lines;
  const period = first.find(l => /^\d{2} \w{3} \d{4} - \d{2} \w{3} \d{4}$/.test(l.line));
  const dates = period?.line.split(" - ");
  const accountNumber = text.match(/Account No\.\s*(\d+)/)?.[1];
  const accountType = text.match(/Account Type\s+(Savings|Current)/)?.[1];
  const identityLine = first.find(l => l.items.some(i => /Account No\./.test(i.text)));
  const holder = first.find(l => identityLine && l.y <= identityLine.y && identityLine.y - l.y <= 8
    && l.items.some(i => i.x < 300))?.items.filter(i => i.x < 300).map(i => i.text).join(" ");
  const generated = text.match(/Statement Generated on (\d{2} \w{3} \d{4})/)?.[1];
  if (!dates || !accountNumber || !accountType || !holder || !generated) {
    throw new Error("Statement identity, period or generation date could not be verified.");
  }
  const startDate = iso(dates[0]), endDate = iso(dates[1]);
  if (startDate > endDate) throw new Error("Invalid statement period");
  let openingBalance: string | undefined;
  let summary: string[] | undefined;
  const transactions: BankHistoryTransaction[] = [];
  let last: BankHistoryTransaction | undefined;
  for (const page of pages) {
    let table = false;
    for (const line of page.lines) {
      if (/Withdrawal \(Dr\.\).*Deposit \(Cr\.\).*Balance/.test(line.line)) { table = true; continue; }
      if (/Statement Generated|Account Summary|Important Information/.test(line.line)) { table = false; last = undefined; }
      if (/(?:Savings|Current) Account \((?:SA|CA)\):/.test(line.line)) {
        summary = line.items.filter(i => amountPattern.test(i.text)).map(i => money(i.text));
      }
      if (!table) continue;
      const amounts = line.items.filter(i => i.x >= 350 && amountPattern.test(i.text));
      if (/Opening Balance/.test(line.line)) {
        if (amounts.length !== 1 || openingBalance !== undefined) throw new Error("Opening balance could not be verified");
        openingBalance = money(amounts[0].text); continue;
      }
      const serial = line.items.find(i => i.x < 60 && /^\d+$/.test(i.text));
      if (serial) {
        const dateText = line.items.filter(i => i.x >= 60 && i.x < 115).map(i => i.text).join(" ");
        const date = iso(dateText);
        const pick = (lo: number, hi: number) => amounts.filter(i => i.x >= lo && i.x < hi);
        const debit = pick(350, 425), credit = pick(425, 495), balance = pick(495, 600);
        if (Number(serial.text) !== transactions.length + 1 || debit.length + credit.length !== 1
          || balance.length !== 1 || date < startDate || date > endDate
          || (last && date < last.date)) throw new Error("A transaction row is incomplete or out of order. Nothing was imported.");
        last = { sequence: Number(serial.text), date, description: "", reference: "",
          debit: debit.length ? money(debit[0].text) : "0.00",
          credit: credit.length ? money(credit[0].text) : "0.00", balance: money(balance[0].text) };
        if (bankCents(last.debit) < 0n || bankCents(last.credit) < 0n) throw new Error("Unsupported signed transaction");
        transactions.push(last);
      } else if (amounts.length) {
        throw new Error("Unrecognised monetary row. Nothing was imported.");
      }
      if (last) {
        const description = line.items.filter(i => i.x >= 115 && i.x < 270).map(i => i.text).join(" ");
        const reference = line.items.filter(i => i.x >= 270 && i.x < 350).map(i => i.text).join("");
        if (description) last.description = `${last.description} ${description}`.trim();
        if (reference) last.reference += reference;
      }
    }
  }
  if (!openingBalance || !summary || summary.length !== 2 || !transactions.length) {
    throw new Error("Complete opening balance, transactions and account summary are required.");
  }
  let running = bankCents(openingBalance);
  const reportWarnings: string[] = [];
  for (const row of transactions) {
    running += bankCents(row.credit) - bankCents(row.debit);
    if (running !== bankCents(row.balance)) reportWarnings.push(
      `Transaction ${row.sequence}: previous printed balance plus credits minus debits = INR ${bankDecimal(running)}; printed balance = INR ${row.balance}; difference = INR ${bankDecimal(bankCents(row.balance) - running)}.`);
    running = bankCents(row.balance);
  }
  if (summary[0] !== openingBalance) reportWarnings.push(`Opening: transaction table INR ${openingBalance}; summary INR ${summary[0]}; difference INR ${bankDecimal(bankCents(summary[0]) - bankCents(openingBalance))}.`);
  if (summary[1] !== bankDecimal(running)) reportWarnings.push(`Closing: transaction table INR ${bankDecimal(running)}; summary (value to save) INR ${summary[1]}; difference INR ${bankDecimal(bankCents(summary[1]) - running)}.`);
  const history: BankStatementHistory = {
    version: 1, accountNumber, accountHolder: holder, accountType, currency: "INR", startDate, endDate,
    completeThrough: iso(generated) <= endDate ? nextBankDate(iso(generated), -1) : endDate,
    openingBalance, closingBalance: summary[1], transactions, ...(reportWarnings.length ? { reportWarnings } : {}),
  };
  mergeBankHistory([history]);
  return history;
}

export async function parseKotakBankHistory(buffer: Buffer): Promise<BankStatementHistory> {
  const histories = await parseKotakBankHistories(buffer);
  if (histories.length !== 1) throw new Error("This PDF contains multiple accounts; use the batch history importer.");
  return histories[0];
}

export async function parseKotakBankHistories(buffer: Buffer): Promise<BankStatementHistory[]> {
  if (buffer.subarray(0, 5).toString() !== "%PDF-") throw new Error("A genuine, unlocked PDF statement is required.");
  const pages = await extractDbsPositionedPages(new Uint8Array(buffer));
  if (pages.length > 200) throw new Error("Please use statements with no more than 200 pages.");
  if (pages[0]?.lines.some(line => /Transactions List\s*-\s*-.*\(INR\)\s*-\s*\d{8,}/i.test(line.line)) &&
    pages[0]?.lines.some(line => /DETAILED STATEMENT/i.test(line.line))) {
    return [parseIciciHistoryPages(pages)];
  }
  return pages[0]?.lines.some(line => /Cust\.Reln\.No\s*:/.test(line.line))
    ? parseKotakClassicPages(pages) : [parseKotakHistoryPages(pages)];
}