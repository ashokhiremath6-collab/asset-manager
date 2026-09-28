import * as XLSX from "xlsx";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { portfolios, tradeTransactions, entities, holdingCorrections } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { mfStoredUnitRoundingTolerance } from "@shared/mf-history-review";
import { overlayHoldingRows } from "./holding-corrections";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { storage } from "./storage";
import type { TenantDbTx } from "./tenantContext";
import { loadFundLinkPositions, projectFundHistoryLinks, reviewFundLinks } from "./fund-history-links";

const norm = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const headers = ["SCHEME NAME", "TRANSACTION DESCRIPTION", "DATE", "NAV", "UNITS", "AMOUNT"];

export type FundOpeningInput = {
  mode: "new" | "saved";
  recordId?: string;
  date?: string;
  units?: number;
  reference?: string;
  ownerId?: string | null;
};

export function validateFundOpening(input: FundOpeningInput | undefined, firstDate: string, ownerId: string | null) {
  if (!input) return null;
  if (input.ownerId !== ownerId) throw new Error("Select and verify the holding owner again.");
  if (input.mode === "saved") {
    if (!input.recordId || input.date || input.units != null || input.reference)
      throw new Error("Select one saved opening record.");
    return { mode: "saved" as const, recordId: input.recordId };
  }
  if (input.mode !== "new" || typeof input.date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || assetDateToIso(input.date) !== input.date ||
      input.date >= firstDate)
    throw new Error("Opening evidence must be dated before the first transaction.");
  if (typeof input.units !== "number" || !Number.isFinite(input.units) ||
      input.units <= 0 || input.units > 1e12)
    throw new Error("Enter the positive units printed on the opening evidence.");
  if (typeof input.reference !== "string" || input.reference.trim().length < 8 ||
      input.reference.trim().length > 300)
    throw new Error("Enter the statement issuer and a document or folio reference for the opening units.");
  return { mode: "new" as const, date: input.date, units: input.units,
    reference: input.reference.trim() };
}

function flatTextGrid(buffer: Buffer): unknown[][] {
  const lines = new TextDecoder("utf-8", { fatal: true }).decode(buffer)
    .split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const header = lines.findIndex(line => headers.every(label =>
    line.toUpperCase().replace(/\s+/g, " ").includes(label)));
  if (header < 0) throw new Error("No supported six-column mutual-fund transactions were found.");
  const grid: unknown[][] = [[...headers, "SOURCE LINE"]];
  for (let i = header + 1; i < lines.length; i += 3) {
    if (i + 2 >= lines.length) throw new Error(`Text line ${i + 1}: incomplete transaction record`);
    const scheme = lines[i].replace(/\t/g, " ").trim();
    const description = lines[i + 1].replace(/\t/g, " ").trim();
    const values = lines[i + 2].match(/^(\d{2}-[A-Z]{3}-\d{4})\s+(-?[\d,]+\.\d+)\s+(-?[\d,]+(?:\.\d+)?)\s+(-?[\d,]+(?:\.\d+)?)$/i);
    if (!values || !scheme || !description || /\t/.test(scheme) || /\t/.test(description))
      throw new Error(`Text line ${i + 1}: expected a scheme, description and dated NAV/units/amount line`);
    grid.push([scheme, description, ...values.slice(1), i + 4]);
  }
  return grid;
}

export type FundHistoryRow = {
  sheet: string; row: number; scheme: string; description: string; date: string;
  action: "SWITCH_IN" | "BUY" | "SELL"; units: number; nav: number; amount: number;
  fingerprint: string;
};

/** Only the six-column transaction layout, never a holdings summary. */
export function parseFundHistory(buffer: Buffer, fileName = "history.xlsx") {
  const textFile = /\.txt$/i.test(fileName);
  const book = textFile ? null : XLSX.read(buffer, { type: "buffer", cellDates: false });
  const fileHash = createHash("sha256").update(buffer).digest("hex");
  const rows: FundHistoryRow[] = [];
  const failedInstallments: FundHistoryRow[] = [];
  let nonFinancial = 0;
  let recognized = false;
  for (const sheet of textFile ? ["Text statement"] : book!.SheetNames) {
    const grid = textFile ? flatTextGrid(buffer)
      : XLSX.utils.sheet_to_json<unknown[]>(book!.Sheets[sheet], { header: 1, defval: "" });
    const header = grid.findIndex(cells => headers.every(h => cells.map(norm).includes(h)));
    if (header < 0) continue;
    recognized = true;
    const columns = grid[header].map(norm);
    for (let i = header + 1; i < grid.length; i++) {
      const cells = grid[i];
      if (cells.every(cell => !String(cell ?? "").trim())) continue;
      const field = (key: string) => cells[columns.indexOf(key)];
      const scheme = String(field("SCHEME NAME") ?? "").trim();
      const description = String(field("TRANSACTION DESCRIPTION") ?? "").trim();
      const sourceRow = Number(field("SOURCE LINE")) || i + 1;
      const fail = (message: string): never => { throw new Error(`${sheet}, row ${sourceRow}: ${message}`); };
      if (!scheme || !description) fail("scheme or transaction description is missing");
      const units = Number(String(field("UNITS") ?? "").replace(/,/g, ""));
      const nav = Number(String(field("NAV") ?? "").replace(/,/g, ""));
      const amount = Number(String(field("AMOUNT") ?? "").replace(/,/g, ""));
      if (![units, nav, amount].every(Number.isFinite)) fail("invalid units, NAV or amount");
      if (units === 0 && amount === 0 && nav === 0 && /^SWP\s*REGISTERED\b/i.test(description)) {
        nonFinancial++;
        continue;
      }
      const date = assetDateToIso(String(field("DATE") ?? "")) || fail("invalid transaction date");
      if (date > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }))
        fail("transaction date is in the future");
      const action: FundHistoryRow["action"] =
        /^SWITCH[-\s]?IN\b/i.test(description) ? "SWITCH_IN" :
        /^(?:PURCHASE|SUBSCRIPTION|SIP|SYSTEMATIC PURCHASE)\b/i.test(description) ? "BUY" :
        /^\*?REDEMPTION\b|^(?:SWP|SYS\. WITHDRAWAL)\b/i.test(description) ? "SELL" :
        fail(`unsupported transaction type "${description}"`);
      const failedSip = action === "BUY" && /INSUFFICIENT BALANCE/i.test(description) &&
        units < 0 && amount < 0;
      if (nav <= 0 || units === 0 || amount === 0 ||
          Math.sign(units) !== Math.sign(amount) ||
          (action === "SELL" ? units >= 0 : units <= 0 && !failedSip)) fail("invalid direction, units, NAV or amount");
      if (![units, nav, amount].every(n => Number.isFinite(Math.fround(n))))
        fail("units, NAV or amount exceed supported storage precision");
      // NAV and units are printed to three decimals; redemptions additionally
      // print net proceeds after STT (0.001% of gross for equity funds).
      if (Math.abs(Math.abs(units * nav) - Math.abs(amount)) >
        0.02 + Math.abs(units) * 0.0005 + nav * 0.0005 +
        (action === "SELL" ? Math.abs(amount) * 0.00001 : 0))
        fail("units × NAV does not reconcile with the printed amount");
      const parsedRow = { sheet, row: sourceRow, scheme, description, date, action,
        units: Math.abs(units), nav, amount: Math.abs(amount),
        fingerprint: sha(`${fileHash}:${sheet}:${sourceRow}`) };
      if (failedSip) failedInstallments.push(parsedRow);
      else rows.push(parsedRow);
      if (rows.length + failedInstallments.length > 250) throw new Error("This file exceeds the 250-transaction review limit.");
    }
  }
  for (const failed of failedInstallments) {
    const matches = rows.filter(row => row.scheme === failed.scheme && row.date === failed.date &&
      row.action === "BUY" && row.units === failed.units && row.nav === failed.nav &&
      row.amount === failed.amount && !/INSUFFICIENT BALANCE/i.test(row.description));
    if (matches.length !== 1) throw new Error(
      `Unpaired or ambiguous insufficient-balance reversal on ${failed.date}; no history can be imported.`);
    rows.splice(rows.indexOf(matches[0]), 1);
    nonFinancial += 2;
  }
  if (!recognized || !rows.length) throw new Error("No supported six-column mutual-fund transactions were found.");
  if (new Set(rows.map(row => norm(row.scheme))).size !== 1)
    throw new Error("This import supports one scheme at a time. Split the statement by scheme first.");
  const firstInstallment = rows.map(row => Number(row.description.match(/\bInstalment\s+(\d+)\s*\//i)?.[1]))
    .filter(Number.isFinite).sort((a, b) => a - b)[0];
  const coverageNote = firstInstallment > 1
    ? `This file begins at installment ${firstInstallment}; earlier installments are not present. A separately reviewed dated opening balance is needed if the file alone does not reconcile.`
    : null;
  return { fileHash, rows, nonFinancial, scheme: rows[0].scheme, coverageNote };
}

function sameSide(a: string, b: FundHistoryRow["action"]) {
  return b === "SELL" ? a === "SELL" || a === "REDEMPTION"
    : a === "BUY" || a === "SWITCH_IN";
}

export function reconcileFundHistory(rows: FundHistoryRow[], transactions: (typeof tradeTransactions.$inferSelect)[]) {
  const used = new Set<string>();
  return rows.map(row => {
    const sameDay = transactions.filter(t => !used.has(t.id) && t.tradeDate === row.date && sameSide(t.action, row.action));
    const sameUnits = sameDay.filter(t => Math.abs(t.quantity - row.units) <=
      Math.max(0.001, mfStoredUnitRoundingTolerance(row.units)));
    const matches = sameUnits.filter(t => t.rowFingerprint === row.fingerprint ||
      (t.amount != null && Math.abs(t.amount - row.amount) <=
        2 + row.units * 0.0005 + row.nav * 0.0005 &&
        (t.price == null || Math.abs(t.price - row.nav) <= 0.01)));
    if (matches.length > 1) return { ...row, status: "CONFLICT" as const,
      reason: "Multiple saved entries could match this statement line." };
    if (matches.length === 1) {
      used.add(matches[0].id);
      return { ...row, status: "MATCHED" as const, matchedId: matches[0].id };
    }
    if (sameUnits.length) return { ...row, status: "CONFLICT" as const,
      reason: "A saved entry has the same date, side and units but different NAV or amount." };
    return { ...row, status: "NEW" as const };
  });
}

/** A complete file can be attached without a balance write, or bridged from
 * an authoritative dated holding by applying only still-missing later sells. */
export function planFundHistoryBalance(
  rows: ReturnType<typeof reconcileFundHistory>,
  relevant: (typeof tradeTransactions.$inferSelect)[],
  candidate: { units: number | null; snapshotDate: string | null; sourceName: string | null },
  opening?: { date: string; units: number } | null,
) {
  const matchedIds = new Set(rows.flatMap(r => r.status === "MATCHED" ? [r.matchedId] : []));
  const firstFileDate = rows.reduce((first, row) => row.date < first ? row.date : first, rows[0].date);
  // A later spreadsheet is not a complete lifetime ledger. Earlier saved
  // transactions for this exact selected position remain part of its balance;
  // do not demand that they appear again in the spreadsheet.
  const earlier = opening ? [] : relevant.filter(t =>
    t.tradeDate < firstFileDate && !matchedIds.has(t.id) &&
    ["BUY", "SELL", "SWITCH_IN", "SWITCH_OUT"].includes(t.action));
  const earlierUnits = earlier.reduce((sum, t) =>
    sum + (t.action === "SELL" || t.action === "SWITCH_OUT" ? -t.quantity : t.quantity), 0);
  const extraTransactions = relevant.filter(t =>
    ["BUY", "SELL", "SWITCH_IN", "SWITCH_OUT"].includes(t.action) && !matchedIds.has(t.id) &&
    (opening || t.tradeDate >= firstFileDate)).length;
  const expectedUnits = (opening?.units || earlierUnits) +
    rows.reduce((n, r) => n + (r.action === "SELL" ? -r.units : r.units), 0);
  const tolerance = Math.max(0.02, mfStoredUnitRoundingTolerance(Math.max(candidate.units || 0, expectedUnits)));
  const atFullBalance = candidate.units != null && Math.abs(candidate.units - expectedUnits) <= tolerance;
  const cutoff = candidate.snapshotDate;
  const matchedAfter = rows.reduce((sum, row) => {
    if (row.status !== "MATCHED" || !cutoff || row.date <= cutoff) return sum;
    const match = relevant.find(t => t.id === row.matchedId);
    return sum + (match?.entryMode === "APPLIED" ? (row.action === "SELL" ? -row.units : row.units) : 0);
  }, 0);
  const unappliedMatchedAfter = rows.some(row =>
    row.status === "MATCHED" && !!cutoff && row.date > cutoff &&
    relevant.find(t => t.id === row.matchedId)?.entryMode !== "APPLIED");
  const statementBalance = cutoff ? rows.filter(r => r.date <= cutoff)
    .reduce((sum, row) => sum + (row.action === "SELL" ? -row.units : row.units), opening?.units || earlierUnits) : null;
  const atStatementBalance = cutoff != null && candidate.units != null &&
    Math.abs(candidate.units - (statementBalance! + matchedAfter)) <= tolerance;
  const applyRows = !opening && !atFullBalance && atStatementBalance
    ? rows.filter(r => r.status === "NEW" && r.date > cutoff) : [];
  const canApply = applyRows.every(r => r.action === "SELL") &&
    !!candidate.sourceName && !/^manual entry$/i.test(candidate.sourceName.trim()) &&
    applyRows.reduce((sum, r) => sum + r.units, 0) <= (candidate.units || 0) + tolerance;
  const balanced = extraTransactions === 0 && (atFullBalance || (!opening && atStatementBalance && !unappliedMatchedAfter && canApply &&
    rows.every(r => r.status !== "NEW" || r.date <= cutoff! || r.action === "SELL")));
  return { expectedUnits, gapUnits: candidate.units == null ? null : candidate.units - expectedUnits,
    earlierTransactions: earlier.length, extraTransactions, balanced, applyRows,
    projectedUnits: candidate.units == null ? null : candidate.units -
      applyRows.reduce((sum, row) => sum + row.units, 0) };
}

export async function fundHistoryReview(tx: TenantDbTx, tenantId: string, source: ReturnType<typeof parseFundHistory>,
  selectedHoldingId?: string, openingInput?: FundOpeningInput) {
  const allPortfolios = await tx.select().from(portfolios).where(eq(portfolios.tenantId, tenantId));
  const funds = allPortfolios.filter(p => p.type === "MUTUAL_FUND" || p.type === "EQUITY_MF");
  const owners = await tx.select().from(entities).where(eq(entities.tenantId, tenantId));
  const candidates = [];
  for (const portfolio of funds) {
    const allSnapshots = await storage.getSnapshotsByPortfolio(portfolio.id, tx);
    const current = allSnapshots.filter(s => s.evidenceKind !== "HISTORY_ONLY")
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (!current) continue;
    const holdings = await overlayHoldingRows(tx, tenantId, "equity_holding",
      await storage.getHoldingsBySnapshot(current.id, tx));
    for (const holding of holdings) {
      const ownerId = holding.entityId || portfolio.entityId || null;
      candidates.push({
        holdingId: holding.id, portfolioId: portfolio.id, snapshotId: current.id,
        name: holding.companyName, portfolioName: portfolio.name, portfolioType: portfolio.type, entityId: ownerId,
        owner: owners.find(e => e.id === ownerId)?.name || "Unassigned",
        units: holding.quantity, isin: holding.isin || null, folio: holding.accountId || null,
        currency: holding.currency || portfolio.currency || "INR",
        snapshotDate: assetDateToIso(current.asOfDate), sourceName: current.sourceName,
        purchaseValue: holding.purchaseValue, currentValue: holding.currentValue,
        avgCost: holding.avgCost, correctionVersion: holding.correction?.version || 0,
      });
    }
  }
  if (!selectedHoldingId) return { candidates, rows: source.rows, nonFinancial: source.nonFinancial,
    scheme: source.scheme, coverageNote: source.coverageNote };
  const candidate = candidates.find(c => c.holdingId === selectedHoldingId);
  if (!candidate) throw new Error("The selected current fund holding is no longer available.");
  if (candidate.currency !== "INR") throw new Error("This statement uses INR; select an INR fund holding.");
  const sourcePrefix = norm(source.scheme).replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).slice(0, 3).join(" ");
  const holdingPrefix = norm(candidate.name).replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).slice(0, 3).join(" ");
  if (sourcePrefix !== holdingPrefix)
    throw new Error("The selected holding is not the same fund scheme as the statement.");
  const positions = await loadFundLinkPositions(tx, tenantId);
  const raw = selectCurrentLedgerVersions(await storage.getTradeTransactions(tenantId, tx));
  const linkCandidates = await reviewFundLinks(tx, tenantId, selectedHoldingId, positions, raw);
  const { trades: all } = await projectFundHistoryLinks(tx, tenantId, positions, raw);
  const samePositionIdentifiers = (t: (typeof all)[number]) =>
    !!candidate.isin && !!candidate.folio && !!t.isin && !!t.accountId &&
    norm(t.isin) === norm(candidate.isin) && norm(t.accountId) === norm(candidate.folio);
  const relevant = all.filter(t => t.portfolioId === candidate.portfolioId && (t.entityId || null) === candidate.entityId
    && norm(t.currency || "INR") === "INR" &&
    (t.appliedHoldingId === candidate.holdingId || samePositionIdentifiers(t)));
  // A new snapshot changes the holding ID. Never silently create a second
  // opening for an earlier row that might be the same folio but lacks identifiers.
  const ambiguousOpenings = all.filter(t => t.action === "OPENING_UNITS" &&
    t.entryMode === "HISTORY_ONLY" && t.evidenceJson?.kind === "FUND_OPENING_UNITS" &&
    t.portfolioId === candidate.portfolioId && (t.entityId || null) === candidate.entityId &&
    norm(t.currency || "INR") === "INR" && t.appliedHoldingId !== candidate.holdingId &&
    norm(t.name) === norm(candidate.name) &&
    (!candidate.isin || !candidate.folio || !t.isin || !t.accountId));
  if (ambiguousOpenings.length)
    throw new Error("A prior opening may belong to this fund. Verify the ISIN and folio on both holdings before importing another opening.");
  const savedOpenings = relevant.filter(t => t.action === "OPENING_UNITS" && t.entryMode === "HISTORY_ONLY"
    && t.evidenceJson?.kind === "FUND_OPENING_UNITS");
  const openingRecords = savedOpenings.map(t => ({
    id: t.id, date: t.tradeDate, units: t.quantity, reference: String(t.evidenceJson.reference || ""),
  }));
  const firstDate = source.rows.reduce((min, row) => row.date < min ? row.date : min, source.rows[0].date);
  const requested = validateFundOpening(openingInput, firstDate, candidate.entityId);
  const existing = requested?.mode === "saved" ? savedOpenings.find(t => t.id === requested.recordId) :
    requested?.mode === "new" ? savedOpenings.find(t => t.tradeDate === requested.date &&
      t.quantity === requested.units && t.evidenceJson.reference === requested.reference) : undefined;
  if (requested?.mode === "saved" && !existing) throw new Error("The selected opening record is no longer available.");
  if (savedOpenings.length > 1 || (savedOpenings.length && requested && !existing))
    throw new Error("An opening record already exists for this holding. Select that record or resolve it before importing.");
  const opening = existing ? { id: existing.id, date: existing.tradeDate, units: existing.quantity,
    reference: String(existing.evidenceJson.reference) } :
    requested?.mode === "new" ? { date: requested.date, units: requested.units, reference: requested.reference } : null;
  if (opening && opening.date >= firstDate) throw new Error("Opening evidence must predate every imported transaction.");
  const transactions = relevant.filter(t => t.action !== "OPENING_UNITS");
  const rows = reconcileFundHistory(source.rows, transactions);
  const { expectedUnits, gapUnits, earlierTransactions, extraTransactions, balanced, applyRows, projectedUnits } =
    planFundHistoryBalance(rows, transactions, candidate, opening);
  // Bind confirmation to file, target, present balance and effective ledger.
  const receipt = sha(JSON.stringify([source.fileHash, candidate, opening, relevant.map(t => [
    t.id, t.action, t.tradeDate, t.quantity, t.price, t.amount, t.rowFingerprint,
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]));
  return { candidates, rows, scheme: source.scheme, nonFinancial: source.nonFinancial,
    coverageNote: source.coverageNote,
    candidate, linkCandidates, expectedUnits, gapUnits, balanced: balanced && (!savedOpenings.length || !!opening),
    earlierTransactions, extraTransactions, receipt, opening, openingRecords,
    applyCount: applyRows.length, projectedUnits };
}

export async function confirmFundHistory(tx: TenantDbTx, tenantId: string, source: ReturnType<typeof parseFundHistory>,
  actorUserId: string, holdingId: string, receipt: string, verified: boolean, openingInput?: FundOpeningInput) {
  if (!verified) throw new Error("Confirm the fund, owner and statement balance before importing.");
  const initial = await fundHistoryReview(tx, tenantId, source, holdingId, openingInput);
  await acquirePortfolioWriteLock(tx, tenantId, initial.candidate!.portfolioId);
  const review = await fundHistoryReview(tx, tenantId, source, holdingId, openingInput);
  if (review.receipt !== receipt) throw new Error("The fund or ledger changed. Review the file again before importing.");
  if (!review.balanced) throw new Error("Statement units do not match the current holding. No history was imported.");
  if (review.rows.some(r => r.status === "CONFLICT")) throw new Error("Resolve conflicting saved transactions before importing.");
  const { candidate } = review;
  if (review.opening && !review.opening.id) {
    await tx.insert(tradeTransactions).values({
      tenantId, portfolioId: candidate!.portfolioId, portfolioName: candidate!.portfolioName,
      portfolioType: candidate!.portfolioType, entityId: candidate!.entityId,
      entityName: candidate!.owner === "Unassigned" ? null : candidate!.owner,
      action: "OPENING_UNITS", assetType: "mutual_fund", name: candidate!.name,
      isin: candidate!.isin, accountId: candidate!.folio, currency: "INR",
      tradeDate: review.opening.date, quantity: review.opening.units, entryMode: "HISTORY_ONLY",
      appliedSnapshotId: candidate!.snapshotId, appliedHoldingId: candidate!.holdingId,
      evidenceJson: { kind: "FUND_OPENING_UNITS", reference: review.opening.reference,
        reviewedOwnerId: candidate!.entityId, sourceFileHash: source.fileHash },
      notes: "Dated opening-unit evidence; not a purchase or cash flow.",
    });
  }
  const applying = review.applyCount > 0;
  const appliedRows = applying ? review.rows.filter(r => r.status === "NEW" && r.date > candidate!.snapshotDate!) : [];
  if (applying) {
    let units = candidate!.units!;
    let cost = candidate!.purchaseValue;
    let value = candidate!.currentValue;
    for (const row of appliedRows) {
      if (row.action !== "SELL" || units < row.units)
        throw new Error("A post-statement transaction cannot be safely applied to the holding.");
      const ratio = (units - row.units) / units;
      units -= row.units;
      cost = cost == null ? null : cost * ratio;
      value = value == null ? null : value * ratio;
    }
    const after = {
      quantity: units, purchaseValue: cost, currentValue: value,
      gainValue: cost == null || value == null ? null : value - cost,
      gainPct: cost && value != null ? (value - cost) / cost * 100 : null,
      irr: null,
    };
    await tx.insert(holdingCorrections).values({
      tenantId, actorUserId, holdingFamily: "equity_holding", holdingId: candidate!.holdingId,
      correctionMode: "OVERLAY", version: candidate!.correctionVersion + 1,
      beforeValues: { quantity: candidate!.units, purchaseValue: candidate!.purchaseValue,
        currentValue: candidate!.currentValue },
      afterValues: after,
      reason: "Applied reviewed post-statement redemptions from a mutual-fund transaction history file.",
    });
  }
  let saved = 0;
  for (const row of review.rows) {
    if (row.status !== "NEW") continue;
    const apply = appliedRows.includes(row);
    await tx.insert(tradeTransactions).values({
      tenantId, portfolioId: candidate!.portfolioId,
      portfolioName: candidate!.portfolioName,
      portfolioType: candidate!.portfolioType, entityId: candidate!.entityId,
      entityName: candidate!.owner === "Unassigned" ? null : candidate!.owner,
      action: row.action, assetType: "mutual_fund", name: candidate!.name,
      isin: candidate!.isin, accountId: candidate!.folio,
      tradeDate: row.date, quantity: row.units, price: row.nav, amount: row.amount,
      currency: "INR", entryMode: apply ? "APPLIED" : "HISTORY_ONLY",
      signedCashAmount: row.action === "SELL" ? row.amount : null,
      avgCostAtSale: apply && candidate!.purchaseValue != null && candidate!.units
        ? candidate!.purchaseValue / candidate!.units : null,
      realizedGain: apply && candidate!.purchaseValue != null && candidate!.units
        ? row.amount - row.units * candidate!.purchaseValue / candidate!.units : null,
      switchLinkState: row.action === "SWITCH_IN" ? "UNLINKED" : "NOT_APPLICABLE",
      appliedSnapshotId: candidate!.snapshotId, appliedHoldingId: candidate!.holdingId,
      rowFingerprint: row.fingerprint, sourceFileHash: source.fileHash,
      parserVersion: "fund-history-six-column-v1",
      evidenceJson: { sheet: row.sheet, row: row.row, scheme: row.scheme,
        description: row.description, printedNav: row.nav, printedUnits: row.units, printedAmount: row.amount },
      notes: row.description,
    });
    saved++;
  }
  return { saved, matched: review.rows.length - saved, applied: appliedRows.length,
    nonFinancial: source.nonFinancial };
}