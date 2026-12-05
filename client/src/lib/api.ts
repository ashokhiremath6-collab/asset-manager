import { uploadBankStatementPreview } from "./bank-statement-upload";
import { queryClient } from "./queryClient";
import { submitReviewedPmsStatement } from "./pms-statement-submit";
import { fetchDashboardBridge } from "./dashboard-bridge-stream";
import { savePrivateEquityFund } from "./save-private-equity-fund";
import type { BrokerCashView } from "@shared/broker-cash";

const API_BASE = "/api";
const PMS_PARSE_TIMEOUT_MS = 105_000;

async function parsePmsStatementRequest(url: string, formData: FormData) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), PMS_PARSE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "POST", body: formData, signal: controller.signal });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: "Upload failed" }));
      throw new Error(err.message);
    }
    return await res.json();
  } catch (error: any) {
    if (error?.name === "AbortError") {
      throw new Error("Statement reading timed out. Nothing was saved. Retry the same file once.");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchAPI(path: string, options?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }));
    const error = new Error(err.message || err.error || "API Error");
    if (path.split("?")[0] === "/dashboard" && err.lastVerifiedDashboard) {
      Object.assign(error, { lastVerifiedDashboard: err.lastVerifiedDashboard });
      if (Array.isArray(err.evidenceRegressions)) {
        Object.assign(error, { evidenceRegressions: err.evidenceRegressions });
      }
    }
    throw error;
  }
  return res.json();
}

export type BankCashAccount = {
  id: string;
  legacy: boolean;
  entityId: string | null;
  entityName: string | null;
  bankName: string;
  accountType?: string | null;
  accountNumber: string | null;
  accountNumberMasked?: string | null;
  crn: string | null;
  crnMasked?: string | null;
  currency: string;
  latestBalance: string | null;
  balanceDate: string | null;
  source?: string | null;
  hasRetainedStatements?: boolean;
  balanceHistory?: Array<{
    id: string;
    balanceDate: string;
    latestBalance: string;
    source: string;
    createdAt: string;
  }>;
};
export type BankCashAccountInput = {
  entityId: string;
  bankName: string;
  accountType?: string | null;
  accountNumber?: string | null;
  crn?: string | null;
  currency?: string;
  openingBalance?: string | null;
  latestBalance?: string;
  balanceDate?: string | null;
  legacyHoldingId?: string;
};
export type BankStatementExtracted = {
  bankName: string | null;
  accountHolder: string | null;
  accountNumber: string | null;
  crn: string | null;
  accountType: string | null;
  currency: string | null;
  statementStartDate: string | null;
  statementEndDate: string | null;
  balanceDate: string | null;
  latestBalance: number | null;
  documentType: string | null;
};
export type BankStatementParseResponse = {
  sessionId: string;
  extracted: BankStatementExtracted;
  warnings?: string[];
  candidateAccountId?: string | null;
  duplicate?: boolean;
  recordedBalance?: { balanceId: string; balanceDate: string; latestBalance: string } | null;
};
export type BankStatementConfirmInput = {
  sessionId: string;
  accountId?: string;
  legacyHoldingId?: string;
  entityId: string;
  bankName: string;
  accountType?: string | null;
  accountNumber?: string | null;
  crn?: string | null;
  currency: string;
  balanceDate: string;
  latestBalance: string;
  correctionReview?: { balanceId: string; balanceDate: string; latestBalance: string };
};

export type DatedFxRate = {
  status: "available" | "unavailable";
  currency: string;
  rateToInr: number | null;
  requestedDate: string;
  date: string | null;
  source: string;
  message?: string;
};

export type StockHistoryLockStatus = {
  activeTransactionIds?: string[];
  locked: boolean;
  version: number;
  throughDate?: string;
  confirmedAt?: string;
  canLock: boolean;
  reason?: string;
};

export type ForeignPortfolioSummary = {
  totalValueInr: number | null;
  knownValueInr?: number;
  valuationComplete?: boolean;
  warnings?: string[];
  portfolioCount?: number;
  totalStocks?: number;
  currencies?: string[];
};

export type ResearchReport = {
  id: string;
  companyId: string;
  kind: "PUBLIC_LINK" | "PROPRIETARY_PDF";
  title: string;
  publisher: string | null;
  analyst: string | null;
  reportDate: string | null;
  notes: string | null;
  sourceUrl: string | null;
  sourceDomain: string | null;
  accessStatus: string | null;
  fileName: string | null;
  fileSize: number | null;
  uploadedByUsername: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TradeTransactionAction =
  | "BUY" | "SELL" | "SWITCH_IN" | "SWITCH_OUT"
  | "SUBSCRIPTION" | "REDEMPTION" | "DIVIDEND" | "INTEREST" | "FEE"
  | "CASH_TRANSFER_IN" | "CASH_TRANSFER_OUT" | "FX_IN" | "FX_OUT" | "SPLIT";

export type ManualTransactionInput = {
  action: TradeTransactionAction;
  holdingId?: string;
  name?: string;
  ticker?: string;
  quantity: number;
  price?: number | null;
  entityId?: string | null;
  currency?: string | null;
  tradeDate?: string | null;
  amount?: number | null;
  notes?: string | null;
  categoryId?: string | null;
  newCategoryName?: string | null;
  /** Associates the two legs of a mutual-fund switch in a batch. */
  switchPairId?: string;
};

export type ManualTransactionBatchItem = ManualTransactionInput & {
  portfolioId: string;
};
export type MfReconciliationAction =
  | { action: "ASSIGN"; entityId?: string | null; entityName?: string }
  | { action: "IGNORE" }
  | { action: "LINK_EXISTING"; targetKind: string; targetId: string }
  | { action: "UPDATE_EXISTING"; destination?: "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES" }
  | { action: "ADD_NEW"; destination: "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES"; register?: "STF" };
export type MfReconciliationSourceConfirmation = {
  register?: "STF";
  action: "CONFIRM_SOURCE";
  sourceIsin: string;
  sourceFolio: string;
  destination: "MUTUAL_FUND" | "SHORT_TERM_FUND" | "ALTERNATIVES";
  schemeCode?: string | number;
};
export type LinkSwitchTransactionsInput = {
  switchOutTransactionId: string;
  switchInTransactionId: string;
};

export const api = {
  // Kotak broker cash register
  getKotakSecurities: (): Promise<BrokerCashView> => fetchAPI("/kotak-securities"),
  openKotakSecurities: (data: unknown): Promise<BrokerCashView> =>
    fetchAPI("/kotak-securities/opening", { method: "POST", body: JSON.stringify(data) }),
  createKotakTransfer: (data: unknown): Promise<BrokerCashView> =>
    fetchAPI("/kotak-securities/transfers", { method: "POST", body: JSON.stringify(data) }),
  reverseKotakTransfer: (id: string, data: { requestId: string; reason: string }): Promise<BrokerCashView> =>
    fetchAPI(`/kotak-securities/transfers/${encodeURIComponent(id)}/reverse`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Bank & cash account register
  getBankCash: () => fetchAPI("/bank-cash"),
  getBankCashAccount: (id: string) => fetchAPI(`/bank-cash/${encodeURIComponent(id)}`),
  createBankCash: (data: BankCashAccountInput) =>
    fetchAPI("/bank-cash", { method: "POST", body: JSON.stringify(data) }),
  updateBankCash: (id: string, data: BankCashAccountInput) =>
    fetchAPI(`/bank-cash/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteBankCash: (id: string) =>
    fetchAPI(`/bank-cash/${encodeURIComponent(id)}`, { method: "DELETE" }),
  parseBankStatement: async (file: File, password?: string) => {
    const form = new FormData();
    form.append("file", file);
    if (password) form.append("password", password);
    return uploadBankStatementPreview<BankStatementParseResponse>(`${API_BASE}/bank-cash/statement/parse`, form);
  },
  confirmBankStatement: (data: BankStatementConfirmInput) =>
    fetchAPI("/bank-cash/statement/confirm", { method: "POST", body: JSON.stringify(data) }),

  // Dashboard
  getDashboard: (entityIds?: string[] | null, includeUnassigned?: boolean) =>
    fetchAPI(`/dashboard${entityIds && entityIds.length ? `?entityIds=${encodeURIComponent(entityIds.join(","))}${includeUnassigned ? "&includeUnassigned=1" : ""}` : ""}`),
  getDashboardBridge: (startDate: string, endDate: string, entityIds?: string[] | null, includeUnassigned?: boolean) => {
    const query = new URLSearchParams({ startDate, endDate, stream: "1" });
    if (entityIds && entityIds.length) query.set("entityIds", entityIds.join(","));
    if (includeUnassigned) query.set("includeUnassigned", "1");
    return fetchDashboardBridge(`${API_BASE}/dashboard/bridge?${query.toString()}`);
  },
  previewAprilOpening: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    const response = await fetch("/api/dashboard/bridge/opening/preview", { method: "POST", body: form });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Could not review workbook");
    return result as { basis: import("@/components/AprilOpeningReview").AprilOpening; receipt: string };
  },
  confirmAprilOpening: (receipt: string) =>
    fetchAPI("/dashboard/bridge/opening/confirm", { method: "POST", body: JSON.stringify({ receipt }) }),
  getDashboardActivity: (startDate: string, endDate: string, entityIds?: string[] | null, includeUnassigned?: boolean) => {
    const query = new URLSearchParams({ startDate, endDate });
    if (entityIds && entityIds.length) query.set("entityIds", entityIds.join(","));
    if (includeUnassigned) query.set("includeUnassigned", "1");
    return fetchAPI(`/dashboard/activity?${query.toString()}`);
  },
  getDashboardMonthlyActivity: async (month: string, entityIds?: string[] | null, includeUnassigned?: boolean, signal?: AbortSignal) => {
    const query = new URLSearchParams({ month });
    if (entityIds?.length) query.set("entityIds", entityIds.join(","));
    if (includeUnassigned) query.set("includeUnassigned", "1");
    const controller = new AbortController();
    const cancel = () => controller.abort();
    let timedOut = false;
    if (signal?.aborted) cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 15_000);
    try {
      return await fetchAPI(`/dashboard/monthly-activity?${query}`, { signal: controller.signal }) as import("@shared/dashboard-monthly-activity").DashboardMonthlyActivity;
    } catch (error) {
      if (timedOut) throw new Error("Monthly activity took too long to load. Please retry.");
      throw error;
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  },

  // Portfolios
  getPortfolios: () => fetchAPI("/portfolios"),
  getPortfolio: (id: string) => fetchAPI(`/portfolios/${id}`),
  createPortfolio: (data: any) =>
    fetchAPI("/portfolios", { method: "POST", body: JSON.stringify(data) }),
  updatePortfolio: (id: string, data: any) =>
    fetchAPI(`/portfolios/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deletePortfolio: (id: string) =>
    fetchAPI(`/portfolios/${id}`, { method: "DELETE" }),
  getPortfolioSnapshots: (portfolioId: string) => fetchAPI(`/portfolios/${portfolioId}/snapshots`),
  getPortfolioSummary: (portfolioId: string) => fetchAPI(`/portfolios/${portfolioId}/summary`),
  getPmsSummary: () => fetchAPI("/portfolios/pms-summary"),
  uploadPmsWealthRegister: async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/pms/upload-wealth-register", { method: "POST", body: fd });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(err.message || err.error || "Failed to parse file");
    }
    return res.json();
  },
  confirmPmsWealthRegister: (data: { mandates: any[]; reportDate: string | null }) =>
    fetchAPI("/pms/confirm-wealth-register", { method: "POST", body: JSON.stringify(data) }),
  uploadAlternativesWealthRegister: async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/alternatives/upload-wealth-register", { method: "POST", body: fd });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(err.message || err.error || "Failed to parse file");
    }
    return res.json();
  },
  confirmAlternativesWealthRegister: (data: { items: any[]; reportDate: string | null }) =>
    fetchAPI("/alternatives/confirm-wealth-register", { method: "POST", body: JSON.stringify(data) }),
  getForeignSummary: (entityIds?: string[] | null, includeUnassigned?: boolean): Promise<ForeignPortfolioSummary> =>
    fetchAPI(`/portfolios/foreign-summary${entityIds && entityIds.length ? `?entityIds=${encodeURIComponent(entityIds.join(","))}${includeUnassigned ? "&includeUnassigned=1" : ""}` : ""}`),
  getMfConsolidated: () => fetchAPI("/portfolios/mf-consolidated"),
  startMfReconciliation: (data: { sessionId: string; assignments: { sourceIndex: number; entityId: string | null }[] }) =>
    fetchAPI("/mf-reconciliations/start", { method: "POST", body: JSON.stringify(data) }),
  getMfReconciliations: () => fetchAPI("/mf-reconciliations"),
  getMfReconciliation: (id: string) => fetchAPI(`/mf-reconciliations/${id}`),
  mfReconciliationDocumentUrl: (id: string, download = false) =>
    `${API_BASE}/mf-reconciliations/${encodeURIComponent(id)}/document${download ? "?download=true" : ""}`,
  getMfReconciliationCandidates: (runId: string, itemId: string) =>
    fetchAPI(`/mf-reconciliations/${encodeURIComponent(runId)}/items/${encodeURIComponent(itemId)}/candidates`),
  confirmMfReconciliationSource: (runId: string, itemId: string, body: MfReconciliationSourceConfirmation) =>
    fetchAPI(`/mf-reconciliations/${encodeURIComponent(runId)}/items/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  resolveMfReconciliationItem: (
    runId: string,
    itemId: string,
    body: MfReconciliationAction,
  ) =>
    fetchAPI(`/mf-reconciliations/${runId}/items/${itemId}`, { method: "PATCH", body: JSON.stringify(body) }),

  // Entities
  getEntities: () => fetchAPI("/entities"),
  createEntity: (data: any) =>
    fetchAPI("/entities", { method: "POST", body: JSON.stringify(data) }),
  updateEntityPan: (id: string, panNumber: string) =>
    fetchAPI(`/entities/${id}/pan`, { method: "PATCH", body: JSON.stringify({ panNumber }) }),
  getTradeTransactions: () => fetchAPI("/trade-transactions"),
  getPositionTransactions: (holdingId: string) =>
    fetchAPI(`/trade-transactions?positionHoldingId=${encodeURIComponent(holdingId)}`),
  getHoldingPerformance: (holdingId: string) =>
    fetchAPI(`/holdings/${encodeURIComponent(holdingId)}/performance`),
  getDirectEquityCompleteHistory: (params?: { entityIds?: string[] | null; includeUnassigned?: boolean }) => {
    const query = new URLSearchParams();
    if (params?.entityIds !== undefined) query.set("entityIds", (params.entityIds || []).join(","));
    if (params?.includeUnassigned) query.set("includeUnassigned", "1");
    const suffix = query.toString();
    return fetchAPI(`/trade-transactions/direct-equity-complete-history${suffix ? `?${suffix}` : ""}`);
  },
  deleteTradeTransaction: (id: string, options?: { historyOnly: boolean; reason: string }) => fetchAPI(`/trade-transactions/${id}`, {
    method: "DELETE", ...(options ? { body: JSON.stringify(options) } : {}),
  }),
  getStockMergers: (portfolioId: string) => fetchAPI(`/portfolios/${portfolioId}/stock-mergers`),
  previewStockDemerger: (portfolioId: string, sourceHoldingId: string, date: string, details: Record<string, string>) =>
    fetchAPI(`/portfolios/${portfolioId}/stock-mergers/demerger-preview?${new URLSearchParams({ sourceHoldingId, date, ...details })}`),
  saveStockMerger: (portfolioId: string, body: unknown) => fetchAPI(`/portfolios/${portfolioId}/stock-mergers`, { method: "POST", body: JSON.stringify(body) }),
  settleStockMergerFraction: (portfolioId: string, eventId: string, body: unknown) =>
    fetchAPI(`/portfolios/${portfolioId}/stock-mergers/${eventId}/fractional-settlement`, { method: "POST", body: JSON.stringify(body) }),
  undoStockMerger: (portfolioId: string, eventId: string) => fetchAPI(`/portfolios/${portfolioId}/stock-mergers/${eventId}`, { method: "DELETE" }),
  updateTradeTransaction: (id: string, body: {
    action?: TradeTransactionAction;
    name?: string;
    tradeDate?: string;
    quantity?: number;
    price?: number | null;
    amount?: number | null;
    entityId?: string | null;
    notes?: string | null;
    switchPairId?: string | null;
    unlinkSwitch?: boolean;
  }) =>
    fetchAPI(`/trade-transactions/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  linkSwitchTransactions: ({ switchOutTransactionId, switchInTransactionId }: LinkSwitchTransactionsInput) =>
    fetchAPI("/trade-transactions/link-switch", {
      method: "POST",
      body: JSON.stringify({ switchOutTransactionId, switchInTransactionId }),
    }),
  undoContractNoteImport: (id: string) =>
    fetchAPI(`/contract-notes/${id}/undo`, { method: "POST" }),
  getGainsSummary: (params?: { startDate: string; endDate: string; entityIds?: string[] | null; includeUnassigned?: boolean }) => {
    if (!params) return fetchAPI("/trade-transactions/gains-summary");
    const query = new URLSearchParams({ startDate: params?.startDate || "", endDate: params?.endDate || "" });
    if (params.entityIds !== undefined) query.set("entityIds", (params.entityIds || []).join(","));
    if (params?.includeUnassigned) query.set("includeUnassigned", "1");
    return fetchAPI(`/trade-transactions/gains-summary?${query.toString()}`);
  },
  getPmsPeriodPerformance: (startDate: string, endDate: string, entityIds?: string[] | null, includeUnassigned?: boolean) => {
    const query = new URLSearchParams({ startDate, endDate });
    // An explicit empty scope must not expand to every entity.
    if (entityIds) query.set("entityIds", entityIds.join(","));
    if (includeUnassigned) query.set("includeUnassigned", "1");
    return fetchAPI(`/pms/period-performance?${query.toString()}`);
  },
  getPeriodPerformance: (startDate: string, endDate: string, entityIds?: string[] | null, includeUnassigned?: boolean) => {
    const query = new URLSearchParams({ startDate, endDate });
    if (entityIds != null) {
      query.set("entityIds", entityIds.join(","));
    }
    if (includeUnassigned) query.set("includeUnassigned", "1");
    return fetchAPI(`/period-performance?${query.toString()}`);
  },
  getPeriodPerformanceCoverage: (entityIds?: string[] | null, includeUnassigned?: boolean) => {
    const query = new URLSearchParams();
    if (entityIds != null) {
      query.set("entityIds", entityIds.join(","));
    }
    if (includeUnassigned) query.set("includeUnassigned", "1");
    const qs = query.toString();
    return fetchAPI(`/period-performance/coverage${qs ? `?${qs}` : ""}`);
  },
  manualTransaction: (portfolioId: string, body: ManualTransactionInput) =>
    fetchAPI(`/portfolios/${portfolioId}/manual-transaction`, { method: "POST", body: JSON.stringify(body) }),
  manualTransactions: (transactions: ManualTransactionBatchItem[]) =>
    fetchAPI(`/portfolios/${encodeURIComponent(transactions[0]?.portfolioId || "")}/manual-transaction`, {
      method: "POST",
      body: JSON.stringify({ transactions }),
    }),
  getStockCategories: (portfolioId: string) =>
    fetchAPI(`/portfolios/${encodeURIComponent(portfolioId)}/stock-categories`),
  createStockCategory: (portfolioId: string, name: string) =>
    fetchAPI(`/portfolios/${encodeURIComponent(portfolioId)}/stock-categories`, {
      method: "POST", body: JSON.stringify({ name }),
    }),
  assignStockCategory: (portfolioId: string, holdingId: string, categoryId: string | null) =>
    fetchAPI(`/portfolios/${encodeURIComponent(portfolioId)}/stock-category-assignment`, {
      method: "PUT", body: JSON.stringify({ holdingId, categoryId }),
    }),
  allocateStockCategories: (
    portfolioId: string,
    holdingId: string,
    allocations: Array<{ categoryId: string; quantity: number }>,
    expectedQuantity: number,
    expectedPositionCount: number,
  ) =>
    fetchAPI(`/portfolios/${encodeURIComponent(portfolioId)}/stock-category-allocations`, {
      method: "PUT", body: JSON.stringify({ holdingId, allocations, expectedQuantity, expectedPositionCount }),
    }),
  recordStockHistory: (
    portfolioId: string,
    snapshotId: string,
    holdingId: string,
    transactions: Array<Pick<ManualTransactionInput, "action" | "quantity" | "price" | "tradeDate" | "notes">>,
    inputCurrency: string,
  ) =>
    fetchAPI(
      `/portfolios/${encodeURIComponent(portfolioId)}/snapshots/${encodeURIComponent(snapshotId)}/holdings/${encodeURIComponent(holdingId)}/history-transactions`,
      { method: "POST", body: JSON.stringify({ transactions, inputCurrency }) },
    ),
  confirmStockHistory: (
    portfolioId: string,
    snapshotId: string,
    holdingId: string,
    expectedActiveTransactionIds: string[],
    transactions: Array<Pick<ManualTransactionInput, "action" | "quantity" | "price" | "amount" | "tradeDate" | "notes"> & { sourceId?: string }>,
    inputCurrency: string,
    confirmCurrencyChange?: boolean,
    lockConfirmation?: { confirmLockedHistoryChange: true; expectedLockVersion: number },
    purchaseCostReview?: { expectedPurchaseValue: number },
    positionReview?: { confirm: true; expectedQuantity: number; expectedPurchaseValue: number;
      quantity: number; purchaseValue: number; reason: string },
  ) =>
    fetchAPI(
      `/portfolios/${encodeURIComponent(portfolioId)}/snapshots/${encodeURIComponent(snapshotId)}/holdings/${encodeURIComponent(holdingId)}/history-reconstruction/confirm`,
      {
        method: "POST",
        body: JSON.stringify({
          expectedActiveTransactionIds,
          transactions,
          inputCurrency,
          ...(confirmCurrencyChange ? { confirmCurrencyChange: true } : {}),
          ...(lockConfirmation ? {
            confirmLockedHistoryChange: lockConfirmation.confirmLockedHistoryChange,
            expectedLockVersion: lockConfirmation.expectedLockVersion,
          } : {}),
          ...(purchaseCostReview ? { applyPurchasePriceToPosition: true, ...purchaseCostReview } : {}),
          ...(positionReview ? { positionReview } : {}),
        }),
      },
    ),
  getStockHistoryLock: (portfolioId: string, snapshotId: string, holdingId: string): Promise<StockHistoryLockStatus> =>
    fetchAPI(`/portfolios/${encodeURIComponent(portfolioId)}/snapshots/${encodeURIComponent(snapshotId)}/holdings/${encodeURIComponent(holdingId)}/history-lock`),
  lockStockHistory: (
    portfolioId: string,
    snapshotId: string,
    holdingId: string,
    expectedActiveTransactionIds: string[],
  ): Promise<StockHistoryLockStatus> =>
    fetchAPI(
      `/portfolios/${encodeURIComponent(portfolioId)}/snapshots/${encodeURIComponent(snapshotId)}/holdings/${encodeURIComponent(holdingId)}/history-lock`,
      { method: "POST", body: JSON.stringify({ expectedActiveTransactionIds }) },
    ),
  getDatedFxRate: (currency: string, date?: string): Promise<DatedFxRate> => {
    const query = new URLSearchParams({ currency });
    if (date) query.set("date", date);
    return fetchAPI(`/fx-rates/dated?${query.toString()}`);
  },
  updateEntityDob: (id: string, dateOfBirth: string) =>
    fetchAPI(`/entities/${id}/dob`, { method: "PATCH", body: JSON.stringify({ dateOfBirth }) }),
  getEntityAliases: () => fetchAPI("/entity-aliases"),
  createEntityAlias: (data: { entityId: string; alias: string }) =>
    fetchAPI("/entity-aliases", { method: "POST", body: JSON.stringify(data) }),
  deleteEntityAlias: (id: string) =>
    fetchAPI(`/entity-aliases/${id}`, { method: "DELETE" }),

  // Snapshots
  getSnapshots: () => fetchAPI("/snapshots"),
  getSnapshot: (id: string) => fetchAPI(`/snapshots/${id}`),
  getSnapshotHoldings: (id: string) => fetchAPI(`/snapshots/${id}/holdings`),
  getDirectStockSnapshotIndex: () => fetchAPI("/direct-stocks/snapshot-index"),
  deleteSnapshot: (id: string) =>
    fetchAPI(`/snapshots/${id}`, { method: "DELETE" }),

  uploadSnapshot: async (file: File | File[], password?: string) => {
    const formData = new FormData();
    if (Array.isArray(file)) {
      for (const f of file) formData.append("file", f);
    } else {
      formData.append("file", file);
    }
    if (password) formData.append("password", password);
    const res = await fetch(`${API_BASE}/snapshots/upload`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: "Upload failed" }));
      const error: any = new Error(err.message);
      if (err.code) error.code = err.code;
      throw error;
    }
    return res.json();
  },

  confirmSnapshot: (data: any) =>
    fetchAPI("/snapshots/confirm", { method: "POST", body: JSON.stringify(data) }),

  parsePmsStatementFile: async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    return parsePmsStatementRequest(`${API_BASE}/pms/statement/parse`, formData);
  },

  parsePmsStatement: async (portfolioId: string, file: File, expectedFundName?: string) => {
    const formData = new FormData();
    formData.append("file", file);
    if (expectedFundName) formData.append("expectedFundName", expectedFundName);
    return parsePmsStatementRequest(`${API_BASE}/pms/${portfolioId}/statement/parse`, formData);
  },

  addPmsStatement: async (portfolioId: string, data: { importDraftId?: string; importDraftVersion?: number; statementReceipt?: string; asOfDate: string; invested: number | null; currentValue: number; irrPct: number | null; r1m?: number | null; r3m?: number | null; r1y?: number | null; r3y?: number | null; r5y?: number | null; rSI?: number | null; capitalFlows?: Array<{ date: string; type: string; amount: number; description: string | null }>; file?: File | null }) => {
    const fd = new FormData();
    fd.append("asOfDate", data.asOfDate);
    if (data.invested != null) fd.append("invested", String(data.invested));
    fd.append("currentValue", String(data.currentValue));
    if (data.irrPct != null) fd.append("irrPct", String(data.irrPct));
    if (data.r1m != null) fd.append("r1m", String(data.r1m));
    if (data.r3m != null) fd.append("r3m", String(data.r3m));
    if (data.r1y != null) fd.append("r1y", String(data.r1y));
    if (data.r3y != null) fd.append("r3y", String(data.r3y));
    if (data.r5y != null) fd.append("r5y", String(data.r5y));
    if (data.rSI != null) fd.append("rSI", String(data.rSI));
    if (data.capitalFlows) fd.append("capitalFlows", JSON.stringify(data.capitalFlows));
    if (data.importDraftId) fd.append("importDraftId", data.importDraftId);
    if (data.importDraftVersion) fd.append("importDraftVersion", String(data.importDraftVersion));
    if (data.statementReceipt) fd.append("statementReceipt", data.statementReceipt);
    if (data.file) fd.append("file", data.file);
    return submitReviewedPmsStatement(`${API_BASE}/pms/${portfolioId}/statement`, fd);
  },

  // Atomic create-new-PMS + first statement (single transaction server-side;
  // a failure leaves no empty portfolio behind).
  importNewPmsStatement: async (data: { importDraftId?: string; importDraftVersion?: number; statementReceipt?: string; name: string; entityId?: string | null; asOfDate: string; invested: number | null; currentValue: number; irrPct: number | null; rSI?: number | null; capitalFlows?: Array<{ date: string; type: string; amount: number; description: string | null }>; file?: File | null }) => {
    const fd = new FormData();
    fd.append("name", data.name);
    if (data.entityId) fd.append("entityId", data.entityId);
    fd.append("asOfDate", data.asOfDate);
    if (data.invested != null) fd.append("invested", String(data.invested));
    fd.append("currentValue", String(data.currentValue));
    if (data.irrPct != null) fd.append("irrPct", String(data.irrPct));
    if (data.rSI != null) fd.append("rSI", String(data.rSI));
    if (data.capitalFlows) fd.append("capitalFlows", JSON.stringify(data.capitalFlows));
    if (data.importDraftId) fd.append("importDraftId", data.importDraftId);
    if (data.importDraftVersion) fd.append("importDraftVersion", String(data.importDraftVersion));
    if (data.statementReceipt) fd.append("statementReceipt", data.statementReceipt);
    if (data.file) fd.append("file", data.file);
    return submitReviewedPmsStatement(`${API_BASE}/pms/statement/import-new`, fd);
  },

  getPmsStatements: (portfolioId: string) =>
    fetchAPI(`/pms/${portfolioId}/statements`),
  addPmsCorpus: (portfolioId: string, data: { date: string; amount: number; description?: string | null }) =>
    fetchAPI(`/pms/${portfolioId}/corpus`, { method: "POST", body: JSON.stringify(data) }),

  updateHolding: (id: string, data: any) =>
    fetchAPI(`/holdings/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

  // Companies
  getCompanies: () => fetchAPI("/companies"),
  searchCompanies: (q: string) => fetchAPI(`/companies?q=${encodeURIComponent(q)}`),
  getCompany: (id: string) => fetchAPI(`/companies/${id}`),
  resolveCompanyTicker: (id: string) =>
    fetchAPI(`/companies/${id}/resolve-ticker`, { method: "POST" }),
  createCompany: (data: any) =>
    fetchAPI("/companies", { method: "POST", body: JSON.stringify(data) }),
  updateCompany: (id: string, data: any) =>
    fetchAPI(`/companies/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

  // Research reports
  getCompanyResearchReports: (companyId: string): Promise<ResearchReport[]> =>
    fetchAPI(`/companies/${companyId}/research-reports`),
  getCompanyResearchReportAccess: (companyId: string): Promise<{ canManage: boolean }> =>
    fetchAPI(`/companies/${companyId}/research-reports/access`),
  discoverCompanyResearchReports: (companyId: string) =>
    fetchAPI(`/companies/${companyId}/research-reports/discover`, { method: "POST" }),
  addPublicResearchReport: (companyId: string, data: {
    url: string;
    title?: string;
    publisher?: string;
    reportDate?: string;
    notes?: string;
  }) => fetchAPI(`/companies/${companyId}/research-reports/public-link`, {
    method: "POST",
    body: JSON.stringify(data),
  }),
  uploadResearchReport: async (companyId: string, data: {
    file: File;
    title: string;
    publisher?: string;
    analyst?: string;
    reportDate?: string;
    notes?: string;
  }) => {
    const form = new FormData();
    form.append("file", data.file);
    form.append("title", data.title);
    if (data.publisher) form.append("publisher", data.publisher);
    if (data.analyst) form.append("analyst", data.analyst);
    if (data.reportDate) form.append("reportDate", data.reportDate);
    if (data.notes) form.append("notes", data.notes);
    const res = await fetch(`${API_BASE}/companies/${companyId}/research-reports/upload`, {
      method: "POST",
      body: form,
      credentials: "include",
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || body.error || "Failed to upload research report");
    return body;
  },
  updateResearchReport: (id: string, data: {
    title?: string;
    publisher?: string | null;
    analyst?: string | null;
    reportDate?: string | null;
    notes?: string | null;
  }) => fetchAPI(`/research-reports/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteResearchReport: (id: string) =>
    fetchAPI(`/research-reports/${id}`, { method: "DELETE" }),
  researchReportDownloadUrl: (id: string) =>
    `${API_BASE}/research-reports/${encodeURIComponent(id)}/download`,

  // Notes
  getCompanyNotes: (companyId: string) => fetchAPI(`/companies/${companyId}/notes`),
  upsertCompanyNotes: (companyId: string, data: any) =>
    fetchAPI(`/companies/${companyId}/notes`, { method: "POST", body: JSON.stringify(data) }),

  // Catalysts
  getCompanyCatalysts: (companyId: string) => fetchAPI(`/companies/${companyId}/catalysts`),
  createCatalyst: (companyId: string, data: any) =>
    fetchAPI(`/companies/${companyId}/catalysts`, { method: "POST", body: JSON.stringify(data) }),
  updateCatalyst: (id: string, data: any) =>
    fetchAPI(`/catalysts/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteCatalyst: (id: string) =>
    fetchAPI(`/catalysts/${id}`, { method: "DELETE" }),

  // Triggers
  getCompanyTriggers: (companyId: string) => fetchAPI(`/companies/${companyId}/triggers`),
  createTrigger: (companyId: string, data: any) =>
    fetchAPI(`/companies/${companyId}/triggers`, { method: "POST", body: JSON.stringify(data) }),
  deleteTrigger: (id: string) =>
    fetchAPI(`/triggers/${id}`, { method: "DELETE" }),

  // Decisions
  getDecisions: () => fetchAPI("/decisions"),
  getCompanyDecisions: (companyId: string) => fetchAPI(`/companies/${companyId}/decisions`),
  createDecision: (data: any) =>
    fetchAPI("/decisions", { method: "POST", body: JSON.stringify(data) }),
  updateDecision: (id: string, data: any) =>
    fetchAPI(`/decisions/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

  // Watchlist
  getWatchlist: () => fetchAPI("/watchlist"),
  addToWatchlist: (data: any) =>
    fetchAPI("/watchlist", { method: "POST", body: JSON.stringify(data) }),
  updateWatchlistItem: (id: string, data: any) =>
    fetchAPI(`/watchlist/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  removeFromWatchlist: (id: string) =>
    fetchAPI(`/watchlist/${id}`, { method: "DELETE" }),

  // Themes
  getSnapshotClassification: (snapshotId: string) => fetchAPI(`/snapshots/${snapshotId}/classification`),
  getDashboardClassification: (entityIds?: string[] | null, includeUnassigned?: boolean) =>
    fetchAPI(`/dashboard/classification${entityIds && entityIds.length ? `?entityIds=${encodeURIComponent(entityIds.join(","))}${includeUnassigned ? "&includeUnassigned=1" : ""}` : ""}`),

  getThemes: () => fetchAPI("/themes"),
  getTheme: (id: string) => fetchAPI(`/themes/${id}`),
  getSectors: () => fetchAPI("/sectors"),
  generateTheme: (data: { query?: string; sectorKey?: string; geography: string }) =>
    fetchAPI("/themes/generate", { method: "POST", body: JSON.stringify(data) }),
  getThemeFinancials: (themeId: string) => fetchAPI(`/themes/${themeId}/financials`),

  // Financial Data
  getCompaniesByPortfolio: () => fetchAPI("/companies/by-portfolio"),
  getBulkMetrics: (force?: boolean) => fetchAPI(`/companies/bulk-metrics${force ? "?force=1" : ""}`),
  getCompanyMetrics: (companyId: string) => fetchAPI(`/companies/${companyId}/metrics`),
  getCompanyNews: (companyId: string) => fetchAPI(`/companies/${companyId}/news`),
  getCompanyPeers: (companyId: string) => fetchAPI(`/companies/${companyId}/peers`),
  addPeer: (companyId: string, data: { peerName: string; peerTicker?: string }) =>
    fetchAPI(`/companies/${companyId}/peers`, { method: "POST", body: JSON.stringify(data) }),
  deletePeer: (id: string) =>
    fetchAPI(`/peers/${id}`, { method: "DELETE" }),
  getPeerComps: (companyId: string) => fetchAPI(`/companies/${companyId}/peer-comps`),
  getScreenerData: (companyId: string) => fetchAPI(`/companies/${companyId}/screener`),
  getScreenerPeers: (companyId: string) => fetchAPI(`/companies/${companyId}/screener-peers`),

  // Security Search
  searchSecurities: (q: string) => fetchAPI(`/search/securities?q=${encodeURIComponent(q)}`),
  getMetricsByTicker: (ticker: string, name?: string, market?: string) => {
    const params = new URLSearchParams({ ticker });
    if (name) params.set("name", name);
    if (market) params.set("market", market);
    return fetchAPI(`/metrics-by-ticker?${params.toString()}`);
  },

  // Bulk MF Import
  bulkMfImport: async (files: File[]) => {
    const formData = new FormData();
    for (const f of files) formData.append("file", f);
    const res = await fetch(`${API_BASE}/mutual-funds/bulk-import`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: "Upload failed" }));
      throw new Error(err.message);
    }
    return res.json();
  },
  bulkMfImportExcel: async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch(`${API_BASE}/mutual-funds/bulk-import-excel`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: "Upload failed" }));
      throw new Error(err.message);
    }
    return res.json();
  },
  bulkMfConfirm: (data: any) =>
    fetchAPI("/mutual-funds/bulk-confirm", { method: "POST", body: JSON.stringify(data) }),

  // Mutual Fund Data
  searchMutualFunds: (q: string) => fetchAPI(`/mf/search?q=${encodeURIComponent(q)}`),
  addMfForResearch: (data: { schemeName: string; schemeCode: number }) =>
    fetchAPI("/mf/research-add", { method: "POST", body: JSON.stringify(data) }),
  addEquityForResearch: (data: { name: string; ticker: string; exchange: string; market: string; currency: string }) =>
    fetchAPI("/equity/research-add", { method: "POST", body: JSON.stringify(data) }),
  getMfData: (companyId: string) => fetchAPI(`/companies/${companyId}/mf-data`),
  saveMfData: (companyId: string, data: any) =>
    fetchAPI(`/companies/${companyId}/mf-data`, { method: "POST", body: JSON.stringify(data) }),
  getMfPerformance: (companyId: string) => fetchAPI(`/companies/${companyId}/mf-performance`),
  linkMfScheme: (companyId: string, data: { schemeCode: number; schemeName: string }) =>
    fetchAPI(`/companies/${companyId}/mf-link-scheme`, { method: "POST", body: JSON.stringify(data) }),
  compareMfSchemes: (schemeCodes: string[]) =>
    fetchAPI("/mf/compare", { method: "POST", body: JSON.stringify({ schemeCodes }) }),
  suggestPeerFunds: (category: string, currentSchemeCode: string) =>
    fetchAPI("/mf/suggest-peers", { method: "POST", body: JSON.stringify({ category, currentSchemeCode }) }),
  saveMfPurchaseDate: (companyId: string, purchaseDate: string | null) =>
    fetchAPI(`/companies/${companyId}/mf-purchase-date`, { method: "POST", body: JSON.stringify({ purchaseDate }) }),
  getMfFundDetails: (companyId: string) => fetchAPI(`/companies/${companyId}/mf-fund-details`),
  getMfHoldings: (companyId: string) => fetchAPI(`/companies/${companyId}/mf-holdings`),
  getMfDecisionHoldings: (schemeCode: string, fundName: string) =>
    fetchAPI(`/mf-decision-engine/holdings/${encodeURIComponent(schemeCode)}?fundName=${encodeURIComponent(fundName)}`),
  autoPopulateMfData: (companyId: string) =>
    fetchAPI(`/companies/${companyId}/mf-auto-populate`, { method: "POST" }),
  getBulkMfData: () => fetchAPI("/mf-data/bulk"),
  getMfBenchmark: () => fetchAPI("/mf-data/benchmark"),
  bulkRefreshMfData: () => fetchAPI("/mf-data/bulk-refresh", { method: "POST" }),

  // Private Investments
  importPrivateInvestmentsExcel: async (file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch(`${API_BASE}/private-investments/import-excel`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: "Upload failed" }));
      throw new Error(err.message);
    }
    return res.json();
  },
  bulkCreatePrivateInvestments: (investments: any[]) =>
    fetchAPI("/private-investments/bulk-create", { method: "POST", body: JSON.stringify({ investments }) }),
  getPrivateInvestments: () => fetchAPI("/private-investments"),
  getPrivateInvestmentsSummary: (entityIds?: string[] | null, includeUnassigned = false) => {
    const params = new URLSearchParams();
    if (entityIds?.length) params.set("entityIds", entityIds.join(","));
    if (includeUnassigned) params.set("includeUnassigned", "1");
    return fetchAPI(`/private-investments/summary${params.size ? `?${params}` : ""}`);
  },
  getPrivateInvestment: (id: string) => fetchAPI(`/private-investments/${id}`),
  createPrivateInvestment: (data: any) =>
    fetchAPI("/private-investments", { method: "POST", body: JSON.stringify(data) }),
  updatePrivateInvestment: (id: string, data: any) =>
    fetchAPI(`/private-investments/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deletePrivateInvestment: (id: string) =>
    fetchAPI(`/private-investments/${id}`, { method: "DELETE" }),
  movePrivateInvestmentToPrivateEquity: (id: string) =>
    fetchAPI(`/private-investments/${id}/move-to-private-equity`, { method: "POST" }),

  // Private Equity Funds
  importPrivateEquity: async (file: File, password?: string) => {
    const formData = new FormData();
    formData.append("file", file);
    if (password) formData.append("password", password);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 100_000);
    try {
      const res = await fetch(`${API_BASE}/private-equity/import`, {
        method: "POST", body: formData, signal: controller.signal,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: "Upload failed" }));
        throw Object.assign(new Error(err.message), { code: err.code });
      }
      return await res.json();
    } catch (error) {
      if (controller.signal.aborted) throw Object.assign(
        new Error("Statement reading exceeded the processing limit. Retry the same file; nothing has been imported."),
        { code: "STATEMENT_PROCESSING_LIMIT" },
      );
      throw error;
    } finally {
      clearTimeout(timer);
    }
  },
  bulkCreatePrivateEquityFunds: (funds: any[], asOfDate: string | null) =>
    fetchAPI("/private-equity/bulk-create", { method: "POST", body: JSON.stringify({ funds, asOfDate }) }),
  getPrivateEquityFunds: () => fetchAPI("/private-equity"),
  getPrivateEquitySummary: () => fetchAPI("/private-equity/summary"),
  getPrivateEquityFund: (id: string) => fetchAPI(`/private-equity/${id}`),
  createPrivateEquityFund: (data: any) =>
    fetchAPI("/private-equity", { method: "POST", body: JSON.stringify(data) }),
  updatePrivateEquityFund: (id: string, data: any, original: Record<string, any>) =>
    savePrivateEquityFund(fetchAPI, id, data, original),
  deletePrivateEquityFund: (id: string) =>
    fetchAPI(`/private-equity/${id}`, { method: "DELETE" }),

  // Simulations
  getSimulations: () => fetchAPI("/simulations"),
  getSimulation: (id: string) => fetchAPI(`/simulations/${id}`),
  createSimulation: (data: any) =>
    fetchAPI("/simulations", { method: "POST", body: JSON.stringify(data) }),
  updateSimulation: (id: string, data: any) =>
    fetchAPI(`/simulations/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteSimulation: (id: string) =>
    fetchAPI(`/simulations/${id}`, { method: "DELETE" }),
  createSimulationHolding: (portfolioId: string, data: any) =>
    fetchAPI(`/simulations/${portfolioId}/holdings`, { method: "POST", body: JSON.stringify(data) }),
  updateSimulationHolding: (holdingId: string, data: any) =>
    fetchAPI(`/simulations/holdings/${holdingId}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteSimulationHolding: (holdingId: string) =>
    fetchAPI(`/simulations/holdings/${holdingId}`, { method: "DELETE" }),
  searchSimulationStock: (q: string) => fetchAPI(`/simulations/search-stock?q=${encodeURIComponent(q)}`),

  runMfDecisionEngine: () =>
    fetchAPI("/mf-decision-engine", { method: "POST" }),
  runMfDecisionEngineTopMarket: () =>
    fetchAPI("/mf-decision-engine/top-market", { method: "POST" }),

  getMfSnapshots: () => fetchAPI("/mf-snapshots"),
  getMfSnapshot: (id: string) => fetchAPI(`/mf-snapshots/${id}`),
  createMfSnapshot: (data: any) =>
    fetchAPI("/mf-snapshots", { method: "POST", body: JSON.stringify(data) }),
  updateMfSnapshot: (id: string, data: any) =>
    fetchAPI(`/mf-snapshots/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteMfSnapshot: (id: string) =>
    fetchAPI(`/mf-snapshots/${id}`, { method: "DELETE" }),
  compareMfSnapshots: (id1: string, id2: string) =>
    fetchAPI(`/mf-snapshots/compare/${id1}/${id2}`),

  getPmsCashFlows: (portfolioId: string) =>
    fetchAPI(`/portfolios/${portfolioId}/cash-flows`),
  createPmsCashFlow: (portfolioId: string, data: any) =>
    fetchAPI(`/portfolios/${portfolioId}/cash-flows`, { method: "POST", body: JSON.stringify(data) }),
  updatePmsCashFlow: (id: string, data: any) =>
    fetchAPI(`/cash-flows/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deletePmsCashFlow: (id: string) =>
    fetchAPI(`/cash-flows/${id}`, { method: "DELETE" }),
  getPmsRealIRR: (portfolioId: string) =>
    fetchAPI(`/portfolios/${portfolioId}/real-irr`),
  getPmsIndustrySchemes: () =>
    fetchAPI("/pms-industry-schemes"),
  getPeIndustryFunds: () =>
    fetchAPI("/pe-industry-funds"),
  createPmsIndustryScheme: (data: any) =>
    fetchAPI("/pms-industry-schemes", { method: "POST", body: JSON.stringify(data), headers: { "Content-Type": "application/json" } }),
  updatePmsIndustryScheme: (id: string, data: any) =>
    fetchAPI(`/pms-industry-schemes/${id}`, { method: "PATCH", body: JSON.stringify(data), headers: { "Content-Type": "application/json" } }),
  deletePmsIndustryScheme: (id: string) =>
    fetchAPI(`/pms-industry-schemes/${id}`, { method: "DELETE" }),
  bulkUpsertPmsIndustrySchemes: (schemes: any[]) =>
    fetchAPI("/pms-industry-schemes/bulk", { method: "POST", body: JSON.stringify({ schemes }), headers: { "Content-Type": "application/json" } }),

  getSectorHeatmap: () => fetchAPI("/market/sector-heatmap"),
  getEarningsCalendar: () => fetchAPI("/market/earnings"),

  getGoals: () => fetchAPI("/goals"),
  createGoal: (data: any) =>
    fetchAPI("/goals", { method: "POST", body: JSON.stringify(data) }),
  updateGoal: (id: string, data: any) =>
    fetchAPI(`/goals/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteGoal: (id: string) =>
    fetchAPI(`/goals/${id}`, { method: "DELETE" }),

  getStressScenarios: () => fetchAPI("/stress-scenarios"),
  createStressScenario: (data: any) =>
    fetchAPI("/stress-scenarios", { method: "POST", body: JSON.stringify(data) }),
  updateStressScenario: (id: string, data: any) =>
    fetchAPI(`/stress-scenarios/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteStressScenario: (id: string) =>
    fetchAPI(`/stress-scenarios/${id}`, { method: "DELETE" }),

  getRebalanceTargets: () => fetchAPI("/rebalance-targets"),
  createRebalanceTarget: (data: any) =>
    fetchAPI("/rebalance-targets", { method: "POST", body: JSON.stringify(data) }),
  updateRebalanceTarget: (id: string, data: any) =>
    fetchAPI(`/rebalance-targets/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteRebalanceTarget: (id: string) =>
    fetchAPI(`/rebalance-targets/${id}`, { method: "DELETE" }),

  getAuditEvents: (limit?: number) =>
    fetchAPI(`/audit-events${limit ? `?limit=${limit}` : ""}`),
  createAuditEvent: (data: any) =>
    fetchAPI("/audit-events", { method: "POST", body: JSON.stringify(data) }),

  getCorrelationMatrix: () => fetchAPI("/analytics/correlation"),
  getInsiderActivity: () => fetchAPI("/market/insider-activity"),

  getMfPerformanceTrackers: () => fetchAPI("/mf-performance-trackers"),
  getMfPerformanceTracker: (id: string) => fetchAPI(`/mf-performance-trackers/${id}`),
  createMfPerformanceTracker: (data: any) =>
    fetchAPI("/mf-performance-trackers", { method: "POST", body: JSON.stringify(data) }),
  deleteMfPerformanceTracker: (id: string) =>
    fetchAPI(`/mf-performance-trackers/${id}`, { method: "DELETE" }),
  getMfPerformanceCheckpoints: (trackerId: string) =>
    fetchAPI(`/mf-performance-trackers/${trackerId}/checkpoints`),
  runMfPerformanceCheckpoint: (trackerId: string) =>
    fetchAPI(`/mf-performance-trackers/${trackerId}/run-checkpoint`, { method: "POST" }),

  getPmsChurn: (fy: string) => fetchAPI(`/pms-churn?fy=${fy}`),
  createPmsChurn: (data: any) =>
    fetchAPI("/pms-churn", { method: "POST", body: JSON.stringify(data) }),
  updatePmsChurn: (id: string, data: any) =>
    fetchAPI(`/pms-churn/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deletePmsChurn: (id: string) =>
    fetchAPI(`/pms-churn/${id}`, { method: "DELETE" }),

  getMfManagerHistory: (companyId: string) =>
    fetchAPI(`/mf-manager-history/${companyId}`),
  addMfManagerHistoryEntry: (data: any) =>
    fetchAPI("/mf-manager-history", { method: "POST", body: JSON.stringify(data) }),
  deleteMfManagerHistoryEntry: (id: string) =>
    fetchAPI(`/mf-manager-history/${id}`, { method: "DELETE" }),

  // Stock Forecast
  getStockForecast: (ticker: string) => fetchAPI(`/forecast/${encodeURIComponent(ticker)}`),
  getConcalls: (ticker: string) => fetchAPI(`/concalls/${encodeURIComponent(ticker)}`),
  concallPdfUrl: (url: string) => `${API_BASE}/concalls/pdf?url=${encodeURIComponent(url)}`,
  getConcallSummary: (body: { summaryUrl: string; company?: string; date?: string }) =>
    fetchAPI(`/concalls/summary`, { method: "POST", body: JSON.stringify(body) }),
  uploadConcallSummary: async (file: File, meta?: { company?: string; date?: string }) => {
    const form = new FormData();
    form.append("file", file);
    if (meta?.company) form.append("company", meta.company);
    if (meta?.date) form.append("date", meta.date);
    const res = await fetch(`${API_BASE}/concalls/summary/upload`, { method: "POST", body: form });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(err.error || err.message || "Failed to generate summary");
    }
    return res.json();
  },

  // Forensic Accounting
  getForensicData: (ticker: string) => fetchAPI(`/forensic/${encodeURIComponent(ticker)}`),
};
