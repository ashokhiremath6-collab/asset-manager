import type { Express, Request, Response } from "express";
import { entities } from "@shared/schema";
import { eq } from "drizzle-orm";
import { isLrsCashBalanceType, toLrsDisplayInvestmentType } from "@shared/lrs-entry";
import { resolveInvestmentCurrency } from "@shared/investment-currency";
import { aggregatePeriodRows, type PeriodInvestmentRow } from "@shared/period-report";
import { calculateXIRR } from "@shared/xirr";
import { nearestStatementDate } from "@shared/statement-date";
import { aggregateStatementPeriodRows } from "@shared/period-report";
import { normalizeDateToIso } from "./xirr";
import { buildLrsStatementContinuity } from "./lrs-statement-continuity";
import { loadEffectiveLrsLedgerCashFlows, loadLrsHistoryReadSnapshot } from "./lrs-record-history";
import type { TenantDbTx } from "./tenantContext";
import type { DatedFxResult } from "./dated-fx";
import type { HoldingLedgerDiagnostic } from "./holding-xirr-cashflows";

type Boundary = { date: string; amount: number; currency: string };
type NativeFlow = Boundary;

/** Each amount owns its date and denomination; a converted INR mark stays INR. */
export async function calculateLrsPeriodValues(
  opening: Boundary, closing: Boundary, flows: NativeFlow[],
  getFx: (currency: string, date: string) => Promise<DatedFxResult>,
) {
  const convert = async (item: Boundary) => {
    if (!Number.isFinite(item.amount)) throw new Error("A dated amount is invalid.");
    if (item.currency === "INR") return item.amount;
    const rate = await getFx(item.currency, item.date);
    if (rate.status !== "available" || rate.rateToInr == null || rate.rateToInr <= 0 ||
      !rate.date || rate.date > item.date)
      throw new Error(`${item.currency}/INR exchange rate is unavailable for ${item.date}.`);
    return item.amount * rate.rateToInr;
  };
  const [startValue, endValue, convertedFlows] = await Promise.all([
    convert(opening), convert(closing),
    Promise.all(flows.map(async flow => ({ date: flow.date, amount: await convert(flow) }))),
  ]);
  const rate = calculateXIRR([
    { date: new Date(opening.date), amount: -startValue },
    ...convertedFlows.map(flow => ({ date: new Date(flow.date), amount: flow.amount })),
    { date: new Date(closing.date), amount: endValue },
  ]);
  return { startValue, endValue, flows: convertedFlows,
    irrPct: rate == null || !Number.isFinite(rate) ? null : rate * 100 };
}

type Deps = {
  resolveTenantId(req: Request, res: Response): Promise<string | null>;
  userId(req: Request): string;
  withTenant<T>(userId: string, tenantId: string, fn: (tx: TenantDbTx) => Promise<T>): Promise<T>;
  getDatedFxRate(currency: string, date: string): Promise<DatedFxResult>;
  loadReadSnapshot?: typeof loadLrsHistoryReadSnapshot;
  loadLedger?: typeof loadEffectiveLrsLedgerCashFlows;
};
const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(new Date(date).getTime()) && new Date(date).toISOString().slice(0, 10) === date;

export async function buildLrsPeriodReport(req: Request, tenantId: string, deps: Deps,
  window?: { from: string; to: string; nearestStatements: boolean }) {
    const from = window?.from ?? String(req.query.from || ""), to = window?.to ?? String(req.query.to || "");
    const nearestStatements = window?.nearestStatements ?? req.query.nearestStatements === "1";
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    if (!validDate(from) || !validDate(to) || from >= to || to > today) {
      throw Object.assign(new Error("Choose valid start and end dates, with start before end and no future end date."), { status: 400 });
    }
      const entityIds = typeof req.query.entityIds === "string"
        ? new Set(req.query.entityIds.split(",").filter(Boolean)) : null;
      const includeUnassigned = req.query.includeUnassigned === "1" || req.query.includeUnassigned === "true";
      const advisor = typeof req.query.advisorId === "string" ? req.query.advisorId : null;
      const type = typeof req.query.investmentType === "string" ? req.query.investmentType : null;
      const data = await deps.withTenant(deps.userId(req), tenantId, async tx => {
        const [evidence, owners] = await Promise.all([
          (deps.loadReadSnapshot || loadLrsHistoryReadSnapshot)(tx, tenantId),
          tx.select().from(entities).where(eq(entities.tenantId, tenantId)),
        ]);
        if (entityIds && [...entityIds].some(id => !owners.some(owner => owner.id === id)))
          throw Object.assign(new Error("Unknown entity in LRS period scope."), { status: 400 });
        const continuity = buildLrsStatementContinuity(evidence.rows);
        const seen = new Set<string>();
        const rows: Array<{ row: PeriodInvestmentRow; opening: Boundary | null; closing: Boundary | null;
          nativeFlows: NativeFlow[] }> = [];
        const dates = new Set<string>();
        let excludedCash = 0;
        for (const source of evidence.rows) {
          const chain = continuity.get(source.holding.id) || { ids: [source.holding.id], head: source, metadata: source.metadata };
          const head = chain.head, id = head.holding.id;
          if (seen.has(id)) continue; seen.add(id);
          const ownerId = head.holding.entityId || head.portfolio.entityId || null;
          const investmentType = toLrsDisplayInvestmentType(chain.metadata?.investmentType,
            head.holding.companyName);
          if ((entityIds && (ownerId ? !entityIds.has(ownerId) : !includeUnassigned)) ||
            (advisor && (advisor === "unassigned" ? !!chain.metadata?.advisorId : chain.metadata?.advisorId !== advisor)) ||
            (type && investmentType !== type)) continue;
          if (isLrsCashBalanceType(investmentType)) { excludedCash++; continue; }
          const sources = evidence.rows.filter(row => chain.ids.includes(row.holding.id));
          const observations = sources.map(sourceRow => {
            const h = evidence.correctedHoldings.get(sourceRow.holding.id) || sourceRow.holding;
            const raw = h.rawRowJson as Record<string, unknown> | null;
            const date = normalizeDateToIso(sourceRow.metadata?.isManualEntry
              ? sourceRow.metadata.valuationDate : sourceRow.snapshotAsOfDate);
            if (date) dates.add(date);
            const nativeCurrency = resolveInvestmentCurrency(h, sourceRow.portfolio);
            const correction = (h as any).correction?.correctedFields || [];
            // A corrected stored value owns its stored denomination.
            const native = !correction.includes("currentValue") && raw?.nativeCurrentValue != null
              ? { amount: Number(raw.nativeCurrentValue), currency: nativeCurrency || "" }
              : { amount: Number(h.currentValue), currency: String(h.currency || sourceRow.portfolio.currency || "INR").toUpperCase() };
            return { date, quantity: Number(h.quantity),
              amount: h.currentValue == null && raw?.nativeCurrentValue == null ? NaN : native.amount,
              currency: native.currency, created: new Date(sourceRow.snapshotCreatedAt || 0).getTime() };
          }).filter(mark => mark.date).sort((a, b) => b.created - a.created);
          const savedDates = observations.map(mark => mark.date!).filter(date => date <= today);
          const actualFrom = nearestStatements ? nearestStatementDate(savedDates, from) || from : from;
          const actualTo = nearestStatements ? nearestStatementDate(savedDates, to) || to : to;
          const openingMark = observations.find(mark => mark.date === actualFrom);
          const closingMark = observations.find(mark => mark.date === actualTo);
          const reasons: string[] = [];
          if (actualFrom >= actualTo) reasons.push(`Both selected dates resolve to ${actualFrom}; choose a wider interval or upload another statement.`);
          if (chain.ids.some(link => continuity.invalidIds.has(link))) reasons.push("The statement history has an invalid continuity link.");
          let openingDiagnostic: HoldingLedgerDiagnostic | undefined, closingDiagnostic: HoldingLedgerDiagnostic | undefined;
          const [startLedger, endLedger] = await Promise.all([
            (deps.loadLedger || loadEffectiveLrsLedgerCashFlows)(tx, tenantId, id, d => { openingDiagnostic = d; }, actualFrom,
              { nativeOnly: true, snapshot: evidence, reviewedCalculation: true }),
            (deps.loadLedger || loadEffectiveLrsLedgerCashFlows)(tx, tenantId, id, d => { closingDiagnostic = d; }, actualTo,
              { nativeOnly: true, snapshot: evidence, reviewedCalculation: true }),
          ]);
          if (!endLedger || !endLedger.cashFlows.length || closingDiagnostic?.status === "unavailable")
            reasons.push("Complete effective transaction history is unavailable for this position.");
          if (openingDiagnostic?.status === "unavailable") reasons.push("Opening transaction history could not be reconciled.");
          const mismatch = (actual: number, projected: number | undefined) =>
            !Number.isFinite(actual) || projected == null || !Number.isFinite(projected) ||
            Math.abs(actual - projected) > Math.max(0.0001, Math.abs(actual) * 1e-5);
          if (openingMark && mismatch(openingMark.quantity, startLedger?.projectedQuantity))
            reasons.push("Opening statement units do not reconcile to the effective transaction history.");
          if (closingMark && mismatch(closingMark.quantity, endLedger?.projectedQuantity))
            reasons.push("Closing statement units do not reconcile to the effective transaction history.");
          const beganInside = !nearestStatements && !openingMark && startLedger?.projectedQuantity === 0 &&
            !!endLedger?.cashFlows.some(flow => flow.date > from && flow.date <= to && flow.amount < 0) &&
            endLedger.cashFlows.every(flow => flow.date > from);
          const fullExit = !nearestStatements && !closingMark && endLedger?.projectedQuantity === 0 &&
            endLedger.purchasedQuantity > 0 && endLedger.soldQuantity > 0;
          if (!openingMark && !beganInside) reasons.push(`No exact dated valuation on ${from}; select a saved valuation date or add reviewed opening evidence.`);
          if (!closingMark && !fullExit) reasons.push(`No exact dated valuation on ${to}; select a saved valuation date or add reviewed closing evidence.`);
          const opening = openingMark ? { date: actualFrom, amount: openingMark.amount, currency: openingMark.currency }
            : beganInside ? { date: from, amount: 0, currency: "INR" } : null;
          const closing = closingMark ? { date: actualTo, amount: closingMark.amount, currency: closingMark.currency }
            : fullExit ? { date: to, amount: 0, currency: "INR" } : null;
          if ([opening, closing].some(mark => mark && (!Number.isFinite(mark.amount) || mark.amount < 0 || !mark.currency)))
            reasons.push("A boundary valuation has no valid amount or denomination.");
          const row: PeriodInvestmentRow = {
            key: id, name: head.holding.companyName, assetClass: "FOREIGN_STOCKS", currency: "INR",
            entityId: ownerId, entityName: owners.find(owner => owner.id === ownerId)?.name || null,
            accountId: head.holding.accountId || null, accountName: head.portfolio.name,
            status: reasons.length ? "unavailable" : "ok", reasons,
            startValue: null, endValue: null, startValuationDate: opening?.date || null,
            endValuationDate: closing?.date || null, invested: 0, withdrawn: 0, gain: null, irrPct: null, flows: [],
          };
          rows.push({ row, opening, closing, nativeFlows: (endLedger?.cashFlows || [])
            .filter(flow => flow.date > actualFrom && flow.date <= actualTo) });
        }
        return { rows, dates: [...dates].sort(), excludedCash };
      });
      const cache = new Map<string, Promise<DatedFxResult>>();
      const fx = (currency: string, date: string) => {
        const key = `${currency}:${date}`;
        if (!cache.has(key)) cache.set(key, deps.getDatedFxRate(currency, date));
        return cache.get(key)!;
      };
      const investments = await Promise.all(data.rows.map(async item => {
        const row = item.row;
        if (row.status !== "ok" || !item.opening || !item.closing) return row;
        try {
          const result = await calculateLrsPeriodValues(item.opening, item.closing, item.nativeFlows, fx);
          const invested = result.flows.reduce((sum, flow) => sum + Math.max(0, -flow.amount), 0);
          const withdrawn = result.flows.reduce((sum, flow) => sum + Math.max(0, flow.amount), 0);
          return { ...row, ...result, invested, withdrawn,
            gain: result.endValue - result.startValue - invested + withdrawn };
        } catch (error) {
          return { ...row, status: "unavailable" as const,
            reasons: [...row.reasons, error instanceof Error ? error.message : "Dated FX unavailable."] };
        }
      }));
      const total = (nearestStatements ? aggregateStatementPeriodRows : aggregatePeriodRows)(
        investments, "FOREIGN_STOCKS", "INR", from, to);
      return { from, to, investments, dates: data.dates, excludedCash: data.excludedCash, total };
}

export function registerLrsPeriodPerformanceRoute(app: Express, deps: Deps) {
  app.get("/api/lrs/period-performance", async (req, res) => {
    const tenantId = await deps.resolveTenantId(req, res); if (!tenantId) return;
    try {
      res.json(await buildLrsPeriodReport(req, tenantId, deps));
    } catch (error: any) {
      res.status(error.status || 500).json({ message: error.status === 400
        ? error.message : "Could not calculate LRS period returns. Please retry." });
    }
  });
}
