import crypto from "node:crypto";
import { dbsSecurityIdentifiers } from "./dbs-statement-identifiers";

export const LRS_ACTIONS = [
  "BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE",
  "CASH_TRANSFER_IN", "CASH_TRANSFER_OUT", "FX_IN", "FX_OUT", "SPLIT", "REVIEW", "DELIVERY_IN", "EXCHANGE_IN", "EXCHANGE_OUT",
] as const;

export type LrsAction = typeof LRS_ACTIONS[number];
export type LrsLegKind = "SECURITY" | "CASH" | "FX";

export interface DbsLrsTransactionInput {
  reference?: unknown;
  transactionDate?: unknown;
  valueDate?: unknown;
  action?: unknown;
  securityCode?: unknown;
  securityName?: unknown;
  quantity?: unknown;
  price?: unknown;
  currency?: unknown;
  amount?: unknown;
  debit?: unknown;
  credit?: unknown;
  cashAccount?: unknown;
  rowOrdinal?: unknown;
  legKind?: unknown;
  tableSource?: unknown;
  classification?: unknown;
  rawText?: unknown;
  settlementStatus?: unknown;
  settlementEvidence?: unknown;
  pendingAfterClose?: unknown;
}

export interface DbsLrsTransaction {
  canonicalRowId: string;
  rowFingerprint: string;
  reference: string | null;
  transactionDate: string;
  valueDate: string | null;
  action: LrsAction;
  securityCode: string | null;
  securityName: string;
  quantity: number;
  price: number | null;
  currency: string;
  signedCashAmount: number | null;
  settlementStatus: "SETTLED" | "PENDING" | "UNPRICED" | "NEEDS_ACTION" | "NONCASH";
  pendingAfterClose: boolean;
  printedAmount: number | null;
  nativeDebit: number | null;
  nativeCredit: number | null;
  cashAccount: string | null;
  rowOrdinal: number;
  legKind: LrsLegKind;
  tableSource: string;
  classification: string | null;
  linkedEventId: string;
  confidence: number;
  warnings: string[];
  rawText: string | null;
}

export interface LrsOpeningHolding {
  securityCode?: string | null;
  isin?: string | null;
  securityName: string;
  quantity: number;
}

const clean = (value: unknown) => typeof value === "string"
  ? value.replace(/\s+/g, " ").trim()
  : "";
const finite = (value: unknown): number | null => {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/[,\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};
const iso = (value: unknown): string | null => {
  const raw = clean(value);
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const date = new Date(`${raw}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : null;
  }
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
};
const hash = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const identity = (code: string | null, name: string) =>
  (code || name).toLowerCase().replace(/[^a-z0-9]/g, "");

function normalizeAction(value: unknown): LrsAction | null {
  const raw = clean(value).toUpperCase().replace(/[\s/-]+/g, "_");
  const aliases: Record<string, LrsAction> = {
    PURCHASE: "BUY", SALE: "SELL", SUBSCRIBE: "SUBSCRIPTION",
    WITHDRAWAL: "REDEMPTION", DISTRIBUTION: "DIVIDEND",
    COUPON: "INTEREST", CHARGE: "FEE", COMMISSION: "FEE",
    TRANSFER_IN: "CASH_TRANSFER_IN", TRANSFER_OUT: "CASH_TRANSFER_OUT",
  };
  const action = aliases[raw] || raw;
  return (LRS_ACTIONS as readonly string[]).includes(action) ? action as LrsAction : null;
}

/**
 * Converts model output into canonical statement rows. It rejects ambiguous
 * action/date/currency rather than manufacturing activity from valuation data.
 */
export function normalizeDbsLrsTransactions(
  inputs: DbsLrsTransactionInput[],
): { rows: DbsLrsTransaction[]; errors: string[] } {
  const rows: DbsLrsTransaction[] = [];
  const errors: string[] = [];
  inputs.forEach((input, index) => {
    const action = normalizeAction(input.action);
    const transactionDate = iso(input.transactionDate);
    const currency = clean(input.currency).toUpperCase();
    const suppliedKind = clean(input.legKind).toUpperCase();
    const legKind: LrsLegKind | null = suppliedKind === "SECURITY" || suppliedKind === "CASH" || suppliedKind === "FX"
      ? suppliedKind : null;
    if (!action || !transactionDate || !/^[A-Z]{3}$/.test(currency) || !legKind) {
      errors.push(`Transaction row ${index + 1} has an unresolved action, date, currency, or leg kind.`);
      return;
    }
    const debit = finite(input.debit);
    const credit = finite(input.credit);
    const amount = finite(input.amount);
    const settlementStatus = clean(input.settlementStatus).toUpperCase() || "SETTLED";
    if (!["SETTLED", "PENDING", "UNPRICED", "NEEDS_ACTION", "NONCASH"].includes(settlementStatus) ||
        (["EXCHANGE_IN", "EXCHANGE_OUT"].includes(action) && settlementStatus !== "NONCASH") ||
        (settlementStatus === "PENDING" && (input.pendingAfterClose !== true ||
          (legKind === "CASH" ? (debit === null) === (credit === null)
            : legKind !== "SECURITY" || !["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION"].includes(action) ||
              debit !== null || credit !== null ||
              (action !== "REDEMPTION" && !(amount !== null && amount > 0))))) ||
        (settlementStatus === "NEEDS_ACTION" && action !== "REVIEW") ||
        (settlementStatus === "NONCASH" && (legKind !== "SECURITY" || !["DELIVERY_IN", "EXCHANGE_IN", "EXCHANGE_OUT"].includes(action) || amount !== null || debit !== null || credit !== null)) ||
        (settlementStatus === "UNPRICED" && (legKind !== "SECURITY" || action !== "REDEMPTION" || amount !== null || debit !== null || credit !== null)) ||
        (settlementStatus === "SETTLED" && legKind === "SECURITY" && action !== "SPLIT" && amount === null && debit === null && credit === null)) {
      errors.push(`Transaction row ${index + 1} has inconsistent settlement evidence.`);
      return;
    }
    const quantity = finite(input.quantity) ?? 0;
    const quantityAction = ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SPLIT", "REVIEW", "DELIVERY_IN", "EXCHANGE_IN", "EXCHANGE_OUT"].includes(action);
    if (legKind === "SECURITY" && quantityAction && (action === "SPLIT" ? quantity === 0 : !(quantity > 0))) {
      errors.push(`Transaction row ${index + 1} requires a ${action === "SPLIT" ? "nonzero signed" : "positive"} quantity.`);
      return;
    }
    if (action === "SPLIT" && legKind !== "SECURITY") {
      errors.push(`Transaction row ${index + 1} is a split but is not a security leg.`);
      return;
    }
    const signedCashAmount = ["UNPRICED", "NEEDS_ACTION", "NONCASH", "PENDING"].includes(settlementStatus) ? null : credit != null ? Math.abs(credit)
      : debit != null ? -Math.abs(debit)
      : action === "BUY" || action === "SUBSCRIPTION" || action === "FEE" ||
        action === "CASH_TRANSFER_OUT" || action === "FX_OUT"
        ? -Math.abs(amount ?? 0) : Math.abs(amount ?? 0);
    if (action === "SPLIT" && Math.abs(signedCashAmount ?? 0) > 1e-9) {
      errors.push(`Transaction row ${index + 1} is a split but contains cash.`);
      return;
    }
    const reference = clean(input.reference) || null;
    const securityCode = clean(input.securityCode) || null;
    const securityName = clean(input.securityName);
    const rowOrdinal = Math.max(0, Math.trunc(finite(input.rowOrdinal) ?? index));
    const tableSource = clean(input.tableSource) || "transactional-details";
    const fingerprintPayload = JSON.stringify({
      tableSource, legKind, rowOrdinal, reference, transactionDate,
      valueDate: iso(input.valueDate), action, securityCode, securityName,
      quantity, price: finite(input.price), currency, signedCashAmount, settlementStatus,
      pendingAfterClose: input.pendingAfterClose === true,
      cashAccount: clean(input.cashAccount) || null,
    });
    const rowFingerprint = hash(fingerprintPayload);
    const warnings: string[] = [];
    if (legKind === "SECURITY" && !securityCode && !securityName) warnings.push("Security identity is unresolved.");
    if (!clean(input.classification)) warnings.push("Statement classification is unresolved.");
    if (!reference) warnings.push("Statement reference is absent; row cannot be confidently paired.");
    if (settlementStatus === "UNPRICED") warnings.push("Redemption settlement amount is not printed; return cash flow is unavailable until a priced settlement is evidenced.");
    if (settlementStatus === "NEEDS_ACTION") warnings.push("Printed transaction type is not recognized; choose its unit movement before import. No cash flow has been inferred.");
    if (settlementStatus === "PENDING") warnings.push("Pending settlement outside the statement's settled closing position; excluded from current balances and returns until a later statement confirms settlement.");
    if (input.settlementEvidence === "PAIRED_CASH") warnings.push("Redemption amount comes from the same-reference printed DBS cash credit; the security row does not print it separately.");
    rows.push({
      canonicalRowId: rowFingerprint.slice(0, 24), rowFingerprint, reference,
      transactionDate, valueDate: iso(input.valueDate), action, securityCode,
      securityName, quantity, price: finite(input.price), currency,
       signedCashAmount: action === "SPLIT" ? 0 : signedCashAmount,
       settlementStatus: settlementStatus as DbsLrsTransaction["settlementStatus"],
       pendingAfterClose: input.pendingAfterClose === true,
       printedAmount: amount,
      nativeDebit: debit, nativeCredit: credit,
      cashAccount: clean(input.cashAccount) || null, rowOrdinal, legKind,
      tableSource, classification: clean(input.classification) || null,
      linkedEventId: "", confidence: warnings.length ? 0.65 : 0.95,
      warnings, rawText: clean(input.rawText) || null,
    });
  });

  // A reference links physical cash/security legs. Reference-less FX legs are
  // conservatively paired only by date and absolute native amount.
  for (const row of rows) {
    const eventBasis = row.reference
      ? `ref:${row.reference}`
      : row.action === "FX_IN" || row.action === "FX_OUT"
         ? `fx:${row.transactionDate}:${Math.abs(row.signedCashAmount ?? 0)}`
        : `row:${row.rowFingerprint}`;
    row.linkedEventId = hash(eventBasis).slice(0, 32);
  }
  return { rows, errors };
}

export function reconcileLrsHoldings(
  opening: LrsOpeningHolding[] | null,
  closing: LrsOpeningHolding[],
  rows: DbsLrsTransaction[],
) {
  if (!opening) return { available: false as const, reconciled: false, exceptions: ["Prior trusted statement is unavailable."], instruments: [] };
  // Ticker changes may preserve an ISIN (FB UW -> META UW). Link codes to an
  // ISIN only when the statement holdings give one unambiguous identity.
  const codeIsins = new Map<string, Set<string>>();
  for (const holding of [...opening, ...closing]) {
    const { code, isin } = dbsSecurityIdentifiers(holding);
    if (code && isin) {
      const known = codeIsins.get(code) || new Set<string>();
      known.add(isin);
      codeIsins.set(code, known);
    }
  }
  const keyFor = (code: string | null | undefined, name: string, isin?: string | null) => {
    const identifiers = dbsSecurityIdentifiers({ securityCode: code, isin });
    if (identifiers.isin) return identifiers.isin.toLowerCase();
    const fallback = identifiers.code;
    const matches = fallback ? codeIsins.get(fallback) : undefined;
    return matches?.size === 1 ? [...matches][0].toLowerCase()
      : fallback?.toLowerCase() || `unidentified:${identity(null, name)}`;
  };
  const keys = new Set([...opening, ...closing].map(row => keyFor(row.securityCode, row.securityName, row.isin)));
  const instruments = Array.from(keys).map(key => {
    const open = opening.filter(row => keyFor(row.securityCode, row.securityName, row.isin) === key)
      .reduce((sum, row) => sum + row.quantity, 0);
    const close = closing.filter(row => keyFor(row.securityCode, row.securityName, row.isin) === key)
      .reduce((sum, row) => sum + row.quantity, 0);
    const movement = rows.filter(row => row.legKind === "SECURITY" && row.settlementStatus !== "PENDING" && keyFor(row.securityCode, row.securityName) === key)
      .reduce((sum, row) => sum + (
        row.action === "BUY" || row.action === "SUBSCRIPTION" ? row.quantity :
        row.action === "SELL" || row.action === "REDEMPTION" ? -row.quantity :
         row.action === "SPLIT" || row.action === "DELIVERY_IN" || row.action === "EXCHANGE_IN" ? row.quantity : row.action === "EXCHANGE_OUT" ? -row.quantity : 0
      ), 0);
    const difference = open + movement - close;
    return { identity: key, opening: open, movement, closing: close, difference, reconciled: Math.abs(difference) <= Math.max(1e-6, Math.abs(close) * 1e-5) };
  });
  // A security transaction without a matching opening/closing identity must
  // never disappear from the balance equation.
  const unmatched = rows.filter(row => row.legKind === "SECURITY" && row.settlementStatus !== "PENDING" &&
    !keys.has(keyFor(row.securityCode, row.securityName)) &&
    ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SPLIT", "EXCHANGE_IN", "EXCHANGE_OUT"].includes(row.action));
  const exceptions = instruments.filter(row => !row.reconciled).map(row =>
    `${row.identity}: opening ${row.opening}, selected movement ${row.movement}, closing ${row.closing}, difference ${row.difference}.`);
  if ([...opening, ...closing].some(holding => {
    const identifiers = dbsSecurityIdentifiers(holding);
    return identifiers.conflicting || (!identifiers.isin && !identifiers.code);
  })) exceptions.push("A holding has missing or conflicting printed security identifiers; its identity requires review.");
  const needsCodeAlias = [...opening, ...closing, ...rows.filter(row =>
    row.legKind === "SECURITY" && row.settlementStatus !== "PENDING" &&
    ["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "SPLIT", "DELIVERY_IN", "EXCHANGE_IN", "EXCHANGE_OUT"].includes(row.action))];
  if (needsCodeAlias.some(row => {
    const ids = dbsSecurityIdentifiers(row);
    return !ids.isin && !!ids.code && (codeIsins.get(ids.code)?.size || 0) > 1;
  })) {
    exceptions.push("A printed security code points to multiple ISINs; resolve the identity ambiguity before importing.");
  }
  if (unmatched.length) exceptions.push(`${unmatched.length} selected security movement(s) have no matched holding identity.`);
  return { available: true as const, reconciled: exceptions.length === 0, exceptions, instruments };
}

export function reconcileLrsCash(
  opening: Record<string, number> | null,
  closing: Record<string, number>,
  rows: DbsLrsTransaction[],
) {
  if (!opening) return { available: false as const, reconciled: false, exceptions: ["Prior trusted cash balances are unavailable."], accounts: [] };
  const keyFor = (account: string | null, currency: string) => `${account || "unassigned"}:${currency}`;
  const keys = new Set([...Object.keys(opening), ...Object.keys(closing), ...rows.map(row => keyFor(row.cashAccount, row.currency))]);
  const accounts = Array.from(keys).map(key => {
    const movement = rows.filter(row => keyFor(row.cashAccount, row.currency) === key)
       .reduce((sum, row) => sum + (row.settlementStatus === "SETTLED" ? row.signedCashAmount ?? 0 : 0), 0);
    const difference = (opening[key] ?? 0) + movement - (closing[key] ?? 0);
    return { key, opening: opening[key] ?? 0, movement, closing: closing[key] ?? 0, difference, reconciled: Math.abs(difference) <= 0.01 };
  });
  const exceptions = accounts.filter(row => !row.reconciled).map(row =>
    `${row.key}: opening ${row.opening}, selected movement ${row.movement}, closing ${row.closing}, difference ${row.difference}.`);
  return { available: true as const, reconciled: exceptions.length === 0, exceptions, accounts };
}

/** One economic cash flow per linked event and currency; currencies never net. */
export function economicLrsCashFlows(rows: DbsLrsTransaction[]) {
  const seen = new Set<string>();
  return rows.flatMap(row => {
    if (row.settlementStatus !== "SETTLED" || row.action === "SPLIT" || row.signedCashAmount == null || row.signedCashAmount === 0) return [];
    const key = `${row.linkedEventId}:${row.currency}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ date: row.valueDate || row.transactionDate, amount: row.signedCashAmount, currency: row.currency, linkedEventId: row.linkedEventId }];
  });
}