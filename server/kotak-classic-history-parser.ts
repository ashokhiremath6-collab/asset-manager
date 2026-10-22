import type { DbsPositionedPage, DbsPositionedLine } from "./dbs-consolidated-statement-parser";
import { bankCents, bankDecimal, validBankDate, mergeBankHistory, nextBankDate,
  type BankStatementHistory, type BankHistoryTransaction } from "@shared/bank-statement-history";

type PendingRow = { date: string; description: string; reference: string; debit: string; credit: string; balance: string };
type Account = { history: BankStatementHistory; pending?: PendingRow; openingSeen: boolean;
  summary: Map<string, string>; summarySeen: boolean };
const amountPattern = /^([\d,]+\.\d{2})(?:\((Cr|Dr)\))?$/i;
function money(text: string, signed: boolean): string {
  const match = text.replace(/\s/g, "").match(amountPattern);
  if (!match || (signed && !match[2])) throw new Error("Unrecognised statement amount or balance sign.");
  return bankDecimal(bankCents(match[1].replace(/,/g, "")) * (signed && match[2]?.toLowerCase() === "dr" ? -1n : 1n));
}
function iso(text: string): string {
  const match = text.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) throw new Error("Incomplete transaction date, including across page breaks.");
  const result = `${match[3]}-${match[2]}-${match[1]}`;
  if (!validBankDate(result)) throw new Error("Invalid statement date.");
  return result;
}
function flush(account: Account) {
  const pending = account.pending;
  if (!pending) return;
  const h = account.history;
  const date = iso(pending.date);
  if (date < h.startDate || date > h.endDate || (h.transactions.at(-1)?.date || "") > date) {
    throw new Error("Transaction dates fall outside the statement period or are out of order.");
  }
  const previous = h.transactions.at(-1)?.balance || h.openingBalance;
  if (!account.openingSeen) throw new Error("Opening balance is missing. Review the original statement.");
  const expected = bankCents(previous) - bankCents(pending.debit) + bankCents(pending.credit);
  if (expected !== bankCents(pending.balance)) (h.reportWarnings ??= []).push(
    `Transaction ${h.transactions.length + 1}: previous printed balance plus credits minus debits = INR ${bankDecimal(expected)}; printed balance = INR ${pending.balance}; difference = INR ${bankDecimal(bankCents(pending.balance) - expected)}.`);
  h.transactions.push({ ...pending, date, sequence: h.transactions.length + 1 });
  account.pending = undefined;
}
const valueAfterColon = (line: string, label: RegExp) => line.match(label)?.[1]?.trim();

/** Known Kotak classic statements: separate Dr/Cr columns or one signed column.
 * Carry rows across pages, not across accounts. Every row, total and count must agree.
 */
export function parseKotakClassicPages(pages: DbsPositionedPage[]): BankStatementHistory[] {
  const accounts = new Map<string, Account>();
  // These exports have no generation timestamp. An end date on/after today
  // cannot prove an end-of-day close; retain the balance but not that coverage.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  let previousNumber: string | undefined;
  for (const page of pages) {
    const text = page.lines.map(line => line.line).join("\n");
    const number = valueAfterColon(text, /Account No\s*:\s*(\d+)/);
    const currency = valueAfterColon(text, /Currency\s*:\s*(\w+)/);
    const period = text.match(/Period\s*:\s*(\d{2}-\d{2}-\d{4})\s+To\s+(\d{2}-\d{2}-\d{4})/);
    const crn = valueAfterColon(text, /Cust\.Reln\.No\s*:\s*(\d+)/);
    const periodLine = page.lines.find(line => /Period\s*:/.test(line.line));
    const periodX = periodLine?.items.find(item => item.text === "Period")?.x;
    const holder = periodLine?.items.filter(item => periodX != null && item.x < periodX).map(item => item.text).join(" ").trim();
    if (!number || currency !== "INR" || !period || !crn || !holder) {
      throw new Error(`Page ${page.page}: account identity, INR currency or period could not be verified.`);
    }
    const startDate = iso(period[1]), endDate = iso(period[2]);
    if (startDate > endDate) throw new Error("Invalid statement period.");
    if (previousNumber && previousNumber !== number) flush(accounts.get(previousNumber)!);
    previousNumber = number;
    let account = accounts.get(number);
    if (!account) {
      account = { openingSeen: false, summarySeen: false, summary: new Map(), history: {
        version: 1, accountNumber: number, accountHolder: holder, crn,
        branch: valueAfterColon(text, /\bBranch\s*:\s*([^\n]+)/),
        accountType: null, currency, startDate, endDate,
        completeThrough: endDate < today ? endDate : nextBankDate(today, -1),
        openingBalance: "0.00", closingBalance: "0.00", transactions: [],
      } };
      accounts.set(number, account);
    } else if (account.history.startDate !== startDate || account.history.endDate !== endDate
      || account.history.accountHolder !== holder || account.history.crn !== crn || account.summarySeen) {
      throw new Error("Repeated account headers disagree or the account has more than one summary.");
    }
    let header: DbsPositionedLine | undefined;
    let inSummary = false;
    for (const line of page.lines) {
      if (/^Date Narration Chq\/Ref No/.test(line.line) && /Balance/.test(line.line)) {
        header = line; continue;
      }
      if (line.line === "Statement Summary") {
        flush(account);
        if (account.summarySeen) throw new Error("Repeated statement summary.");
        account.summarySeen = true; inSummary = true; continue;
      }
      if (inSummary) {
        const summary = line.line.match(/^(Opening Balance|Total Withdrawal Amount|Total Deposit Amount|Closing Balance|Withdrawal Count|Deposit Count)\s*:\s*(.+)$/);
        if (summary) {
          if (account.summary.has(summary[1])) throw new Error("Repeated statement summary field.");
          account.summary.set(summary[1], summary[2]);
        }
        continue;
      }
      if (!header || /^(?:Withdrawal \(Dr\)\/|Deposit \(Cr\))$/.test(line.line)) continue;
      const combined = !header.items.some(item => item.text.startsWith("Withdrawal"));
      // The two supported layouts have stable column edges. Do not use page
      // heights: dense tables split dates, references and narrations at the footer.
      const descriptionX = combined ? 80 : 75;
      const referenceX = combined ? 340 : 244;
      const debitX = combined ? 455 : 345;
      const creditX = combined ? 455 : 455;
      const balanceX = combined ? 565 : 565;
      const cell = (lo: number, hi: number) => line.items.filter(item => item.x >= lo && item.x < hi).map(item => item.text).join(" ");
      const date = cell(0, descriptionX).replace(/\s/g, "");
      const description = cell(descriptionX, referenceX);
      const reference = cell(referenceX, debitX).replace(/\s/g, "");
      const debit = cell(debitX, combined ? balanceX : creditX).replace(/\s/g, "");
      const credit = combined ? "" : cell(creditX, balanceX).replace(/\s/g, "");
      const balance = cell(balanceX, Infinity).replace(/\s/g, "");
      if (description === "B/F") {
        if (account.openingSeen || date || debit || credit || !balance) throw new Error("Opening balance is incomplete or repeated.");
        account.history.openingBalance = money(balance, true); account.openingSeen = true; continue;
      }
      if (/^\d{2}-/.test(date)) {
        flush(account);
        if (!balance || (combined ? !debit || !/\((Cr|Dr)\)$/i.test(debit) : Boolean(debit) === Boolean(credit))) {
          throw new Error("Transaction is missing its amount, direction or running balance.");
        }
        const isDebit = combined ? /\(Dr\)$/i.test(debit) : Boolean(debit);
        account.pending = { date, description, reference,
          debit: isDebit ? money(debit, false) : "0.00",
          credit: isDebit ? "0.00" : money(combined ? debit : credit, false),
          balance: money(balance, true) };
      } else {
        if (debit || credit || balance) throw new Error("An unrecognised monetary row was found. Nothing was imported.");
        if (!date && !description && !reference) continue;
        if (!account.pending) throw new Error("Unattached transaction continuation.");
        if (date) account.pending.date += date;
        if (description) account.pending.description += ` ${description}`;
        if (reference) account.pending.reference += reference;
      }
    }
  }
  for (const account of accounts.values()) {
    flush(account);
    const { history: h, summary } = account;
    if (!account.openingSeen || !account.summarySeen || summary.size !== 6) throw new Error("Incomplete account statement or summary.");
    const opening = money(summary.get("Opening Balance")!, true);
    const closing = money(summary.get("Closing Balance")!, true);
    const withdrawals = money(summary.get("Total Withdrawal Amount")!, false);
    const deposits = money(summary.get("Total Deposit Amount")!, false);
    const count = (label: string) => {
      const value = summary.get(label)!;
      if (!/^\d+$/.test(value)) throw new Error("Invalid transaction count.");
      return Number(value);
    };
    const sum = (field: "debit" | "credit") => bankDecimal(h.transactions.reduce((n, row) => n + bankCents(row[field]), 0n));
    if (h.transactions.filter(row => bankCents(row.debit) > 0n).length !== count("Withdrawal Count")
      || h.transactions.filter(row => bankCents(row.credit) > 0n).length !== count("Deposit Count")) {
      throw new Error("Transaction counts disagree with the printed summary. Check that every statement page and row is present.");
    }
    for (const [label, parsed, printed] of [
      ["Opening", h.openingBalance, opening],
      ["Closing (printed summary is saved)", h.transactions.at(-1)?.balance || opening, closing],
      ["Withdrawals", sum("debit"), withdrawals], ["Deposits", sum("credit"), deposits],
      ["Summary closing", bankDecimal(bankCents(opening) - bankCents(withdrawals) + bankCents(deposits)), closing],
    ]) {
      if (bankCents(parsed) !== bankCents(printed)) (h.reportWarnings ??= []).push(
        `${label}: calculated/table INR ${parsed}; printed summary INR ${printed}; difference INR ${bankDecimal(bankCents(printed) - bankCents(parsed))}.`);
    }
    h.closingBalance = closing;
    mergeBankHistory([h]);
  }
  if (!accounts.size) throw new Error("No complete accounts found in the PDF.");
  return [...accounts.values()].map(account => account.history);
}