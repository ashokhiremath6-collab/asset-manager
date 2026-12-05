import { bankCents, validBankDate } from "@shared/bank-statement-history";

/** A narrow, exact reader for classic account statements with a final summary.
 * Returns null rather than guessing across accounts, periods or broken totals.
 */
export function readClassicBankSummary(text: string) {
  if (!/Cust\.Reln\.No/.test(text) || !/Account No/.test(text)) return null;
  const headers = [...text.matchAll(
    /(\d{2})-(\d{2})-(\d{4})\s+To\s+(\d{2})-(\d{2})-(\d{4})\s+(\d{6,})\s+(\d{6,})/g,
  )];
  if (!headers.length) return null;
  const identities = new Set(headers.map(m => m.slice(1).join("|")));
  if (identities.size !== 1) return null;
  const h = headers[0];
  const start = `${h[3]}-${h[2]}-${h[1]}`, end = `${h[6]}-${h[5]}-${h[4]}`;
  if (!validBankDate(start) || !validBankDate(end) || start > end) return null;
  const lastPage = text.split(/-- \d+ of \d+ --/).filter(s => s.trim()).at(-1) || "";
  if (!/Statement Summary/.test(lastPage) ||
    !/Opening Balance\s+Total Withdrawal Amount\s+Total Deposit Amount\s+Closing Balance\s+Withdrawal Count\s+Deposit Count/.test(lastPage)) return null;
  const amounts = [...lastPage.matchAll(/([\d,]+\.\d{2})\s*\((Cr|Dr)\)/g)];
  if (amounts.length !== 4) return null;
  const signed = amounts.map(m =>
    bankCents(m[1].replace(/,/g, "")) * (m[2] === "Dr" ? -1n : 1n));
  if (amounts[1][2] !== "Dr" || amounts[2][2] !== "Cr" ||
    signed[0] + signed[1] + signed[2] !== signed[3]) return null;
  return {
    accountNumber: h[8], crn: h[7],
    statementStartDate: start, statementEndDate: end,
    balanceDate: end, latestBalance: Number(signed[3]) / 100,
    currency: /\bINR\b/.test(lastPage) ? "INR" : null,
    documentType: "account_statement",
  };
}

export function bankStatementTextWindow(text: string): string {
  return text.length <= 24000 ? text :
    `${text.slice(0, 11500)}\n[Intermediate transaction pages omitted; use final summary below.]\n${text.slice(-12000)}`;
}
