import type { Express, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { lrsEntryMetadata } from "@shared/schema";
import { calculateXIRR, calculateBracketedXIRR } from "@shared/xirr";
import { isLrsCashBalanceType, toLrsDisplayInvestmentType } from "@shared/lrs-entry";
import type { TenantDbTx } from "./tenantContext";
import {
  applyEffectiveLrsHistoryToTerminal,
  loadEffectiveLrsCurrentHolding,
  loadEffectiveLrsLedgerCashFlows,
  loadEffectiveLrsRecordHistory,
  loadLrsHistoryReadSnapshot,
  type EffectiveLrsRecordHistoryTransaction,
} from "./lrs-record-history";
import { calculateLrsHistoryXirr } from "./lrs-xirr";
import type { DatedFxResult } from "./dated-fx";
import {
  investmentDiagnosticRequestId,
  logInvestmentDiagnostic,
} from "./investment-diagnostics";
import type { HoldingLedgerDiagnostic } from "./holding-xirr-cashflows";

export type LrsAggregateLineageDiagnostic = {
  holdingId: string;
  name: string | null;
  investmentType: string | null;
  status: "included" | "unavailable" | "excluded";
  stage: "eligibility" | "discovery" | "ledger-selection" | "history" | "quantity" | "terminal" | "fx" | "solver" | "complete";
  reason: string | null;
  reviewFlags: string[];
  selectedRowTotal: number;
  selectedRowsTruncated: boolean;
  counts: {
    stored: number;
    current: number;
    candidate: number;
    selected: number;
  };
  selectedRows: Array<{
    id: string | null;
    action: string | null;
    units: number | null;
    price: number | null;
    unitPriceProduct: number | null;
    amount: number | null;
    signedCashAmount: number | null;
    currency: string | null;
    tradeDate: string | null;
    valueDate: string | null;
    legKind: string | null;
  }>;
  terminal: {
    quantity: number | null;
    valuationQuantity: number | null;
    currentValue: number | null;
    currency: string | null;
    valuationDate: string | null;
    isActive: boolean;
  };
  quantityEvidence: {
    projected: number | null;
    purchased: number | null;
    sold: number | null;
    terminal: number | null;
    valuation: number | null;
  };
};

export type LrsAggregateXirrResult = {
  status: "calculated" | "unavailable";
  value: number | null;
  reason: string | null;
  currency: "INR";
  valuationDate: string | null;
  includedFlowCount: number;
  includedLineageCount: number;
  excludedElnLineageCount: number;
  lineageDiagnostics: LrsAggregateLineageDiagnostic[];
};

export type AggregateLineage = {
  holdingId: string;
  name?: string | null;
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
  ledgerDiagnostic?: HoldingLedgerDiagnostic;
};

const isoDate = (value: string | null | undefined): value is string => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

function transactionAmount(transaction: EffectiveLrsRecordHistoryTransaction): number | null {
  if (transaction.action === "DIVIDEND" || transaction.action === "INTEREST") {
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

function finiteOrNull(value: unknown): number | null {
  const parsed = Number(value);
  return value != null && Number.isFinite(parsed) ? parsed : null;
}

/**
 * Evidence-only preflight. It deliberately does not infer corporate actions,
 * merge identities, or repair money. In particular, suspicious BUY rows stay
 * BUY rows and are surfaced for review.
 */
function diagnoseAggregateLineages(lineages: AggregateLineage[], includeEln = false): LrsAggregateLineageDiagnostic[] {
  return lineages.map((lineage) => {
    const ledger = lineage.ledgerDiagnostic;
    const selectedRows = ledger?.selectedRows?.map((row) => ({
      id: row.id ?? null,
      action: row.action ?? null,
      units: finiteOrNull(row.quantity),
      price: finiteOrNull(row.price),
      unitPriceProduct: finiteOrNull(row.quantity) != null && finiteOrNull(row.price) != null
        ? finiteOrNull(row.quantity)! * finiteOrNull(row.price)!
        : null,
      amount: finiteOrNull(row.amount),
      signedCashAmount: finiteOrNull(row.signedCashAmount),
      currency: row.currency ? String(row.currency).toUpperCase() : null,
      tradeDate: row.tradeDate ?? null,
      valueDate: row.valueDate ?? null,
      legKind: row.legKind ?? null,
    })) ?? lineage.transactions.map((row) => ({
      id: row.id,
      action: row.action,
      units: finiteOrNull(row.quantity),
      price: finiteOrNull(row.price),
      unitPriceProduct: finiteOrNull(row.quantity) != null && finiteOrNull(row.price) != null
        ? finiteOrNull(row.quantity)! * finiteOrNull(row.price)!
        : null,
      amount: finiteOrNull(row.amount),
      signedCashAmount: null,
      currency: row.currency ? String(row.currency).toUpperCase() : null,
      tradeDate: row.tradeDate,
      valueDate: null,
      legKind: null,
    }));
    const diagnostic: LrsAggregateLineageDiagnostic = {
      holdingId: lineage.holdingId,
      name: lineage.name ?? null,
      investmentType: lineage.investmentType,
      status: "included",
      stage: "complete",
      reason: null,
      reviewFlags: [],
      selectedRowTotal: ledger?.selectedRowTotal ?? ledger?.selectedRowCount
        ?? lineage.transactions.length,
      selectedRowsTruncated: ledger?.selectedRowsTruncated ?? false,
      counts: {
        stored: ledger?.storedRowCount ?? lineage.transactions.length,
        current: ledger?.currentRowCount ?? lineage.transactions.length,
        candidate: ledger?.candidateCount ?? lineage.transactions.length,
        selected: ledger?.selectedRowCount ?? lineage.transactions.length,
      },
      selectedRows,
      terminal: {
        quantity: finiteOrNull(lineage.terminal.quantity),
        valuationQuantity: finiteOrNull(lineage.terminal.valuationQuantity ?? lineage.terminal.quantity),
        currentValue: finiteOrNull(lineage.terminal.currentValue),
        currency: lineage.terminal.currency ? String(lineage.terminal.currency).toUpperCase() : null,
        valuationDate: lineage.terminal.valuationDate,
        isActive: lineage.isActive,
      },
      quantityEvidence: {
        projected: finiteOrNull(lineage.ledgerProjectedQuantity),
        purchased: finiteOrNull(lineage.ledgerPurchasedQuantity),
        sold: finiteOrNull(lineage.ledgerSoldQuantity),
        terminal: finiteOrNull(lineage.terminal.quantity),
        valuation: finiteOrNull(lineage.terminal.valuationQuantity ?? lineage.terminal.quantity),
      },
    };
    const fail = (stage: LrsAggregateLineageDiagnostic["stage"], reason: string) => {
      diagnostic.status = "unavailable";
      diagnostic.stage = stage;
      diagnostic.reason = reason;
    };
    if (!includeEln && lineage.investmentType?.startsWith("ELN")) {
      diagnostic.status = "excluded";
      diagnostic.stage = "eligibility";
      diagnostic.reason = "ELN lineages are explicitly excluded from aggregate XIRR.";
      return diagnostic;
    }
    if (isLrsCashBalanceType(lineage.investmentType)) {
      diagnostic.status = "excluded";
      diagnostic.stage = "eligibility";
      diagnostic.reason = "Liquidity cash balances do not have an investment XIRR.";
      return diagnostic;
    }
    if (lineage.coverageError) {
      fail("discovery", lineage.coverageError);
      return diagnostic;
    }
    if (ledger?.status === "unavailable") {
      fail("ledger-selection", ledger.reasonCode || "ledger_projection_unavailable");
      return diagnostic;
    }
    if (lineage.ledgerCashFlows) {
      const projected = finiteOrNull(lineage.ledgerProjectedQuantity);
      const purchased = finiteOrNull(lineage.ledgerPurchasedQuantity);
      const sold = finiteOrNull(lineage.ledgerSoldQuantity);
      if (lineage.ledgerCashFlows.length === 0) {
        fail("history", `Complete dated transaction history is missing for LRS lineage ${lineage.holdingId}.`);
      } else if (projected == null || projected < 0 || purchased == null || sold == null) {
        fail("quantity", `The effective ledger quantity is invalid for LRS lineage ${lineage.holdingId}.`);
      } else if (projected <= 1e-9) {
        const fullExit = purchased > 1e-9 && sold > 1e-9
          && lineage.ledgerCashFlows.some(flow => flow.amount < 0)
          && lineage.ledgerCashFlows.some(flow => flow.amount > 0);
        if (!fullExit) fail("history", `The exited ledger history is incomplete for LRS lineage ${lineage.holdingId}.`);
      } else {
        const terminalQuantity = finiteOrNull(lineage.terminal.quantity);
        const valuationQuantity = finiteOrNull(lineage.terminal.valuationQuantity ?? lineage.terminal.quantity);
        if (terminalQuantity == null || terminalQuantity <= 0 || valuationQuantity == null || valuationQuantity <= 0) {
          fail("terminal", `The terminal quantity observation is incomplete for LRS lineage ${lineage.holdingId}.`);
        } else if (lineage.terminal.currentValue == null || !isoDate(lineage.terminal.valuationDate)
            || !String(lineage.terminal.currency || "").trim()) {
          fail("terminal", `The active terminal valuation is incomplete for LRS lineage ${lineage.holdingId}.`);
        } else if (Math.abs(projected - terminalQuantity) > Math.max(1e-6, terminalQuantity * 1e-5)) {
          fail("quantity", `Ledger quantity does not reconcile to terminal valuation quantity for LRS lineage ${lineage.holdingId}.`);
        }
      }
    } else if (lineage.transactions.length === 0) {
      fail("history", `Complete dated transaction history is missing for LRS lineage ${lineage.holdingId}.`);
    } else {
      const terminal = lineage.isActive
        ? applyEffectiveLrsHistoryToTerminal(lineage.transactions, { ...lineage.terminal, investmentType: lineage.investmentType })
        : {
            ...lineage.terminal, quantity: 0, currentValue: 0,
            valuationDate: lineage.transactions.map(row => row.tradeDate).filter(isoDate).sort().at(-1) ?? null,
          };
      const hasActiveTerminal = lineage.isActive && Number(terminal.quantity) > 1e-9;
      const coverageTerminal = hasActiveTerminal ? terminal : {
        ...terminal, quantity: 0, currentValue: 0,
        valuationDate: lineage.transactions.map(row => row.tradeDate).filter(isoDate).sort().at(-1) ?? terminal.valuationDate,
      };
      const coverage = calculateLrsHistoryXirr({ transactions: lineage.transactions, terminal: coverageTerminal });
      const onlySolver = coverage.status === "unavailable"
        && /do not produce a calculable XIRR/i.test(coverage.reason || "");
      if (coverage.status !== "calculated" && !onlySolver) {
        fail("history", `Incomplete history coverage for LRS lineage ${lineage.holdingId}: ${coverage.reason}`);
      } else if (!isoDate(coverageTerminal.valuationDate)) {
        fail("terminal", `A valid valuation date is missing for LRS lineage ${lineage.holdingId}.`);
      } else if (lineage.transactions.some(row =>
        !isoDate(row.tradeDate) || transactionAmount(row) == null || !String(row.currency || "").trim())) {
        fail("history", `A dated cash flow is incomplete for LRS lineage ${lineage.holdingId}.`);
      } else if (hasActiveTerminal && (
        typeof terminal.currentValue !== "number" || !Number.isFinite(terminal.currentValue)
        || terminal.currentValue < 0 || !String(terminal.currency || "").trim()
      )) {
        fail("terminal", `The active terminal valuation is incomplete for LRS lineage ${lineage.holdingId}.`);
      }
    }
    const buys = selectedRows.filter(row =>
      row.action === "BUY" && row.units != null && row.units > 0 && row.price != null && row.price > 0);
    const buyDates = new Set(buys.map(row => row.tradeDate).filter((date): date is string => !!date));
    if (Array.from(buyDates).some(date => {
      const prices = buys.filter(row => row.tradeDate === date).map(row => row.price!);
      return prices.length > 1 && Math.max(...prices) / Math.min(...prices) >= 5;
    })) {
      diagnostic.reviewFlags.push("possible_unrecorded_corporate_action_review");
    }
    return diagnostic;
  });
}

export async function calculateLrsAggregateXirr(
  lineages: AggregateLineage[],
  resolveFx: (currency: string, date: string) => Promise<DatedFxResult>,
  options: { includeEln?: boolean; excludeUnavailable?: boolean } = {},
): Promise<LrsAggregateXirrResult> {
  const lineageDiagnostics = diagnoseAggregateLineages(lineages, options.includeEln);
  const excludedElnLineageCount = lineages.filter((lineage) =>
    !options.includeEln && lineage.investmentType?.startsWith("ELN")).length;
  const included = lineages.filter((lineage) => !isLrsCashBalanceType(lineage.investmentType)
    && (options.includeEln || !lineage.investmentType?.startsWith("ELN")));
  const unavailable = (reason: string, flowCount = 0): LrsAggregateXirrResult => ({
    status: "unavailable", value: null, reason, currency: "INR", valuationDate: null,
    includedFlowCount: flowCount, includedLineageCount: included.length, excludedElnLineageCount,
    lineageDiagnostics,
  });
  if (included.length === 0) return unavailable(options.includeEln ? "No LRS lineages are in this scope." : "No non-ELN LRS lineages are in this scope.");

  const nativeFlows: Array<{ date: string; amount: number; currency: string; holdingId: string }> = [];
  const valuationDates: string[] = [];
  for (const lineage of included) {
    const diagnostic = lineageDiagnostics.find(row => row.holdingId === lineage.holdingId);
    // Structurally invalid lineages have already been fully and independently
    // evaluated by the evidence-only preflight. Never manufacture partial
    // flows for them, but continue with every other valid lineage so its FX
    // coverage is evaluated too.
    if (!diagnostic || diagnostic.status !== "included") continue;
    if (lineage.ledgerCashFlows) {
      nativeFlows.push(...lineage.ledgerCashFlows.map(flow => ({ ...flow, holdingId: lineage.holdingId })));
      const projectedQuantity = Number(lineage.ledgerProjectedQuantity);
      if (projectedQuantity <= 1e-9) {
        continue;
      }
      const valuationQuantity = Number(lineage.terminal.valuationQuantity ?? lineage.terminal.quantity);
      const sourceValue = Number(lineage.terminal.currentValue);
      const terminalDate = lineage.terminal.valuationDate!;
      const currency = String(lineage.terminal.currency).trim().toUpperCase();
      nativeFlows.push({
        date: terminalDate,
        amount: lineage.investmentType?.startsWith("ELN")
          ? sourceValue : sourceValue * (projectedQuantity / valuationQuantity),
        currency,
        holdingId: lineage.holdingId,
      });
      valuationDates.push(terminalDate);
      continue;
    }
    const terminal = lineage.isActive
      ? applyEffectiveLrsHistoryToTerminal(lineage.transactions, { ...lineage.terminal, investmentType: lineage.investmentType })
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
    const terminalDate = coverageTerminal.valuationDate!;
    for (const transaction of lineage.transactions) {
      if (lineage.isActive && transaction.tradeDate > terminalDate) continue;
      const amount = transactionAmount(transaction)!;
      const currency = String(transaction.currency || "").trim().toUpperCase();
      nativeFlows.push({ date: transaction.tradeDate, amount, currency, holdingId: lineage.holdingId });
    }
    if (hasActiveTerminal) {
      const value = terminal.currentValue!;
      const currency = String(terminal.currency || "").trim().toUpperCase();
      nativeFlows.push({ date: terminalDate, amount: value, currency, holdingId: lineage.holdingId });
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
  for (const diagnostic of lineageDiagnostics) {
    if (diagnostic.status !== "included") continue;
    const missing = nativeFlows.find(flow => flow.holdingId === diagnostic.holdingId && (() => {
      const fx = fxByKey.get(`${flow.currency}:${flow.date}`);
      return fx?.status !== "available" || typeof fx.rateToInr !== "number"
        || !Number.isFinite(fx.rateToInr) || fx.rateToInr <= 0;
    })());
    if (missing) {
      const fx = fxByKey.get(`${missing.currency}:${missing.date}`);
      diagnostic.status = "unavailable";
      diagnostic.stage = "fx";
      diagnostic.reason = `Dated FX coverage is missing for ${missing.currency} on ${missing.date}${fx?.message ? `: ${fx.message}` : "."}`;
    }
  }
  const inrFlows: Array<{ date: Date; amount: number }> = [];
  for (const flow of nativeFlows) {
    const fx = fxByKey.get(`${flow.currency}:${flow.date}`);
    if (fx?.status !== "available" || typeof fx.rateToInr !== "number" ||
        !Number.isFinite(fx.rateToInr) || fx.rateToInr <= 0) {
      continue;
    }
    inrFlows.push({
      date: new Date(`${flow.date}T00:00:00.000Z`),
      amount: flow.amount * fx.rateToInr,
    });
  }
  const unavailableDiagnostics = lineageDiagnostics.filter(row => row.status === "unavailable");
  if (unavailableDiagnostics.length > 0 && !options.excludeUnavailable) {
    return unavailable(
      unavailableDiagnostics.map(row =>
        `${row.name || row.holdingId} (${row.holdingId}) [${row.stage}]: ${row.reason}`).join("; "),
      inrFlows.length,
    );
  }
  const rate = calculateXIRR(inrFlows) ?? calculateBracketedXIRR(inrFlows);
  if (rate == null || !Number.isFinite(rate)) {
    for (const diagnostic of lineageDiagnostics) {
      if (diagnostic.status !== "included") continue;
      diagnostic.status = "unavailable";
      diagnostic.stage = "solver";
      diagnostic.reason = "The complete INR cash-flow history does not produce a calculable aggregate XIRR.";
    }
    return unavailable("The complete INR cash-flow history does not produce a calculable aggregate XIRR.", inrFlows.length);
  }
  return {
    status: "calculated", value: rate * 100,
    reason: unavailableDiagnostics.length ? `${unavailableDiagnostics.length} position(s) excluded: ${unavailableDiagnostics.map(row => row.name || row.holdingId).join("; ")}. See individual history reasons.` : null,
    currency: "INR",
    valuationDate: [...valuationDates, ...nativeFlows.map(flow => flow.date)].sort().at(-1) ?? null,
    includedFlowCount: inrFlows.length, includedLineageCount: lineageDiagnostics.filter(row => row.status === "included").length,
    excludedElnLineageCount,
    lineageDiagnostics,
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
  // Overlapping scopes need the same underlying evidence. Share only in-flight
  // reads for the same authenticated user/tenant; never cache across an edit.
  const inFlightLineages = new Map<string, Promise<AggregateLineage[]>>();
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
      const inFlightKey = JSON.stringify([deps.userId(req), tenantId]);
      let loading = inFlightLineages.get(inFlightKey);
      if (!loading) {
        loading = deps.loadLineages
          ? deps.loadLineages(tenantId)
          : deps.withTenant(deps.userId(req), tenantId, async (tx) => {
            // One tenant-scoped read replaces repeated full ledger/holding scans
            // for every lineage, keeping the evidence request-local.
            const snapshot = await loadLrsHistoryReadSnapshot(tx, tenantId);
            const metadata = await tx.select({ holdingId: lrsEntryMetadata.holdingId })
              .from(lrsEntryMetadata).where(eq(lrsEntryMetadata.tenantId, tenantId));
            const holdingIds = new Set<string>([
              ...metadata.map(row => row.holdingId),
              ...snapshot.rows.map(row => row.holding.id),
            ]);
            const loaded: Array<{ coverageError: string } | {
              transactions: EffectiveLrsRecordHistoryTransaction[];
              terminal: NonNullable<Awaited<ReturnType<typeof loadEffectiveLrsCurrentHolding>>>;
              ledger: NonNullable<Awaited<ReturnType<typeof loadEffectiveLrsLedgerCashFlows>>>;
              ledgerDiagnostic?: HoldingLedgerDiagnostic;
            }> = [];
            const ids = Array.from(holdingIds);
            // Prevent hundreds of simultaneous per-holding projections from
            // retaining multiple copies of the same ledger in memory.
            for (let offset = 0; offset < ids.length; offset += 4) {
              const batch = await Promise.all(ids.slice(offset, offset + 4).map(async (holdingId):
              Promise<{ coverageError: string } | {
                transactions: EffectiveLrsRecordHistoryTransaction[];
                terminal: NonNullable<Awaited<ReturnType<typeof loadEffectiveLrsCurrentHolding>>>;
                ledger: NonNullable<Awaited<ReturnType<typeof loadEffectiveLrsLedgerCashFlows>>>;
                ledgerDiagnostic?: HoldingLedgerDiagnostic;
              }> => {
              let ledgerDiagnostic: HoldingLedgerDiagnostic | undefined;
              const [transactions, terminal, ledger] = await Promise.all([
                loadEffectiveLrsRecordHistory(tx, tenantId, holdingId, snapshot),
                loadEffectiveLrsCurrentHolding(tx, tenantId, holdingId, snapshot),
                loadEffectiveLrsLedgerCashFlows(tx, tenantId, holdingId, (diagnostic) => {
                   ledgerDiagnostic = diagnostic;
                  if (diagnostic.status === "unavailable") {
                     const boundedLogDiagnostic = {
                       ...diagnostic,
                       selectedRowTotal: diagnostic.selectedRows.length,
                       selectedRowsTruncated: diagnostic.selectedRows.length > 100,
                       selectedRows: diagnostic.selectedRows.slice(0, 100),
                     };
                    logInvestmentDiagnostic({
                      requestId,
                      tenantId,
                      area: "lrs-aggregate-xirr",
                      event: "ledger-projection",
                      status: "unavailable",
                      holdingId,
                       details: boundedLogDiagnostic,
                    });
                  }
                }, undefined, { snapshot }),
              ]);
              if (!transactions || !terminal || !ledger) return {
                coverageError: `Unable to reconstruct in-scope LRS lineage ${holdingId}.`,
              };
              return { transactions, terminal, ledger, ledgerDiagnostic };
              }));
              loaded.push(...batch);
            }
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
                name: item.terminal.instrumentName,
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
                ledgerDiagnostic: item.ledgerDiagnostic,
              });
            }
            for (const error of coverageErrors) {
              unique.set(`coverage:${error.coverageError}`, {
                holdingId: error.coverageError.match(/lineage ([^.]+)/)?.[1] || "unknown",
                 name: null,
                entityId: null, advisorId: null, investmentType: null, isActive: false,
                transactions: [],
                terminal: { quantity: 0, currentValue: null, valuationDate: null, currency: null },
                coverageError: error.coverageError,
              });
            }
            return Array.from(unique.values());
          });
        inFlightLineages.set(inFlightKey, loading);
        const current = loading;
        void current.then(
          () => { if (inFlightLineages.get(inFlightKey) === current) inFlightLineages.delete(inFlightKey); },
          () => { if (inFlightLineages.get(inFlightKey) === current) inFlightLineages.delete(inFlightKey); },
        );
      }
      const allLineages = await loading;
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
      const categoryLineages = lineages.filter(row => !row.investmentType?.startsWith("ELN"));
      for (const category of Array.from(new Set(categoryLineages.map(row => row.investmentType || "Unassigned")))) {
        categories[category] = await calculateLrsAggregateXirr(
          categoryLineages.filter(row => (row.investmentType || "Unassigned") === category),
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
      const publicResult = (result: LrsAggregateXirrResult) => {
        const { lineageDiagnostics: _lineageDiagnostics, ...output } = result;
        return output;
      };
      res.json({
        rateUnit: "percentage-points",
        currency: "INR",
        headline: publicResult(headline),
        categories: Object.fromEntries(Object.entries(categories).map(([name, result]) => [
          name,
          publicResult(result),
        ])),
        diagnostics: {
          requestId,
          lineages: headline.lineageDiagnostics,
        },
      });
    } catch (error: any) {
      res.status(500).json({ message: error?.message || "Failed to calculate aggregate LRS XIRR" });
    }
  });
}