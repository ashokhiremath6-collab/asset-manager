import {
  bankCents, bankDecimal, compareBankHistory, mergeBankHistory, nextBankDate,
  statementBalanceAt, validBankDate, type BankStatementHistory,
} from "./bank-statement-history";

export type BankDatedBalance =
  | { available: true; date: string; balance: string; basis: "statement-covered end-of-day"; sourceStatementIds: string[] }
  | { available: false; date: string; reason: string };
export type BankCoverage = { startDate: string; endDate: string };
export type BankRunningSource = { id: string; history: BankStatementHistory | null };

function validateEvidence(h: BankStatementHistory) {
  if (![h.startDate, h.endDate, h.completeThrough].every(validBankDate)
    || h.startDate > h.endDate || h.completeThrough > h.endDate) throw new Error("Invalid statement coverage dates.");
  let balance = bankCents(h.openingBalance), previousDate = h.startDate;
  for (const row of h.transactions) {
    if (!validBankDate(row.date) || row.date < previousDate || row.date > h.endDate) throw new Error("Statement transaction dates are incomplete or out of order.");
    const debit = bankCents(row.debit), credit = bankCents(row.credit);
    if (debit < 0n || credit < 0n) throw new Error("Invalid bank debit or credit.");
    balance += credit - debit;
    if (balance !== bankCents(row.balance)) throw new Error("A statement running balance does not reconcile.");
    previousDate = row.date;
  }
  if (balance !== bankCents(h.closingBalance)) throw new Error("The statement closing balance does not reconcile.");
}

/** Read-time projection, not another ledger or a replacement for source evidence. */
export function buildBankRunningStatement(sources: BankRunningSource[]) {
  const evidence = sources.filter((s): s is BankRunningSource & { history: BankStatementHistory } => !!s.history);
  const histories = evidence.map(s => s.history);
  histories.forEach(validateEvidence);
  const transactions = mergeBankHistory(histories).map((row, index) => ({
    ...row, sequence: index + 1,
    status: histories.some(h => row.date >= h.startDate && row.date <= h.completeThrough)
      ? "COMPLETE_DAY" as const : "PROVISIONAL_DAY" as const,
  }));
  const coverage: BankCoverage[] = [];
  for (const h of [...histories].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    if (h.completeThrough < h.startDate) continue;
    const last = coverage.at(-1);
    if (last && h.startDate <= nextBankDate(last.endDate)) {
      if (h.completeThrough > last.endDate) last.endDate = h.completeThrough;
    } else coverage.push({ startDate: h.startDate, endDate: h.completeThrough });
  }
  const gaps = coverage.slice(1).map((range, index) => ({
    startDate: nextBankDate(coverage[index].endDate), endDate: nextBankDate(range.startDate, -1),
  }));
  const firstSource = [...histories].sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  const completeThrough = coverage.at(-1)?.endDate ?? null;
  const closingBalance = completeThrough
    ? histories.map(history => statementBalanceAt(history, completeThrough)).find(value => value !== null) ?? null : null;
  return {
    sourceCount: evidence.length, transactions, coverage, gaps,
    startDate: histories.map(h => h.startDate).sort()[0] ?? null,
    endDate: histories.map(h => h.endDate).sort().at(-1) ?? null,
    completeThrough, openingBalance: firstSource?.openingBalance ?? null, closingBalance,
  };
}

/** No carry-forward outside a documented coverage interval, even on a quiet day. */
export function bankBalanceAsOf(sources: BankRunningSource[], date: string): BankDatedBalance {
  if (!validBankDate(date)) throw new Error("Choose a valid balance date.");
  try {
    buildBankRunningStatement(sources);
    const matches = sources.flatMap(source => {
      const balance = source.history ? statementBalanceAt(source.history, date) : null;
      return balance === null ? [] : [{ id: source.id, balance }];
    });
    if (!matches.length) return { available: false, date,
      reason: "No complete statement coverage for this date. No balance has been carried forward or guessed." };
    return { available: true, date, balance: matches[0].balance,
      basis: "statement-covered end-of-day", sourceStatementIds: matches.map(s => s.id) };
  } catch (error) {
    return { available: false, date, reason: error instanceof Error ? error.message : "Statement evidence could not be reconciled." };
  }
}

export type BankCashReportRow = {
  accountId: string; currency: string; asOf: BankDatedBalance;
  bridge: ReturnType<typeof compareBankHistory>;
};

/** Native currencies stay separate, and missing accounts never silently become zero. */
export function totalBankCashReports(rows: BankCashReportRow[]) {
  const currencies = [...new Set(rows.map(row => row.currency))].sort();
  return currencies.map(currency => {
    const members = rows.filter(row => row.currency === currency);
    const snapshotMissing = members.filter(row => !row.asOf.available).length;
    const bridgeMissing = members.filter(row => !row.bridge.available).length;
    const snapshotKnown = bankDecimal(members.reduce((sum, row) => sum + (row.asOf.available ? bankCents(row.asOf.balance) : 0n), 0n));
    const bridgeKnown = Object.fromEntries(["opening", "credits", "debits", "closing", "change"].map(field => [
      field, bankDecimal(members.reduce((sum, row) => sum + (row.bridge.available
        ? bankCents(row.bridge[field as "opening" | "credits" | "debits" | "closing" | "change"]) : 0n), 0n)),
    ]));
    return { currency, accountCount: members.length,
      snapshot: { available: snapshotMissing === 0, balance: snapshotMissing ? null : snapshotKnown, knownSubtotal: snapshotKnown, missingAccounts: snapshotMissing },
      bridge: { available: bridgeMissing === 0, totals: bridgeMissing ? null : bridgeKnown, knownSubtotal: bridgeKnown, missingAccounts: bridgeMissing },
    };
  });
}

export function bankRunningStatementCsv(account: { accountNumber: string | null; currency: string },
  running: ReturnType<typeof buildBankRunningStatement>) {
  const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const text = (value: string) => cell(/^[\s]*[=+\-@]/.test(value) ? `'${value}` : value);
  const lines = [
    ["App-consolidated running bank statement — not an original bank PDF"].map(text).join(","),
    ["Account", account.accountNumber || "", "Currency", account.currency].map(text).join(","),
    ["Complete through", running.completeThrough || "Unavailable"].map(text).join(","),
    [text("Opening balance"), cell(running.openingBalance ?? "Unavailable")].join(","),
    [text("Closing balance on complete-through date"), cell(running.closingBalance ?? "Unavailable")].join(","),
    ...running.gaps.map(gap => ["Coverage gap", gap.startDate, gap.endDate].map(text).join(",")),
    ["Date", "Description", "Reference", "Debit", "Credit", "Running balance", "Coverage"].map(text).join(","),
    ...running.transactions.map(row => [cell(row.date), text(row.description), text(row.reference),
      cell(row.debit), cell(row.credit), cell(row.balance), cell(row.status)].join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n");
}