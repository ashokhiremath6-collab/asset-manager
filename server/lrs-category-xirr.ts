import type { Express, Request, Response } from "express";
import { isLrsCashBalanceType, isLrsCouponInstrument, LRS_CASH_XIRR_REASON, toLrsDisplayInvestmentType } from "@shared/lrs-entry";
import { calculateLrsAggregateXirr, type AggregateLineage } from "./lrs-aggregate-xirr";
import type { DatedFxResult } from "./dated-fx";
import type { TenantDbTx } from "./tenantContext";
import type { HoldingLedgerDiagnostic } from "./holding-xirr-cashflows";
import { loadEffectiveLrsLedgerCashFlows, loadEffectiveLrsRecordHistory, loadLrsHistoryReadSnapshot } from "./lrs-record-history";
import { normalizeDateToIso } from "./xirr";
import { LRS_RECORDED_RETURN_COVERAGE } from "@shared/lrs-coupon-coverage";
import { isReviewedLrsPosition, uniqueReviewedLrsLineages } from "./lrs-reviewed-calculation";
import { buildLrsStatementContinuity } from "./lrs-statement-continuity";

export type CurrentLrsXirrHolding = {
  id: string;
  name?: string | null;
  companyName?: string | null;
  investmentType?: string | null;
  entityId?: string | null;
  advisorId?: string | null;
  quantity?: number | null;
  nativeCurrentValue?: number | null;
  currentValueInr?: number | null;
  currentValue?: number | null;
  investmentCurrency?: string | null;
  currency?: string | null;
  priceDate?: string | null;
  valuationDate?: string | null;
  asOfDate?: string | null;
  xirrEvidence?: { status: "calculated" | "unavailable"; reason: string | null };
};

type Dependencies = {
  resolveTenantId(req: Request, res: Response): Promise<string | null>;
  userId(req: Request): string;
  withTenant<T>(userId: string, tenantId: string, callback: (tx: TenantDbTx) => Promise<T>): Promise<T>;
  loadCurrentHoldings(tenantId: string, userId: string): Promise<CurrentLrsXirrHolding[]>;
  getDatedFxRate(currency: string, date: string): Promise<DatedFxResult>;
  loadLedger?: typeof loadEffectiveLrsLedgerCashFlows;
  loadReadSnapshot?: typeof loadLrsHistoryReadSnapshot;
};

/** Current table subtotals, deliberately independent of the lifetime headline. */
export function registerLrsCategoryXirrRoute(app: Express, deps: Dependencies) {
  app.get("/api/lrs/category-xirr", async (req, res) => {
    const tenantId = await deps.resolveTenantId(req, res);
    if (!tenantId) return;
    try {
      const userId = deps.userId(req);
      const entityScope = typeof req.query.entityIds === "string";
      const entities = new Set(String(req.query.entityIds || "").split(",").filter(Boolean));
      const includeUnassigned = req.query.includeUnassigned === "true";
      const advisor = typeof req.query.advisorId === "string" ? req.query.advisorId : null;
      const type = typeof req.query.investmentType === "string" ? req.query.investmentType : null;
      // This is the SAME current, corrected, deduplicated source as the table.
      // Never discover additional holdings by scanning historical snapshots.
      const holdings = (await deps.loadCurrentHoldings(tenantId, userId)).map(row => ({
        ...row,
        investmentType: toLrsDisplayInvestmentType(row.investmentType, row.name || row.companyName),
      })).filter(row =>
        (!entityScope || (row.entityId ? entities.has(row.entityId) : includeUnassigned)) &&
        (!advisor || (advisor === "unassigned" ? !row.advisorId : row.advisorId === advisor)) &&
        (!type || row.investmentType === type));
      // Exempt only cash subtotals, not portfolio values or the separate headline.
      const investments = holdings.filter(row => !isLrsCashBalanceType(row.investmentType));
      const calculationAliases = new Map<string, string>();
      const lineages = await deps.withTenant(userId, tenantId, async tx => {
        const evidence = deps.loadLedger || investments.length === 0 ? undefined
          : await (deps.loadReadSnapshot || loadLrsHistoryReadSnapshot)(tx, tenantId);
        const continuity = evidence ? buildLrsStatementContinuity(evidence.rows) : undefined;
        return Promise.all(investments.map(async (row): Promise<AggregateLineage> => {
          const currency = (row.investmentCurrency || row.currency || "").trim().toUpperCase();
          const rawDate = row.priceDate || row.valuationDate || row.asOfDate;
          const timestamp = rawDate && /^\d{4}-\d{2}-\d{2}T/.test(rawDate) ? new Date(rawDate) : null;
          const valuationDate = timestamp && Number.isFinite(timestamp.getTime())
            ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(timestamp)
            : normalizeDateToIso(rawDate);
          const currentValue = row.nativeCurrentValue ?? (
            currency === row.currency?.trim().toUpperCase() ? row.currentValue ?? null : null
          );
          let diagnostic: HoldingLedgerDiagnostic | undefined;
          const history = evidence
            ? await loadEffectiveLrsRecordHistory(tx, tenantId, row.id, evidence)
            : [];
          const source = continuity?.get(row.id);
          const reviewed = isReviewedLrsPosition(row.id) || source?.ids.some(isReviewedLrsPosition);
          if (reviewed && source) calculationAliases.set(row.id, source.head.holding.id);
          const revisedHistory = !reviewed
            && history?.some(item => item.isRecordHistoryRevision) ? history : null;
          const ledger = revisedHistory ? null
            : await (deps.loadLedger || loadEffectiveLrsLedgerCashFlows)(
              tx, tenantId, row.id, value => { diagnostic = value; }, valuationDate || undefined,
              { nativeOnly: true, snapshot: evidence, reviewedCalculation: true },
            );
          return {
            holdingId: row.id,
            name: row.name || row.companyName || null,
            entityId: row.entityId || null,
            advisorId: row.advisorId || null,
            investmentType: row.investmentType,
            isActive: true,
            transactions: revisedHistory || [],
            terminal: {
              quantity: row.quantity ?? NaN,
              valuationQuantity: row.quantity ?? NaN,
              currentValue, currency, valuationDate,
            },
            ledgerCashFlows: ledger?.cashFlows,
            ledgerProjectedQuantity: ledger?.projectedQuantity,
            ledgerPurchasedQuantity: ledger?.purchasedQuantity,
            ledgerSoldQuantity: ledger?.soldQuantity,
            ledgerDiagnostic: diagnostic,
            coverageError: isLrsCouponInstrument(row.investmentType) && row.xirrEvidence?.status === "unavailable"
              && !(ledger?.reviewedCalculation && diagnostic?.status === "ok"
                && Math.abs(ledger.projectedQuantity - Number(row.quantity)) < 0.0001)
              ? row.xirrEvidence.reason || "Complete dated bond history is required."
              : ledger && diagnostic?.status !== "unavailable" && ledger.cashFlows.length > 0
              && ledger.projectedQuantity <= 1e-9 && Number(row.quantity) > 1e-9
              ? "The ledger shows no remaining units but the current holding still has units."
              : undefined,
          };
        }));
      });
      const memo = new Map<string, Promise<DatedFxResult>>();
      const fx = (currency: string, date: string) => {
        const key = `${currency}:${date}`;
        if (!memo.has(key)) memo.set(key, deps.getDatedFxRate(currency, date));
        return memo.get(key)!;
      };
      const currentById = new Map(holdings.map(row => [row.id, row]));
      const valuedLineages = await Promise.all(lineages.map(async lineage => {
        const inrValue = currentById.get(lineage.holdingId)?.currentValueInr;
        const { currency, valuationDate } = lineage.terminal;
        if (lineage.terminal.currentValue != null
          || typeof inrValue !== "number" || !Number.isFinite(inrValue) || inrValue < 0
          || !currency || !valuationDate) return lineage;
        const rate = await fx(currency, valuationDate);
        if (rate.status !== "available" || typeof rate.rateToInr !== "number" || !Number.isFinite(rate.rateToInr) || rate.rateToInr <= 0) {
          return { ...lineage, coverageError: `Dated FX is unavailable for ${currency} on ${valuationDate}; the saved INR valuation cannot be normalized for XIRR.` };
        }
        // The existing history validator uses the holding's unit currency.
        // Normalize this explicit INR observation only inside the calculation.
        // The same memoized rate converts it back in the aggregate, preserving
        // the original INR terminal amount. Never persist a guessed native NAV.
        return {
          ...lineage,
          terminal: { ...lineage.terminal, currentValue: inrValue / rate.rateToInr },
        };
      }));
      const combinedLineages = uniqueReviewedLrsLineages(valuedLineages, calculationAliases);
      const duplicateStatementViews = valuedLineages.length - combinedLineages.length;
      const categories = Object.fromEntries(await Promise.all(
        Array.from(new Set(combinedLineages.map(row => row.investmentType || "Unassigned"))).map(async category => {
          const result = await calculateLrsAggregateXirr(
            combinedLineages.filter(row => (row.investmentType || "Unassigned") === category), fx, { includeEln: true },
          );
          // Separate lines remain inspectable even when the HTTP response log
          // is truncated; no complete transaction histories are logged here.
          for (const item of result.lineageDiagnostics.filter(item => item.status === "unavailable")) {
            console.info("[lrs-category-coverage]", JSON.stringify({
              category, holdingId: item.holdingId, stage: item.stage, reason: item.reason,
            }));
          }
          return [category, {
            status: result.status, value: result.value, reason: result.reason,
            currency: result.currency, valuationDate: result.valuationDate,
            holdingCount: result.includedLineageCount,
            coverageExplanation: LRS_RECORDED_RETURN_COVERAGE,
            notApplicable: false,
          }];
        }),
      ));
      for (const category of Array.from(new Set(holdings.map(row => row.investmentType).filter(isLrsCashBalanceType)))) {
        categories[category!] = {
          status: "unavailable", value: null, reason: LRS_CASH_XIRR_REASON,
          currency: "INR", valuationDate: null, notApplicable: true,
          holdingCount: holdings.filter(row => row.investmentType === category).length,
        };
      }
      // Reuse the already-loaded evidence and memoized dated FX. No additional
      // database reads or per-holding HTTP requests for individual INR returns.
      const holdingReturns = Object.fromEntries(await Promise.all(valuedLineages.map(async lineage => {
        const result = await calculateLrsAggregateXirr([lineage], fx, { includeEln: true });
        return [lineage.holdingId, {
          status: result.status, value: result.value, reason: result.reason,
          currency: "INR", valuationDate: result.valuationDate,
          includedFlowCount: result.includedFlowCount,
        }];
      })));
      const overall = await calculateLrsAggregateXirr(combinedLineages, fx, { excludeUnavailable: true });
      res.json({ rateUnit: "percentage-points", currency: "INR", scope: "current-holdings", categories, holdingReturns,
        overall: {
           status: overall.status, value: overall.value,
           reason: duplicateStatementViews > 0
             ? `${overall.reason || ""} ${duplicateStatementViews} older statement views of the same holdings are counted only once.`.trim()
             : overall.reason,
           duplicateStatementViews,
          includedHoldingCount: overall.includedLineageCount,
          excludedElnCount: overall.excludedElnLineageCount,
          exclusions: overall.lineageDiagnostics.filter(row => row.status === "unavailable").map(row => ({
            holdingId: row.holdingId, name: row.name, reason: row.reason,
          })),
        },
      });
    } catch (error) {
      console.error("[lrs-category-xirr]", error);
      res.status(500).json({ message: "Failed to calculate LRS asset-class XIRRs" });
    }
  });
}
