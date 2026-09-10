import type { Express, Request, Response } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { lrsEntryMetadata } from "@shared/schema";
import { equityHoldings, portfolios, snapshots, tradeTransactions } from "@shared/schema";
import { calculateXIRR, calculateBracketedXIRR } from "@shared/xirr";
import { toLrsDisplayInvestmentType } from "@shared/lrs-entry";
import type { TenantDbTx } from "./tenantContext";
import {
  applyEffectiveLrsHistoryToTerminal,
  loadEffectiveLrsCurrentHolding,
  loadEffectiveLrsLedgerCashFlows,
  loadEffectiveLrsRecordHistory,
  type EffectiveLrsRecordHistoryTransaction,
} from "./lrs-record-history";
import { calculateLrsHistoryXirr } from "./lrs-xirr";
import type { DatedFxResult } from "./dated-fx";
import {
  investmentDiagnosticRequestId,
  logInvestmentDiagnostic,
} from "./investment-diagnostics";

export type LrsAggregateXirrResult = {
  status: "calculated" | "unavailable";
  value: number | null;
  reason: string | null;
  currency: "INR";
  valuationDate: string | null;
  includedFlowCount: number;
  includedLineageCount: number;
  excludedElnLineageCount: number;
};

export type AggregateLineage = {
  holdingId: string;
  entityId: string | null;
  advisorId: string | null;
  investmentType: string | null;
  isActive: boolean;
  transactions: EffectiveLrsRecordHistoryTransaction[];
  terminal: {
    quantity: number;
    currentValue: number | null;
    valuationDate: string | null;
    currency: string | null;
    valuationQuantity?: number;
  };
  ledgerCashFlows?: Array<{ date: string; amount: number; currency: string }>;
  ledgerProjectedQuantity?: number;
  ledgerPurchasedQuantity?: number;
  ledgerSoldQuantity?: number;
  coverageError?: string;
};

const isoDate = (value: string | null | undefined): value is string => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

function transactionAmount(transaction: EffectiveLrsRecordHistoryTransaction): number | null {
  if (transaction.action === "DIVIDEND") {
    return typeof transaction.netAmount === "number" && Number.isFinite(transaction.netAmount)
      ? transaction.netAmount
      : null;
  }
  const quantity = Number(transaction.quantity);
  const price = Number(transaction.price);
  const fees = Number(transaction.fees);
  if (![quantity, price, fees].every(Number.isFinite)) return null;
  const gross = quantity * price;
  return transaction.action === "BUY" ? -(gross + fees) : gross - fees;
}

export async function calculateLrsAggregateXirr(
  lineages: AggregateLineage[],
  resolveFx: (currency: string, date: string) => Promise<DatedFxResult>,
): Promise<LrsAggregateXirrResult> {
  const excludedElnLineageCount = lineages.filter((lineage) =>
    lineage.investmentType?.startsWith("ELN")).length;
  const included = lineages.filter((lineage) => !lineage.investmentType?.startsWith("ELN"));
  const unavailable = (reason: string, flowCount = 0): LrsAggregateXirrResult => ({
    status: "unavailable", value: null, reason, currency: "INR", valuationDate: null,
    includedFlowCount: flowCount, includedLineageCount: included.length, excludedElnLineageCount,
  });
  if (included.length === 0) return unavailable("No non-ELN LRS lineages are in this scope.");
  const reconstructionFailure = included.find(lineage => lineage.coverageError);
  if (reconstructionFailure) return unavailable(reconstructionFailure.coverageError!);

  const nativeFlows: Array<{ date: string; amount: number; currency: string }> = [];
  const valuationDates: string[] = [];
  for (const lineage of included) {
    if (lineage.ledgerCashFlows) {
      if (lineage.ledgerCashFlows.length === 0) {
        return unavailable(`Complete dated transaction history is missing for LRS lineage ${lineage.holdingId}.`);
      }
      nativeFlows.push(...lineage.ledgerCashFlows);
      const projectedQuantity = Number(lineage.ledgerProjectedQuantity);
      const purchasedQuantity = Number(lineage.ledgerPurchasedQuantity);
      const soldQuantity = Number(lineage.ledgerSoldQuantity);
      if (!Number.isFinite(projectedQuantity) || projectedQuantity < 0 ||
          !Number.isFinite(purchasedQuantity) || !Number.isFinite(soldQuantity)) {
        return unavailable(`The effective ledger quantity is invalid for LRS lineage ${lineage.holdingId}.`);
      }
      const fullExit = projectedQuantity <= 1e-9 &&
        purchasedQuantity > 1e-9 &&
        soldQuantity > 1e-9 &&
        lineage.ledgerCashFlows.some(flow => flow.amount < 0) &&
        lineage.ledgerCashFlows.some(flow => flow.amount > 0);
      if (projectedQuantity <= 1e-9) {
        if (!fullExit) {
          return unavailable(`The exited ledger history is incomplete for LRS lineage ${lineage.holdingId}.`);
        }
        continue;
      }
      const effectiveQuantityRaw = lineage.terminal.quantity;
      const valuationQuantityRaw = lineage.terminal.valuationQuantity ?? effectiveQuantityRaw;
      if (effectiveQuantityRaw == null || valuationQuantityRaw == null) {
        return unavailable(`The terminal quantity observation is incomplete for LRS lineage ${lineage.holdingId}.`);
      }
      const effectiveQuantity = Number(effectiveQuantityRaw);
      const valuationQuantity = Number(valuationQuantityRaw);
      if (
        lineage.terminal.currentValue == null ||
        !isoDate(lineage.terminal.valuationDate) ||
        !String(lineage.terminal.currency || "").trim()
      ) {
        return unavailable(`The active terminal valuation is incomplete for LRS lineage ${lineage.holdingId}.`);
      }
      if (!Number.isFinite(effectiveQuantity) || effectiveQuantity <= 0 ||
          !Number.isFinite(valuationQuantity) || valuationQuantity <= 0) {
        return unavailable(`The terminal quantity observation is incomplete for LRS lineage ${lineage.holdingId}.`);
      }
      const quantityTolerance = Math.max(1e-6, effectiveQuantity * 1e-5);
      if (Math.abs(projectedQuantity - effectiveQuantity) > quantityTolerance) {
        return unavailable(`Ledger quantity does not reconcile to terminal valuation quantity for LRS lineage ${lineage.holdingId}.`);
      }
      {
        const sourceValueRaw = lineage.terminal.currentValue;
        if (sourceValueRaw == null) {
          return unavailable(`The active terminal valuation is incomplete for LRS lineage ${lineage.holdingId}.`);
        }
        const sourceValue = Number(sourceValueRaw);
        const terminalDate = lineage.terminal.valuationDate;
        const currency = String(lineage.terminal.currency || "").trim().toUpperCase();
        if (
          !Number.isFinite(valuationQuantity) || valuationQuantity <= 0 ||
          !Number.isFinite(sourceValue) || sourceValue < 0 ||
          !isoDate(terminalDate) || !currency
        ) {
          return unavailable(`The active terminal valuation is incomplete for LRS lineage ${lineage.holdingId}.`);
        }
        nativeFlows.push({
          date: terminalDate,
          amount: sourceValue * (projectedQuantity / valuationQuantity),
          currency,
        });
        valuationDates.push(terminalDate);
      }
      continue;
    }
    if (lineage.transactions.length === 0) {
      return unavailable(`Complete dated transaction history is missing for LRS lineage ${lineage.holdingId}.`);
    }
    const terminal = lineage.isActive
      ? applyEffectiveLrsHistoryToTerminal(lineage.transactions, lineage.terminal)
      : {
          ...lineage.terminal,
          quantity: 0,
          currentValue: 0,
          valuationDate: lineage.transactions.map((row) => row.tradeDate).filter(isoDate).sort().at(-1) ?? null,
          currency: lineage.terminal.currency || lineage.transactions[0]?.currency || null,
        };
    const hasActiveTerminal = lineage.isActive && Number(terminal.quantity) > 1e-9;
    const coverageTerminal = hasActiveTerminal ? terminal : {
      ...terminal,
      quantity: 0,
      currentValue: 0,
      valuationDate: lineage.transactions.map(row => row.tradeDate).filter(isoDate).sort().at(-1) ?? terminal.valuationDate,
    };
    const coverage = calculateLrsHistoryXirr({ transactions: lineage.transactions, terminal: coverageTerminal });
    // A complete lineage can legitimately lack both cash-flow signs on its own
    // (for example a written-down active position). It still belongs in the
    // combined cash-flow equation; only evidence/reconciliation failures close
    // aggregate coverage.
    const onlyIndividualSolverUnavailable = coverage.status === "unavailable"
      && /do not produce a calculable XIRR/i.test(coverage.reason || "");
    if (coverage.status !== "calculated" && !onlyIndividualSolverUnavailable) {
      return unavailable(`Incomplete history coverage for LRS lineage ${lineage.holdingId}: ${coverage.reason}`);
    }
    const terminalDate = coverageTerminal.valuationDate;
    if (!isoDate(terminalDate)) {
      return unavailable(`A valid valuation date is missing for LRS lineage ${lineage.holdingId}.`);
    }
    for (const transaction of lineage.transactions) {
      if (lineage.isActive && transaction.tradeDate > terminalDate) continue;
      const amount = transactionAmount(transaction);
      const currency = String(transaction.currency || "").trim().toUpperCase();
      if (!isoDate(transaction.tradeDate) || amount == null || !currency) {
        return unavailable(`A dated cash flow is incomplete for LRS lineage ${lineage.holdingId}.`);
      }
      nativeFlows.push({ date: transaction.tradeDate, amount, currency });
    }
    if (hasActiveTerminal) {
      const value = terminal.currentValue;
      const currency = String(terminal.currency || "").trim().toUpperCase();
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !currency) {
        return unavailable(`The active terminal valuation is incomplete for LRS lineage ${lineage.holdingId}.`);
      }
      nativeFlows.push({ date: terminalDate, amount: value, currency });
      valuationDates.push(terminalDate);
    }
  }

  const uniqueFxKeys = new Map<string, Promise<DatedFxResult>>();
  for (const flow of nativeFlows) {
    const key = `${flow.currency}:${flow.date}`;
    if (!uniqueFxKeys.has(key)) uniqueFxKeys.set(key, resolveFx(flow.currency, flow.date));
  }
  const fxByKey = new Map<string, DatedFxResult>();
  await Promise.all(Array.from(uniqueFxKeys, async ([key, pending]) => {
    fxByKey.set(key, await pending);
  }));
  const inrFlows: Array<{ date: Date; amount: number }> = [];
  for (const flow of nativeFlows) {
    const fx = fxByKey.get(`${flow.currency}:${flow.date}`);
    if (fx?.status !== "available" || typeof fx.rateToInr !== "number" ||
        !Number.isFinite(fx.rateToInr) || fx.rateToInr <= 0) {
      return unavailable(
        `Dated FX coverage is missing for ${flow.currency} on ${flow.date}${fx?.message ? `: ${fx.message}` : "."}`,
        inrFlows.length,
      );
    }
    inrFlows.push({
      date: new Date(`${flow.date}T00:00:00.000Z`),
      amount: flow.amount * fx.rateToInr,
    });
  }
  const rate = calculateXIRR(inrFlows) ?? calculateBracketedXIRR(inrFlows);
  if (rate == null || !Number.isFinite(rate)) {
    return unavailable("The complete INR cash-flow history does not produce a calculable aggregate XIRR.", inrFlows.length);
  }
  return {
    status: "calculated", value: rate * 100, reason: null, currency: "INR",
    valuationDate: [...valuationDates, ...nativeFlows.map(flow => flow.date)].sort().at(-1) ?? null,
    includedFlowCount: inrFlows.length, includedLineageCount: included.length,
    excludedElnLineageCount,
  };
}

type RouteDependencies = {
  resolveTenantId(req: Request, res: Response): Promise<string | null>;
  userId(req: Request): string;
  withTenant<T>(userId: string, tenantId: string, callback: (tx: TenantDbTx) => Promise<T>): Promise<T>;
  getDatedFxRate(currency: string, date: string): Promise<DatedFxResult>;
  loadLineages?(tenantId: string): Promise<AggregateLineage[]>;
};

export function registerLrsAggregateXirrRoute(app: Express, deps: RouteDependencies): void {
  app.get("/api/lrs/aggregate-xirr", async (req, res) => {
    const tenantId = await deps.resolveTenantId(req, res); if (!tenantId) return;
    const requestId = investmentDiagnosticRequestId(req);
    try {
      const entityFilterApplied = typeof req.query.entityIds === "string";
      const includeUnassigned = req.query.includeUnassigned === "true";
      const entityIds = new Set(typeof req.query.entityIds === "string"
        ? req.query.entityIds.split(",").map(value => value.trim()).filter(Boolean)
        : []);
      const advisorId = typeof req.query.advisorId === "string" ? req.query.advisorId : null;
      const investmentType = typeof req.query.investmentType === "string" ? req.query.investmentType : null;
      const allLineages = deps.loadLineages
        ? await deps.loadLineages(tenantId)
        : await deps.withTenant(deps.userId(req), tenantId, async (tx) => {
            const [metadata, foreignHoldings, applied] = await Promise.all([
              tx.select({ holdingId: lrsEntryMetadata.holdingId }).from(lrsEntryMetadata)
                .where(eq(lrsEntryMetadata.tenantId, tenantId)),
              tx.select({ holdingId: equityHoldings.id }).from(equityHoldings)
                .innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
                .innerJoin(portfolios, and(
                  eq(portfolios.id, snapshots.portfolioId),
                  eq(portfolios.type, "FOREIGN_STOCKS"),
                  eq(portfolios.tenantId, tenantId),
                )),
              tx.select({ holdingId: tradeTransactions.appliedHoldingId }).from(tradeTransactions)
                .innerJoin(equityHoldings, eq(equityHoldings.id, tradeTransactions.appliedHoldingId))
                .innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
                .innerJoin(portfolios, and(
                  eq(portfolios.id, snapshots.portfolioId),
                  eq(portfolios.type, "FOREIGN_STOCKS"),
                  eq(portfolios.tenantId, tenantId),
                ))
                .where(and(
                  eq(tradeTransactions.tenantId, tenantId),
                  inArray(tradeTransactions.action, [
                    "BUY", "SELL", "SUBSCRIPTION", "REDEMPTION",
                    "DIVIDEND", "INTEREST", "FEE", "SPLIT",
                  ]),
                )),
            ]);
            const holdingIds = new Set<string>([
              ...metadata.map(row => row.holdingId),
              ...foreignHoldings.map(row => row.holdingId),
              ...applied.map(row => row.holdingId).filter((id): id is string => !!id),
            ]);
            const loaded = await Promise.all(Array.from(holdingIds).map(async (holdingId):
              Promise<{ coverageError: string } | {
                transactions: EffectiveLrsRecordHistoryTransaction[];
                terminal: NonNullable<Awaited<ReturnType<typeof loadEffectiveLrsCurrentHolding>>>;
                ledger: NonNullable<Awaited<ReturnType<typeof loadEffectiveLrsLedgerCashFlows>>>;
              }> => {
              const [transactions, terminal, ledger] = await Promise.all([
                loadEffectiveLrsRecordHistory(tx, tenantId, holdingId),
                loadEffectiveLrsCurrentHolding(tx, tenantId, holdingId),
                loadEffectiveLrsLedgerCashFlows(tx, tenantId, holdingId, (diagnostic) => {
                  if (diagnostic.status === "unavailable") {
                    logInvestmentDiagnostic({
                      requestId,
                      tenantId,
                      area: "lrs-aggregate-xirr",
                      event: "ledger-projection",
                      status: "unavailable",
                      holdingId,
                      details: diagnostic,
                    });
                  }
                }),
              ]);
              if (!transactions || !terminal || !ledger) return {
                coverageError: `Unable to reconstruct in-scope LRS lineage ${holdingId}.`,
              };
              return { transactions, terminal, ledger };
            }));
            const coverageErrors = loaded.filter((item): item is { coverageError: string } => "coverageError" in item);
            const successful = loaded.filter((item): item is Exclude<typeof item, { coverageError: string }> =>
              !("coverageError" in item));
            const unique = new Map<string, AggregateLineage>();
            for (const item of successful) {
              if (unique.has(item.terminal.holdingId)) continue;
              const category = toLrsDisplayInvestmentType(
                item.terminal.investmentType,
                item.terminal.instrumentName,
              );
              unique.set(item.terminal.holdingId, {
                holdingId: item.terminal.holdingId,
                entityId: item.terminal.entityId,
                advisorId: item.terminal.advisorId,
                investmentType: category,
                isActive: item.terminal.isActive,
                transactions: item.transactions,
                terminal: item.terminal,
                ledgerCashFlows: item.ledger?.cashFlows,
                ledgerProjectedQuantity: item.ledger?.projectedQuantity,
                ledgerPurchasedQuantity: item.ledger?.purchasedQuantity,
                ledgerSoldQuantity: item.ledger?.soldQuantity,
              });
            }
            for (const error of coverageErrors) {
              unique.set(`coverage:${error.coverageError}`, {
                holdingId: error.coverageError.match(/lineage ([^.]+)/)?.[1] || "unknown",
                entityId: null, advisorId: null, investmentType: null, isActive: false,
                transactions: [],
                terminal: { quantity: 0, currentValue: null, valuationDate: null, currency: null },
                coverageError: error.coverageError,
              });
            }
            return Array.from(unique.values());
          });
      const lineages = allLineages.filter(item => {
        // Unknown ownership/category is itself incomplete coverage. Never let
        // a query scope silently hide a discovered lineage we could not
        // reconstruct well enough to classify.
        if (item.coverageError) return true;
        if (entityFilterApplied && (
          item.entityId ? !entityIds.has(item.entityId) : !includeUnassigned
        )) return false;
        if (advisorId === "unassigned" ? !!item.advisorId : advisorId && item.advisorId !== advisorId) return false;
        if (investmentType && item.investmentType !== investmentType) return false;
        return true;
      });
      const fxMemo = new Map<string, Promise<DatedFxResult>>();
      const memoizedFx = (currency: string, date: string) => {
        const key = `${currency.toUpperCase()}:${date}`;
        const existing = fxMemo.get(key);
        if (existing) return existing;
        const pending = deps.getDatedFxRate(currency, date);
        fxMemo.set(key, pending);
        return pending;
      };
      const categories: Record<string, LrsAggregateXirrResult> = {};
      for (const category of Array.from(new Set(lineages.map(row => row.investmentType || "Unassigned")))) {
        categories[category] = await calculateLrsAggregateXirr(
          lineages.filter(row => (row.investmentType || "Unassigned") === category),
          memoizedFx,
        );
      }
      const headline = await calculateLrsAggregateXirr(lineages, memoizedFx);
      logInvestmentDiagnostic({
        requestId,
        tenantId,
        area: "lrs-aggregate-xirr",
        event: "aggregate-result",
        status: headline.status === "calculated" ? "ok" : "unavailable",
        details: {
          status: headline.status,
          reason: headline.reason,
          includedLineageCount: headline.includedLineageCount,
          includedFlowCount: headline.includedFlowCount,
          excludedElnLineageCount: headline.excludedElnLineageCount,
          categories: Object.fromEntries(Object.entries(categories).map(([name, result]) => [
            name,
            {
              status: result.status,
              reason: result.reason,
              includedLineageCount: result.includedLineageCount,
              includedFlowCount: result.includedFlowCount,
            },
          ])),
        },
      });
      res.json({
        rateUnit: "percentage-points",
        currency: "INR",
        headline,
        categories,
      });
    } catch (error: any) {
      res.status(500).json({ message: error?.message || "Failed to calculate aggregate LRS XIRR" });
    }
  });
}