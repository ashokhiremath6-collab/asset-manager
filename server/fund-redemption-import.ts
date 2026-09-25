import * as XLSX from "xlsx";
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  debtFunds, entities, equityHoldings, equityLineHoldings, holdingCorrections, portfolios,
  snapshots, tradeTransactions,
} from "@shared/schema";
import { assetDateToIso } from "@shared/asset-date";
import { overlayHoldingRows } from "./holding-corrections";
import { selectCanonicalSnapshot } from "./current-value-aggregation";
import { acquirePortfolioWriteLock } from "./portfolio-write-lock";
import { stfTradeIdentityLockKey } from "./stf-trade";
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
  isin?: string;
  evidence: Record<string, unknown>;
};
type RedemptionCandidate = {
  id: string; name: string; owner: string; folio: string | null; units: number | null;
  asOfDate: string | null; version: string; folioAlias: boolean; exact: boolean;
} & ({ kind: "DEBT_FUND" } | { kind: "STF"; entityId: string } | { kind: "EQUITY_MF"; portfolioId: string; snapshotId: string; entityId: string });

const schemeKey = (value: string) => norm(value).replace(/\bINF[A-Z0-9]{9}\b/g, "")
  .replace(/\b(DIRECT|PLAN|GROWTH|OPTION|ISIN)\b|\(G\)/g, "").replace(/[^A-Z0-9]/g, "");

async function shortTermCandidates(tx: TenantDbTx, tenantId: string, rows: RedemptionRow[], owners: (typeof entities.$inferSelect)[]) {
  const holdings = await overlayHoldingRows(tx, tenantId, "equity_line", await tx.select().from(equityLineHoldings)
    .where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, "STF"))));
  return new Map(rows.map((row, index) => [index, holdings.flatMap(holding => {
    const raw = (holding.rawRowJson || {}) as Record<string, unknown>;
    const owner = owners.find(o => o.id === raw.entityId) || owners.find(o => norm(o.name) === norm(holding.entityName));
    const folio = String(raw.accountId || raw.folioNo || "").trim();
    const alias = !!folio && folioReviewAlias(folio, row.folio);
    // Missing register identifiers require an explicit choice, never auto-link.
    if (!owner || norm(owner.panNumber) !== row.pan || !schemeKey(holding.name) ||
      schemeKey(holding.name) !== schemeKey(row.scheme) ||
      (holding.isin && (!row.isin || norm(holding.isin) !== row.isin)) ||
      (folio && norm(folio) !== row.folio && !alias) ||
      holding.quantity == null || holding.quantity < 0) return [];
    // A correction's JSON overlay can contain a string-valued updatedAt.
    // Version against the actual source row timestamp instead of calling
    // Date methods on an overlaid JSON value.
    const sourceUpdatedAt = holding.correction?.sourceValues?.updatedAt ?? holding.updatedAt;
    const updatedAt = sourceUpdatedAt instanceof Date ? sourceUpdatedAt : new Date(String(sourceUpdatedAt));
    if (Number.isNaN(updatedAt.getTime())) throw new Error("Short Term Fund holding has an invalid update date. Correct the holding before importing.");
    return [{
      id: holding.id, kind: "STF" as const, entityId: owner.id,
      name: holding.name, owner: owner.name, folio: folio || null, units: holding.quantity,
      asOfDate: String(raw.asOfDate || "") || null,
      version: `${updatedAt.toISOString()}:${holding.quantity}:${holding.correction?.version || 0}`,
      folioAlias: alias, exact: !!holding.isin && !!folio && norm(folio) === row.folio,
    }];
  })]));
}

/** null means this is not a transaction workbook; malformed transactions never fall back to holdings. */
export function parseRedemptions(buffer: Buffer): RedemptionRow[] | null {
  const book = XLSX.read(buffer, { type: "buffer" });
  const output: RedemptionRow[] = [];
  let recognized = false;
  for (const name of book.SheetNames) {
    const grid = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, defval: "" });
    const headerIndex = grid.findIndex(row => row.some(v => norm(v) === "TRANSACTION_TYPE"));
    const outflowIndex = grid.findIndex(row => {
      const headers = row.map(norm);
      return headers.includes("FOLIO NUMBER") && headers.includes("SCHEME NAME") &&
        headers.lastIndexOf("TRXN.TYPE") > headers.indexOf("SCHEME NAME") &&
        headers.includes("AMOUNT") && headers.includes("PRICE");
    });
    if (headerIndex < 0 && outflowIndex < 0) continue;
    recognized = true;
    const splitLayout = headerIndex < 0;
    const index = splitLayout ? outflowIndex : headerIndex;
    const headers = grid[index].map(norm);
    if (splitLayout) {
      for (const required of ["FOLIO NUMBER", "SCHEME NAME", "TRXN.TYPE", "DATE", "UNITS", "AMOUNT", "PRICE"]) {
        if (!headers.includes(required)) throw new Error(`Redemption statement is missing ${required}.`);
      }
    } else {
      for (const required of ["INVESTOR_NAME", "PAN", "FOLIO_NUMBER", "SCHEME_NAME", "TRADE_DATE", "TRANSACTION_TYPE", "AMOUNT", "UNITS", "PRICE"]) {
        if (!headers.includes(required)) throw new Error(`Transaction statement is missing ${required}.`);
      }
    }
    const owner = splitLayout ? grid.slice(0, index).flat().map(String)
      .find(value => /^Name\s*:/i.test(value))?.replace(/^Name\s*:\s*/i, "").trim() : "";
    const pan = splitLayout ? norm(grid.slice(0, index).flat().map(String)
      .find(value => /^Pan\s*:/i.test(value))?.replace(/^Pan\s*:\s*/i, "")) : "";
    if (splitLayout && (!owner || !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan))) {
      throw new Error(`${name}: the printed owner and PAN are missing or invalid. Nothing was saved.`);
    }
    const field = (cells: unknown[], key: string, last = false) => cells[last ? headers.lastIndexOf(key) : headers.indexOf(key)];
    for (const [offset, cells] of grid.slice(index + 1).entries()) {
      if (cells.every(v => !String(v ?? "").trim())) continue;
      if (splitLayout && !String(field(cells, "SCHEME NAME") ?? "").trim() &&
        !String(field(cells, "FOLIO NUMBER") ?? "").trim()) continue;
      const rowNumber = XLSX.utils.decode_range(book.Sheets[name]["!ref"] || "A1").s.r + index + offset + 2;
      const evidence = splitLayout ? {
        sourceFormat: "sectioned-redemption", sheet: name, rowNumber,
        investorName: owner, pan,
        fundName: field(cells, "FUND NAME"), folio: field(cells, "FOLIO NUMBER"),
        scheme: field(cells, "SCHEME NAME"),
        subscriptionType: field(cells, "TRXN.TYPE"),
        redemptionType: field(cells, "TRXN.TYPE", true),
        redemptionDate: field(cells, "DATE", true),
        units: field(cells, "UNITS"), amount: field(cells, "AMOUNT"), price: field(cells, "PRICE"),
      } : Object.fromEntries(headers.map((h, i) => [h, cells[i]]));
      const fail = (message: string): never => { throw new Error(`${name}, row ${rowNumber}: ${message}`); };
      const type = norm(splitLayout ? field(cells, "TRXN.TYPE", true) : (evidence as any).TRANSACTION_TYPE);
      if (!["REDEMPTION", "REDEMPTION (UNDER SWP)", "SYS. WITHDRAWAL"].includes(type)) {
        fail("Only redemption and systematic-withdrawal transactions are supported. Nothing was saved.");
      }
      if (!splitLayout && (evidence as any).TYPE &&
        !["BOND", "DEBT", "DEBT FUND", "DEBT MUTUAL FUND", "EQUITY MUTUAL FUND"].includes(norm((evidence as any).TYPE))) {
        fail("This importer supports mutual-fund redemptions only.");
      }
      const rawDate = splitLayout ? field(cells, "DATE", true) : (evidence as any).TRADE_DATE;
      let date: string | null = null;
      if (typeof rawDate === "number") {
        const d = XLSX.SSF.parse_date_code(rawDate);
        if (d) date = assetDateToIso(`${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`);
      } else date = assetDateToIso(String(rawDate));
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      if (!date || date > today) fail("Invalid or future trade date.");
      const number = (v: unknown) => Number(String(v ?? "").replace(/,/g, "").trim());
      const signedUnits = number(splitLayout ? field(cells, "UNITS") : (evidence as any).UNITS);
      const signedAmount = number(splitLayout ? field(cells, "AMOUNT") : (evidence as any).AMOUNT);
      const units = Math.abs(signedUnits), amount = Math.abs(signedAmount);
      const price = number(splitLayout ? field(cells, "PRICE") : (evidence as any).PRICE);
      if (![units, amount, price].every(n => Number.isFinite(n) && n > 0)) fail("Units, amount and NAV must be nonzero valid numbers.");
      if (Math.sign(signedUnits) !== Math.sign(signedAmount)) fail("Amount and units have inconsistent signs.");
      // Some broker gain reports print a three-decimal indicative NAV that is
      // slightly different from the actual execution NAV. Retain the printed
      // proceeds, but reject differences larger than 0.006 per unit.
      if (Math.abs(units * price - amount) > units * 0.006 + 0.02) {
        fail("Printed proceeds differ materially from units × NAV. Review this transaction before importing.");
      }
      const rowOwner = splitLayout ? owner! : String((evidence as any).INVESTOR_NAME).trim();
      const rowPan = splitLayout ? pan : norm((evidence as any).PAN);
      const folio = norm(splitLayout ? field(cells, "FOLIO NUMBER") : (evidence as any).FOLIO_NUMBER);
      const scheme = String(splitLayout ? field(cells, "SCHEME NAME") : (evidence as any).SCHEME_NAME).trim();
      if (!rowOwner || !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(rowPan) || !folio || !scheme) fail("Owner, valid PAN, folio and scheme are required.");
      const isin = scheme.toUpperCase().match(/\bINF[A-Z0-9]{9}\b/)?.[0];
      const fingerprint = hash(["fund-redemption-v1", rowPan, folio, norm(scheme), date, units, amount]);
      output.push({ index: output.length, owner: rowOwner, pan: rowPan, folio, scheme,
        date: date!, units, amount, price, fingerprint, isin, evidence });
    }
  }
  if (!recognized) return null;
  if (!output.length || output.length > 200) throw new Error("Upload between 1 and 200 redemption rows.");
  const seen = new Map<string, RedemptionRow>();
  for (const row of output) {
    const first = seen.get(row.fingerprint);
    if (first) {
      const source = row.evidence.sourceFormat === "sectioned-redemption"
        ? ` (${first.evidence.sheet}, rows ${first.evidence.rowNumber} and ${row.evidence.rowNumber})` : "";
      throw new Error(`The file contains identical redemption rows${source}. Verify whether these are two separate transactions before importing; nothing was saved.`);
    }
    seen.set(row.fingerprint, row);
  }
  return output;
}

async function equityMfCandidates(tx: TenantDbTx, tenantId: string, rows: RedemptionRow[], owners: (typeof entities.$inferSelect)[]) {
  if (!rows.some(row => row.isin)) return new Map<number, RedemptionCandidate[]>();
  const funds = await tx.select().from(portfolios).where(and(
    eq(portfolios.tenantId, tenantId), eq(portfolios.type, "MUTUAL_FUND"),
  ));
  const selected: Array<{ portfolio: typeof funds[number]; snapshot: typeof snapshots.$inferSelect;
    holding: typeof equityHoldings.$inferSelect & Record<string, any> }> = [];
  for (const portfolio of funds) {
    const dates = await tx.select().from(snapshots).where(eq(snapshots.portfolioId, portfolio.id));
    if (!dates.length) continue;
    const stored = await tx.select().from(equityHoldings)
      .where(inArray(equityHoldings.snapshotId, dates.map(d => d.id)));
    const effective = await overlayHoldingRows(tx, tenantId, "equity_holding", stored);
    const current = selectCanonicalSnapshot(portfolio,
      dates.map(latest => ({ latest, holdings: effective.filter(h => h.snapshotId === latest.id) })), null, false);
    if (!current) continue;
    for (const holding of current.holdings) selected.push({ portfolio, snapshot: current.latest, holding });
  }
  return new Map(rows.map((row, index) => [index, selected.flatMap(({ portfolio, snapshot, holding }) => {
    const owner = owners.find(o => o.id === (holding.entityId || portfolio.entityId));
    if (!owner || norm(owner.panNumber) !== row.pan || !row.isin || norm(holding.isin) !== row.isin ||
      !holding.accountId || (!holding.quantity && holding.quantity !== 0)) return [];
    const folioAlias = folioReviewAlias(holding.accountId, row.folio);
    if (norm(holding.accountId) !== row.folio && !folioAlias) return [];
    return [{
      id: holding.id, kind: "EQUITY_MF" as const, name: holding.companyName, owner: owner.name,
      folio: holding.accountId, units: holding.quantity, asOfDate: snapshot.asOfDate,
      version: `${snapshot.id}:${holding.quantity}:${holding.correction?.version || 0}`,
      folioAlias, exact: norm(holding.accountId) === row.folio,
      portfolioId: portfolio.id, snapshotId: snapshot.id, entityId: owner.id,
    }];
  })]));
}

export async function redemptionPreview(tx: TenantDbTx, tenantId: string, rows: RedemptionRow[]) {
  const owners = await tx.select().from(entities).where(eq(entities.tenantId, tenantId));
  const funds = await tx.select().from(debtFunds).where(eq(debtFunds.tenantId, tenantId));
  const trades = await tx.select().from(tradeTransactions).where(and(eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.action, "SELL")));
  const equityCandidates = await equityMfCandidates(tx, tenantId, rows, owners);
  const stfCandidates = await shortTermCandidates(tx, tenantId, rows, owners);
  return rows.map((row, index) => {
    const duplicate = trades.some(t => t.rowFingerprint === row.fingerprint);
    const candidates: RedemptionCandidate[] = funds.flatMap(f => {
      const owner = owners.find(o => o.id === f.entityId);
      const folioAlias = !!f.sourceFolio && folioReviewAlias(f.sourceFolio, row.folio) && norm(owner?.panNumber) === row.pan;
      // Known identity conflicts are never user-overridable in this import.
      if (!owner || (owner.panNumber && norm(owner.panNumber) !== row.pan) ||
          (f.sourceFolio && norm(f.sourceFolio) !== row.folio && !folioAlias)) return [];
      return [{ id: f.id, kind: "DEBT_FUND" as const, name: f.fundName, owner: owner.name, folio: f.sourceFolio,
        units: f.units, asOfDate: f.sourceAsOfDate, version: f.updatedAt.toISOString(), folioAlias,
        exact: norm(owner.panNumber) === row.pan && norm(f.sourceFolio) === row.folio && norm(f.fundName) === norm(row.scheme) }];
    });
    candidates.push(...(equityCandidates.get(index) || []));
    candidates.push(...(stfCandidates.get(index) || []));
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
  const preliminary = await redemptionPreview(tx, tenantId, rows);
  for (const portfolioId of [...new Set(preliminary.flatMap(r => r.candidates)
    .filter(c => c.kind === "EQUITY_MF" && choices.some(choice => choice.fundId === c.id))
    .map(c => c.kind === "EQUITY_MF" ? c.portfolioId : ""))].sort()) {
    await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
  }
  const initiallyReviewed = await redemptionPreview(tx, tenantId, rows);
  for (const id of [...new Set(choices.map(c => c.fundId).filter(Boolean))].sort()) {
    const candidate = initiallyReviewed.flatMap(r => r.candidates).find(c => c.id === id);
    if (!candidate) throw new Error("The selected fund is not available for this redemption.");
    if (candidate.kind === "EQUITY_MF") {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`holding-correction:${tenantId}:equity_holding:${id}`}))`);
      const [locked] = await tx.select({ id: equityHoldings.id }).from(equityHoldings)
        .where(eq(equityHoldings.id, id)).for("update");
      if (locked) versions.set(id, candidate.version);
    } else if (candidate.kind === "STF") {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`holding-correction:${tenantId}:equity_line:${id}`}))`);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${stfTradeIdentityLockKey({
        tenantId, requestedName: candidate.name, requestedEntityName: candidate.owner,
      })}))`);
      const [locked] = await tx.select({ id: equityLineHoldings.id }).from(equityLineHoldings)
        .where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.id, id))).for("update");
      if (locked) {
        const fresh = (await redemptionPreview(tx, tenantId, rows)).flatMap(r => r.candidates).find(c => c.id === id);
        if (fresh) versions.set(id, fresh.version);
      }
    } else {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`holding-correction:${tenantId}:debt_fund:${id}`}))`);
      const [locked] = await tx.select({ id: debtFunds.id, updatedAt: debtFunds.updatedAt }).from(debtFunds)
        .where(and(eq(debtFunds.tenantId, tenantId), eq(debtFunds.id, id))).for("update");
      if (locked) versions.set(id, locked.updatedAt.toISOString());
    }
  }
  let saved = 0, duplicates = 0;
  const processed = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const review = (await redemptionPreview(tx, tenantId, [row]))[0];
    if (review.duplicate) { duplicates++; continue; }
    const choice = choices[i];
    if (choice.version !== versions.get(choice.fundId)) throw new Error("A holding changed after review. Close this review and upload the file again.");
    const candidate = review.candidates.find(c => c.id === choice.fundId);
    if (choice.verified !== true || !candidate ||
      (!processed.has(choice.fundId) && candidate.version !== choice.version)) {
      throw new Error(`Review and verify the owner, folio and scheme for ${row.scheme}.`);
    }
    if (candidate.kind === "EQUITY_MF") {
      const [stored] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, choice.fundId));
      const [snapshot] = await tx.select().from(snapshots).where(eq(snapshots.id, candidate.snapshotId));
      const [portfolio] = await tx.select().from(portfolios).where(and(
        eq(portfolios.id, candidate.portfolioId), eq(portfolios.tenantId, tenantId), eq(portfolios.type, "MUTUAL_FUND"),
      ));
      if (!stored || !snapshot || !portfolio || stored.snapshotId !== snapshot.id || snapshot.portfolioId !== portfolio.id) {
        throw new Error(`${row.scheme}: the selected mutual fund position is no longer available.`);
      }
      const asOf = assetDateToIso(snapshot.asOfDate);
      if (!asOf || asOf >= row.date) {
        throw new Error(`${row.scheme}: the current holding statement is on or after this redemption. Reconcile history before changing the balance.`);
      }
      const [fund] = await overlayHoldingRows(tx, tenantId, "equity_holding", [stored]);
      const unitTolerance = Math.max(0.00001, fund.quantity * 0.0000001);
      if (!(fund.quantity > 0) || row.units > fund.quantity + unitTolerance) {
        throw new Error(`${row.scheme}: redemption exceeds the currently recorded fund units.`);
      }
      const existing = await tx.select().from(tradeTransactions).where(and(
        eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.entityId, candidate.entityId),
        eq(tradeTransactions.tradeDate, row.date), eq(tradeTransactions.action, "SELL"),
      ));
      if (existing.some(t => (t.appliedHoldingId === stored.id ||
        (norm(t.isin) === row.isin && norm(t.accountId) === row.folio)) &&
        Math.abs(t.quantity - row.units) < Math.max(.001, row.units * 1e-7) &&
        Math.abs((t.amount ?? 0) - row.amount) < Math.max(.02, row.amount * 1e-7))) {
        throw new Error(`${row.scheme}: a matching sale already exists in the ledger. Review it before importing.`);
      }
      const remaining = Math.abs(row.units - fund.quantity) <= unitTolerance ? 0 : fund.quantity - row.units;
      const ratio = remaining / fund.quantity;
      const oldCost = fund.purchaseValue == null ? null : Number(fund.purchaseValue);
      const oldValue = fund.currentValue == null ? null : Number(fund.currentValue);
      const costPerUnit = fund.avgCost ?? (oldCost != null ? oldCost / fund.quantity : null);
      const next = {
        quantity: remaining, purchaseValue: oldCost == null ? null : oldCost * ratio,
        currentValue: oldValue == null ? null : oldValue * ratio, irr: null,
      };
      await tx.insert(holdingCorrections).values({
        tenantId, actorUserId, holdingFamily: "equity_holding", holdingId: stored.id,
        correctionMode: "OVERLAY", version: (fund.correction?.version || 0) + 1,
        beforeValues: { quantity: fund.quantity, purchaseValue: oldCost, currentValue: oldValue },
        afterValues: next, reason: "Applied a reviewed mutual-fund redemption to the last dated holding.",
      });
      // Leave the imported snapshot total as source evidence. Consolidated
      // totals already apply the correction delta against that baseline.
      await tx.insert(tradeTransactions).values({
        tenantId, portfolioId: portfolio.id, portfolioName: portfolio.name,
        portfolioType: "MUTUAL_FUND", entityId: candidate.entityId, entityName: candidate.owner,
        originalEntityName: row.owner, action: "SELL", assetType: "mutual_fund",
        name: stored.companyName, isin: stored.isin, accountId: stored.accountId,
        tradeDate: row.date, quantity: row.units, price: row.price, amount: row.amount,
        signedCashAmount: row.amount, avgCostAtSale: costPerUnit,
        realizedGain: costPerUnit == null ? null : row.amount - row.units * costPerUnit,
        currency: "INR", appliedSnapshotId: snapshot.id, appliedHoldingId: stored.id,
        rowFingerprint: row.fingerprint, sourceFileHash: fileHash,
        parserVersion: "fund-redemption-v1", evidenceJson: row.evidence,
        notes: "Reviewed redemption statement. Printed proceeds retained; NAV rounding may differ. Not a bank credit.",
      });
      processed.add(stored.id);
      saved++;
      continue;
    }
    if (candidate.kind === "STF") {
      const [stored] = await tx.select().from(equityLineHoldings).where(and(
        eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.id, choice.fundId),
        eq(equityLineHoldings.bucket, "STF"),
      ));
      if (!stored) throw new Error(`${row.scheme}: the selected Short Term Fund is no longer available.`);
      const [fund] = await overlayHoldingRows(tx, tenantId, "equity_line", [stored]);
      const asOfText = (fund.rawRowJson as any)?.asOfDate;
      const asOf = assetDateToIso(asOfText);
      if (asOfText && !asOf) throw new Error(`${row.scheme}: the holding's statement date is invalid.`);
      if (asOf && asOf >= row.date) throw new Error(`${row.scheme}: the holding statement is on or after this redemption. Reconcile history first.`);
      const unitTolerance = Math.max(0.00001, (fund.quantity || 0) * 0.0000001);
      if (!fund.quantity || fund.quantity <= 0 || row.units > fund.quantity + unitTolerance)
        throw new Error(`${row.scheme}: redemption exceeds the currently recorded Short Term Fund units.`);
      const existing = await tx.select().from(tradeTransactions).where(and(
        eq(tradeTransactions.tenantId, tenantId), eq(tradeTransactions.entityId, candidate.entityId),
        eq(tradeTransactions.tradeDate, row.date), eq(tradeTransactions.action, "SELL"),
      ));
      if (existing.some(t => (t.appliedHoldingId === fund.id || (norm(t.isin) === row.isin && norm(t.accountId) === row.folio)) &&
        Math.abs(t.quantity - row.units) < Math.max(.001, row.units * 1e-7) &&
        Math.abs((t.amount ?? 0) - row.amount) < Math.max(.02, row.amount * 1e-7)))
        throw new Error(`${row.scheme}: a matching sale already exists in the ledger. Review it before importing.`);
      const remaining = Math.abs(row.units - fund.quantity) <= unitTolerance ? 0 : fund.quantity - row.units;
      const ratio = remaining / fund.quantity;
      const oldCost = fund.purchaseValue;
      const oldValue = fund.currentValue;
      const unitCost = fund.avgCost ?? (oldCost != null ? oldCost / fund.quantity : null);
      const next = {
        quantity: remaining, purchaseValue: remaining === 0 ? 0 : oldCost == null ? null : oldCost * ratio,
        currentValue: remaining === 0 ? 0 : oldValue == null ? null : oldValue * ratio, irrPct: null,
      };
      await tx.insert(holdingCorrections).values({
        tenantId, actorUserId, holdingFamily: "equity_line", holdingId: fund.id,
        correctionMode: "DIRECT", version: (fund.correction?.version || 0) + 1,
        beforeValues: fund, afterValues: next,
        reason: "Applied a reviewed Short Term Fund redemption; retained the previous holding evidence.",
      });
      await tx.update(equityLineHoldings).set({ ...next, updatedAt: new Date() }).where(and(
        eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.id, fund.id),
      ));
      await tx.insert(tradeTransactions).values({
        tenantId, entityId: candidate.entityId, entityName: candidate.owner, originalEntityName: row.owner,
        portfolioName: "Short Term Funds", portfolioType: "SHORT_TERM_FUNDS",
        action: "SELL", assetType: "short_term_fund", name: fund.name,
        isin: fund.isin || row.isin || null, accountId: candidate.folio || row.folio,
        tradeDate: row.date, quantity: row.units, price: row.price, amount: row.amount,
        signedCashAmount: row.amount, avgCostAtSale: unitCost,
        realizedGain: unitCost == null ? null : row.amount - row.units * unitCost,
        currency: "INR", appliedHoldingId: fund.id, rowFingerprint: row.fingerprint,
        sourceFileHash: fileHash, parserVersion: "fund-redemption-v1", evidenceJson: row.evidence,
        notes: "Reviewed redemption statement. Printed proceeds retained; NAV rounding may differ. Not a bank credit.",
      });
      processed.add(fund.id);
      saved++;
      continue;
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
    processed.add(fund.id);
    saved++;
  }
  return { saved, duplicates };
}