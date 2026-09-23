import * as XLSX from "xlsx";
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { debtFunds, entities, holdingCorrections, tradeTransactions } from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import type { TenantDbTx } from "./tenantContext";

const norm = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Some reports print a numeric folio suffix while CAS stores only the base.
// This is a review candidate only, never an automatic identity match.
export function folioReviewAlias(a: string, b: string) {
  const first = norm(a), second = norm(b);
  return (/^\d+\/\d+$/.test(first) && first.split("/")[0] === second) ||
    (/^\d+\/\d+$/.test(second) && second.split("/")[0] === first);
}
export type RedemptionRow = {
  index: number; owner: string; pan: string; folio: string; scheme: string;
  date: string; units: number; price: number; amount: number; fingerprint: string;
  evidence: Record<string, unknown>;
};

/** null means this is not a transaction workbook; malformed transactions never fall back to holdings. */
export function parseRedemptions(buffer: Buffer): RedemptionRow[] | null {
  const book = XLSX.read(buffer, { type: "buffer" });
  const output: RedemptionRow[] = [];
  let recognized = false;
  for (const name of book.SheetNames) {
    const grid = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, defval: "" });
    const headerIndex = grid.findIndex(row => row.some(v => norm(v) === "TRANSACTION_TYPE"));
    if (headerIndex < 0) continue;
    recognized = true;
    const headers = grid[headerIndex].map(norm);
    for (const required of ["INVESTOR_NAME", "PAN", "FOLIO_NUMBER", "SCHEME_NAME", "TRADE_DATE", "TRANSACTION_TYPE", "AMOUNT", "UNITS", "PRICE"]) {
      if (!headers.includes(required)) throw new Error(`Transaction statement is missing ${required}.`);
    }
    for (const [offset, cells] of grid.slice(headerIndex + 1).entries()) {
      if (cells.every(v => !String(v ?? "").trim())) continue;
      const evidence = Object.fromEntries(headers.map((h, i) => [h, cells[i]]));
      const rowNumber = headerIndex + offset + 2;
      const fail = (message: string): never => { throw new Error(`${name}, row ${rowNumber}: ${message}`); };
      if (norm(evidence.TRANSACTION_TYPE) !== "REDEMPTION") fail("Only redemption transactions are supported in this import. Nothing was saved.");
      if (evidence.TYPE && !["BOND", "DEBT", "DEBT FUND", "DEBT MUTUAL FUND"].includes(norm(evidence.TYPE))) {
        fail("This importer currently supports debt-fund redemptions only.");
      }
      let date: string | null = null;
      if (typeof evidence.TRADE_DATE === "number") {
        const d = XLSX.SSF.parse_date_code(evidence.TRADE_DATE);
        if (d) date = assetDateToIso(`${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`);
      } else date = assetDateToIso(String(evidence.TRADE_DATE));
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      if (!date || date > today) fail("Invalid or future trade date.");
      const number = (v: unknown) => Number(String(v ?? "").replace(/,/g, "").trim());
      const signedUnits = number(evidence.UNITS), signedAmount = number(evidence.AMOUNT);
      const units = Math.abs(signedUnits), amount = Math.abs(signedAmount), price = number(evidence.PRICE);
      if (![units, amount, price].every(n => Number.isFinite(n) && n > 0)) fail("Units, amount and NAV must be nonzero valid numbers.");
      if (Math.sign(signedUnits) !== Math.sign(signedAmount)) fail("Amount and units have inconsistent signs.");
      if (Math.abs(units * price - amount) > units * 0.00005 + 0.02) fail("Amount does not reconcile with units × NAV, allowing four-decimal NAV rounding.");
      const owner = String(evidence.INVESTOR_NAME).trim(), pan = norm(evidence.PAN);
      const folio = norm(evidence.FOLIO_NUMBER), scheme = String(evidence.SCHEME_NAME).trim();
      if (!owner || !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan) || !folio || !scheme) fail("Owner, valid PAN, folio and scheme are required.");
      const fingerprint = hash(["fund-redemption-v1", pan, folio, norm(scheme), date, units, amount]);
      output.push({ index: output.length, owner, pan, folio, scheme, date: date!, units, amount, price, fingerprint, evidence });
    }
  }
  if (!recognized) return null;
  if (!output.length || output.length > 200) throw new Error("Upload between 1 and 200 redemption rows.");
  if (new Set(output.map(r => r.fingerprint)).size !== output.length) throw new Error("The file contains identical redemption rows. Review duplicates before importing.");
  return output;
}

export async function redemptionPreview(tx: TenantDbTx, tenantId: string, rows: RedemptionRow[]) {
  const owners = await tx.select().from(entities).where(eq(entities.tenantId, tenantId));
  const funds = await tx.select().from(debtFunds).where(eq(debtFunds.tenantId, tenantId));
  const trades = await tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.action, "SELL")));
  return rows.map(row => {
    const duplicate = trades.some(t => t.rowFingerprint === row.fingerprint);
    const candidates = funds.flatMap(f => {
      const owner = owners.find(o => o.id === f.entityId);
      const folioAlias = !!f.sourceFolio && folioReviewAlias(f.sourceFolio, row.folio) && norm(owner?.panNumber) === row.pan;
      // Known identity conflicts are never user-overridable in this import.
      if (!owner || (owner.panNumber && norm(owner.panNumber) !== row.pan) ||
          (f.sourceFolio && norm(f.sourceFolio) !== row.folio && !folioAlias)) return [];
      return [{ id: f.id, name: f.fundName, owner: owner.name, folio: f.sourceFolio,
        units: f.units, asOfDate: f.sourceAsOfDate, version: f.updatedAt.toISOString(), folioAlias,
        exact: norm(owner.panNumber) === row.pan && norm(f.sourceFolio) === row.folio && norm(f.fundName) === norm(row.scheme) }];
    });
    const exact = candidates.filter(c => c.exact);
    return { ...row, evidence: undefined, duplicate, candidates, suggestedId: exact.length === 1 ? exact[0].id : "" };
  });
}

export async function confirmRedemptions(
  tx: TenantDbTx, tenantId: string, actorUserId: string, rows: RedemptionRow[],
  choices: Array<{ fingerprint: string; fundId: string; verified: boolean; version: string }>, fileHash: string,
) {
  if (choices.length !== rows.length || choices.some((c, i) => c.fingerprint !== rows[i].fingerprint)) {
    throw new Error("The reviewed rows changed. Review the statement again.");
  }
  // Cross-file duplicate imports are serialized, and position locks also coordinate manual redemptions.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`fund-redemption:${tenantId}`}))`);
  const versions = new Map<string, string>();
  for (const id of [...new Set(choices.map(c => c.fundId).filter(Boolean))].sort()) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`holding-correction:${tenantId}:debt_fund:${id}`}))`);
    const [locked] = await tx.select({ id: debtFunds.id, updatedAt: debtFunds.updatedAt }).from(debtFunds)
      .where(and(eq(debtFunds.tenantId, tenantId), eq(debtFunds.id, id))).for("update");
    if (locked) versions.set(id, locked.updatedAt.toISOString());
  }
  let saved = 0, duplicates = 0;
  for (const [i, row] of rows.entries()) {
    const review = (await redemptionPreview(tx, tenantId, [row]))[0];
    if (review.duplicate) { duplicates++; continue; }
    const choice = choices[i];
    if (choice.version !== versions.get(choice.fundId)) throw new Error("A holding changed after review. Close this review and upload the file again.");
    if (choice.verified !== true || !review.candidates.some(c => c.id === choice.fundId)) {
      throw new Error(`Review and verify the owner, folio and scheme for ${row.scheme}.`);
    }
    const [fund] = await tx.select().from(debtFunds).where(and(eq(debtFunds.tenantId, tenantId), eq(debtFunds.id, choice.fundId)));
    if (!fund || !fund.units || fund.units <= 0) throw new Error(`${row.scheme}: the selected holding has no positive units. Correct the holding first.`);
    const asOf = assetDateToIso(fund.sourceAsOfDate);
    if (fund.sourceAsOfDate && !asOf) throw new Error(`${row.scheme}: the holding's statement date is invalid.`);
    if (asOf && asOf >= row.date) throw new Error(`${row.scheme}: the holding statement is on or after this redemption. Reconcile history first to avoid reducing units twice.`);
    // REAL columns have float32 precision; allow only storage-scale rounding, not material oversells.
    const unitTolerance = Math.max(0.00001, fund.units * 0.0000001);
    if (row.units > fund.units + unitTolerance) throw new Error(`${row.scheme}: redemption exceeds the units currently held.`);
    const existing = await tx.select().from(tradeTransactions).where(and(
      eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.entityId, fund.entityId!),
      eq(tradeTransactions.tradeDate, row.date), eq(tradeTransactions.action, "SELL"),
    ));
    if (existing.some(t => norm(t.name) === norm(fund.fundName) && Math.abs(t.quantity - row.units) < Math.max(.001, row.units * 1e-7) &&
      Math.abs((t.amount ?? 0) - row.amount) < Math.max(.02, row.amount * 1e-7))) {
      throw new Error(`${row.scheme}: a matching sale already exists in the ledger. Review it before importing.`);
    }
    const fraction = Math.abs(row.units - fund.units) <= unitTolerance ? 1 : Math.min(1, row.units / fund.units);
    const cost = fund.investedAmount * fraction;
    const owner = review.candidates.find(c => c.id === fund.id)!;
    const correctionHistory = await tx.select({ version: holdingCorrections.version }).from(holdingCorrections).where(and(
      eq(holdingCorrections.tenantId, tenantId), eq(holdingCorrections.holdingFamily, "debt_fund"),
      eq(holdingCorrections.holdingId, fund.id),
    ));
    const correctionVersion = correctionHistory.reduce((latest, correction) => Math.max(latest, correction.version), 0) + 1;
    await tx.insert(holdingCorrections).values({
      tenantId, actorUserId, holdingFamily: "debt_fund", holdingId: fund.id,
      correctionMode: "REDEMPTION_ARCHIVE", version: correctionVersion,
      beforeValues: fund, afterValues: {},
      reason: "Pre-redemption debt position retained before applying a reviewed transaction statement.",
    });
    await tx.update(debtFunds).set({
      units: fund.units * (1 - fraction), investedAmount: fund.investedAmount - cost,
      currentValue: fund.currentValue * (1 - fraction), updatedAt: new Date(),
    }).where(and(eq(debtFunds.tenantId, tenantId), eq(debtFunds.id, fund.id)));
    await tx.insert(tradeTransactions).values({
      tenantId, entityId: fund.entityId, entityName: owner.owner, originalEntityName: row.owner,
      portfolioName: "Debt Funds", portfolioType: "DEBT_FUND", action: "SELL", assetType: "debt_fund",
      name: fund.fundName, isin: fund.sourceIsin, accountId: fund.sourceFolio || row.folio, tradeDate: row.date,
      quantity: row.units, price: row.price, amount: row.amount, signedCashAmount: row.amount,
      avgCostAtSale: fund.investedAmount / fund.units, realizedGain: row.amount - cost,
      currency: "INR", appliedHoldingId: fund.id, rowFingerprint: row.fingerprint,
      sourceFileHash: fileHash, parserVersion: "fund-redemption-v1", evidenceJson: row.evidence,
      notes: "Reviewed redemption statement. Printed proceeds retained; NAV rounding may differ. Not a bank credit.",
    });
    saved++;
  }
  return { saved, duplicates };
}