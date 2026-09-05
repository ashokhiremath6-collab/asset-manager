import type { Express, Request, Response, NextFunction } from "express";
import { resolveActiveTenantId, checkTenantRole, hasRole, assertRecordBelongsToTenant, withBankCashTenantDbContext, withTenantDbContext } from "./tenantContext";
import { requireSystemAdmin, checkSystemAdmin } from "./adminGuard";
import { bootstrapCanonicalData } from "./canonical-bootstrap";
import { retainDailyQuoteProvenance, type DailyQuote } from "./daily-quote";
import {
  insertSifMasterSchema,
  insertSifNavHistorySchema,
  insertSifHoldingsDisclosureSchema,
  insertSifDisclosureEventSchema,
  insertSifManagerHistorySchema,
  insertStressScenarioSchema,
  insertRealEstatePropertySchema,
  insertEquityLineHoldingSchema,
  bankCashAccounts,
  bankCashBalances,
  bankCashStatementImports,
  entities,
  pmsCashFlows,
  snapshots,
  equityHoldings,
  tradeTransactions,
  dbsStatementDocuments,
} from "@shared/schema";
import { z as sifZ } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { type Server } from "http";
import multer from "multer";
import passport from "passport";
import { storage } from "./storage";
import { db, pool } from "./db";
import { hashPassword } from "./auth";
import crypto from "crypto";
import { sendPasswordResetEmail } from "./email";
import { parseExcelBuffer, parseLenientNumber } from "./excel-parser";
import { tryParseWealthRegister, parseWealthRegisterPms, parseWealthRegisterRealEstate, parseWealthRegisterEquityBucket, parseWealthRegisterAlternatives, isLikelyNonHoldingText, looksLikeContractNoteSpreadsheet, type WealthRegisterResult, type WealthPmsMandate, type WealthAlternativeItem } from "./wealth-register-parser";
import {
  DBS_PDF_PROCESSING_LIMIT_CODE,
  tryParseWealthRegisterPdf,
} from "./wealth-register-pdf-parser";
import { dbsStatementReportingTotalsMatch } from "@shared/dbs-statement-totals";
import { convertDbsHoldingToInr, dbsStatementImportLockIdentity } from "./dbs-statement-import";
import { reconcileDbsPreviewGroup, scopeDbsEntityEvidence } from "./dbs-lrs-preview-reconciliation";
import { matchesWealthReconciliationReceipt, storeWealthReconciliationReceipt, validateWealthRegisterParseSession, type WealthRegisterParseSession } from "./wealth-register-session";
import { convertPdfToExcelBuffer } from "./pdf-parser";
import { unlockPdfIfNeeded, isPdfUpload } from "./pdf-unlock";
import { fetchScreenerConcallSummary, isScreenerSummaryUrl, summarizeUploadedTranscript, extractPdfText } from "./concall-summary";
import { generateAiForecast, type AiForecastContext, type ForensicSummary } from "./ai-forecast";
import { fetchExchangePdf } from "./exchange-pdf";
import { parseAiAnalysisRequest, loadTranscript } from "./ai-analysis-request";
import { parseScreenshot, parseMultipleScreenshots } from "./screenshot-parser";
import { parseBankStatement, type BankStatementExtracted } from "./bank-statement-parser";
import {
  bankParseSessionBelongsTo,
  convertBankCashRowsToInr,
  findExactBankAccountCandidate,
  latestBankBalancesByAccount,
} from "./bank-cash-domain";
import { persistBankStatementConfirmation } from "./bank-cash-store";
import { annotateHoldings, classifyImportedHolding } from "./asset-classifier";
import { acquirePortfolioWriteLock, currentStateSnapshots } from "./portfolio-write-lock";
import {
  activeDirectEquityScopeHeads,
  compareDirectEquityLedgerRows,
  isRebasableDirectEquityRow,
} from "./direct-equity-ledger-rebase";
import { sortSnapshotsByStatementDate } from "@shared/snapshot-date";
import { seedEntities, seedCompaniesFromHoldings, seedDefaultPortfolios, isNonResearchable } from "./seed-entities";
import { seedPmsIndustrySchemes } from "./pms-seed-data";
import { fetchApmiIndustryStats, refreshApmiStats } from "./apmi-data";
import { seedFamilyGroups } from "./seed-family-groups";
import { getStockMetrics, getStockNews, getCompanyNews, getMultipleStockMetrics, getMultipleStockProfiles, searchYahooFinance, getSectorPE, getScreenerData, getScreenerPeers, getYahooPeers, resolveYahooTicker, classifyMarketCap, detectMarket, isIndianTicker, getExchangeRate, getScreenerHistoricals, getYahooHistoricals, computeStockForecast, searchScreenerSlug, getScreenerConcalls, fetchForensicData, getScreenerShareholding, INDIA_LONG_RUN_EPS_CAGR, US_LONG_RUN_EPS_CAGR, ASIA_LONG_RUN_EPS_CAGR, type ScreenerPeer, type ScreenerHistoricals, type StockForecast, type AnalystForecast, type ScreenerShareholding, toYahooTicker } from "./financial-data";
import { convertQuotePrice, isLiveQuoteEligibleHolding, quoteSymbolForProviderTicker, resolveVerifiedQuoteSymbol } from "./live-quote-symbol";
import {
  loadSecurityQuoteResolver,
  resolveSecurityFromDatabase,
  type SecurityQuoteResolver,
} from "./security-master";
import { discoverAndPersistUnresolvedIndianSecurities } from "./security-identity-discovery";
import { computeAdvancedForecast, type Market } from "./forecastEngine";
import { makeResolveGroupForEntity, makeResolveGroupForName, bucketRowsByGroup, makeFreeTextNameMatcher, normalizeEntityName, familyPortfolioSliceKey } from "./familySummaryBucketing";
import { getScreenerTickerMap, getTickerSectorMap, getCompanyTickerMap } from "./seed-entities";
import { getThemeTemplate, AVAILABLE_SECTORS, SECTOR_TEMPLATES } from "./sector-templates";
import { buildMfLiveNavOverlay, computeMfLiveDelta, isAmfiNavDateStale, parseAmfiDate } from "./mfLiveNav";
import { getMarketClock, shouldRunEndOfDayRefresh, startEndOfDayScheduler } from "./eod-market-refresh";
import { classifyValuationSource, isValuationDateStale, latestValuationDate, type PortfolioValuationSource } from "./valuationFreshness";
import { cacheCasSession, computeFileHash, computeEntityMatchForCas, getCasSession, registerMfReconciliationRoutes } from "./mf-reconciliation-routes";
import { registerResearchReportRoutes } from "./research-reports-routes";
import {
  applyLrsCurrentView,
  selectDashboardSnapshotForScope,
  suppressSupersededDbsHoldings,
} from "./dashboard-snapshot-scope";
import {
  buildCanonicalRowSlices,
  applyCanonicalHoldingCorrections,
  canonicalPortfolioClass,
  canonicalSnapshotBaseValue,
  dedupeCurrentPortfolioEntries,
  isCurrentInsuranceInvestment,
  isCanonicalPortfolio,
  isCurrentPrivateEquity,
  isCurrentPrivateInvestment,
  isCurrentRealEstate,
  materializePortfolioHoldingOwners,
  projectCanonicalPortfolios,
  resolveCanonicalInrRates,
  selectCanonicalSnapshot,
  selectCanonicalOwnerSlices,
} from "./current-value-aggregation";
import { purchaseDateValidationError } from "./purchase-date-validation";
import { detectedInsuranceDocumentMime, insurancePolicyCreateValidationError, insurancePolicyValidationError } from "./insurance-policy-validation";
import { detectedRealEstateDocumentMime, REAL_ESTATE_DOCUMENT_CATEGORIES } from "./real-estate-vault";
import { insuranceInvestmentValue, resolvedInsurancePurpose } from "@shared/insurance-policy";
import {
  addDaysIso,
  aggregateRealizedGains,
  currentIndianFy,
  isValidIso,
  mergeUnrealizedChange,
  parseSnapshotAsOf,
  selectSnapshotOnOrBefore,
} from "./gains-statement";
import {
  buildBoundaryValuation,
  type BoundaryValuation,
  type EntityScope,
} from "./historical-gains-valuation";
import { matchesIdentitySafeEntityScope } from "@shared/entity-scope";
import { buildPeriodPerformanceReport, computePeriodCoverage } from "./period-performance";
import { buildDashboardBridge, DASHBOARD_ASSET_CLASS_LABELS } from "@shared/dashboard-bridge";
import { currentIstIsoDate } from "@shared/ist-date";
import { findUniqueContractNoteEntityName } from "@shared/contract-note-entity";
import { historyOnlyCorrectionErrors } from "./trade-history";
import { isEditableStockHistoryRow, reconcileStockHistory, sameStockHistoryVersion } from "@shared/stock-history-reconciliation";
import { selectPmsInceptionDate } from "./pms-inception";
import {
  buildHoldingLedgerCashFlows,
  holdingCashFlowIdentityKey,
  tradeCashFlowIdentityKey,
} from "./holding-xirr-cashflows";
import {
  calculatePrivateInvestmentMetrics,
  isManualPrivateInvestmentSource,
  normalizePrivateInvestmentPricing,
} from "@shared/private-investment-domain";
import {
  resolveSnapshotImportDate,
  sameDatedSnapshotExists,
  snapshotHoldingDedupKey,
  SnapshotImportPolicyError,
} from "./snapshot-import-policy";
import { searchMutualFunds, fetchNavHistory, calculateMfPerformance, searchAndMatchScheme, calculateMfComparison, findPurchaseDateFromScheme, findNavOnDate, calculateReturnSinceInceptionAsync, calculateBenchmarkReturns, suggestPeerFunds, fetchGrowwFundDetails, fetchMarketTopFunds, fetchMfHoldings, extractAmcIdentifier, seedBenchmarkCache, getCurrentBenchmarkData, fetchAmfiCurrentNavs, fetchAmfiSchemeMaster, getAmfiLatestNav, type BenchmarkReturns } from "./mf-data";
import { buildScorecard, invalidateScorecardCache } from "./scorecard";
import { computePmsCorpusXirrPct } from "./pms-corpus";
import { computeLiveHoldingMetrics } from "./live-holding-metrics";
import { canLegacyDirectHoldingUpdate, overlayHoldingRows, overlayHoldingRowSets, registerHoldingCorrectionRoutes } from "./holding-corrections";
import { DashboardResponseCache, dashboardScopeKey } from "./dashboard-response-cache";
import { stfTradeIdentityLockKey } from "./stf-trade";
import {
  destinationUnits,
  normalizeFundTransactionAction,
  oppositeFundAction,
  switchLinkState,
  type FundTransactionAction,
} from "./fund-transaction-domain";
import { runDecisionEngine, type FundInput } from "./mf-decision-engine";
import fs from "fs";
import path from "path";
import YahooFinanceDefault from "yahoo-finance2";
const YahooFinanceRoutes = (YahooFinanceDefault as any).default || YahooFinanceDefault;
const yahooFinanceRoutes = new YahooFinanceRoutes();

// Corrections are tenant-owned overlays. Keep source reads separate so imported
// rows remain evidence, while every page consumer receives effective values.
async function overlayHoldingRead(
  req: Request,
  tenantId: string,
  family: Parameters<typeof overlayHoldingRows>[2],
  rows: any[],
) {
  return withTenantDbContext((req.user as any).id, tenantId,
    tx => overlayHoldingRows(tx, tenantId, family, rows));
}

const dashboardResponseCache = new DashboardResponseCache<any>();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const INSURANCE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
const insuranceDocumentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: INSURANCE_DOCUMENT_MAX_BYTES, files: 1 } });
const receiveInsuranceDocument = (req: Request, res: Response, next: NextFunction) => {
  insuranceDocumentUpload.single("document")(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ message: `Document must not exceed ${INSURANCE_DOCUMENT_MAX_BYTES} bytes` });
    }
    return res.status(400).json({ message: err.message || "Invalid document upload" });
  });
};
const receiveRealEstateDocument = receiveInsuranceDocument;

type ContractNoteParseSession = {
  tenantId: string;
  userId: string;
  destinationLabel: string;
  entryMode: "APPLIED" | "HISTORY_ONLY";
  expiresAt: number;
  result: import("./contract-note-parser").ContractNoteParseResult;
};

const CONTRACT_NOTE_SESSION_TTL_MS = 30 * 60 * 1000;
const CONTRACT_NOTE_SESSION_LIMIT = 200;
const contractNoteParseSessions = new Map<string, ContractNoteParseSession>();

type CachedWealthRegisterParseSession = Omit<WealthRegisterParseSession, "expiresAt">;
const WEALTH_REGISTER_SESSION_TTL_MS = 30 * 60 * 1000;
const WEALTH_REGISTER_SESSION_LIMIT = 200;
const wealthRegisterParseSessions = new Map<string, WealthRegisterParseSession>();

function cacheWealthRegisterParseSession(session: CachedWealthRegisterParseSession): string {
  const now = Date.now();
  wealthRegisterParseSessions.forEach((cached, id) => {
    if (cached.expiresAt <= now) wealthRegisterParseSessions.delete(id);
  });
  while (wealthRegisterParseSessions.size >= WEALTH_REGISTER_SESSION_LIMIT) {
    const oldest = wealthRegisterParseSessions.keys().next().value;
    if (!oldest) break;
    wealthRegisterParseSessions.delete(oldest);
  }
  const id = crypto.randomUUID();
  wealthRegisterParseSessions.set(id, { ...session, expiresAt: now + WEALTH_REGISTER_SESSION_TTL_MS });
  return id;
}

function getWealthRegisterParseSession(id: string): WealthRegisterParseSession | null {
  const session = wealthRegisterParseSessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    wealthRegisterParseSessions.delete(id);
    return null;
  }
  return session;
}

function wealthRegisterReportDateToIso(reportDate: string | null): string {
  if (!reportDate) return new Date().toISOString().split("T")[0];
  if (/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return reportDate;
  const parsed = new Date(reportDate);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("The cached Wealth Register report date is invalid. Please upload the report again.");
  }
  return parsed.toISOString().slice(0, 10);
}

function dbsReconciliationTransactionsForGroup(
  group: { classification?: unknown; section?: unknown },
  rows: any[],
  selectedIds?: Set<string>,
): any[] {
  const selected = selectedIds
    ? rows.filter(row => selectedIds.has(row.canonicalRowId))
    : rows;
  const cashGroup = /\bcash\b/i.test(String(group.classification || group.section || ""));
  if (cashGroup) {
    return selected.filter(row => row.legKind === "CASH" || row.legKind === "FX");
  }
  const classification = String(group.classification || "").trim().toLowerCase();
  return selected.filter(row =>
    row.legKind === "SECURITY" &&
    String(row.classification || "").trim().toLowerCase() === classification);
}

function dbsPersistenceTransactionsForGroup(
  group: { classification?: unknown },
  rows: any[],
  selectedIds: Set<string>,
): any[] {
  const classification = String(group.classification || "").trim().toLowerCase();
  return rows.filter(row =>
    selectedIds.has(row.canonicalRowId) &&
    String(row.classification || "").trim().toLowerCase() === classification);
}

function dbsReconciliationRequestFingerprint(
  parseSessionId: string,
  selectedGroupKeys: string[],
  selectedTransactionRowIds: string[],
  entitySelections: Record<string, unknown>,
): string {
  const selectedGroups = [...selectedGroupKeys].sort();
  return crypto.createHash("sha256").update(JSON.stringify({
    parseSessionId,
    selectedGroups,
    selectedTransactionRowIds: [...selectedTransactionRowIds].sort(),
    entitySelections: selectedGroups.map(groupKey => [groupKey, entitySelections[groupKey] ?? null]),
  })).digest("hex");
}

function cacheContractNoteParseSession(session: Omit<ContractNoteParseSession, "expiresAt">): string {
  const now = Date.now();
  contractNoteParseSessions.forEach((cached, id) => {
    if (cached.expiresAt <= now) contractNoteParseSessions.delete(id);
  });
  while (contractNoteParseSessions.size >= CONTRACT_NOTE_SESSION_LIMIT) {
    const oldest = contractNoteParseSessions.keys().next().value;
    if (!oldest) break;
    contractNoteParseSessions.delete(oldest);
  }
  const id = crypto.randomUUID();
  contractNoteParseSessions.set(id, {
    ...session,
    expiresAt: now + CONTRACT_NOTE_SESSION_TTL_MS,
  });
  return id;
}

function getContractNoteParseSession(id: string): ContractNoteParseSession | null {
  const session = contractNoteParseSessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    contractNoteParseSessions.delete(id);
    return null;
  }
  return session;
}

// Parse an uploaded Excel/CSV/PDF into candidate real-estate property rows.
// Excel/CSV are mapped heuristically by header name; PDFs are extracted as text
// and passed to the LLM for structured extraction. Returns rows (not persisted).
async function parseRealEstateFile(buffer: Buffer, filename: string, mimetype: string): Promise<any[]> {
  const name = (filename || "").toLowerCase();
  const isPdf = mimetype.includes("pdf") || name.endsWith(".pdf");
  const isCsv = mimetype.includes("csv") || name.endsWith(".csv");
  const isExcel = mimetype.includes("sheet") || mimetype.includes("excel") || name.endsWith(".xlsx") || name.endsWith(".xls");

  const toNum = (v: any): number | null => {
    if (v == null || v === "") return null;
    const n = parseFloat(String(v).replace(/[₹$,\s]/g, ""));
    return isFinite(n) ? n : null;
  };

  if (isExcel) {
    // Asset Vantage "Wealth Register Report" is a multi-section report, not a
    // flat property table — extract its "Real Estate Direct Property" block.
    const wr = parseWealthRegisterRealEstate(buffer);
    if (wr && wr.properties.length > 0) {
      return wr.properties.map((p) => ({
        propertyName: p.propertyName,
        propertyType: "Direct Property",
        address: null,
        city: null,
        purchasePrice: p.purchasePrice,
        currentValue: p.currentValue,
        purchaseDate: p.valuationDate,
        area: null,
        ownership: p.entityName || null,
        rentalIncome: null,
        loanOutstanding: null,
        status: "Owned",
        notes: null,
        source: "Wealth Register Report",
      }));
    }
  }

  if (isCsv || isExcel) {
    const XLSX = await import("xlsx");
    const wb = XLSX.read(buffer, { type: "buffer" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) return [];
    const records: any[] = XLSX.utils.sheet_to_json(sheet, { defval: "" });
    const pick = (row: any, keys: string[]): any => {
      const lowered: Record<string, any> = {};
      for (const k of Object.keys(row)) lowered[k.toLowerCase().replace(/[^a-z0-9]/g, "")] = row[k];
      for (const key of keys) {
        const nk = key.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (lowered[nk] !== undefined && lowered[nk] !== "") return lowered[nk];
      }
      return "";
    };
    return records.map((row) => ({
      propertyName: String(pick(row, ["propertyName", "property", "name", "propertyname", "title"]) || "").trim(),
      propertyType: String(pick(row, ["propertyType", "type", "category"]) || "").trim() || null,
      address: String(pick(row, ["address", "location"]) || "").trim() || null,
      city: String(pick(row, ["city", "town"]) || "").trim() || null,
      purchasePrice: toNum(pick(row, ["purchasePrice", "purchase", "purchasevalue", "buyprice", "cost", "costprice"])),
      currentValue: toNum(pick(row, ["currentValue", "current", "currentprice", "marketvalue", "value", "presentvalue"])),
      purchaseDate: String(pick(row, ["purchaseDate", "date", "buydate", "dateofpurchase"]) || "").trim() || null,
      area: String(pick(row, ["area", "size", "sqft", "carpetarea"]) || "").trim() || null,
      ownership: String(pick(row, ["ownership", "share", "stake", "owned"]) || "").trim() || null,
      rentalIncome: toNum(pick(row, ["rentalIncome", "rent", "monthlyrent", "rental"])),
      loanOutstanding: toNum(pick(row, ["loanOutstanding", "loan", "mortgage", "outstanding"])),
      status: String(pick(row, ["status"]) || "").trim() || null,
      notes: String(pick(row, ["notes", "remarks", "comments"]) || "").trim() || null,
      source: `Import (${isCsv ? "CSV" : "Excel"})`,
    })).filter((r) => r.propertyName);
  }

  if (isPdf) {
    const { PDFParse } = await import("pdf-parse");
    let text = "";
    try {
      const parser = new PDFParse({ data: buffer });
      const result = await parser.getText();
      text = (result?.text || "").slice(0, 20000);
    } catch {
      text = "";
    }
    if (!text.trim()) throw new Error("Could not read text from PDF");
    const { openai } = await import("./replit_integrations/image/client");
    const response = await openai.chat.completions.create({
      model: "gpt-5",
      messages: [
        { role: "system", content: "You extract real-estate property holdings from documents. Return strict JSON only." },
        { role: "user", content: `Extract every real-estate property from the text below. Return JSON of the form {"rows":[{"propertyName":string,"propertyType":string|null,"address":string|null,"city":string|null,"purchasePrice":number|null,"currentValue":number|null,"purchaseDate":string|null,"area":string|null,"ownership":string|null,"rentalIncome":number|null,"loanOutstanding":number|null,"notes":string|null}]}. Amounts are plain numbers (strip currency symbols and commas). Use null when unknown. Only include actual properties.\n\nTEXT:\n${text}` },
      ],
      response_format: { type: "json_object" },
    });
    const content = response.choices[0]?.message?.content || "{}";
    let parsed: any = {};
    try { parsed = JSON.parse(content); } catch { parsed = {}; }
    const rows: any[] = Array.isArray(parsed.rows) ? parsed.rows : [];
    return rows.map((r) => ({
      propertyName: String(r.propertyName || "").trim(),
      propertyType: r.propertyType || null,
      address: r.address || null,
      city: r.city || null,
      purchasePrice: toNum(r.purchasePrice),
      currentValue: toNum(r.currentValue),
      purchaseDate: r.purchaseDate || null,
      area: r.area || null,
      ownership: r.ownership || null,
      rentalIncome: toNum(r.rentalIncome),
      loanOutstanding: toNum(r.loanOutstanding),
      status: null,
      notes: r.notes || null,
      source: "Import (PDF)",
    })).filter((r) => r.propertyName);
  }

  throw new Error("Unsupported file type. Upload a PDF, Excel (.xlsx), or CSV file.");
}

// Validation schema for real-estate write payloads. tenantId/userId are injected
// server-side (never trusted from the client) so they're omitted here. The monetary
// fields are overridden with plain numbers because drizzle-zod v0.7 caps `real`
// columns at 8,388,607, which would wrongly reject large property values (₹ crore).
const realEstateBodySchema = insertRealEstatePropertySchema
  .omit({ userId: true, tenantId: true })
  .extend({
    purchasePrice: sifZ.number().nullish(),
    currentValue: sifZ.number().nullish(),
    rentalIncome: sifZ.number().nullish(),
    loanOutstanding: sifZ.number().nullish(),
  });
const realEstateSellerBodySchema = sifZ.object({
  sellerName: sifZ.string().trim().min(1).max(300),
  acquisitionDate: sifZ.string().trim().max(40).nullish(),
  consideration: sifZ.number().nonnegative().nullish(),
  shareOrArea: sifZ.string().trim().max(200).nullish(),
  notes: sifZ.string().trim().max(2000).nullish(),
});
const realEstateDocumentMetadataSchema = sifZ.object({
  category: sifZ.enum(REAL_ESTATE_DOCUMENT_CATEGORIES),
  sellerId: sifZ.string().uuid().nullish(),
  title: sifZ.string().trim().max(300).nullish(),
  documentDate: sifZ.string().trim().max(40).nullish(),
  notes: sifZ.string().trim().max(2000).nullish(),
});

// Validation schema for shared equity line-holding write payloads
// (Promoter / IIFL / Short Term Funds).
// tenantId/userId/bucket are injected server-side (never trusted from the client)
// so they're omitted. Numeric fields use plain numbers to avoid drizzle-zod's
// 8,388,607 cap on `real` columns (₹ crore values exceed it).
const equityLineBodySchema = insertEquityLineHoldingSchema
  .omit({ userId: true, tenantId: true, bucket: true })
  .extend({
    quantity: sifZ.number().nullish(),
    avgCost: sifZ.number().nullish(),
    marketPrice: sifZ.number().nullish(),
    purchaseValue: sifZ.number().nullish(),
    currentValue: sifZ.number().nullish(),
    irrPct: sifZ.number().nullish(),
  });

// Parse an uploaded Excel/CSV into candidate equity line-holding rows for a
// given bucket. The Wealth Register report is handled first (its "Promoter
// Investment" / "IIFL Investments" subsection); otherwise fall back to a
// heuristic header-mapped Excel/CSV. Returns rows (not persisted).
async function parseEquityBucketFile(
  buffer: Buffer,
  filename: string,
  mimetype: string,
  bucket: "PROMOTER" | "IIFL" | "CASH" | "STF",
): Promise<any[]> {
  const name = (filename || "").toLowerCase();
  const isCsv = mimetype.includes("csv") || name.endsWith(".csv");
  const isExcel = mimetype.includes("sheet") || mimetype.includes("excel") || name.endsWith(".xlsx") || name.endsWith(".xls");
  if (!isCsv && !isExcel) {
    throw new Error("Unsupported file type. Upload an Excel (.xlsx) or CSV file.");
  }

  const toNum = (v: any): number | null => {
    if (v == null || v === "") return null;
    const n = parseFloat(String(v).replace(/[₹$,%\s]/g, ""));
    return isFinite(n) ? n : null;
  };

  if (isExcel) {
    const wr = parseWealthRegisterEquityBucket(buffer, bucket);
    if (wr && wr.holdings.length > 0) {
      return wr.holdings.map((h) => ({
        name: h.name,
        entityName: h.entityName || null,
        quantity: h.quantity,
        avgCost: h.avgCost,
        marketPrice: h.marketPrice,
        purchaseValue: h.purchaseValue,
        currentValue: h.currentValue,
        irrPct: h.irrPct,
        purchaseDate: h.valuationDate,
        notes: h.isSummary ? "Group total (report was exported collapsed — individual holdings not listed)" : null,
        source: "Wealth Register Report",
      }));
    }
  }

  const XLSX = await import("xlsx");
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return [];
  const records: any[] = XLSX.utils.sheet_to_json(sheet, { defval: "" });
  const pick = (row: any, keys: string[]): any => {
    const lowered: Record<string, any> = {};
    for (const k of Object.keys(row)) lowered[k.toLowerCase().replace(/[^a-z0-9]/g, "")] = row[k];
    for (const key of keys) {
      const nk = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (lowered[nk] !== undefined && lowered[nk] !== "") return lowered[nk];
    }
    return "";
  };
  return records.map((row) => ({
    name: String(pick(row, ["name", "company", "security", "holding", "scheme", "fund"]) || "").trim(),
    entityName: String(pick(row, ["entity", "owner", "entityname", "account"]) || "").trim() || null,
    quantity: toNum(pick(row, ["quantity", "qty", "units", "shares"])),
    avgCost: toNum(pick(row, ["avgcost", "averagecost", "cost", "buyprice", "costprice"])),
    marketPrice: toNum(pick(row, ["marketprice", "price", "cmp", "currentprice", "ltp"])),
    purchaseValue: toNum(pick(row, ["purchasevalue", "invested", "investment", "purchase", "costvalue"])),
    currentValue: toNum(pick(row, ["currentvalue", "current", "marketvalue", "value", "presentvalue"])),
    irrPct: toNum(pick(row, ["irr", "irrpct", "return", "xirr"])),
    purchaseDate: String(pick(row, ["purchasedate", "date", "valuationdate", "buydate"]) || "").trim() || null,
    source: `Import (${isCsv ? "CSV" : "Excel"})`,
  })).filter((r) => r.name);
}

type PersistedDailyQuotes = {
  resolverVersion?: number;
  marketDate?: string | null;
  attemptedMarketDate?: string | null;
  completedMarketDate?: string | null;
  navCompletedMarketDate?: string | null;
  refreshedAt: string | null;
  quotes: Record<string, DailyQuote>;
};

const LIVE_QUOTE_DB_CACHE_KEY = "daily_market_close_quotes";
const LIVE_QUOTE_RESOLVER_VERSION = 7;
const LIVE_QUOTE_RELOAD_MS = 10_000;
const liveQuoteCache = new Map<string, DailyQuote & { ts: number }>();
let liveQuoteCacheLoaded = false;
let liveQuoteCacheLoadPromise: Promise<void> | null = null;
let lastPersistedLiveQuoteLoadAt = 0;
let lastMarketRefreshDate: string | null = null;
let lastCompletedQuoteDate: string | null = null;
let lastCompletedNavDate: string | null = null;

function resolveDatabaseFirstQuoteSymbol(
  holding: any,
  resolver: SecurityQuoteResolver,
  market?: string | null,
): string | undefined {
  const security = resolveSecurityFromDatabase(holding, resolver);
  if (security) {
    if (security.status !== "listed" || !security.providerTicker) return undefined;
    return quoteSymbolForProviderTicker(security.providerTicker, security.market || market);
  }
  const verifiedTicker = resolveVerifiedQuoteSymbol(holding);
  return verifiedTicker ? quoteSymbolForProviderTicker(verifiedTicker, market) : undefined;
}

async function loadPersistedLiveQuotes(): Promise<void> {
  if (liveQuoteCacheLoaded && Date.now() - lastPersistedLiveQuoteLoadAt < LIVE_QUOTE_RELOAD_MS) return;
  if (liveQuoteCacheLoadPromise) return liveQuoteCacheLoadPromise;
  liveQuoteCacheLoadPromise = (async () => {
    try {
      const row = await storage.getSystemCache(LIVE_QUOTE_DB_CACHE_KEY);
      if (!row) return;
      const parsed = JSON.parse(row.value) as PersistedDailyQuotes;
      lastMarketRefreshDate = parsed.resolverVersion === LIVE_QUOTE_RESOLVER_VERSION
        ? parsed.attemptedMarketDate || parsed.marketDate || null
        : null;
      lastCompletedQuoteDate = parsed.completedMarketDate || parsed.marketDate || null;
      lastCompletedNavDate = parsed.navCompletedMarketDate || null;
      const ts = parsed.refreshedAt ? Date.parse(parsed.refreshedAt) : row.updatedAt.getTime();
      for (const [symbol, quote] of Object.entries(parsed.quotes || {})) {
        if (quote?.price > 0) {
          liveQuoteCache.set(symbol, {
            ...retainDailyQuoteProvenance(quote),
            ts: Number.isFinite(ts) ? ts : row.updatedAt.getTime(),
          });
        }
      }
      console.log(`[eod-market-data] Loaded ${liveQuoteCache.size} persisted closing quotes`);
    } catch (err: any) {
      console.warn("[eod-market-data] Could not load persisted quotes:", err?.message || err);
    } finally {
      liveQuoteCacheLoaded = true;
      lastPersistedLiveQuoteLoadAt = Date.now();
      liveQuoteCacheLoadPromise = null;
    }
  })();
  return liveQuoteCacheLoadPromise;
}

// Page requests only read the persisted end-of-day snapshot. They never wait
// for Yahoo Finance and fall back to statement values when no quote is saved.
async function getLiveQuotes(symbols: string[]): Promise<Record<string, DailyQuote>> {
  await loadPersistedLiveQuotes();
  const prices: Record<string, DailyQuote> = {};
  for (const s of Array.from(new Set(symbols))) {
    const cached = liveQuoteCache.get(s);
    if (cached) prices[s] = retainDailyQuoteProvenance(cached);
  }
  return prices;
}

async function loadCurrentPortfolioHoldingsAcrossOwners(portfolio: any): Promise<{
  latest: any;
  holdings: any[];
  partial?: boolean;
} | null> {
  const portfolioSnapshots = await storage.getSnapshotsByPortfolio(portfolio.id);
  const entries = await Promise.all(portfolioSnapshots.map(async (snapshot: any) => ({
    latest: snapshot,
    holdings: (await storage.getHoldingsBySnapshot(snapshot.id)).map((holding: any) => ({
      ...holding,
      __snapshotAsOfDate: snapshot.asOfDate || null,
    })),
  })));
  return selectDashboardSnapshotForScope(portfolio, entries, null, false);
}

async function getClosingExchangeRate(from: string, to: string): Promise<number> {
  const source = from.toUpperCase();
  const target = to.toUpperCase();
  if (source === target) return 1;
  const symbol = `${source}${target}=X`;
  const quote = (await getLiveQuotes([symbol]))[symbol];
  if (quote?.price && quote.price > 0) return quote.price;
  const fallback: Record<string, number> = {
    USDINR: 83.5,
    SGDINR: 62.5,
    EURINR: 91,
    GBPINR: 106,
  };
  return fallback[`${source}${target}`] || 1;
}

export async function fetchClosingQuotes(symbols: string[]): Promise<Record<string, DailyQuote>> {
  const prices: Record<string, DailyQuote> = {};
  const unique = Array.from(new Set(symbols));
  const batchSize = 25;
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    const indianSymbols = batch.filter((symbol) => /\.(?:NS|BO)$/i.test(symbol));
    // Screener is the primary source for Indian listed securities. This avoids
    // stale or incorrect Yahoo records for some BSE/SME securities while still
    // keeping every page request on the persisted database snapshot.
    for (let j = 0; j < indianSymbols.length; j += 3) {
      await Promise.all(indianSymbols.slice(j, j + 3).map(async (symbol) => {
        try {
          const screenerTicker = symbol.replace(/\.(?:NS|BO)$/i, "");
          for (let attempt = 0; attempt < 2 && !prices[symbol]; attempt++) {
            const screener = await getScreenerData(screenerTicker, {
              forceRefresh: true,
              timeoutMs: 8_000,
            });
            if (screener.currentPrice && screener.currentPrice > 0) {
              prices[symbol] = {
                price: screener.currentPrice,
                currency: "INR",
                source: "screener",
                observedAt: new Date().toISOString(),
              };
            } else if (attempt === 0) {
              await new Promise((resolve) => setTimeout(resolve, 500));
            }
          }
        } catch (err: any) {
          console.warn(`[eod-market-data] Screener quote failed for ${symbol}: ${err?.message || err}`);
        }
      }));
    }

    const yahooBatch = batch.filter((symbol) => !prices[symbol]);
    if (yahooBatch.length === 0) continue;
    try {
      const quotes: any = await Promise.race([
        yahooFinanceRoutes.quote(yahooBatch, {}, { validateResult: false }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("quote batch timeout")), 12000)),
      ]);
      const list = Array.isArray(quotes) ? quotes : [quotes];
      for (const q of list) {
        const price = q?.regularMarketPrice;
        const marketTime = q?.regularMarketTime instanceof Date
          ? q.regularMarketTime.getTime()
          : Date.parse(q?.regularMarketTime || "");
        const isFresh = Number.isFinite(marketTime) && Date.now() - marketTime <= 7 * 24 * 60 * 60 * 1000;
        if (q?.symbol && price && price > 0 && isFresh) {
          const currency = typeof q.currency === "string" ? q.currency.toUpperCase() : null;
          prices[q.symbol] = {
            price,
            currency,
            source: "yahoo",
            observedAt: Number.isFinite(marketTime) ? new Date(marketTime).toISOString() : undefined,
          };
        } else if (q?.symbol && price && price > 0 && !isFresh) {
          console.warn(`[eod-market-data] Ignoring stale quote for ${q.symbol}`);
        }
      }
    } catch (err: any) {
      console.error(`[eod-market-data] Yahoo quote batch failed (${yahooBatch.length} symbols): ${err?.message || err}`);
    }
  }
  return prices;
}

async function refreshClosingQuoteSnapshot(): Promise<{
  ok: true;
  fetched: number;
  expected: number;
  equityUpdates: Array<{ id: string; marketPrice: number; currentValue: number }>;
}> {
  await loadPersistedLiveQuotes();
  // Holdings without an explicit ticker depend on the company directory.
  // Share the initial seed promise so quote collection cannot race ahead of it.
  const [portfolios, promoterRows, iiflRows, securityResolver] = await Promise.all([
    storage.getPortfolios(),
    storage.getEquityLineHoldings("PROMOTER"),
    storage.getEquityLineHoldings("IIFL"),
    loadSecurityQuoteResolver(),
  ]);
  const symbolSet = new Set<string>();
  for (const portfolio of portfolios) {
    const currency = (portfolio.currency || "INR").toUpperCase();
    if (currency !== "INR") symbolSet.add(`${currency}INR=X`);
  }
  if (portfolios.some((portfolio: any) => portfolio.type === "FOREIGN_STOCKS")) {
    for (const currency of ["USD", "SGD", "EUR", "GBP"]) {
      symbolSet.add(`${currency}INR=X`);
    }
  }

  await Promise.all(portfolios
    .filter((portfolio: any) => ["DIRECT_EQUITY", "FOREIGN_STOCKS"].includes(portfolio.type))
    .map(async (portfolio: any) => {
      // Quote availability is independent of ownership and display scope.
      // Collect every eligible security present in the portfolio's snapshots;
      // routes decide later which current rows each user is allowed to see.
      const portfolioSnapshots = await storage.getSnapshotsByPortfolio(portfolio.id);
      const holdingsBySnapshot = await Promise.all(
        portfolioSnapshots.map((snapshot: any) => storage.getHoldingsBySnapshot(snapshot.id)),
      );
      for (const holdings of holdingsBySnapshot) {
        for (const holding of holdings) {
          if (!isLiveQuoteEligibleHolding(holding, portfolio.type)) continue;
          const symbol = resolveDatabaseFirstQuoteSymbol(holding, securityResolver, portfolio.market);
          if (symbol) symbolSet.add(symbol);
        }
      }
    }));

  const equityRows = [...promoterRows, ...iiflRows];
  const equityRowSymbols = new Map<string, string>();
  for (const row of equityRows) {
    if (!row.quantity || row.quantity <= 0) continue;
    const symbol = resolveDatabaseFirstQuoteSymbol(
      { ...row, companyName: row.name, market: "India" },
      securityResolver,
      "India",
    );
    if (symbol) {
      symbolSet.add(symbol);
      equityRowSymbols.set(row.id, symbol);
    }
  }

  const fetched = await fetchClosingQuotes(Array.from(symbolSet));
  const fetchedAt = Date.now();
  for (const [symbol, quote] of Object.entries(fetched)) {
    liveQuoteCache.set(symbol, { ...quote, ts: fetchedAt });
  }

  const equityUpdates: Array<{ id: string; marketPrice: number; currentValue: number }> = [];
  for (const row of equityRows) {
    const symbol = equityRowSymbols.get(row.id);
    const quote = symbol ? fetched[symbol] : undefined;
    const price = usableQuotePrice(quote, "INR");
    if (!price || !row.quantity) continue;
    equityUpdates.push({
      id: row.id,
      marketPrice: price,
      currentValue: Math.round(price * row.quantity * 100) / 100,
    });
  }

  return {
    ok: true,
    fetched: Object.keys(fetched).length,
    expected: symbolSet.size,
    equityUpdates,
  };
}

async function saveClosingQuoteSnapshot(
  marketDate: string,
  quoteCompleted: boolean,
  navCompleted: boolean,
): Promise<void> {
  const quotes: Record<string, DailyQuote> = {};
  liveQuoteCache.forEach((quote, symbol) => {
    quotes[symbol] = retainDailyQuoteProvenance(quote);
  });
  const payload: PersistedDailyQuotes = {
    resolverVersion: LIVE_QUOTE_RESOLVER_VERSION,
    attemptedMarketDate: marketDate,
    completedMarketDate: quoteCompleted ? marketDate : lastCompletedQuoteDate,
    navCompletedMarketDate: navCompleted ? marketDate : lastCompletedNavDate,
    refreshedAt: new Date().toISOString(),
    quotes,
  };
  await storage.setSystemCache(LIVE_QUOTE_DB_CACHE_KEY, JSON.stringify(payload));
  lastMarketRefreshDate = marketDate;
  if (quoteCompleted) lastCompletedQuoteDate = marketDate;
  if (navCompleted) lastCompletedNavDate = marketDate;
}
// Quote is only safe to apply when its currency matches the portfolio's
// display currency (unknown quote currency is rejected for non-INR portfolios;
// Indian NSE/BSE quotes are INR so a missing currency field defaults to INR).
function usableQuotePrice(
  q: { price: number; currency: string | null } | undefined,
  portfolioCurrency: string | null | undefined,
): number | undefined {
  return convertQuotePrice(q, portfolioCurrency, (symbol) => {
    const cached = liveQuoteCache.get(symbol);
    return cached ? { price: cached.price, currency: cached.currency } : undefined;
  });
}

// Parses snapshot as-of dates like "01-Jul-2026" into epoch ms (0 if unparseable).
function parseSnapshotDateMs(s: string | null | undefined): number {
  if (!s) return 0;
  const t = Date.parse(String(s).replace(/-/g, " "));
  return Number.isNaN(t) ? 0 : t;
}

// Deduplicates same-name portfolios of the same type across shared-group
// users (e.g. two users importing the same "Direct Equity" register), keeping
// the one whose latest snapshot is newest. Entity is part of the key for
// non-MF types because the same scheme name legitimately repeats across
// family entities (e.g. "Wallfort PMS" held by 4 entities); MUTUAL_FUND keeps
// its historical name-only dedup behavior.
const dedupePortfolioEntries = dedupeCurrentPortfolioEntries;

// Registers a full CRUD + import/parse route set for one equity bucket. The
// bucket is fixed server-side (never trusted from the client), satisfying the
// multi-tenant rules for tenant-owned data.
/**
 * Decrypt any password-protected PDF uploads in place (req.file / req.files),
 * trying the explicit `password` field first, then stored entity PANs.
 * Returns false (after sending a 400) when the PDF could not be unlocked.
 */
async function unlockReqPdfs(req: Request, res: Response, tenantId: string): Promise<boolean> {
  const list: Express.Multer.File[] = [
    ...(req.file ? [req.file] : []),
    ...(Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : []),
  ];
  for (const f of list) {
    if (!isPdfUpload(f.originalname, f.mimetype)) continue;
    try {
      f.buffer = await unlockPdfIfNeeded(f.buffer, tenantId, typeof req.body?.password === "string" ? req.body.password : undefined);
    } catch (err: any) {
      if (err?.code === "PASSWORD_REQUIRED") {
        res.status(400).json({ message: err.message, code: "PASSWORD_REQUIRED" });
        return false;
      }
      throw err;
    }
  }
  return true;
}

function registerEquityBucketRoutes(app: Express, prefix: string, bucket: "PROMOTER" | "IIFL" | "CASH" | "STF") {
  app.get(`${prefix}`, async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const rows = await storage.getEquityLineHoldings(bucket, undefined, tenantId);
    res.json(await overlayHoldingRead(req, tenantId, "equity_line", rows));
  });

  if (bucket === "STF") {
    app.post(`${prefix}/manual-transaction`, async (req: Request, res: Response) => {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const actorUserId = (req.user as any)?.id || "";
      const isBatch = Array.isArray(req.body?.transactions);
      if (isBatch) {
        const inputs: any[] = req.body.transactions;
        const fail = (row: number, message: string, status = 400) =>
          res.status(status).json({ message: `transactions[${row}]: ${message}`, row });
        if (!inputs.length) { fail(0, "at least one transaction is required"); return; }
        const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
        const tenantEntities = await storage.getEntities(undefined, tenantId);
        const rows: any[] = [];
        for (let index = 0; index < inputs.length; index++) {
          const input = inputs[index];
          if (!input || typeof input !== "object" || Array.isArray(input)) { fail(index, "transaction must be an object"); return; }
          const { holdingId, name, quantity, price, entityName, tradeDate } = input;
          const action = normalizeFundTransactionAction(input.action);
          if (!action) {
            fail(index, "action must be Subscription, Redemption, Switch In, Switch Out, or Dividend Received"); return;
          }
          const qty = Number(quantity);
          const px = price != null && price !== "" ? Number(price) : null;
          const dividendAmount = input.amount != null && input.amount !== "" ? Number(input.amount) : px;
          if (action !== "DIVIDEND" && (!Number.isFinite(qty) || qty <= 0)) { fail(index, "quantity must be a positive number"); return; }
          if (action === "DIVIDEND" && (!Number.isFinite(dividendAmount) || dividendAmount! <= 0)) {
            fail(index, "amount must be a positive number for Dividend Received"); return;
          }
          if (px != null && (!Number.isFinite(px) || px < 0)) { fail(index, "price must be a non-negative number"); return; }
          const date = typeof tradeDate === "string" && tradeDate ? tradeDate : todayIst;
          if (!isValidIso(date) || date > todayIst) { fail(index, "tradeDate must be a valid non-future date"); return; }
          const owner = typeof entityName === "string" ? entityName.trim() : "";
          const entity = owner ? tenantEntities.find(e => e.name.toLowerCase() === owner.toLowerCase()) : null;
          if (owner && !entity) { fail(index, "Invalid entity for this workspace"); return; }
          const rawPairId = input.switchPairId ?? input.pairId ?? input.pairedTransactionId;
          rows.push({
            index, action, holdingId, name: typeof name === "string" ? name.trim() : "",
            qty: action === "DIVIDEND" ? 0 : qty, px, dividendAmount, owner, entity, date,
            notes: typeof input.notes === "string" ? input.notes.trim() || null : null,
            pairId: rawPairId == null || rawPairId === "" ? null : String(rawPairId),
          });
        }
        const switchPairs = new Map<string, any[]>();
        for (const row of rows) {
          if (row.action !== "SWITCH_IN" && row.action !== "SWITCH_OUT") continue;
          // A lone switch leg is deliberately valid and visibly UNLINKED.  Only
          // rows carrying an explicit pair id are validated as a linked pair.
          if (!row.pairId) continue;
          const pair = switchPairs.get(row.pairId) || [];
          pair.push(row);
          switchPairs.set(row.pairId, pair);
        }
        for (const [pairId, pair] of Array.from(switchPairs.entries())) {
          const outgoing = pair.filter(row => row.action === "SWITCH_OUT");
          const incoming = pair.filter(row => row.action === "SWITCH_IN");
          if (pair.length !== 2 || outgoing.length !== 1 || incoming.length !== 1) {
            fail(pair[0].index, `switch pair '${pairId}' must contain exactly one SWITCH_OUT and one SWITCH_IN`); return;
          }
          const out = outgoing[0];
          const incomingRow = incoming[0];
          if (out.date !== incomingRow.date) {
            fail(incomingRow.index, `switch pair '${pairId}' must use the same tradeDate`); return;
          }
          if (out.px == null || out.px <= 0 || incomingRow.px == null || incomingRow.px <= 0) {
            fail(incomingRow.index, `switch pair '${pairId}' requires positive source and destination NAVs`); return;
          }
          incomingRow.qty = destinationUnits(out.qty, out.px, incomingRow.px);
        }
        class StfRowError extends Error {
          constructor(readonly row: number, readonly status: number, message: string) { super(message); }
        }
        try {
          const results = await withTenantDbContext(actorUserId, tenantId, async (tx) => {
            // Lock every affected position in a stable order before reading any balances.
            const preRows = await storage.getEquityLineHoldings("STF", undefined, tenantId, tx);
            const lockKeys = rows.map(row => stfTradeIdentityLockKey({
              tenantId,
              holding: row.holdingId ? preRows.find(h => h.id === row.holdingId) || null : null,
              requestedName: row.name || null,
              requestedEntityName: row.owner,
            })).sort();
            for (const key of Array.from(new Set(lockKeys))) {
              await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
            }
            const results: any[] = [];
            for (const row of rows) {
              const holdings = await storage.getEquityLineHoldings("STF", undefined, tenantId, tx);
              let existing = row.holdingId
                ? holdings.find(h => h.id === row.holdingId)
                : holdings.find(h => h.name.toLowerCase() === row.name.toLowerCase() &&
                    String(h.entityName || "").toLowerCase() === row.owner.toLowerCase());
              if (row.holdingId && !existing) throw new StfRowError(row.index, 404, "Short Term Fund holding not found");
              if (existing && row.owner && String(existing.entityName || "").toLowerCase() !== row.owner.toLowerCase()) {
                throw new StfRowError(row.index, 400, "Selected holding does not belong to the chosen entity");
              }
              const entity = existing?.entityName
                ? tenantEntities.find(e => e.name.toLowerCase() === String(existing!.entityName).toLowerCase()) || row.entity
                : row.entity;
              let ledgerPrice = row.px;
              let avgCostAtSale: number | null = null;
              let realizedGain: number | null = null;
              let resultHolding: any = null;
              if (row.action === "DIVIDEND") {
                if (!existing && !row.name) throw new StfRowError(row.index, 400, "name or holdingId is required for a dividend");
                resultHolding = existing || null;
              } else if (row.action === "BUY" || row.action === "SWITCH_IN") {
                if (!existing && !row.name) throw new StfRowError(row.index, 400, "name is required for a new holding");
                if (!existing && row.px == null) throw new StfRowError(row.index, 400, "price is required for a new holding");
                if (existing) {
                  const oldQty = existing.quantity || 0;
                  const unitCost = row.px ?? existing.avgCost ?? existing.marketPrice;
                  if (unitCost == null) throw new StfRowError(row.index, 400, "price is required when the holding has no existing cost");
                  ledgerPrice = unitCost;
                  const newQty = oldQty + row.qty;
                  const purchaseValue = (existing.purchaseValue ?? oldQty * (existing.avgCost || 0)) + row.qty * unitCost;
                  const marketPrice = existing.marketPrice ?? row.px ?? unitCost;
                  resultHolding = await storage.updateEquityLineHolding(existing.id, {
                    quantity: newQty, avgCost: purchaseValue / newQty, marketPrice, purchaseValue,
                    currentValue: newQty * marketPrice, irrPct: null, purchaseDate: existing.purchaseDate || row.date,
                  }, tx);
                } else {
                  const value = row.qty * row.px!;
                  resultHolding = await storage.createEquityLineHolding({
                    userId: actorUserId, tenantId, bucket: "STF", name: row.name, entityName: entity?.name || null,
                    quantity: row.qty, avgCost: row.px, marketPrice: row.px, purchaseValue: value, currentValue: value,
                    irrPct: null, purchaseDate: row.date, source: "Manual transaction", needsReview: false,
                  }, tx);
                }
              } else {
                if (!existing) throw new StfRowError(row.index, 400, "holdingId is required for a sale");
                const oldQty = existing.quantity || 0;
                if (row.qty > oldQty) throw new StfRowError(row.index, 400, `Cannot sell ${row.qty}: only ${oldQty} held`);
                avgCostAtSale = existing.avgCost ?? (existing.purchaseValue != null && oldQty ? existing.purchaseValue / oldQty : null);
                ledgerPrice = row.px ?? existing.marketPrice ?? null;
                realizedGain = ledgerPrice != null && avgCostAtSale != null ? (ledgerPrice - avgCostAtSale) * row.qty : null;
                const newQty = oldQty - row.qty;
                if (newQty <= 0) await storage.deleteEquityLineHolding(existing.id, tx);
                else {
                  const purchaseValue = existing.purchaseValue != null ? existing.purchaseValue * newQty / oldQty : null;
                  const marketPrice = existing.marketPrice ?? ledgerPrice;
                  resultHolding = await storage.updateEquityLineHolding(existing.id, {
                    quantity: newQty, purchaseValue, currentValue: marketPrice != null ? newQty * marketPrice : null, irrPct: null,
                  }, tx);
                }
              }
              const createdLedger = await storage.createTradeTransaction({
                tenantId, portfolioId: null, portfolioName: "Short Term Funds", portfolioType: "SHORT_TERM_FUNDS",
                entityId: entity?.id || null, entityName: entity?.name || existing?.entityName || null, action: row.action,
                name: existing?.name || row.name, ticker: existing?.ticker || null, isin: existing?.isin || null,
                exchange: existing?.exchange || null, series: existing?.series || null, assetType: "short_term_fund",
                quantity: row.qty, price: ledgerPrice,
                amount: row.action === "DIVIDEND" ? row.dividendAmount : (ledgerPrice != null ? row.qty * ledgerPrice : null),
                avgCostAtSale, realizedGain, currency: "INR", tradeDate: row.date, needsReview: false,
                notes: row.notes, switchPairId: row.pairId,
                switchLinkState: switchLinkState(row.action, row.pairId),
                appliedHoldingId: existing?.id || resultHolding?.id || null,
              }, tx);
              results.push({ transaction: createdLedger, holding: resultHolding, soldOut: (row.action === "SELL" || row.action === "SWITCH_OUT") && !resultHolding });
            }
            return results;
          });
          invalidateScorecardCache(tenantId);
          res.json({ ok: true, transactions: results });
        } catch (error) {
          if (error instanceof StfRowError) { fail(error.row, error.message, error.status); return; }
          throw error;
        }
        return;
      }

      const { action, holdingId, name, quantity, price, entityName, tradeDate } = req.body || {};
      if (action !== "BUY" && action !== "SELL") {
        res.status(400).json({ message: "action must be BUY or SELL" }); return;
      }
      const qty = Number(quantity);
      const px = price != null && price !== "" ? Number(price) : null;
      if (!isFinite(qty) || qty <= 0) {
        res.status(400).json({ message: "quantity must be a positive number" }); return;
      }
      if (px != null && (!isFinite(px) || px < 0)) {
        res.status(400).json({ message: "price must be a non-negative number" }); return;
      }
      const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const effectiveTradeDate = typeof tradeDate === "string" && tradeDate ? tradeDate : todayIst;
      if (!isValidIso(effectiveTradeDate) || effectiveTradeDate > todayIst) {
        res.status(400).json({ message: "tradeDate must be a valid non-future date" }); return;
      }

      const requestedOwner = typeof entityName === "string" ? entityName.trim() : "";
      const tenantEntities = await storage.getEntities(undefined, tenantId);
      const selectedEntity = requestedOwner
        ? tenantEntities.find((entity) => entity.name.toLowerCase() === requestedOwner.toLowerCase())
        : null;
      if (requestedOwner && !selectedEntity) {
        res.status(400).json({ message: "Invalid entity for this workspace" }); return;
      }

      const outcome = await withTenantDbContext(actorUserId, tenantId, async (tx) => {
        // Resolve an ID-addressed request only to derive its canonical position
        // identity, then lock and re-read. Name-addressed requests use the same
        // owner/name lock, preventing cross-form oversells and lost updates.
        const preLockRows = await storage.getEquityLineHoldings("STF", undefined, tenantId, tx);
        const preLockHolding = holdingId
          ? preLockRows.find((row) => row.id === holdingId)
          : null;
        if (holdingId && !preLockHolding) {
          res.status(404).json({ message: "Short Term Fund holding not found" }); return null;
        }
        const tradeLockKey = stfTradeIdentityLockKey({
          tenantId,
          holding: preLockHolding,
          requestedName: typeof name === "string" ? name : null,
          requestedEntityName: requestedOwner,
        });
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tradeLockKey}))`);

        const allRows = await storage.getEquityLineHoldings("STF", undefined, tenantId, tx);
        const requestedName = typeof name === "string" ? name.trim() : "";
        let existing = holdingId
          ? allRows.find((row) => row.id === holdingId)
          : allRows.find((row) =>
              row.name.toLowerCase() === requestedName.toLowerCase() &&
              String(row.entityName || "").toLowerCase() === requestedOwner.toLowerCase());

        if (holdingId && !existing) {
          res.status(404).json({ message: "Short Term Fund holding not found" }); return null;
        }
        if (existing && requestedOwner &&
            String(existing.entityName || "").toLowerCase() !== requestedOwner.toLowerCase()) {
          res.status(400).json({ message: "Selected holding does not belong to the chosen entity" }); return null;
        }

        // Existing holding identity is server-authoritative. A client cannot
        // mutate one row while writing another fund/owner into the audit ledger.
        const existingEntity = existing?.entityName
          ? tenantEntities.find((entity) =>
              entity.name.toLowerCase() === String(existing!.entityName).toLowerCase())
          : null;
        const effectiveEntity = existingEntity || selectedEntity;
        let ledgerName = existing?.name || requestedName;
        let avgCostAtSale: number | null = null;
        let realizedGain: number | null = null;
        let ledgerPrice = px;
        let resultHolding = null;

        if (action === "BUY") {
          if (!existing && !ledgerName) {
            res.status(400).json({ message: "name is required for a new holding" }); return null;
          }
          if (!existing && px == null) {
            res.status(400).json({ message: "price is required for a new holding" }); return null;
          }
          if (existing) {
            const oldQty = existing.quantity || 0;
            const unitCost = px ?? existing.avgCost ?? existing.marketPrice;
            if (unitCost == null) {
              res.status(400).json({ message: "price is required when the holding has no existing cost" }); return null;
            }
            ledgerPrice = unitCost;
            const newQty = oldQty + qty;
            const newPurchase = (existing.purchaseValue ?? oldQty * (existing.avgCost || 0)) + qty * unitCost;
            const marketPrice = existing.marketPrice ?? px ?? unitCost;
            const newCurrent = newQty * marketPrice;
            resultHolding = await storage.updateEquityLineHolding(existing.id, {
              quantity: newQty,
              avgCost: newQty > 0 ? newPurchase / newQty : null,
              marketPrice,
              purchaseValue: newPurchase,
              currentValue: newCurrent,
              irrPct: null,
              purchaseDate: existing.purchaseDate || effectiveTradeDate,
            }, tx);
          } else {
            const value = qty * px!;
            resultHolding = await storage.createEquityLineHolding({
              userId: actorUserId,
              tenantId,
              bucket: "STF",
              name: ledgerName,
              entityName: selectedEntity?.name || null,
              quantity: qty,
              avgCost: px,
              marketPrice: px,
              purchaseValue: value,
              currentValue: value,
              irrPct: null,
              purchaseDate: effectiveTradeDate,
              source: "Manual transaction",
              needsReview: false,
            }, tx);
          }
        } else {
          if (!existing) {
            res.status(400).json({ message: "holdingId is required for a sale" }); return null;
          }
          const oldQty = existing.quantity || 0;
          if (qty > oldQty) {
            res.status(400).json({ message: `Cannot sell ${qty}: only ${oldQty} held` }); return null;
          }
          avgCostAtSale = existing.avgCost ??
            (existing.purchaseValue != null && oldQty > 0 ? existing.purchaseValue / oldQty : null);
          ledgerPrice = px ?? existing.marketPrice ?? null;
          realizedGain = ledgerPrice != null && avgCostAtSale != null
            ? (ledgerPrice - avgCostAtSale) * qty
            : null;
          const newQty = oldQty - qty;
          if (newQty <= 0) {
            await storage.deleteEquityLineHolding(existing.id, tx);
          } else {
            const ratio = oldQty > 0 ? newQty / oldQty : 0;
            const newPurchase = existing.purchaseValue != null ? existing.purchaseValue * ratio : null;
            const valuationPrice = existing.marketPrice ?? ledgerPrice;
            const newCurrent = valuationPrice != null ? newQty * valuationPrice : null;
            resultHolding = await storage.updateEquityLineHolding(existing.id, {
              quantity: newQty,
              purchaseValue: newPurchase,
              currentValue: newCurrent,
              irrPct: null,
            }, tx);
          }
        }

        await storage.createTradeTransaction({
          tenantId,
          portfolioId: null,
          portfolioName: "Short Term Funds",
          portfolioType: "SHORT_TERM_FUNDS",
          entityId: effectiveEntity?.id || null,
          entityName: effectiveEntity?.name || existing?.entityName || null,
          action,
          name: ledgerName,
          ticker: existing?.ticker || null,
          isin: existing?.isin || null,
          exchange: existing?.exchange || null,
          series: existing?.series || null,
          assetType: "short_term_fund",
          quantity: qty,
          price: ledgerPrice,
          amount: ledgerPrice != null ? qty * ledgerPrice : null,
          avgCostAtSale,
          realizedGain,
          currency: "INR",
          tradeDate: effectiveTradeDate,
          needsReview: false,
        }, tx);

        return { holding: resultHolding, soldOut: action === "SELL" && !resultHolding };
      });

      if (!outcome) return;
      invalidateScorecardCache(tenantId);
      res.json({ ok: true, ...outcome });
    });
  }

  app.get(`${prefix}/:id`, async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const row = await storage.getEquityLineHolding(param(req, "id"));
    if (!row || row.bucket !== bucket) return res.status(404).json({ message: "Not found" });
    if (!assertRecordBelongsToTenant(row, tenantId, res)) return;
    res.json((await overlayHoldingRead(req, tenantId, "equity_line", [row]))[0]);
  });

  app.post(`${prefix}`, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const isBatch = Array.isArray(req.body?.holdings);
      const inputs: unknown[] = isBatch ? req.body.holdings : [req.body];
      if (inputs.length === 0) return res.status(400).json({ message: "No holdings to save" });
      if (inputs.length > 100) return res.status(400).json({ message: "A maximum of 100 holdings can be saved at once" });

      const parsedHoldings = [];
      for (let index = 0; index < inputs.length; index++) {
        const parsed = equityLineBodySchema.safeParse(inputs[index]);
        if (!parsed.success) {
          return res.status(400).json({
            message: isBatch ? `Invalid holding at row ${index + 1}` : "Invalid holding",
            row: isBatch ? index : undefined,
            errors: parsed.error.flatten(),
          });
        }
        const dateError = purchaseDateValidationError(parsed.data.purchaseDate);
        if (dateError) {
          return res.status(400).json({ message: isBatch ? `Row ${index + 1}: ${dateError}` : dateError, row: isBatch ? index : undefined });
        }
        parsedHoldings.push(parsed.data);
      }

      const userId = (req.user as any)?.id || "";
      const rows = await withTenantDbContext(userId, tenantId, async (tx) => {
        const created = [];
        for (const holding of parsedHoldings) {
          // This endpoint is manual entry; import routes persist their actual
          // statement source separately.  Marking it server-side makes later
          // legacy compatibility decisions reliable.
          created.push(await storage.createEquityLineHolding({ ...holding, source: "manual", bucket, userId, tenantId }, tx));
        }
        return created;
      });
      res.json(isBatch ? { holdings: rows, created: rows.length } : rows[0]);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  const updateBucketHolding = async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const existing = await storage.getEquityLineHolding(id);
      if (!existing || existing.bucket !== bucket) return res.status(404).json({ message: "Not found" });
      if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
      if (!canLegacyDirectHoldingUpdate("equity_line", existing)) {
        return res.status(409).json({ message: "Source-backed holdings cannot be overwritten; create a holding correction", correctionEndpoint: `/api/holding-corrections/equity_line/${id}` });
      }
      const parsed = equityLineBodySchema.partial().safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid holding", errors: parsed.error.flatten() });
      if ("purchaseDate" in parsed.data) {
        const dateError = purchaseDateValidationError(parsed.data.purchaseDate);
        if (dateError) return res.status(400).json({ message: dateError });
      }
      const row = await storage.updateEquityLineHolding(id, parsed.data);
      if (!row) return res.status(404).json({ message: "Not found" });
      res.json(row);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  };
  app.put(`${prefix}/:id`, updateBucketHolding);
  app.patch(`${prefix}/:id`, updateBucketHolding);

  app.delete(`${prefix}/:id`, async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const existing = await storage.getEquityLineHolding(id);
    if (!existing || existing.bucket !== bucket) return res.status(404).json({ message: "Not found" });
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await storage.deleteEquityLineHolding(id);
    res.json({ success: true });
  });

  app.delete(`${prefix}`, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const deleted = await storage.deleteAllEquityLineHoldings(bucket, tenantId);
      res.json({ success: true, deleted });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post(`${prefix}/import`, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = (req.user as any)?.id || "";
      const rows: any[] = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rows.length === 0) return res.status(400).json({ message: "No rows to import" });
      for (const row of rows) {
        const dateError = purchaseDateValidationError(row?.purchaseDate);
        if (dateError) return res.status(400).json({ message: dateError });
      }
      // A detailed (expanded) Wealth Register import supersedes any previously
      // imported collapsed group-total row for this bucket — remove those so
      // totals are not double-counted.
      const isGroupTotalNote = (n: any) => typeof n === "string" && n.startsWith("Group total");
      const importingDetail = rows.some(
        (r) => r?.source === "Wealth Register Report" && !isGroupTotalNote(r?.notes),
      );
      if (importingDetail) {
        const existing = await storage.getEquityLineHoldings(bucket, undefined, tenantId);
        for (const h of existing) {
          if (isGroupTotalNote(h.notes)) await storage.deleteEquityLineHolding(h.id);
        }
      }
      const created: any[] = [];
      for (const r of rows) {
        const parsed = equityLineBodySchema.safeParse({ ...r, name: String(r?.name || "").trim() });
        if (!parsed.success || !parsed.data.name) continue;
        created.push(await storage.createEquityLineHolding({ ...parsed.data, bucket, source: parsed.data.source || "Import", userId, tenantId }));
      }
      res.json({ imported: created.length, holdings: created });
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.post(`${prefix}/parse`, upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const file = req.file;
      if (!file) return res.status(400).json({ message: "No file uploaded" });
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const rows = await parseEquityBucketFile(file.buffer, file.originalname || "", file.mimetype || "", bucket);
      res.json({ rows });
    } catch (err: any) {
      res.status(400).json({ message: err.message || "Could not parse file" });
    }
  });
}

type BankParseSession = {
  tenantId: string;
  userId: string;
  statementHash: string;
  extracted: BankStatementExtracted;
  warnings: string[];
  expiresAt: number;
};
const bankParseSessions = new Map<string, BankParseSession>();
const BANK_PARSE_SESSION_TTL_MS = 30 * 60 * 1000;

function cacheBankParseSession(session: Omit<BankParseSession, "expiresAt">): string {
  const now = Date.now();
  bankParseSessions.forEach((cached, id) => { if (cached.expiresAt <= now) bankParseSessions.delete(id); });
  while (bankParseSessions.size >= 200) {
    const oldest = bankParseSessions.keys().next().value;
    if (!oldest) break;
    bankParseSessions.delete(oldest);
  }
  const id = crypto.randomUUID();
  bankParseSessions.set(id, { ...session, expiresAt: now + BANK_PARSE_SESSION_TTL_MS });
  return id;
}

function getBankParseSession(id: string): BankParseSession | null {
  const session = bankParseSessions.get(id);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) bankParseSessions.delete(id);
    return null;
  }
  return session;
}

const isoDate = sifZ.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bankMoney = sifZ.union([sifZ.string(), sifZ.number().finite()])
  .superRefine((value, context) => {
    if (typeof value === "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER / 100) {
      context.addIssue({
        code: sifZ.ZodIssueCode.custom,
        message: "Numeric balance is outside the exact two-decimal range; submit it as a decimal string",
      });
    }
  })
  .transform((value) => String(value).trim())
  .pipe(sifZ.string().regex(/^-?(?:0|[1-9]\d{0,17})(?:\.\d{1,2})?$/, "Balance must be an exact decimal with at most two fractional digits"));
const bankAccountBodySchema = sifZ.object({
  entityId: sifZ.string().min(1),
  bankName: sifZ.string().trim().min(1).max(250),
  accountType: sifZ.string().trim().min(1).max(100).optional(),
  accountNumber: sifZ.string().trim().min(1).max(200).nullable().optional(),
  crn: sifZ.string().trim().min(1).max(200).nullable().optional(),
  currency: sifZ.string().trim().length(3).optional(),
});
const bankAccountCreateSchema = bankAccountBodySchema.extend({
  openingBalance: bankMoney.optional(),
  balanceDate: isoDate.optional(),
  legacyHoldingId: sifZ.string().min(1).optional(),
});
const bankAccountPatchSchema = bankAccountBodySchema.partial().extend({
  latestBalance: bankMoney.optional(),
  balanceDate: isoDate.optional(),
}).superRefine((data, context) => {
  if ((data.latestBalance == null) !== (data.balanceDate == null)) {
    context.addIssue({
      code: sifZ.ZodIssueCode.custom,
      message: "Latest balance and balance date must be supplied together",
      path: data.latestBalance == null ? ["latestBalance"] : ["balanceDate"],
    });
  }
});
const bankConfirmSchema = bankAccountBodySchema.extend({
  sessionId: sifZ.string().uuid(),
  accountId: sifZ.string().uuid().optional(),
  accountType: sifZ.string().trim().min(1).max(100).nullable().optional(),
  currency: sifZ.string().trim().length(3),
  balanceDate: isoDate,
  latestBalance: bankMoney,
});

function maskIdentifier(value: string | null): string | null {
  if (!value) return null;
  return value.length <= 4 ? "•".repeat(value.length) : `${"•".repeat(Math.max(4, value.length - 4))}${value.slice(-4)}`;
}

async function tenantEntity(entityId: string, tenantId: string, client: any = db) {
  const [entity] = await client.select().from(entities).where(and(eq(entities.id, entityId), eq(entities.tenantId, tenantId)));
  return entity;
}

async function bankAccountSummaries(tenantId: string, includeLegacy: boolean, client: any) {
  const accounts = await client.select().from(bankCashAccounts)
    .where(eq(bankCashAccounts.tenantId, tenantId)).orderBy(desc(bankCashAccounts.updatedAt));
  const accountIds = accounts.map((a: any) => a.id);
  const balances = accountIds.length
    ? await client.select().from(bankCashBalances).where(and(eq(bankCashBalances.tenantId, tenantId), inArray(bankCashBalances.accountId, accountIds))).orderBy(desc(bankCashBalances.balanceDate), desc(bankCashBalances.createdAt))
    : [];
  const latest = latestBankBalancesByAccount(balances);
  const entityIds = Array.from(new Set<string>(accounts.map((a: any) => a.entityId)));
  const accountEntities = entityIds.length ? await client.select().from(entities).where(and(eq(entities.tenantId, tenantId), inArray(entities.id, entityIds))) : [];
  const names = new Map(accountEntities.map((e: any) => [e.id, e.name]));
  const rows = accounts.map((a: any) => {
    const balance = latest.get(a.id);
    return {
      id: a.id, legacy: false, entityId: a.entityId, entityName: names.get(a.entityId) || null,
      bankName: a.bankName, accountType: a.accountType, accountNumber: a.accountNumber,
      accountNumberMasked: maskIdentifier(a.accountNumber), crn: a.crn, crnMasked: maskIdentifier(a.crn),
      currency: a.currency, latestBalance: balance?.latestBalance ?? null, balanceDate: balance?.balanceDate ?? null,
      source: balance?.source || a.source,
    };
  });
  if (!includeLegacy) return rows;
  const converted = new Set(accounts.map((a: any) => a.legacyHoldingId).filter(Boolean));
  const holdings = await storage.getEquityLineHoldings("CASH", undefined, tenantId);
  const tenantEntities = await client.select().from(entities).where(eq(entities.tenantId, tenantId));
  const byExactName = new Map<string, any>();
  for (const entity of tenantEntities) {
    const key = entity.name.trim().toLowerCase();
    if (byExactName.has(key)) byExactName.set(key, null); else byExactName.set(key, entity);
  }
  for (const holding of holdings) {
    if (converted.has(holding.id)) continue;
    const resolved = holding.entityName ? byExactName.get(holding.entityName.trim().toLowerCase()) : null;
    rows.push({
      id: `legacy:${holding.id}`, legacy: true, entityId: resolved?.id || null, entityName: holding.entityName || null,
      bankName: holding.name, accountType: null, accountNumber: null, accountNumberMasked: null, crn: null, crnMasked: null,
      currency: holding.rawRowJson && typeof holding.rawRowJson === "object" ? (holding.rawRowJson as any).currency || "INR" : "INR",
      latestBalance: holding.currentValue == null ? null : Number(holding.currentValue).toFixed(2), balanceDate: holding.purchaseDate, source: holding.source || "legacy CASH",
    });
  }
  return rows;
}

function registerBankCashRoutes(app: Express) {
  app.get("/api/bank-cash", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = (req.user as any).id;
    res.json(await withBankCashTenantDbContext(userId, tenantId, (tx) => bankAccountSummaries(tenantId, true, tx)));
  });
  app.get("/api/bank-cash/:id", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = (req.user as any).id;
    const id = param(req, "id");
    if (id.startsWith("legacy:")) {
      const row = (await withBankCashTenantDbContext(userId, tenantId, (tx) => bankAccountSummaries(tenantId, true, tx)))
        .find((item: any) => item.id === id);
      return row ? res.json(row) : res.status(404).json({ message: "Not found" });
    }
    const summary = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
      const [account] = await tx.select().from(bankCashAccounts)
        .where(and(eq(bankCashAccounts.id, id), eq(bankCashAccounts.tenantId, tenantId)));
      if (!account) return null;
      const item = (await bankAccountSummaries(tenantId, false, tx)).find((row: any) => row.id === id);
      if (!item) return null;
      const balanceHistory = await tx.select({
        id: bankCashBalances.id,
        balanceDate: bankCashBalances.balanceDate,
        latestBalance: bankCashBalances.latestBalance,
        source: bankCashBalances.source,
        createdAt: bankCashBalances.createdAt,
      }).from(bankCashBalances)
        .where(and(eq(bankCashBalances.accountId, id), eq(bankCashBalances.tenantId, tenantId)))
        .orderBy(desc(bankCashBalances.balanceDate), desc(bankCashBalances.createdAt));
      return {
        ...item,
        balanceHistory,
      };
    });
    if (!summary) return res.status(404).json({ message: "Not found" });
    res.json(summary);
  });
  app.post("/api/bank-cash", async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const parsed = bankAccountCreateSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid bank account", errors: parsed.error.flatten() });
      const data = parsed.data; const userId = (req.user as any).id;
      if (data.legacyHoldingId) {
        const legacy = await storage.getEquityLineHolding(data.legacyHoldingId);
        if (!legacy || legacy.bucket !== "CASH" || legacy.tenantId !== tenantId) return res.status(400).json({ message: "Legacy cash holding not found" });
      }
      const summary = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
        if (!await tenantEntity(data.entityId, tenantId, tx)) throw new Error("Entity is not in the active tenant");
        const [created] = await tx.insert(bankCashAccounts).values({
          tenantId, entityId: data.entityId, bankName: data.bankName, accountType: data.accountType || "SAVINGS",
          accountNumber: data.accountNumber ?? null, crn: data.crn ?? null, currency: (data.currency || "INR").toUpperCase(),
          source: data.legacyHoldingId ? "legacy_conversion" : "manual", legacyHoldingId: data.legacyHoldingId ?? null, createdBy: userId,
        }).returning();
        if (data.openingBalance != null) await tx.insert(bankCashBalances).values({
          tenantId, accountId: created.id, balanceDate: data.balanceDate || new Date().toISOString().slice(0, 10),
          latestBalance: data.openingBalance, source: "manual_opening",
        });
        return (await bankAccountSummaries(tenantId, false, tx)).find((row: any) => row.id === created.id);
      });
      res.status(201).json(summary);
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.patch("/api/bank-cash/:id", async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id"); if (id.startsWith("legacy:")) return res.status(400).json({ message: "Convert legacy cash holdings before editing" });
      const parsed = bankAccountPatchSchema.safeParse(req.body);
      if (!parsed.success || Object.keys(parsed.data).length === 0) return res.status(400).json({ message: "Invalid bank account", errors: parsed.success ? undefined : parsed.error.flatten() });
      const userId = (req.user as any).id;
      const summary = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
        const { latestBalance, balanceDate, ...identityFields } = parsed.data;
        if (identityFields.entityId && !await tenantEntity(identityFields.entityId, tenantId, tx)) {
          throw new Error("Entity is not in the active tenant");
        }
        const accountPatch = {
          ...identityFields,
          ...(identityFields.currency ? { currency: identityFields.currency.toUpperCase() } : {}),
          updatedAt: new Date(),
        };
        const [updated] = await tx.update(bankCashAccounts).set(accountPatch)
          .where(and(eq(bankCashAccounts.id, id), eq(bankCashAccounts.tenantId, tenantId))).returning();
        if (!updated) return null;
        if (latestBalance != null && balanceDate) {
          await tx.insert(bankCashBalances).values({
            tenantId,
            accountId: id,
            latestBalance,
            balanceDate,
            source: "manual_update",
          });
        }
        return (await bankAccountSummaries(tenantId, false, tx)).find((row: any) => row.id === id) || null;
      });
      if (!summary) return res.status(404).json({ message: "Not found" });
      res.json(summary);
    } catch (err: any) { res.status(400).json({ message: err.message }); }
  });
  app.delete("/api/bank-cash/:id", async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id"); if (id.startsWith("legacy:")) return res.status(400).json({ message: "Legacy cash holdings cannot be deleted here" });
    const userId = (req.user as any).id;
    const deleted = await withBankCashTenantDbContext(userId, tenantId, (tx) => tx.delete(bankCashAccounts)
      .where(and(eq(bankCashAccounts.id, id), eq(bankCashAccounts.tenantId, tenantId)))
      .returning({ id: bankCashAccounts.id }));
    if (!deleted.length) return res.status(404).json({ message: "Not found" });
    res.json({ success: true });
  });
  app.post("/api/bank-cash/statement/parse", upload.single("file"), async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      if (!req.file) return res.status(400).json({ message: "No file uploaded" });
      // Hash the received bytes before a password-unlock transformation so the
      // same uploaded statement remains idempotent regardless of unlock path.
      const statementHash = crypto.createHash("sha256").update(req.file.buffer).digest("hex");
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const file = req.file; const parsed = await parseBankStatement(file.buffer, file.mimetype, file.originalname);
      const userId = (req.user as any).id;
      const { prior, candidateAccountId } = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
        const [priorImport] = await tx.select().from(bankCashStatementImports)
          .where(and(eq(bankCashStatementImports.tenantId, tenantId), eq(bankCashStatementImports.statementHash, statementHash)));
        if (priorImport) return { prior: priorImport, candidateAccountId: priorImport.accountId };
        const accounts = await tx.select().from(bankCashAccounts).where(eq(bankCashAccounts.tenantId, tenantId));
        const candidate = findExactBankAccountCandidate(accounts, parsed.extracted.accountNumber, parsed.extracted.crn);
        return { prior: null, candidateAccountId: candidate?.id || null };
      });
      const sessionId = cacheBankParseSession({ tenantId, userId, statementHash, extracted: parsed.extracted, warnings: parsed.warnings });
      res.json({ sessionId, extracted: parsed.extracted, warnings: parsed.warnings, candidateAccountId, duplicate: Boolean(prior) });
    } catch (err: any) { res.status(400).json({ message: err.message || "Could not parse statement" }); }
  });
  app.post("/api/bank-cash/statement/confirm", async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const parsed = bankConfirmSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid statement confirmation", errors: parsed.error.flatten() });
      const data = parsed.data; const userId = (req.user as any).id; const session = getBankParseSession(data.sessionId);
      if (!bankParseSessionBelongsTo(session, tenantId, userId)) return res.status(400).json({ message: "Statement parse session is missing, expired, or unavailable" });
      const result = await withBankCashTenantDbContext(userId, tenantId, async (tx) => {
        if (!await tenantEntity(data.entityId, tenantId, tx)) throw new Error("Entity is not in the active tenant");
        // A parse-time exact match is only a suggestion. The reviewed client
        // must explicitly send accountId before an existing account is updated.
        return persistBankStatementConfirmation(tx, {
          ...data,
          tenantId,
          userId,
          statementHash: session.statementHash,
        });
      });
      const summary = (await withBankCashTenantDbContext(userId, tenantId, (tx) => bankAccountSummaries(tenantId, false, tx)))
        .find((row: any) => row.id === result.accountId);
      res.json({ ...summary, duplicate: result.duplicate });
    } catch (err: any) { res.status(400).json({ message: err.message || "Could not confirm statement" }); }
  });
}

// Build identifier that is STABLE across server process restarts of the same deployment.
// Using Date.now() at process start caused false "new version" banners on every cold start
// or when the load balancer routed to a different instance. We now prefer (in order):
//   1. Replit deployment env vars (set by the deploy pipeline, stable per deploy)
//   2. mtime of package.json (changes only when code is rebuilt/redeployed)
//   3. process start time (last-resort fallback for purely local runs)
function computeServerBuildId(): string {
  const envId =
    process.env.REPLIT_DEPLOYMENT_ID ||
    process.env.REPL_DEPLOYMENT_ID ||
    process.env.REPLIT_DEPLOYMENT_VERSION ||
    process.env.DEPLOYMENT_ID ||
    process.env.GIT_COMMIT ||
    process.env.COMMIT_SHA;
  if (envId) return String(envId);
  try {
    const pkgPath = path.resolve(process.cwd(), "package.json");
    const mtimeMs = fs.statSync(pkgPath).mtimeMs;
    if (mtimeMs > 0) return `pkg-${Math.floor(mtimeMs)}`;
  } catch {}
  return `pid-${Date.now()}`;
}
const SERVER_BUILD_TIME = computeServerBuildId();
console.log(`[version] Server build id: ${SERVER_BUILD_TIME}`);

let bulkMetricsResultCache: { data: any[]; timestamp: number } | null = null;
const BULK_METRICS_RESULT_TTL = 5 * 60 * 1000;
let bulkMetricsRefreshing = false;

// Classification cache (mcap/sector/industry breakdown) — same stale-while-revalidate
// pattern, keyed per tenant so one tenant can never be served another's payload.
const classificationCacheByTenant = new Map<string, { data: any; timestamp: number }>();
const CLASSIFICATION_CACHE_TTL = 6 * 60 * 60 * 1000; // 6 hours — data rarely changes
const CLASSIFICATION_DB_CACHE_KEY = "dashboard_classification_result";
let classificationRefreshing = false;

async function buildMfFundInputs(userId?: string | string[], tenantId?: string): Promise<{ fundInputs: FundInput[]; skippedCount: number; skippedNames: string[]; deduplicatedNames: string[]; skippedFunds: { companyName: string; currentValue: number; investedValue: number; entityName: string | null }[] }> {
  const allPortfolios = tenantId ? await storage.getPortfolios(undefined, tenantId) : await storage.getPortfolios(userId);
  const mfPortfolios = allPortfolios.filter((p: any) => p.type === "MUTUAL_FUND");

  if (mfPortfolios.length === 0) {
    return { fundInputs: [], skippedCount: 0, skippedNames: [], deduplicatedNames: [], skippedFunds: [] };
  }

  const allSnapshots = tenantId
    ? await storage.getSnapshotsByTenantId(tenantId)
    : await storage.getSnapshotsByUserIds(typeof userId === "string" ? [userId] : (userId ?? []));
  const allEntities = tenantId ? await storage.getEntities(undefined, tenantId) : await storage.getEntities(userId);
  const entityMap: Record<string, string> = {};
  allEntities.forEach((e: any) => { entityMap[e.id] = e.name; });

  const latestSnapshotByPortfolio: Record<string, any> = {};
  for (const s of allSnapshots) {
    if (!s.portfolioId) continue;
    const portfolio = mfPortfolios.find((p: any) => p.id === s.portfolioId);
    if (!portfolio) continue;
    const existing = latestSnapshotByPortfolio[s.portfolioId];
    if (!existing || new Date(s.createdAt).getTime() > new Date(existing.createdAt).getTime()) {
      latestSnapshotByPortfolio[s.portfolioId] = s;
    }
  }

  const fundInputs: FundInput[] = [];
  const seenSchemes = new Set<string>();
  const allCompanies = await storage.getCompanies();
  let skippedCount = 0;
  const skippedNames: string[] = [];
  const deduplicatedNames: string[] = [];
  const skippedFunds: { companyName: string; currentValue: number; investedValue: number; entityName: string | null }[] = [];

  for (const portfolio of mfPortfolios) {
    const snapshot = latestSnapshotByPortfolio[portfolio.id];
    if (!snapshot) continue;

    const holdings = await storage.getHoldingsBySnapshot(snapshot.id);
    const entityName = portfolio.entityId ? entityMap[portfolio.entityId] || null : null;

    for (const h of holdings) {
      // Skip REITs, InvITs and other non-MF instruments held in MF portfolio accounts
      const hIsin: string | undefined = h.rawRowJson?.isin || h.ticker || undefined;
      if (hIsin && !hIsin.startsWith("INF")) {
        console.log(`[mf-decision] Skipping non-MF holding "${h.companyName}" (ISIN: ${hIsin}) — REIT/InvIT/equity`);
        continue;
      }

      // Exact name match only — broad "includes" causes wrong company → wrong scheme code
      const holdingNameLower = h.companyName.toLowerCase().trim();
      const company = allCompanies.find((c: any) =>
        c.name.toLowerCase().trim() === holdingNameLower ||
        (h.ticker && c.ticker === h.ticker)
      );

      let schemeCode: string | null = null;
      let storedFundManager: string | null = null;
      let storedManagerSince: string | null = null;
      let cachedReturn1y: number | null = null;
      let cachedReturn3y: number | null = null;
      let cachedReturn5y: number | null = null;
      let cachedSharpe: number | null = null;
      let cachedSortino: number | null = null;
      let cachedMaxDD: number | null = null;
      let cachedStdDev: number | null = null;
      if (company) {
        const mfData = await storage.getMutualFundData(company.id);
        // Only accept numeric AMFI codes — reject ISINs stored as scheme codes
        if (mfData?.schemeCode && !/^INF/i.test(mfData.schemeCode)) {
          schemeCode = mfData.schemeCode;
        }
        storedFundManager = mfData?.fundManager || null;
        cachedReturn1y = mfData?.return1y ?? null;
        cachedReturn3y = mfData?.return3y ?? null;
        cachedReturn5y = mfData?.return5y ?? null;
        cachedSharpe = mfData?.sharpeRatio ?? null;
        cachedSortino = (mfData as any)?.sortinoRatio ?? null;
        cachedMaxDD = mfData?.maxDrawdown ?? null;
        cachedStdDev = mfData?.stdDeviation ?? null;
      }

      if (!schemeCode) {
        try {
          const match = await searchAndMatchScheme(h.companyName);
          if (match) {
            schemeCode = String(match.schemeCode);
            if (company) {
              await storage.upsertMutualFundData({
                companyId: company.id,
                schemeCode,
                fundHouse: null,
                category: null,
              });
            }
            console.log(`[mf-decision] Auto-resolved scheme for "${h.companyName}": ${schemeCode}`);
          }
        } catch (e) {
          console.warn(`[mf-decision] Failed to auto-resolve scheme for "${h.companyName}":`, e);
        }
      }

      if (!schemeCode) {
        skippedCount++;
        if (!skippedNames.includes(h.companyName)) {
          skippedNames.push(h.companyName);
        }
        skippedFunds.push({
          companyName: h.companyName,
          currentValue: h.currentValue ?? 0,
          investedValue: h.purchaseValue ?? 0,
          entityName,
        });
        console.warn(`[mf-decision] Skipping "${h.companyName}" - no scheme code found`);
        continue;
      }
      if (seenSchemes.has(schemeCode)) {
        const existing = fundInputs.find(f => f.schemeCode === schemeCode);
        if (existing) {
          existing.currentValue = (existing.currentValue ?? 0) + (h.currentValue ?? 0);
          existing.investedValue = (existing.investedValue ?? 0) + (h.purchaseValue ?? 0);
          existing.units = (existing.units ?? 0) + (h.quantity ?? 0);
        }
        if (!deduplicatedNames.includes(h.companyName)) {
          deduplicatedNames.push(h.companyName);
        }
        continue;
      }
      seenSchemes.add(schemeCode);

      fundInputs.push({
        companyId: company?.id || "",
        companyName: h.companyName,
        schemeCode,
        portfolioName: portfolio.name,
        entityName,
        currentValue: h.currentValue ?? null,
        investedValue: h.purchaseValue ?? null,
        units: h.quantity ?? null,
        purchaseDate: null,
        fundManager: storedFundManager,
        managerSince: storedManagerSince,
        cachedReturn1y,
        cachedReturn3y,
        cachedReturn5y,
        cachedSharpe,
        cachedSortino,
        cachedMaxDD,
        cachedStdDev,
      });
    }
  }

  return { fundInputs, skippedCount, skippedNames, deduplicatedNames, skippedFunds };
}

async function validateAndFixSchemeCodeMappings() {
  try {
    const allCompanies = await storage.getCompanies();
    const mfCompanies = allCompanies.filter((c: any) =>
      c.name.toLowerCase().includes("fund") || c.name.toLowerCase().includes("etf")
    );
    let fixedCount = 0;
    for (const company of mfCompanies) {
      const mfData = await storage.getMutualFundData(company.id);
      if (!mfData?.schemeCode) continue;

      const inputAmc = extractAmcIdentifier(company.name);
      if (!inputAmc) continue;

      try {
        const resp = await fetch(`https://api.mfapi.in/mf/${mfData.schemeCode}`);
        if (!resp.ok) continue;
        const data = await resp.json();
        const schemeName = data?.meta?.scheme_name;
        if (!schemeName) continue;

        const schemeAmc = extractAmcIdentifier(schemeName);
        if (!schemeAmc || inputAmc !== schemeAmc) {
          console.log(`[scheme-fix] MISMATCH: "${company.name}" (${mfData.schemeCode}) → API says "${schemeName}" (AMC: ${schemeAmc}). Clearing scheme code for re-resolution.`);
          await storage.upsertMutualFundData({
            companyId: company.id,
            schemeCode: "",
            fundHouse: null,
            category: null,
          });
          fixedCount++;
        }
      } catch (e) {
      }
    }
    if (fixedCount > 0) {
      console.log(`[scheme-fix] Fixed ${fixedCount} mismatched scheme codes. They will be re-resolved on next engine run.`);
    }
  } catch (e) {
    console.warn("[scheme-fix] Validation failed:", e);
  }
}

function parseNseDate(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length === 3) {
    const months: Record<string, string> = {
      Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06",
      Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
    };
    const day = parts[0].padStart(2, "0");
    const month = months[parts[1]] || "01";
    const year = parts[2];
    return `${year}-${month}-${day}`;
  }
  return dateStr;
}

function param(req: Request, name: string): string {
  const val = req.params[name];
  return Array.isArray(val) ? val[0] : val;
}

async function resolveEntityId(entityName: string, userId?: string, tenantId?: string, tx?: any): Promise<{ entityId: string | null; needsReview: boolean }> {
  if (!entityName) return { entityId: null, needsReview: true };

  const allEntities = await storage.getEntities(tenantId ? undefined : userId, tenantId, tx);
  const direct = allEntities.find(
    (e) => e.name.toLowerCase() === entityName.toLowerCase()
  );
  if (direct) return { entityId: direct.id, needsReview: false };

  const allowedEntityIds = new Set(allEntities.map((entity) => entity.id));
  const allAliases = (await storage.getEntityAliases(tx)).filter(
    (alias) => allowedEntityIds.has(alias.entityId),
  );
  const aliasMatch = allAliases.find(
    (a) => a.alias.toLowerCase() === entityName.toLowerCase()
  );
  if (aliasMatch) return { entityId: aliasMatch.entityId, needsReview: false };

  const stopWords = new Set(["family", "trust", "group", "holdings", "investments", "portfolio", "fund", "funds", "huf", "account", "pvt", "ltd", "private", "limited"]);
  const meaningfulWords = (name: string) => name.toLowerCase().split(/\s+/).filter(w => !stopWords.has(w) && w.length > 1);

  const inputMeaningful = meaningfulWords(entityName);
  if (inputMeaningful.length > 0) {
    let bestMatch: { entity: typeof allEntities[0]; score: number } | null = null;
    for (const e of allEntities) {
      const entityMeaningful = meaningfulWords(e.name);
      if (entityMeaningful.length === 0) continue;
      const overlap = inputMeaningful.filter(w => entityMeaningful.includes(w)).length;
      const score = overlap / Math.max(inputMeaningful.length, entityMeaningful.length);
      if (score >= 0.8 && (!bestMatch || score > bestMatch.score)) {
        bestMatch = { entity: e, score };
      }
    }
    if (bestMatch) return { entityId: bestMatch.entity.id, needsReview: false };
  }

  // Check for a seed entity with null tenantId that has the same name — claim it
  // rather than creating a duplicate. This prevents the seedEntities() + import
  // race that produces two rows with the same name once backfill runs.
  if (tenantId) {
    const { isNull: _isNull, eq: _eq } = await import("drizzle-orm");
    const { entities: _entities } = await import("@shared/schema");
    const client = tx ?? db;
    const unassigned = await client.select().from(_entities).where(_isNull(_entities.tenantId));
    const seedNameMatch = unassigned.find(
      (e) => e.name.toLowerCase() === entityName.toLowerCase()
    );
    if (seedNameMatch) {
      await client.update(_entities).set({ tenantId }).where(_eq(_entities.id, seedNameMatch.id));
      return { entityId: seedNameMatch.id, needsReview: false };
    }
  }

  // No match found — auto-create the entity so data isn't lost
  const newEntity = await storage.createEntity({ name: entityName, userId, tenantId }, tx);
  return { entityId: newEntity.id, needsReview: false };
}

// Build a map of user-entered purchase dates from a portfolio's latest snapshot,
// keyed by ISIN (from rawRowJson) and by lowercased company/scheme name.
// Used by CAS re-imports so new snapshots don't erase dates the user typed in.
const AMBIGUOUS = Symbol("ambiguous");
type PriorHoldingCarry = {
  // Purchase dates: keep the original permissive semantics — keyed by ISIN and
  // by name, only rows that HAVE a date are indexed (a folio-only row can
  // never erase a saved date), last write wins as before.
  dates: Map<string, string>;
  // Folios: identity-safe. ISIN → folio only when that ISIN is unambiguous;
  // name → folio only when the name is unique among prior rows AND that row
  // had no ISIN (used only for incoming rows that also lack an ISIN).
  foliosByIsin: Map<string, string | typeof AMBIGUOUS>;
  foliosByName: Map<string, { folio: string; hadIsin: boolean } | typeof AMBIGUOUS>;
};

function emptyPriorCarry(): PriorHoldingCarry {
  return { dates: new Map(), foliosByIsin: new Map(), foliosByName: new Map() };
}

async function buildPriorPurchaseDateMap(portfolioId: string): Promise<PriorHoldingCarry> {
  const carry = emptyPriorCarry();
  const snaps = await storage.getSnapshotsByPortfolio(portfolioId);
  const latest = snaps[0];
  if (!latest) return carry;
  const holdings = await storage.getHoldingsBySnapshot(latest.id);
  for (const h of holdings) {
    const isin = (h.rawRowJson as any)?.isin;
    const isinKey = isin ? String(isin).toUpperCase() : null;
    const nameKey = h.companyName ? h.companyName.trim().toLowerCase() : null;
    if (h.purchaseDate) {
      if (isinKey) carry.dates.set(`isin:${isinKey}`, h.purchaseDate);
      if (nameKey) carry.dates.set(`name:${nameKey}`, h.purchaseDate);
    }
    if (h.accountId) {
      if (isinKey) {
        const prev = carry.foliosByIsin.get(isinKey);
        if (prev !== undefined && prev !== h.accountId) carry.foliosByIsin.set(isinKey, AMBIGUOUS);
        else carry.foliosByIsin.set(isinKey, h.accountId);
      }
      if (nameKey) {
        const prev = carry.foliosByName.get(nameKey);
        if (prev !== undefined && (prev === AMBIGUOUS || prev.folio !== h.accountId)) {
          carry.foliosByName.set(nameKey, AMBIGUOUS);
        } else {
          carry.foliosByName.set(nameKey, { folio: h.accountId, hadIsin: !!isinKey });
        }
      }
    } else if (nameKey && carry.foliosByName.has(nameKey)) {
      // A same-name row without a folio makes the name match ambiguous.
      carry.foliosByName.set(nameKey, AMBIGUOUS);
    }
  }
  return carry;
}

function lookupPriorPurchaseDate(
  carry: PriorHoldingCarry,
  isin: string | null | undefined,
  name: string | null | undefined,
): string | null {
  if (isin) {
    const byIsin = carry.dates.get(`isin:${String(isin).toUpperCase()}`);
    if (byIsin) return byIsin;
  }
  if (name) {
    const byName = carry.dates.get(`name:${name.trim().toLowerCase()}`);
    if (byName) return byName;
  }
  return null;
}

// Folio carry-forward is stricter than dates: an incoming row WITH an ISIN only
// inherits a folio when that exact ISIN matched unambiguously (never by name —
// a renamed/reissued scheme must not steal another holding's folio). An
// incoming row WITHOUT an ISIN may fall back to a unique name match only when
// the prior row also had no ISIN.
function lookupPriorFolio(
  carry: PriorHoldingCarry,
  isin: string | null | undefined,
  name: string | null | undefined,
): string | null {
  if (isin) {
    const byIsin = carry.foliosByIsin.get(String(isin).toUpperCase());
    return typeof byIsin === "string" ? byIsin : null;
  }
  if (name) {
    const byName = carry.foliosByName.get(name.trim().toLowerCase());
    if (byName && byName !== AMBIGUOUS && !byName.hadIsin) return byName.folio;
  }
  return null;
}

// ─── Equity snapshot purchase-date carry-forward ────────────────────────────
// Direct-stock snapshots are re-imported wholesale from Excel, which erases
// purchase dates the user typed in by hand. Build an entity-aware map of the
// non-null purchase dates in the portfolio's IMMEDIATELY PRECEDING snapshot
// only — a stock absent from the previous snapshot was sold, and its old date
// must never be resurrected onto a later repurchase. Keys use resolved
// entityId (tenant-scoped), never display names; any conflicting duplicate is
// marked ambiguous and skipped rather than guessed.
type EquityPriorDates = {
  lookup: (entityId: string | null | undefined, name: string | null | undefined, ticker: string | null | undefined) => string | null;
};

async function buildEquityPriorDateMap(
  portfolioId: string,
  excludeSnapshotId?: string,
  beforeCreatedAt?: Date | string | null,
): Promise<EquityPriorDates> {
  const nk = (s: string | null | undefined) => (s || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");

  const cutoff = beforeCreatedAt ? new Date(beforeCreatedAt).getTime() : null;
  const prevSnap = (await storage.getSnapshotsByPortfolio(portfolioId))
    .filter((s: any) => s.id !== excludeSnapshotId
      && (cutoff == null || new Date(s.createdAt).getTime() < cutoff))
    .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];

  // exact: entityId+identity → date | AMBIGUOUS (duplicate lots with different
  // dates). loose: identity-only, usable ONLY for entity-less incoming rows —
  // tracks whether every contributing prior row was also entity-less.
  const exact = new Map<string, string | typeof AMBIGUOUS>();
  const loose = new Map<string, { date: string; allEntityless: boolean } | typeof AMBIGUOUS>();
  if (prevSnap) {
    const holdings = await storage.getHoldingsBySnapshot(prevSnap.id);
    for (const h of holdings) {
      if (!h.purchaseDate) continue;
      const keys: string[] = [];
      if (h.ticker) keys.push(`tkr:${h.ticker.toUpperCase()}`);
      const nkey = nk(h.companyName);
      if (nkey) keys.push(`name:${nkey}`);
      for (const k of keys) {
        if (h.entityId) {
          const ek = `${h.entityId}|${k}`;
          const prevE = exact.get(ek);
          if (prevE === undefined) exact.set(ek, h.purchaseDate);
          else if (prevE !== h.purchaseDate) exact.set(ek, AMBIGUOUS);
        }
        const prevL = loose.get(k);
        if (prevL === undefined) loose.set(k, { date: h.purchaseDate, allEntityless: !h.entityId });
        else if (prevL === AMBIGUOUS || prevL.date !== h.purchaseDate) loose.set(k, AMBIGUOUS);
        else if (h.entityId) loose.set(k, { date: prevL.date, allEntityless: false });
      }
    }
  }

  return {
    lookup: (entityId, name, ticker) => {
      const keys: string[] = [];
      if (ticker) keys.push(`tkr:${String(ticker).toUpperCase()}`);
      const nkey = nk(name);
      if (nkey) keys.push(`name:${nkey}`);
      if (entityId) {
        // A row with a resolved owner may ONLY inherit that same owner's
        // date — never another family member's via the identity-only map.
        for (const k of keys) {
          const v = exact.get(`${entityId}|${k}`);
          if (v && v !== AMBIGUOUS) return v;
        }
        return null;
      }
      // Entity-less incoming row: identity-only fallback, and only when every
      // prior row for this stock was also entity-less and agreed on one date.
      for (const k of keys) {
        const v = loose.get(k);
        if (v && v !== AMBIGUOUS && v.allEntityless) return v.date;
      }
      return null;
    },
  };
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  registerHoldingCorrectionRoutes(app);
  await seedEntities();
  await seedDefaultPortfolios();
  storage.deduplicateEntities()
    .then((n) => { if (n > 0) console.log(`[seed] Removed ${n} duplicate entity rows`); })
    .catch((err) => console.error("[seed] entity dedup error:", err.message));
  storage.backfillEntityTenantIds()
    .then((n) => { if (n > 0) console.log(`[seed] Backfilled tenant_id for ${n} orphan entities`); })
    .catch((err) => console.error("[seed] entity tenant backfill error:", err.message));
  seedFamilyGroups().catch((err) => {
    console.error("[seed] Family groups seeding error:", err.message);
  });
  validateAndFixSchemeCodeMappings().catch((err) => {
    console.error("[scheme-fix] Startup validation error:", err.message);
  });

  function requireAuth(req: Request, res: Response, next: NextFunction) {
    if (req.isAuthenticated()) return next();
    res.status(401).json({ message: "Not authenticated" });
  }

  function getUserId(req: Request): string {
    return (req.user as any)?.id || "";
  }

  async function getVisibleUserIds(req: Request): Promise<string[]> {
    const userId = getUserId(req);
    return storage.getVisibleUserIds(userId);
  }

  // ─── Google OAuth ────────────────────────────────────────────────────────────
  // Only active when GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET are set.
  // Successful login → redirect to "/". No matching account → redirect with error.
  app.get("/auth/google", (req, res, next) => {
    if (!process.env.GOOGLE_CLIENT_ID) {
      res.status(503).json({ message: "Google login is not configured" }); return;
    }
    passport.authenticate("google", { scope: ["profile", "email"] })(req, res, next);
  });

  app.get("/auth/google/callback", (req: Request, res: Response, next: NextFunction) => {
    passport.authenticate("google", (err: any, user: any) => {
      if (err) return next(err);
      if (!user) {
        return res.redirect("/?auth-error=no-account");
      }
      req.login(user, (loginErr) => {
        if (loginErr) return next(loginErr);
        res.redirect("/");
      });
    })(req, res, next);
  });

  app.get("/api/auth/providers", (_req, res) => {
    res.json({ google: !!process.env.GOOGLE_CLIENT_ID });
  });

  app.post("/api/register", async (req: Request, res: Response) => {
    try {
      const { username, password, email } = req.body;
      if (!username || !password) { res.status(400).json({ message: "Username and password required" }); return; }
      if (password.length < 6) { res.status(400).json({ message: "Password must be at least 6 characters" }); return; }
      const existing = await storage.getUserByUsername(username);
      if (existing) { res.status(400).json({ message: "Username already taken" }); return; }
      let cleanEmail: string | undefined;
      if (email !== undefined && email !== null && String(email).trim() !== "") {
        cleanEmail = String(email).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          res.status(400).json({ message: "Please enter a valid email address" }); return;
        }
        const emailTaken = await storage.getUserByEmail(cleanEmail);
        if (emailTaken) { res.status(400).json({ message: "That email is already registered" }); return; }
      }
      const hashed = await hashPassword(password);
      const user = await storage.createUser({ username, password: hashed, email: cleanEmail });
      req.login(user, (err) => {
        if (err) { res.status(500).json({ message: "Login failed after registration" }); return; }
        res.json({ id: user.id, username: user.username });
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Registration failed" });
    }
  });

  app.post("/api/login", (req: Request, res: Response, next: NextFunction) => {
    passport.authenticate("local", (err: any, user: any, info: any) => {
      if (err) return next(err);
      if (!user) { res.status(401).json({ message: info?.message || "Invalid credentials" }); return; }
      req.login(user, (loginErr) => {
        if (loginErr) return next(loginErr);
        res.json({ id: user.id, username: user.username });
      });
    })(req, res, next);
  });

  // ─── Self-service password reset ────────────────────────────────────────
  // Flow: user submits their email → if an account has that email we create a
  // single-use, 1-hour token and email a reset link. We always respond 200 so
  // the endpoint can't be used to discover which emails have accounts.
  const PW_RESET_TTL_MS = 60 * 60 * 1000;
  function hashResetToken(raw: string): string {
    return crypto.createHash("sha256").update(raw).digest("hex");
  }
  function appBaseUrl(req: Request): string {
    const domain = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim();
    if (domain) return `https://${domain}`;
    const proto = (req.headers["x-forwarded-proto"] as string)?.split(",")[0] || req.protocol;
    return `${proto}://${req.get("host")}`;
  }

  app.post("/api/forgot-password", async (req: Request, res: Response) => {
    try {
      const email = String(req.body?.email ?? "").trim().toLowerCase();
      const ok = { message: "If an account with that email exists, a reset link has been sent." };
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { res.json(ok); return; }
      const user = await storage.getUserByEmail(email);
      if (user) {
        const rawToken = crypto.randomBytes(32).toString("hex");
        const expiresAt = new Date(Date.now() + PW_RESET_TTL_MS);
        await storage.createPasswordResetToken(user.id, hashResetToken(rawToken), expiresAt);
        const resetUrl = `${appBaseUrl(req)}/reset-password?token=${rawToken}`;
        const sent = await sendPasswordResetEmail(email, resetUrl);
        if (!sent) {
          console.warn("[forgot-password] token created but email delivery unavailable for", email);
        }
      }
      res.json(ok);
    } catch (err: any) {
      console.error("[forgot-password] error:", err);
      res.json({ message: "If an account with that email exists, a reset link has been sent." });
    }
  });

  app.post("/api/reset-password", async (req: Request, res: Response) => {
    try {
      const { token, newPassword } = req.body ?? {};
      if (!token || typeof token !== "string") { res.status(400).json({ message: "Invalid or missing reset token" }); return; }
      if (!newPassword || String(newPassword).length < 6) { res.status(400).json({ message: "Password must be at least 6 characters" }); return; }
      const record = await storage.getValidPasswordResetToken(hashResetToken(token));
      if (!record) { res.status(400).json({ message: "This reset link is invalid or has expired. Please request a new one." }); return; }
      const hashed = await hashPassword(newPassword);
      await storage.updateUserPassword(record.userId, hashed);
      await storage.markPasswordResetTokenUsed(record.id);
      res.json({ message: "Your password has been reset. You can now sign in." });
    } catch (err: any) {
      console.error("[reset-password] error:", err);
      res.status(500).json({ message: "Failed to reset password" });
    }
  });

  // Logged-in user sets/updates the email on their own account (needed so the
  // self-service reset flow can reach them).
  app.post("/api/user/email", async (req: Request, res: Response) => {
    if (!req.isAuthenticated()) { res.status(401).json({ message: "Not authenticated" }); return; }
    const me = (req.user as any).id as string;
    const raw = String(req.body?.email ?? "").trim().toLowerCase();
    if (raw === "") { await storage.updateUserEmail(me, null); res.json({ email: null }); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) { res.status(400).json({ message: "Please enter a valid email address" }); return; }
    const other = await storage.getUserByEmail(raw);
    if (other && other.id !== me) { res.status(400).json({ message: "That email is already registered to another account" }); return; }
    await storage.updateUserEmail(me, raw);
    res.json({ email: raw });
  });

  app.post("/api/logout", (req: Request, res: Response) => {
    req.logout((err) => {
      if (err) { res.status(500).json({ message: "Logout failed" }); return; }
      req.session.destroy((destroyErr) => {
        if (destroyErr) { res.status(500).json({ message: "Session destruction failed" }); return; }
        res.clearCookie("connect.sid");
        res.json({ message: "Logged out" });
      });
    });
  });

  app.get("/api/user", (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate");
    res.set("Pragma", "no-cache");
    if (!req.isAuthenticated()) { res.status(401).json({ message: "Not authenticated" }); return; }
    const user = req.user as any;
    res.json({ id: user.id, username: user.username, isSystemAdmin: user.isSystemAdmin === true });
  });

  // ─── Workspace sharing / access management ──────────────────────────────
  // The active workspace (tenant) is resolved server-side. Any active member
  // can view who has access; only admin+ can add/change/remove members.
  const WORKSPACE_ROLES = ["viewer", "analyst", "admin"] as const;

  app.get("/api/workspace/members", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const me = (req.user as any).id as string;
    const [tenant, mine, members] = await Promise.all([
      storage.getTenant(tenantId),
      storage.getTenantMember(tenantId, me),
      storage.getTenantMembers(tenantId),
    ]);
    res.json({
      tenantName: tenant?.name ?? "Workspace",
      myRole: mine?.role ?? "viewer",
      members: members
        .filter((m) => m.status === "active")
        .map((m) => ({ userId: m.userId, username: m.username, role: m.role, status: m.status })),
    });
  });

  app.post("/api/workspace/members", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!(await checkTenantRole(req, res, tenantId, "admin"))) return;
    const { username, role } = req.body ?? {};
    if (!username || typeof username !== "string" || !username.trim()) {
      res.status(400).json({ message: "Username is required" }); return;
    }
    let newRole = "analyst";
    if (role !== undefined && role !== null && role !== "") {
      if (typeof role !== "string" || !(WORKSPACE_ROLES as readonly string[]).includes(role)) {
        res.status(400).json({ message: "Invalid role" }); return;
      }
      newRole = role;
    }
    const target = await storage.getUserByUsername(username.trim());
    if (!target) {
      res.status(404).json({ message: `No app user found with username "${username.trim()}". They must create an account in this app first.` });
      return;
    }
    const existing = await storage.getTenantMember(tenantId, target.id);
    if (existing) {
      if (existing.status === "active") {
        res.status(400).json({ message: "That user already has access to this workspace" }); return;
      }
      const updated = await storage.updateTenantMember(existing.id, { role: newRole, status: "active" });
      res.json({ userId: target.id, username: target.username, role: updated?.role ?? newRole, status: "active" });
      return;
    }
    const me = (req.user as any).id as string;
    await storage.createTenantMember({
      tenantId, userId: target.id, role: newRole, status: "active", invitedBy: me, joinedAt: new Date(),
    });
    res.json({ userId: target.id, username: target.username, role: newRole, status: "active" });
  });

  app.patch("/api/workspace/members/:userId", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!(await checkTenantRole(req, res, tenantId, "admin"))) return;
    const { role } = req.body ?? {};
    if (!(WORKSPACE_ROLES as readonly string[]).includes(role)) {
      res.status(400).json({ message: "Invalid role" }); return;
    }
    const member = await storage.getTenantMember(tenantId, req.params.userId);
    if (!member) { res.status(404).json({ message: "Member not found" }); return; }
    if (member.role === "owner") {
      res.status(400).json({ message: "The workspace owner's access level cannot be changed" }); return;
    }
    const updated = await storage.updateTenantMember(member.id, { role });
    res.json({ userId: member.userId, role: updated?.role ?? role });
  });

  app.delete("/api/workspace/members/:userId", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!(await checkTenantRole(req, res, tenantId, "admin"))) return;
    const member = await storage.getTenantMember(tenantId, req.params.userId);
    if (!member) { res.status(404).json({ message: "Member not found" }); return; }
    if (member.role === "owner") {
      res.status(400).json({ message: "The workspace owner cannot be removed" }); return;
    }
    await storage.deleteTenantMember(tenantId, member.userId);
    res.json({ message: "Removed" });
  });

  // ─── Admin user management (system admins only) ─────────────────────────
  // Phase A: uses DB-backed `users.is_system_admin` flag via requireSystemAdmin.
  // The previous hardcoded ADMIN_USER_ID has been removed. System-admin status
  // is the single source of truth for global admin authority and is decoupled
  // from tenant roles (a tenant owner is NOT automatically a system admin).
  app.get("/api/admin/users", requireSystemAdmin, async (req: Request, res: Response) => {
    const allUsers = await storage.listAllUsers();
    res.json(allUsers.map(u => ({ id: u.id, username: u.username, email: u.email ?? null })));
  });

  app.post("/api/admin/bootstrap-canonical-data", requireSystemAdmin, async (_req: Request, res: Response) => {
    try {
      const result = await bootstrapCanonicalData();
      res.json({ message: "Canonical data bootstrap completed", ...result });
    } catch (err: any) {
      console.error("[admin] Canonical data bootstrap error:", err);
      res.status(500).json({ message: "Canonical data bootstrap failed", error: err.message });
    }
  });

  app.post("/api/admin/refresh-closing-quotes", requireSystemAdmin, async (_req: Request, res: Response) => {
    try {
      const bootstrap = await bootstrapCanonicalData();
      const discovery = await discoverAndPersistUnresolvedIndianSecurities();
      const result = await refreshClosingQuoteSnapshot();
      await saveClosingQuoteSnapshot(getMarketClock().dateKey, result.fetched === result.expected, false);
      res.json({ message: "Canonical identities and closing quote snapshot refreshed", bootstrap, discovery, ...result });
    } catch (err: any) {
      console.error("[admin] Closing quote refresh error:", err);
      res.status(500).json({ message: "Closing quote refresh failed", error: err.message });
    }
  });

  // Refresh PMS industry data: re-seeds scheme catalog AND fetches live APMI industry stats
  app.post("/api/admin/refresh-pms-data", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      // Seed/update scheme performance catalog from public PMS disclosures
      await seedPmsIndustrySchemes();
      const schemes = await storage.getPmsIndustrySchemes();

      // Fetch live APMI industry aggregate statistics (AUM totals, client counts, flows)
      // APMI only publishes industry-level stats — individual scheme data is not in their compendium
      const apmiStats = await refreshApmiStats();

      res.json({
        message: `PMS data refreshed: ${schemes.length} schemes. APMI industry stats: ${apmiStats.source}`,
        schemeCount: schemes.length,
        apmiStats,
        refreshedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      console.error("[admin] PMS data refresh error:", err);
      res.status(500).json({ message: "PMS data refresh failed", error: err.message });
    }
  });

  // APMI industry statistics (aggregate AUM, client counts — monthly data from apmiindia.org)
  app.get("/api/apmi/industry-stats", async (req: Request, res: Response) => {
    if (!req.isAuthenticated()) { res.status(401).json({ message: "Not authenticated" }); return; }
    try {
      const stats = await fetchApmiIndustryStats();
      res.json(stats);
    } catch (err: any) {
      res.status(500).json({ message: "Failed to fetch APMI stats", error: err.message });
    }
  });

  // AMFI direct data endpoints — current NAV and scheme catalog
  app.get("/api/amfi/nav/:schemeCode", async (req: Request, res: Response) => {
    if (!req.isAuthenticated()) { res.status(401).json({ message: "Not authenticated" }); return; }
    const entry = await getAmfiLatestNav(req.params.schemeCode);
    if (!entry) { res.status(404).json({ message: "Scheme not found in AMFI NAV file" }); return; }
    res.json(entry);
  });

  app.get("/api/amfi/scheme/:schemeCode", async (req: Request, res: Response) => {
    if (!req.isAuthenticated()) { res.status(401).json({ message: "Not authenticated" }); return; }
    const master = await fetchAmfiSchemeMaster();
    const scheme = master.get(req.params.schemeCode);
    if (!scheme) { res.status(404).json({ message: "Scheme not found in AMFI catalog" }); return; }
    res.json(scheme);
  });

  app.get("/api/amfi/stats", async (req: Request, res: Response) => {
    if (!req.isAuthenticated()) { res.status(401).json({ message: "Not authenticated" }); return; }
    const navMap = await fetchAmfiCurrentNavs();
    const master = await fetchAmfiSchemeMaster();
    res.json({
      currentNavCount: navMap.size,
      schemeMasterCount: master.size,
      source: "AMFI (Association of Mutual Funds in India)",
      navUrl: "https://portal.amfiindia.com/spages/NAVAll.txt",
      masterUrl: "https://portal.amfiindia.com/DownloadSchemeData_Po.aspx?mf=0",
    });
  });

  app.post("/api/admin/users/:id/email", requireSystemAdmin, async (req: Request, res: Response) => {
    const user = await storage.getUser(req.params.id);
    if (!user) { res.status(404).json({ message: "User not found" }); return; }
    const raw = String(req.body?.email ?? "").trim().toLowerCase();
    if (raw === "") { await storage.updateUserEmail(user.id, null); res.json({ email: null }); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) { res.status(400).json({ message: "Please enter a valid email address" }); return; }
    const other = await storage.getUserByEmail(raw);
    if (other && other.id !== user.id) { res.status(400).json({ message: "That email is already registered to another account" }); return; }
    await storage.updateUserEmail(user.id, raw);
    res.json({ email: raw });
  });

  app.post("/api/admin/users/:id/reset-password", requireSystemAdmin, async (req: Request, res: Response) => {
    const { newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      res.status(400).json({ message: "Password must be at least 6 characters" });
      return;
    }
    const user = await storage.getUser(req.params.id);
    if (!user) { res.status(404).json({ message: "User not found" }); return; }
    const hashed = await hashPassword(newPassword);
    await storage.updateUserPassword(req.params.id, hashed);
    res.json({ message: `Password reset for ${user.username}` });
  });

  app.delete("/api/admin/users/:id", requireSystemAdmin, async (req: Request, res: Response) => {
    const target = await storage.getUser(req.params.id);
    if (target?.isSystemAdmin) {
      res.status(400).json({ message: "Cannot delete a system admin account" });
      return;
    }
    const user = await storage.getUser(req.params.id);
    if (!user) { res.status(404).json({ message: "User not found" }); return; }
    await storage.deleteUser(req.params.id);
    res.json({ message: `User ${user.username} (${req.params.id}) deleted` });
  });

  app.use("/api", (req: Request, res: Response, next: NextFunction) => {
    if (["/register", "/login", "/logout", "/user"].includes(req.path)) return next();
    requireAuth(req, res, next);
  });

  // ─── Groups ────────────────────────────────────────
  app.get("/api/groups", async (req: Request, res: Response) => {
    const userId = getUserId(req);
    const data = await storage.getGroups(userId);
    res.json(data);
  });

  app.post("/api/groups", async (req: Request, res: Response) => {
    const userId = getUserId(req);
    const { name } = req.body;
    if (!name) { res.status(400).json({ message: "Group name is required" }); return; }
    const group = await storage.createGroup(name, userId);
    res.json(group);
  });

  app.get("/api/groups/:id/members", async (req: Request, res: Response) => {
    const userId = getUserId(req);
    const group = await storage.getGroup(req.params.id);
    if (!group) { res.status(404).json({ message: "Group not found" }); return; }
    const userGroups = await storage.getGroups(userId);
    if (!userGroups.find(g => g.id === group.id)) { res.status(403).json({ message: "Not a member of this group" }); return; }
    const members = await storage.getGroupMembers(req.params.id);
    res.json(members);
  });

  app.post("/api/groups/:id/members", async (req: Request, res: Response) => {
    const userId = getUserId(req);
    const { username } = req.body;
    if (!username) { res.status(400).json({ message: "Username is required" }); return; }
    const userGroups = await storage.getGroups(userId);
    const membership = userGroups.find(g => g.id === req.params.id);
    if (!membership || membership.role !== "admin") { res.status(403).json({ message: "Only admins can add members" }); return; }
    const targetUser = await storage.getUserByUsername(username);
    if (!targetUser) { res.status(404).json({ message: "User not found" }); return; }
    const existingMembers = await storage.getGroupMembers(req.params.id);
    if (existingMembers.find(m => m.userId === targetUser.id)) { res.status(400).json({ message: "User is already a member" }); return; }
    const member = await storage.addGroupMember(req.params.id, targetUser.id);
    res.json({ ...member, username: targetUser.username });
  });

  app.delete("/api/groups/:id/members/:userId", async (req: Request, res: Response) => {
    const currentUserId = getUserId(req);
    const userGroups = await storage.getGroups(currentUserId);
    const membership = userGroups.find(g => g.id === req.params.id);
    if (!membership) { res.status(403).json({ message: "Not a member of this group" }); return; }
    if (membership.role !== "admin" && req.params.userId !== currentUserId) {
      res.status(403).json({ message: "Only admins can remove other members" }); return;
    }
    await storage.removeGroupMember(req.params.id, req.params.userId);
    res.json({ message: "Member removed" });
  });

  app.delete("/api/groups/:id", async (req: Request, res: Response) => {
    const userId = getUserId(req);
    const userGroups = await storage.getGroups(userId);
    const membership = userGroups.find(g => g.id === req.params.id);
    if (!membership || membership.role !== "admin") { res.status(403).json({ message: "Only admins can delete groups" }); return; }
    await storage.deleteGroup(req.params.id);
    res.json({ message: "Group deleted" });
  });

  // ─── Portfolios ────────────────────────────────────
  app.get("/api/portfolios", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const data = await storage.getPortfolios(undefined, tenantId);
    const allEntities = await storage.getEntities(undefined, tenantId);
    const entityMap = Object.fromEntries(allEntities.map(e => [e.id, e.name]));
    const enriched = data.map(p => ({ ...p, entityName: p.entityId ? entityMap[p.entityId] || null : null }));
    res.json(enriched);
  });

  app.get("/api/portfolios/foreign-summary", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      const isConsolidated = (name: string) => {
        const n = (name || "").trim().toUpperCase();
        return n.startsWith("ALL ") || n.includes("CONSOLIDATED") || n.includes("COMBINED") || n === "ALL";
      };
      // Optional master entity filter (?entityIds=a,b&includeUnassigned=1).
      const fsIdsRaw = typeof req.query.entityIds === "string" ? req.query.entityIds.trim() : "";
      const fsIds = fsIdsRaw ? new Set(fsIdsRaw.split(",").map(s => s.trim()).filter(Boolean)) : null;
      const fsIncludeUnassigned = req.query.includeUnassigned === "1" || req.query.includeUnassigned === "true";
      const fsMatches = (entityId: string | null | undefined) =>
        !fsIds || (entityId ? fsIds.has(entityId) : fsIncludeUnassigned);
      const foreignPortfolios = allPortfolios.filter((p: any) =>
        p.type === "FOREIGN_STOCKS" && !isConsolidated(p.name) && fsMatches(p.entityId));
      const fsSecurityResolver = await loadSecurityQuoteResolver();
      // Gather every portfolio's latest holdings first, then fetch ALL live
      // quotes in one batch — no per-portfolio Yahoo calls.
      const fsCandidates = (await Promise.all(foreignPortfolios.map(async (fp: any) => {
        const current = await loadCurrentPortfolioHoldingsAcrossOwners(fp);
        return current ? { portfolio: fp, ...current } : null;
      }))).filter(Boolean) as any[];
      const fsCurrent = applyLrsCurrentView(fsCandidates);
      const fsData: Array<{ fp: any; total: number; holdings: any[]; symByHolding: Map<string, string> }> = [];
      for (const current of fsCurrent) {
        const fp = current.portfolio;
        const { latest, holdings } = current;
        const symByHolding = new Map<string, string>();
        for (const h of holdings as any[]) {
          if (!isLiveQuoteEligibleHolding(h, fp.type)) continue;
          const sym = resolveDatabaseFirstQuoteSymbol(h, fsSecurityResolver, fp.market);
          if (sym) symByHolding.set(h.id, sym);
        }
        const holdingTotal = holdings.reduce((sum: number, holding: any) => sum + (holding.currentValue || 0), 0);
        fsData.push({ fp, total: current.partial ? holdingTotal : (latest.totalValue || holdingTotal), holdings, symByHolding });
      }
      const fsAllSymbols = Array.from(new Set(fsData.flatMap((d) => Array.from(d.symByHolding.values()))));
      const fsQuotes = fsAllSymbols.length > 0 ? await getLiveQuotes(fsAllSymbols) : {};
      let totalValue = 0;
      let totalValueInr = 0;
      let totalStocks = 0;
      let portfolioCount = 0;
      const currencies = new Set<string>();
      for (const { fp, total, holdings, symByHolding } of fsData) {
        let val = total;
        for (const h of holdings as any[]) {
          const sym = symByHolding.get(h.id);
          const livePrice = sym ? usableQuotePrice(fsQuotes[sym], fp.currency) : undefined;
          if (livePrice && (h.quantity || 0) > 0 && h.currentValue != null) {
            val += livePrice * h.quantity - h.currentValue;
          }
        }
        totalValue += val;
        const cur = (fp.currency || "USD").toUpperCase();
        currencies.add(cur);
        const fxRate = cur === "INR" ? 1 : await getClosingExchangeRate(cur, "INR");
        totalValueInr += val * fxRate;
        totalStocks += holdings.length;
        portfolioCount++;
      }
      res.json({ totalValue, totalValueInr, totalStocks, portfolioCount, currencies: Array.from(currencies) });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Batch: flattened holdings across all LRS portfolios (latest snapshot each),
  // powering the LRS list view. Entity/group scoping happens client-side.
  app.get("/api/portfolios/lrs-holdings", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const [allPortfolios, allEntities] = await Promise.all([
        storage.getPortfolios(undefined, tenantId),
        storage.getEntities(undefined, tenantId),
      ]);
      const entityMap: Record<string, string> = {};
      for (const e of allEntities) entityMap[e.id] = e.name;
      const isConsolidated = (name: string) => {
        const n = (name || "").trim().toUpperCase();
        return n.startsWith("ALL ") || n.includes("CONSOLIDATED") || n.includes("COMBINED") || n === "ALL";
      };
      const lrsPortfolios = allPortfolios.filter((p: any) =>
        p.type === "FOREIGN_STOCKS" && !isConsolidated(p.name));
      const lrsSecurityResolver = await loadSecurityQuoteResolver();
      const rows: any[] = [];
      // Phase 1: gather latest holdings per portfolio and resolve quote symbols.
      const lrsCandidates = (await Promise.all(lrsPortfolios.map(async (p: any) => {
        const current = await loadCurrentPortfolioHoldingsAcrossOwners(p);
        if (!current) return null;
        const { latest, holdings } = current;
        const symByHolding = new Map<string, string>();
        for (const h of holdings as any[]) {
          if (!isLiveQuoteEligibleHolding(h, p.type)) continue;
          const sym = resolveDatabaseFirstQuoteSymbol(h, lrsSecurityResolver, p.market);
          if (sym) symByHolding.set(h.id, sym);
        }
        return { portfolio: p, p, latest, holdings, symByHolding, partial: current.partial };
      }))).filter(Boolean) as Array<{ portfolio: any; p: any; latest: any; holdings: any[]; symByHolding: Map<string, string> }>;
      const lrsData = applyLrsCurrentView(lrsCandidates);
      // Phase 2: ONE batched Yahoo call for every symbol across all portfolios.
      const lrsAllSymbols = Array.from(new Set(lrsData.flatMap((d) => Array.from(d.symByHolding.values()))));
      const quotes = lrsAllSymbols.length > 0 ? await getLiveQuotes(lrsAllSymbols) : {};
      for (const { p, latest, holdings, symByHolding } of lrsData) {
        for (const h of holdings) {
          // Prefer the holding's own entity link; fall back to the portfolio's.
          const entityId = h.entityId || p.entityId || null;
          const sym = symByHolding.get(h.id);
          const livePrice = sym ? usableQuotePrice(quotes[sym], h.currency || p.currency) : undefined;
          const liveValue = livePrice && (h.quantity || 0) > 0
            ? Math.round(livePrice * h.quantity * 100) / 100
            : null;
          const currentValue = liveValue ?? h.currentValue ?? null;
          rows.push({
            id: h.id,
            name: h.companyName,
            ticker: h.ticker || null,
            portfolioId: p.id,
            portfolioName: p.name,
            entityId,
            entityName: entityId ? (entityMap[entityId] || p.entityName || null) : (p.entityName || null),
            currency: h.currency || p.currency || "USD",
            quantity: h.quantity ?? null,
            avgCost: h.avgCost ?? null,
            marketPrice: livePrice ?? h.marketPrice ?? null,
            purchaseValue: h.purchaseValue ?? null,
            currentValue,
            livePriced: !!livePrice,
            gainValue: (currentValue != null && h.purchaseValue != null) ? currentValue - h.purchaseValue : (h.gainValue ?? null),
            gainPct: (livePrice && currentValue != null && h.purchaseValue)
              ? ((currentValue - h.purchaseValue) / h.purchaseValue) * 100
              : (h.gainPct ?? null),
            accountId: h.accountId || null,
            irr: typeof h.irr === "number" ? h.irr
              : (h.rawRowJson ? (() => {
                  for (const [k, v] of Object.entries(h.rawRowJson as Record<string, any>)) {
                    if (/^\s*x?irr\b/i.test(k)) { const n = parseLenientNumber(v); if (n !== null) return n; }
                  }
                  return null;
                })() : null),
            asOfDate: h.__snapshotAsOfDate || latest.asOfDate || null,
          });
        }
      }
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Batch: all PMS portfolios with entity names and latest snapshot in one call
  app.get("/api/portfolios/pms-list", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const [allPortfolios, allEntities] = await Promise.all([
        storage.getPortfolios(undefined, tenantId),
        storage.getEntities(undefined, tenantId),
      ]);
      // Build entity lookup
      const entityMap: Record<string, string> = {};
      for (const e of allEntities) entityMap[e.id] = e.name;

      const pmsPortfolios = allPortfolios.filter((p: any) =>
        p.type === "PMS" && isCanonicalPortfolio(p));
      const entriesByPortfolio = await loadDashboardSnapshotEntries(pmsPortfolios.map((p) => p.id));
      const allPmsHoldings = Array.from(entriesByPortfolio.values())
        .flatMap((entries) => entries.flatMap((entry) => entry.holdings));
      const correctedPmsHoldings = await overlayHoldingRead(
        req,
        tenantId,
        "equity_holding",
        allPmsHoldings,
      );
      for (const [portfolioId, entries] of entriesByPortfolio) {
        entriesByPortfolio.set(
          portfolioId,
          applyCanonicalHoldingCorrections(entries, correctedPmsHoldings),
        );
      }

      const pmsGroups = new Map<string, any[]>();
      const pmsKey = (portfolio: any) =>
        `${portfolio.type}::${String(portfolio.name || "").trim().toUpperCase()}::${portfolio.entityId || ""}`;
      for (const portfolio of pmsPortfolios) {
        const key = pmsKey(portfolio);
        if (!pmsGroups.has(key)) pmsGroups.set(key, []);
        pmsGroups.get(key)!.push(portfolio);
      }

      const selectionEntriesByKey = new Map<string, { latest: any; holdings: any[] }[]>();
      const selectedPmsRaw: { portfolio: any; latest: any; holdings: any[]; partial?: boolean }[] = [];
      for (const portfoliosInScope of pmsGroups.values()) {
        const representative = portfoliosInScope[0];
        const snapshotOwners = new Map<string, any>();
        const entries: { latest: any; holdings: any[] }[] = [];
        for (const portfolio of portfoliosInScope) {
          const sourceEntries = materializePortfolioHoldingOwners(
            entriesByPortfolio.get(portfolio.id) ?? [],
            portfolio.entityId,
          );
          for (const entry of sourceEntries) {
            snapshotOwners.set(entry.latest.id, portfolio);
            entries.push(entry);
          }
        }
        // A PMS record can contain current slices for different owners on
        // different statement dates. Emit one row per owner so the page total
        // and each entity filter both use the same canonical current view.
        for (const selected of selectCanonicalOwnerSlices(representative, entries)) {
          const ownerId = selected.entityId;
          const ownerEntries = entries
            .map((entry) => ({
              latest: entry.latest,
              holdings: entry.holdings.filter(
                (holding: any) => (holding.entityId || null) === ownerId,
              ),
            }))
            .filter((entry) => entry.holdings.length > 0);
          const sourcePortfolio = snapshotOwners.get(selected.latest.id) ?? representative;
          const ownerPortfolio = { ...sourcePortfolio, entityId: ownerId };
          selectionEntriesByKey.set(pmsKey(ownerPortfolio), ownerEntries);
          selectedPmsRaw.push({
            portfolio: ownerPortfolio,
            ...selected,
          });
        }
      }
      const selectedPms = projectCanonicalPortfolios(selectedPmsRaw);
      const pmsRates = await resolveCanonicalInrRates(
        selectedPms.map(({ portfolio }) => portfolio.currency || "INR"),
        async (currency) => getClosingExchangeRate(currency, "INR"),
      );

      const results = selectedPms.map((selected) => {
        const pms = selected.portfolio;
        const latest = selected.latest;
        const holdings = selected.holdings;
        const currency = String(pms.currency || "INR").trim().toUpperCase();
        const fxRate = pmsRates.rates.get(currency);
        const latestValueNative = canonicalSnapshotBaseValue(selected);
        const investedNative = holdings.reduce(
          (sum: number, holding: any) =>
            sum + (typeof holding.purchaseValue === "number" ? holding.purchaseValue : 0),
          0,
        );
        const latestValue = fxRate == null ? 0 : latestValueNative * fxRate;
        const investedValue = investedNative > 0 && fxRate != null ? investedNative * fxRate : null;
        const purchaseDate = selectPmsInceptionDate(
          pms.purchaseDate,
          holdings.map((holding: any) => holding.purchaseDate),
        );

        let irrWeight = 0;
        let irrAmount = 0;
        for (const holding of holdings) {
          const currentValue = typeof holding.currentValue === "number" ? holding.currentValue : 0;
          if (typeof holding.irr === "number" && currentValue > 0) {
            irrAmount += holding.irr * currentValue;
            irrWeight += currentValue;
          }
        }
        let irr: number | null = irrWeight > 0 ? irrAmount / irrWeight : (latest.rSI ?? null);

        // Repair older manual corpus rows that were saved without XIRR.
        if (irr == null && latest.sourceName === "Manual PMS corpus" && investedNative > 0) {
          const entries = selectionEntriesByKey.get(pmsKey(pms)) ?? [];
          const ordered = sortSnapshotsByStatementDate(entries.map((entry) => entry.latest));
          const currentIndex = ordered.findIndex((snapshot) => snapshot.id === latest.id);
          const previous = currentIndex >= 0 ? ordered[currentIndex + 1] ?? null : null;
          const previousHoldings = previous
            ? entries.find((entry) => entry.latest.id === previous.id)?.holdings ?? []
            : [];
          if (previous) {
            const previousInvested = previousHoldings.reduce(
              (sum: number, holding: any) =>
                sum + (typeof holding.purchaseValue === "number" ? holding.purchaseValue : 0),
              0,
            );
            const previousIrr = previousHoldings.find(
              (holding: any) => typeof holding.irr === "number",
            )?.irr ?? null;
            irr = computePmsCorpusXirrPct({
              priorInvested: previousInvested,
              purchaseDate: holdings[0]?.purchaseDate || previousHoldings[0]?.purchaseDate || pms.purchaseDate || null,
              topUpAmount: investedNative - previousInvested,
              topUpDate: latest.asOfDate,
              currentValue: latestValueNative,
              fallbackIrrPct: previousIrr,
            });
          }
        }

        return {
          id: pms.id,
          name: pms.name,
          manager: pms.manager || null,
          description: pms.description || null,
          currency: "INR",
          market: pms.market || "India",
          entityId: pms.entityId || null,
          entityName: pms.entityId ? (entityMap[pms.entityId] || null) : null,
          latestValue,
          holdingsCount: holdings.length,
          asOfDate: latest.asOfDate || null,
          irr,
          investedValue,
          gainValue: investedValue != null ? latestValue - investedValue : null,
          gainPct: investedValue ? ((latestValue - investedValue) / investedValue) * 100 : null,
          purchaseDate,
        };
      });
      if (pmsRates.unavailable.length) {
        console.warn(`[pms-list] Excluded current values with unavailable INR rates: ${pmsRates.unavailable.join(", ")}`);
      }
      res.json(results);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/portfolios/alternatives-list", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const [allPortfolios, allEntities] = await Promise.all([
        storage.getPortfolios(undefined, tenantId),
        storage.getEntities(undefined, tenantId),
      ]);
      const entityMap: Record<string, string> = {};
      for (const e of allEntities) entityMap[e.id] = e.name;

      const altPortfolios = allPortfolios.filter((p: any) => p.type === "ALTERNATIVES");
      const { calculatePmsXirrComparison } = await import("./pms-cash-flow-xirr");
      const results = await Promise.all(altPortfolios.map(async (alt: any) => {
        const snaps = await storage.getSnapshotsByPortfolio(alt.id);
        const sortedSnaps = [...snaps].sort((a: any, b: any) => {
          const d = parseSnapshotDateMs(b.asOfDate) - parseSnapshotDateMs(a.asOfDate);
          if (d !== 0) return d;
          const ac = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const bc = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return bc - ac;
        });
        const latest = sortedSnaps[0] || null;
        let latestValue = 0;
        let holdingsCount = 0;
        let asOfDate: string | null = null;
        let irr: number | null = null;
        let statedIrr: number | null = null;
        let paymentCount = 0;
        let performance: Record<string, unknown> = {
          rateUnit: "fraction",
          reportedXirr: null,
          calculatedXirr: null,
          calculatedPostTaxXirr: null,
          variancePercentagePoints: null,
          includedFlowCount: 0,
          afterValuationFlowCount: 0,
          asOfDate: null,
          reportedAsOfDate: null,
          calculationStatus: "unavailable",
          unavailableReason: "Add the complete dated investment and receipt history before calculating XIRR.",
        };
        if (latest) {
          latestValue = latest.totalValue || 0;
          const holdings = await storage.getHoldingsBySnapshot(latest.id);
          holdingsCount = holdings.length;
          asOfDate = latest.asOfDate || null;
          statedIrr = typeof latest.rSI === "number"
            ? latest.rSI
            : holdings.length === 1 && typeof holdings[0]?.irr === "number"
              ? holdings[0].irr
              : null;

          const flows = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
            storage.getPmsCashFlows(alt.id, tx));
          paymentCount = flows.length;
          const comparison = calculatePmsXirrComparison({
            flows,
            currentValue: latestValue,
            terminalDate: latest.asOfDate || null,
            reportedXirrPct: statedIrr,
          });
          irr = comparison.calculatedXirr != null
            ? comparison.calculatedXirr * 100
            : statedIrr;
          performance = {
            ...comparison,
            rateUnit: "fraction",
            asOfDate: latest.asOfDate || null,
            reportedAsOfDate: statedIrr != null ? latest.asOfDate || null : null,
            calculationStatus: comparison.calculatedXirr == null ? "incomplete" : "ok",
            unavailableReason: comparison.calculatedXirr == null
              ? comparison.invalidFlowCount > 0
                ? "At least one ledger entry has an invalid date, amount, or cash-flow type. Correct every invalid entry before calculating XIRR."
                : "Add the opening investment and every later contribution, withdrawal, distribution, income payment, and repayment. The latest statement value is added automatically as the terminal cash flow."
              : null,
          };
        }
        return {
          id: alt.id,
          name: alt.name,
          purchaseDate: alt.purchaseDate || null,
          category: alt.category || null,
          manager: alt.manager || null,
          description: alt.description || null,
          currency: alt.currency || "INR",
          market: alt.market || "India",
          entityId: alt.entityId || null,
          entityName: alt.entityId ? (entityMap[alt.entityId] || null) : null,
          latestValue,
          holdingsCount,
          asOfDate,
          irr,
          statedIrr,
          paymentCount,
          performance,
        };
      }));
      res.json(results);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/portfolios/pms-summary", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      const isConsolidated = (name: string) => {
        const n = (name || "").trim().toUpperCase();
        return n.startsWith("ALL ") || n.includes("CONSOLIDATED") || n.includes("COMBINED") || n === "ALL";
      };
      const pmsPortfolios = allPortfolios.filter((p: any) => p.type === "PMS" && !isConsolidated(p.name));
      let totalValue = 0;
      let totalStocks = 0;
      let pmsCount = 0;
      for (const pms of pmsPortfolios) {
        const snaps = await storage.getSnapshotsByPortfolio(pms.id);
        const latest = snaps[0];
        if (!latest) continue;
        totalValue += latest.totalValue || 0;
        const holdings = await storage.getHoldingsBySnapshot(latest.id);
        totalStocks += holdings.length;
        pmsCount++;
      }
      res.json({ totalValue, totalStocks, pmsCount, portfolioCount: pmsPortfolios.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/portfolios/debt-fund-consolidated", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      const dfPortfolios = allPortfolios.filter((p: any) => p.type === "DEBT_FUND");
      if (dfPortfolios.length === 0) {
        res.json({ holdings: [], totalValue: 0, totalSchemes: 0, entityBreakdown: {}, portfolioCount: 0 });
        return;
      }

      const allEntities = await storage.getEntities(undefined, tenantId);
      let allHoldings: any[] = [];
      let totalValue = 0;
      const entityBreakdown: Record<string, number> = {};
      let latestDate: string | null = null;

      for (const p of dfPortfolios) {
        const snaps = await storage.getSnapshotsByPortfolio(p.id);
        const latest = snaps[0];
        if (!latest) continue;
        if (!latestDate || latest.asOfDate > latestDate) latestDate = latest.asOfDate;
        const holdings = await storage.getHoldingsBySnapshot(latest.id);
        totalValue += latest.totalValue || 0;
        for (const h of holdings) {
          const entity = allEntities.find(e => e.id === h.entityId);
          const entityName = entity?.name || "Unknown";
          entityBreakdown[entityName] = (entityBreakdown[entityName] || 0) + (h.currentValue || 0);
          allHoldings.push({ ...h, entityName, portfolioName: p.name });
        }
      }

      res.json({
        holdings: allHoldings,
        totalValue,
        totalSchemes: allHoldings.length,
        entityBreakdown,
        portfolioCount: dfPortfolios.length,
        asOfDate: latestDate,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/portfolios/mf-consolidated", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      // Deduplicate by name — portfolios are ordered by createdAt ASC so last entry wins (most recent)
      const mfPortfolioMap = new Map<string, any>();
      for (const p of allPortfolios.filter((p: any) => p.type === "MUTUAL_FUND")) {
        mfPortfolioMap.set(p.name, p);
      }
      const mfPortfolios = Array.from(mfPortfolioMap.values());
      if (mfPortfolios.length === 0) {
        res.json({
          holdings: [], totalValue: 0, totalSchemes: 0, entityBreakdown: {}, portfolioCount: 0,
          navFreshness: {
            liveHoldings: 0,
            statementFallbackHoldings: 0,
            latestLiveNavDate: null,
            feedAvailable: false,
            isStale: false,
            refreshPending: false,
            cacheState: "empty",
          },
        });
        return;
      }

      const allEntities = await storage.getEntities(undefined, tenantId);
      let allHoldings: any[] = [];
      let totalValue = 0;
      const entityBreakdown: Record<string, number> = {};
      let latestDate: string | null = null;

      // Live AMFI NAV repricing: match holdings by ISIN (preferred) or stored
      // scheme code, then reprice currentValue = units × latest NAV. Falls back
      // to statement values when the fund can't be matched or AMFI is down.
      // Shared overlay logic — same repricing used by /api/dashboard and
      // /api/family-groups/summary (server/mfLiveNav.ts).
      const liveNavOverlay = await buildMfLiveNavOverlay();
      let pricedLive = 0;
      let eligibleHoldings = 0;
      let liveNavDate: string | null = null;

      for (const p of mfPortfolios) {
        const snaps = await storage.getSnapshotsByPortfolio(p.id);
        const latest = snaps[0];
        if (!latest) continue;
        if (!latestDate || latest.asOfDate > latestDate) latestDate = latest.asOfDate;
        const sourceHoldings = await storage.getHoldingsBySnapshot(latest.id);
        const holdings = await overlayHoldingRead(req, tenantId, "equity_holding", sourceHoldings);
        totalValue += latest.totalValue || 0;
        for (const h of holdings) {
          // Keep the response total on the same effective baseline as the
          // rows before applying the independent live-NAV delta below.
          const sourceValue = h.correction?.sourceValues?.currentValue ?? h.currentValue;
          totalValue += (h.currentValue || 0) - (sourceValue || 0);
          const entity = allEntities.find(e => e.id === h.entityId);
          const entityName = entity?.name || "Unknown";
          // Backfill stated IRR from the raw statement row for rows imported
          // before the parser captured the "IRR %" column.
          let irr: number | null = typeof h.irr === "number" ? h.irr : null;
          if (irr === null && h.rawRowJson) {
            for (const [k, v] of Object.entries(h.rawRowJson as Record<string, any>)) {
              if (/^\s*x?irr\b/i.test(k)) { const n = parseLenientNumber(v); if (n !== null) { irr = n; break; } }
            }
          }

          // ── Live NAV overlay (shared with dashboard / family summary) ──
          if (typeof h.quantity === "number" && h.quantity > 0) eligibleHoldings++;
          // AMFI publishes Indian mutual-fund NAVs in INR. Foreign-currency
          // portfolios retain their imported statement values.
          const liveNav = (p.currency || "INR").toUpperCase() === "INR"
            ? liveNavOverlay.lookup(h)
            : null;

          const currentValue = liveNav ? h.quantity * liveNav.nav : (h.currentValue ?? null);
          const marketPrice = liveNav ? liveNav.nav : (h.marketPrice ?? null);
          if (liveNav) {
            pricedLive++;
            if (!liveNavDate || parseAmfiDate(liveNav.date) > parseAmfiDate(liveNavDate)) liveNavDate = liveNav.date;
            // Adjust the snapshot-based total by the live repricing delta so
            // partially-matched portfolios keep snapshot-level residuals.
            totalValue += (currentValue || 0) - (h.currentValue || 0);
          }
          entityBreakdown[entityName] = (entityBreakdown[entityName] || 0) + (currentValue || 0);
          allHoldings.push({
            ...h,
            irr,
            currentValue,
            marketPrice,
            entityName,
            portfolioName: p.name,
            portfolioId: p.id,
            gainValue: (currentValue != null && h.purchaseValue != null) ? currentValue - h.purchaseValue : (h.gainValue ?? null),
            asOfDate: liveNav ? liveNav.date : (latest.asOfDate || null),
            livePriced: !!liveNav,
            liveNavDateMs: liveNav ? parseAmfiDate(liveNav.date) : null,
            liveNavStale: liveNav ? isAmfiNavDateStale(liveNav.date) : null,
          });
        }
      }

      res.json({
        holdings: allHoldings,
        totalValue,
        totalSchemes: allHoldings.length,
        entityBreakdown,
        portfolioCount: mfPortfolios.length,
        asOfDate: liveNavDate || latestDate,
        pricedLive,
        navFreshness: {
          liveHoldings: pricedLive,
          statementFallbackHoldings: Math.max(0, eligibleHoldings - pricedLive),
          latestLiveNavDate: liveNavDate,
          feedAvailable: liveNavOverlay.active,
          isStale: eligibleHoldings > 0 && (!liveNavOverlay.active || pricedLive === 0 || isAmfiNavDateStale(liveNavDate)),
          refreshPending: false,
          cacheState: liveNavOverlay.cacheState,
        },
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/portfolios/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const p = await storage.getPortfolio(param(req, "id"));
    if (!p) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(p, tenantId, res)) return;
    let entityName = null;
    if (p.entityId) {
      const allEntities = await storage.getEntities(undefined, tenantId);
      const entity = allEntities.find(e => e.id === p.entityId);
      entityName = entity?.name || null;
    }
    res.json({ ...p, entityName });
  });

  app.post("/api/portfolios", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const {
      tenantId: _t,
      custodySource: _custodySource,
      custodyDepository: _custodyDepository,
      custodyDpId: _custodyDpId,
      custodyClientId: _custodyClientId,
      custodyEvidenceHash: _custodyEvidenceHash,
      ...body
    } = req.body;
    const dateError = purchaseDateValidationError(body.purchaseDate);
    if (dateError) return res.status(400).json({ message: dateError });
    const created = await storage.createPortfolio({ ...body, userId: getUserId(req), tenantId });
    res.json(created);
  });

  app.patch("/api/portfolios/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const portfolio = await storage.getPortfolio(id);
    if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    // Allowlist: only benign descriptive fields may be edited here (never
    // ownership/relationship fields like userId, tenantId or id).
    const body: Record<string, any> = {};
    for (const k of ["name", "description", "category", "currency", "market", "purchaseDate"]) {
      if (k in req.body) body[k] = req.body[k];
    }
    const dateError = purchaseDateValidationError(body.purchaseDate);
    if (dateError) return res.status(400).json({ message: dateError });
    if ("entityId" in req.body) {
      const entityId = req.body.entityId || null;
      if (entityId) {
        const tenantEntities = await storage.getEntities(undefined, tenantId);
        if (!tenantEntities.some((e) => e.id === entityId)) {
          res.status(400).json({ message: "Invalid entity for this workspace" });
          return;
        }
      }
      body.entityId = entityId;
    }
    if (typeof body.name === "string" && !body.name.trim()) {
      res.status(400).json({ message: "name cannot be empty" });
      return;
    }
    const updated = await storage.updatePortfolio(id, body);
    res.json(updated);
  });

  app.delete("/api/portfolios/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const portfolio = await storage.getPortfolio(id);
    if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    await storage.deletePortfolio(id);
    invalidateScorecardCache(tenantId);
    res.json({ ok: true });
  });

  app.get("/api/portfolios/:id/snapshots", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const portfolio = await storage.getPortfolio(param(req, "id"));
    if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    const data = await storage.getSnapshotsByPortfolio(portfolio.id);
    const allEntities = await storage.getEntities(undefined, tenantId);
    const entityNamesById = new Map(allEntities.map((entity) => [entity.id, entity.name]));
    const scopedData = await Promise.all(data.map(async (snapshot) => {
      const snapshotHoldings = await storage.getHoldingsBySnapshot(snapshot.id);
      const entityNames = Array.from(new Set(snapshotHoldings.map((holding) =>
        holding.entityId ? entityNamesById.get(holding.entityId) || null : null
      )));
      return { ...snapshot, entityNames };
    }));
    res.json(scopedData);
  });

  app.get("/api/portfolios/:id/summary", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const portfolio = await storage.getPortfolio(param(req, "id"));
      if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
      const snaps = await storage.getSnapshotsByPortfolio(portfolio.id);
      const latestSnapshot = [...snaps].sort((a: any, b: any) => {
        const byDate = parseSnapshotDateMs(b.asOfDate) - parseSnapshotDateMs(a.asOfDate);
        if (byDate !== 0) return byDate;
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      })[0] || null;
      let holdings: any[] = [];
      let totalValue = 0;
      let entityBreakdown: Record<string, number> = {};
      if (latestSnapshot) {
        holdings = await storage.getHoldingsBySnapshot(latestSnapshot.id);
        totalValue = latestSnapshot.totalValue || 0;
        const allEntities = await storage.getEntities(undefined, tenantId);
        for (const h of holdings) {
          const entity = allEntities.find(e => e.id === h.entityId);
          const entityName = entity?.name || "Unassigned";
          entityBreakdown[entityName] = (entityBreakdown[entityName] || 0) + (h.currentValue || 0);
        }
      }
      const uniqueCompanies = new Set(holdings.map(h => h.companyName));
      res.json({
        portfolio,
        latestSnapshot,
        totalValue,
        holdingsCount: holdings.length,
        uniqueCompanies: holdings.length,
        entityBreakdown,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Entities ───────────────────────────────────────
  // Self-heal: merge duplicate entities (same name, case-insensitive) within a tenant.
  // Duplicates arose from imports creating a second entity instead of reusing the
  // existing one; holdings tagged with the duplicate ID then render as "unassigned"
  // in the UI because /api/entities dedupes by name. Merging repoints every
  // referencing table to one canonical entity and deletes the duplicates.
  const entityMergeLastRun = new Map<string, number>();
  const entityMergeInFlight = new Set<string>();
  const ENTITY_MERGE_INTERVAL_MS = 5 * 60 * 1000;
  async function mergeDuplicateEntities(tenantId: string) {
    const last = entityMergeLastRun.get(tenantId) || 0;
    if (entityMergeInFlight.has(tenantId) || Date.now() - last < ENTITY_MERGE_INTERVAL_MS) return;
    entityMergeInFlight.add(tenantId);
    try {
      const { db } = await import("./db");
      const schema = await import("@shared/schema");
      const { eq: _eq, or: _or, and: _and, isNull: _isNull, isNotNull: _isNotNull, ne: _ne, inArray: _inArray, sql: _sql } = await import("drizzle-orm");

      await db.transaction(async (tx) => {
        // Cross-instance safety: serialize merges per tenant with an advisory lock.
        await tx.execute(_sql`SELECT pg_advisory_xact_lock(hashtext(${"entity-merge:" + tenantId}))`);

        const rows = await tx.select().from(schema.entities)
          .where(_or(_eq(schema.entities.tenantId, tenantId), _isNull(schema.entities.tenantId)));
        const groups = new Map<string, typeof rows>();
        for (const e of rows) {
          const k = (e.name || "").trim().toLowerCase();
          if (!k) continue;
          const g = groups.get(k) || [];
          g.push(e);
          groups.set(k, g);
        }
        const refTables = [
          schema.entityAliases, schema.portfolios, schema.equityHoldings,
          schema.privateInvestments, schema.privateEquityFunds, schema.debtFunds,
          schema.insurancePolicies, schema.realEstateProperties, schema.fixedIncomeHoldings,
        ] as const;

        for (const [, g] of Array.from(groups)) {
          if (g.length < 2) continue;
          // Canonical: prefer an entity linked to the tenant, then one with a PAN, then lowest id (stable).
          const sorted = [...g].sort((a, b) =>
            ((b.tenantId ? 1 : 0) - (a.tenantId ? 1 : 0)) ||
            ((b.panNumber ? 1 : 0) - (a.panNumber ? 1 : 0)) ||
            a.id.localeCompare(b.id));
          const canon = sorted[0];
          if (!canon.tenantId) continue; // never merge into an unowned entity
          const dupIds = sorted.slice(1).map(d => d.id);

          // Tenant-isolation guard: skip the group if any tenant-scoped referencing row
          // belongs to a DIFFERENT tenant (NULL-tenant legacy rows are treated as ours —
          // this app runs a single shared tenant, but we never touch another tenant's rows).
          let foreignRef = false;
          for (const tbl of refTables) {
            const t: any = tbl;
            if (!t.tenantId) continue;
            const [hit] = await tx.select({ id: t.id }).from(t)
              .where(_and(_inArray(t.entityId, dupIds), _isNotNull(t.tenantId), _ne(t.tenantId, tenantId)))
              .limit(1);
            if (hit) { foreignRef = true; break; }
          }
          if (foreignRef) {
            console.warn(`[entities] skipping merge of "${canon.name}" — duplicates referenced by another tenant`);
            continue;
          }

          for (const tbl of refTables) {
            await tx.update(tbl as any).set({ entityId: canon.id } as any)
              .where(_inArray((tbl as any).entityId, dupIds));
          }
          await tx.delete(schema.entities).where(_inArray(schema.entities.id, dupIds));
          console.log(`[entities] merged ${dupIds.length} duplicate(s) of "${canon.name}" into ${canon.id}`);
        }
      });
      entityMergeLastRun.set(tenantId, Date.now());
    } catch (err: any) {
      console.error("[entities] duplicate merge failed:", err?.message || err);
    } finally {
      entityMergeInFlight.delete(tenantId);
    }
  }

  app.get("/api/entities", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    await mergeDuplicateEntities(tenantId);
    const data = await storage.getEntities(undefined, tenantId);
    // Deduplicate by name (case-insensitive), keeping first occurrence (oldest/seeded)
    const seen = new Set<string>();
    const deduped = data.filter(e => {
      const key = e.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const safe = deduped.map(({ panNumber, ...rest }) => ({
      ...rest,
      hasPan: !!panNumber,
      panMasked: panNumber ? `${panNumber.slice(0, 2)}••••••${panNumber.slice(-2)}` : null,
    }));
    res.json(safe);
  });

  // Set / update / clear an entity's date of birth (used for DOB-based statement PDF passwords)
  app.patch("/api/entities/:id/dob", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const all = await storage.getEntities(undefined, tenantId);
    const entity = all.find(e => e.id === param(req, "id"));
    if (!entity) { res.status(404).json({ message: "Entity not found" }); return; }
    const raw = typeof req.body?.dateOfBirth === "string" ? req.body.dateOfBirth.trim() : "";
    if (raw && (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || isNaN(Date.parse(raw)))) {
      res.status(400).json({ message: "Date of birth must be a valid YYYY-MM-DD date" });
      return;
    }
    const updated = await storage.updateEntitySecureFields(entity.id, { dateOfBirth: raw || null });
    res.json({ id: entity.id, dateOfBirth: updated?.dateOfBirth ?? null });
  });

  // Set / update / clear an entity's PAN (used as the password for protected statement PDFs)
  app.patch("/api/entities/:id/pan", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const all = await storage.getEntities(undefined, tenantId);
    const entity = all.find(e => e.id === param(req, "id"));
    if (!entity) { res.status(404).json({ message: "Entity not found" }); return; }
    const raw = typeof req.body?.panNumber === "string" ? req.body.panNumber.trim().toUpperCase() : "";
    if (raw && !/^[A-Z0-9]{6,20}$/.test(raw)) {
      res.status(400).json({ message: "PAN should be 6-20 letters/digits (e.g. AACTC5455D)" });
      return;
    }
    const updated = await storage.updateEntitySecureFields(entity.id, { panNumber: raw || null });
    res.json({
      id: entity.id,
      hasPan: !!updated?.panNumber,
      panMasked: updated?.panNumber ? `${updated.panNumber.slice(0, 2)}••••••${updated.panNumber.slice(-2)}` : null,
    });
  });

  app.post("/api/entities", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const { name, panNumber } = req.body;
    if (!name || !name.trim()) {
      res.status(400).json({ message: "Entity name is required" });
      return;
    }
    const userId = getUserId(req);
    const created = await storage.createEntity({ name: name.trim(), panNumber: panNumber || null, userId, tenantId });
    const { panNumber: _pan, ...safe } = created;
    res.json(safe);
  });

  app.get("/api/entity-aliases", async (_req: Request, res: Response) => {
    const data = await storage.getEntityAliases();
    res.json(data);
  });

  // entity_aliases is global reference data (no tenant_id). System admin only.
  app.post("/api/entity-aliases", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    const { entityId, alias } = req.body;
    if (!entityId || !alias) {
      res.status(400).json({ message: "entityId and alias required" });
      return;
    }
    const created = await storage.createEntityAlias({ entityId, alias });
    res.json(created);
  });

  app.delete("/api/entity-aliases/:id", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    await storage.deleteEntityAlias(param(req, "id"));
    res.json({ ok: true });
  });

  // ─── Snapshot Upload & Parse ────────────────────────
  app.post("/api/snapshots/upload", upload.array("file", 10), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ message: "No file uploaded" });
        return;
      }
      if (!await unlockReqPdfs(req, res, tenantId)) return;

      const isImageFile = (f: Express.Multer.File) =>
        f.mimetype?.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(f.originalname || "");

      const imageFiles = files.filter(isImageFile);
      if (imageFiles.length > 0) {
        try {
          const result = await parseMultipleScreenshots(
            imageFiles.map(f => ({ buffer: f.buffer, mimeType: f.mimetype || "image/png" }))
          );
          const suspicious = result.holdings.filter((h: any) =>
            isLikelyNonHoldingText(h.companyName || h.rawHoldingText || ""));
          const safeHoldings = result.holdings.filter((h: any) =>
            !isLikelyNonHoldingText(h.companyName || h.rawHoldingText || ""));
          if (suspicious.length > 0 && safeHoldings.length === 0) {
            res.status(409).json({
              code: "CONTRACT_NOTE_DETECTED",
              message: "This looks like transaction or legal document text, not a holdings snapshot. Import it as a contract note instead.",
            });
            return;
          }
          if (result.errors.length > 0 && result.holdings.length === 0) {
            res.status(400).json({ message: result.errors.join(", "), errors: result.errors });
            return;
          }
          res.json({
            preview: safeHoldings,
            asOfDate: result.asOfDate,
            errors: suspicious.length > 0
              ? [...result.errors, `${suspicious.length} non-holding legal/footer row(s) were excluded.`]
              : result.errors,
            totalHoldings: safeHoldings.length,
          });
          return;
        } catch (imgErr: any) {
          res.status(500).json({ message: imgErr.message || "Failed to parse screenshot" });
          return;
        }
      }

      const file = files[0];
      let excelBuffer = file.buffer;
      const isPdf = file.originalname?.toLowerCase().endsWith(".pdf") ||
        file.mimetype === "application/pdf";
      let pdfEntityName: string | undefined;
      let pdfAccountId: string | undefined;

      if (isPdf) {
        // Detect transaction documents before attempting holdings-table
        // conversion. This is essential for scanned contract notes, which may
        // have no extractable text/table but are supported by the vision path.
        try {
          const { parseContractNoteFile } = await import("./contract-note-parser");
          const contractPreview = await parseContractNoteFile(file.buffer, file.originalname, file.mimetype);
          if (
            ["CONTRACT_NOTE", "STATEMENT_OF_TRADES"].includes(contractPreview.documentType || "") ||
            contractPreview.trades.length > 0
          ) {
            res.status(409).json({
              code: "CONTRACT_NOTE_DETECTED",
              message: "This is a transaction document, not a holdings snapshot. Review it through Import Contract Note instead.",
            });
            return;
          }
        } catch (detectionError: any) {
          console.warn("[snapshot-upload] Pre-conversion contract-note detection could not classify PDF:", detectionError?.message);
          return res.status(422).json({
            code: "PDF_CLASSIFICATION_FAILED",
            message: "This PDF could not be classified safely before snapshot import. Use Import Contract Note for transaction documents, or try a clearer holdings statement.",
          });
        }
        try {
          // Buffer was already decrypted by unlockReqPdfs — parse without a password.
          const pdfResult = await convertPdfToExcelBuffer(file.buffer);
          excelBuffer = pdfResult.excelBuffer;
          pdfEntityName = pdfResult.entityName;
          pdfAccountId = pdfResult.accountId;
        } catch (pdfErr: any) {
          res.status(400).json({
            message: pdfErr.message || "Failed to extract data from PDF",
            code: pdfErr.code || undefined,
          });
          return;
        }
      }

      if (looksLikeContractNoteSpreadsheet(excelBuffer)) {
        res.status(409).json({
          code: "CONTRACT_NOTE_DETECTED",
          message: "This is a contract note, not a holdings snapshot. It has been blocked from the holdings importer; review it through Import Contract Note instead.",
        });
        return;
      }

      const result = parseExcelBuffer(excelBuffer);
      const suspicious = result.holdings.filter((h: any) =>
        isLikelyNonHoldingText(h.companyName || h.rawHoldingText || ""));
      const safeHoldings = result.holdings.filter((h: any) =>
        !isLikelyNonHoldingText(h.companyName || h.rawHoldingText || ""));

      if ((result.errors.length > 0 || suspicious.length > 0) && safeHoldings.length === 0) {
        res.status(400).json({ message: result.errors.join(", "), errors: result.errors });
        return;
      }

      res.json({
        preview: safeHoldings,
        asOfDate: result.asOfDate,
        errors: suspicious.length > 0
          ? [...result.errors, `${suspicious.length} non-holding legal/footer row(s) were excluded.`]
          : result.errors,
        totalHoldings: safeHoldings.length,
        pdfEntityName,
        pdfAccountId,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to parse file" });
    }
  });

  app.post("/api/snapshots/confirm", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const {
        holdings,
        asOfDate,
        sourceName,
        portfolioId,
        historical,
        tenantId: _bodyTenantId,
      } = req.body;
      const isHistorical = historical === true;
      const todayIso = new Date().toLocaleDateString("en-CA", {
        timeZone: "Asia/Kolkata",
      });
      const canonicalAsOfDate = resolveSnapshotImportDate({
        rawDate: asOfDate,
        historical: isHistorical,
        todayIso,
      });

      if (!holdings || !Array.isArray(holdings) || holdings.length === 0) {
        res.status(400).json({ message: "No holdings to save" });
        return;
      }
      const suspiciousRows = holdings.filter((h: any) =>
        isLikelyNonHoldingText(h.companyName || h.rawHoldingText || ""));
      if (suspiciousRows.length > 0) {
        res.status(400).json({
          message: "The snapshot contains transaction/legal text instead of holdings. Remove those rows and use Import Contract Note for transaction documents.",
          code: "NON_HOLDING_ROWS",
        });
        return;
      }

      const deduped = new Map<string, any>();
      for (const h of holdings) {
        const key = snapshotHoldingDedupKey(h);
        if (!deduped.has(key)) {
          deduped.set(key, h);
        }
      }
      const dedupedHoldings = Array.from(deduped.values());
      if (dedupedHoldings.length < holdings.length) {
        console.log(`[snapshot-confirm] Deduplicated ${holdings.length} -> ${dedupedHoldings.length} holdings`);
      }

      let totalValue = 0;
      for (const h of dedupedHoldings) {
        if (h.currentValue) totalValue += h.currentValue;
      }

      let resolvedPortfolioId = portfolioId || null;
      if (resolvedPortfolioId) {
        const existingPortfolio = await storage.getPortfolioForTenant(resolvedPortfolioId, tenantId);
        if (!existingPortfolio) {
          res.status(404).json({ message: "Portfolio not found" });
          return;
        }
        if (isHistorical && existingPortfolio.type !== "DIRECT_EQUITY") {
          res.status(400).json({
            message: "Historical holdings upload is currently available only for Direct Equity portfolios.",
          });
          return;
        }
      } else {
        const tenantPortfolios = await storage.getPortfolios(undefined, tenantId);
        const directEquity = tenantPortfolios.find((p: any) => p.type === "DIRECT_EQUITY");
        if (directEquity) {
          resolvedPortfolioId = directEquity.id;
        } else {
          const newPortfolio = await storage.createPortfolio({
            name: "Direct Equity",
            type: "DIRECT_EQUITY",
            userId,
            tenantId,
          });
          resolvedPortfolioId = newPortfolio.id;
        }
      }

      const resolvedRows: Array<{ h: any; entityId: string | null; needsReview: boolean }> = [];
      for (const h of dedupedHoldings) {
        const { entityId, needsReview } = await resolveEntityId(h.entityName || "", userId, tenantId);
        resolvedRows.push({ h, entityId, needsReview });
      }

      const { snapshot, createdHoldings } = await withTenantDbContext(userId, tenantId, async (tx) => {
        await acquirePortfolioWriteLock(tx, tenantId, resolvedPortfolioId!);
        if (isHistorical) {
          const existingSnapshots = await storage.getSnapshotsByPortfolio(resolvedPortfolioId!, tx);
          if (sameDatedSnapshotExists(existingSnapshots, canonicalAsOfDate)) {
            throw new SnapshotImportPolicyError(
              `A holdings snapshot already exists for ${canonicalAsOfDate}. Delete that snapshot before importing a replacement.`,
              409,
              "SNAPSHOT_DATE_EXISTS",
            );
          }
        }
        const snapshot = await storage.createSnapshot({
          asOfDate: canonicalAsOfDate,
          sourceName: sourceName || "Excel Upload",
          evidenceKind: isHistorical ? "HISTORY_ONLY" : null,
          totalValue: totalValue || null,
          portfolioId: resolvedPortfolioId,
        }, tx);

        // Carry forward manually-entered purchase dates from the previous
        // snapshot so a re-import doesn't erase them (incoming file value wins).
        const priorDates = isHistorical
          ? { lookup: () => null }
          : await buildEquityPriorDateMap(resolvedPortfolioId!, snapshot.id, snapshot.createdAt);
        const createdHoldings = [];
        for (const { h, entityId, needsReview } of resolvedRows) {
          createdHoldings.push(await storage.createHolding({
            snapshotId: snapshot.id,
          entityId,
          companyName: h.companyName,
          ticker: h.ticker || null,
          isin: h.isin || null,
          exchange: h.exchange || null,
          market: h.market || null,
          currency: h.currency || null,
          accountId: h.accountId || null,
          quantity: h.quantity,
          lotSize: h.lotSize,
          avgCost: h.avgCost,
          allocationPct: h.allocationPct,
          purchaseValue: h.purchaseValue,
          marketPrice: h.marketPrice,
          currentValue: h.currentValue,
          gainValue: h.gainValue,
          gainPct: h.gainPct,
          irr: h.irr ?? null,
          purchaseDate: h.purchaseDate || priorDates.lookup(entityId, h.companyName, h.ticker),
          needsReview: h.needsReview || needsReview,
          rawHoldingText: h.rawHoldingText,
          rawRowJson: h.rawRowJson || null,
          }, tx));
        }
        return { snapshot, createdHoldings };
      });

      seedCompaniesFromHoldings().catch(() => {});

      res.json({ snapshot, holdingsCount: createdHoldings.length });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({
        message: err.message || "Failed to save snapshot",
        code: err?.code,
      });
    }
  });

  // Fill missing purchase dates in a snapshot from the portfolio's earlier
  // snapshots (entity-aware, ticker/name matched). Recovers dates a re-import
  // erased before carry-forward existed. Only NULL dates are touched.
  app.post("/api/snapshots/:id/backfill-purchase-dates", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const snapshotId = param(req, "id");
      const snapshot = await storage.getSnapshot(snapshotId);
      if (!snapshot || !snapshot.portfolioId) return res.status(404).json({ message: "Snapshot not found" });
      const portfolio = await storage.getPortfolio(snapshot.portfolioId);
      // Strict tenant check: legacy tenant-null portfolios are NOT writable
      // here — this is a write endpoint, not a read.
      if (!portfolio || portfolio.tenantId !== tenantId) {
        return res.status(404).json({ message: "Snapshot not found" });
      }

      const { filled, stillMissing } = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        await acquirePortfolioWriteLock(tx, tenantId, portfolio.id);
        // Source dates strictly from the snapshot that PRECEDES the target —
        // a later snapshot (e.g. a repurchase) must never feed dates backwards.
        const priorDates = await buildEquityPriorDateMap(portfolio.id, snapshotId, snapshot.createdAt);
        const holdings = await storage.getHoldingsBySnapshot(snapshotId, tx);
        let filled = 0;
        for (const h of holdings) {
          if (h.purchaseDate) continue;
          const date = priorDates.lookup(h.entityId, h.companyName, h.ticker);
          if (date) {
            await storage.updateHolding(h.id, { purchaseDate: date }, tx);
            filled++;
          }
        }
        return {
          filled,
          stillMissing: holdings.filter(h => !h.purchaseDate).length - filled,
        };
      });
      res.json({ ok: true, filled, stillMissing });
    } catch (err: any) {
      console.error("[backfill-purchase-dates] Error:", err);
      res.status(500).json({ message: err.message || "Failed to restore dates" });
    }
  });

  // ─── Wealth Register Upload (preview) ──────────────────────────
  app.post("/api/snapshots/upload-wealth-register", upload.single("file"), async (req: Request, res: Response) => {
    try {
      // Resolve authorization before inspecting a file or invoking the explicit PDF AI review flow.
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const file = req.file;
      if (!file) { res.status(400).json({ message: "No file uploaded" }); return; }
      const pdf = isPdfUpload(file.originalname, file.mimetype);
      const allowDbsAiReviewFallback = req.body?.aiReviewFallback === "true";
      const result = pdf
        ? await tryParseWealthRegisterPdf(file.buffer, { allowDbsAiReviewFallback })
        : tryParseWealthRegister(file.buffer);
      if (!result) {
        res.status(400).json({ message: "File does not appear to be a supported DBS Wealth Register or Investment Statement. Please upload the original Excel report or a text-readable PDF containing Portfolio Details." });
        return;
      }
      const fileHash = crypto.createHash("sha256").update(file.buffer).digest("hex");
      if (result.sourceKind === "dbs-investment-statement") {
        const tenantEntities = await storage.getEntities(undefined, tenantId);
        for (const group of result.groups) {
          const extractedNames = Array.from(new Set(group.holdings
            .map((holding) => holding.entityName.trim())
            .filter(Boolean)));
          const extractedName = extractedNames.length === 1 ? extractedNames[0] : "";
          const matches = extractedName
            ? tenantEntities.filter((entity) => entity.name.trim().toLowerCase() === extractedName.toLowerCase())
            : [];
          group.entityResolution = {
            extractedName,
            entityId: matches.length === 1 ? matches[0].id : null,
            needsReview: matches.length !== 1,
          };
        }
        // Reconciliation is calculated from tenant-scoped durable DBS evidence,
        // not from browser-supplied opening balances. Statement dates determine
        // predecessor order (never upload order or lexical display text).
        await withTenantDbContext(userId, tenantId, async tx => {
          const foreignPortfolios = (await storage.getPortfolios(undefined, tenantId, tx))
            .filter((portfolio: any) => portfolio.type === "FOREIGN_STOCKS");
          for (const group of result.groups) {
            const entityId = group.entityResolution?.entityId;
            const reportDate = group.asOfDate || result.reportDate;
            if (!entityId || !reportDate) continue;
            const snapshotsByPortfolio = await Promise.all(foreignPortfolios.map((portfolio: any) =>
              storage.getSnapshotsByPortfolio(portfolio.id, tx)));
            const candidateSnapshots = snapshotsByPortfolio.flat();
            const candidateHoldings = (await Promise.all(candidateSnapshots.map((snapshot: any) =>
              storage.getHoldingsBySnapshot(snapshot.id, tx)))).flat();
            const transactions = dbsReconciliationTransactionsForGroup(group, result.transactionEvents || []);
            group.reconciliation = reconcileDbsPreviewGroup({
              group, reportDate, transactions,
              evidence: scopeDbsEntityEvidence({ entityId, portfolios: foreignPortfolios, snapshots: candidateSnapshots, holdings: candidateHoldings }),
            });
          }
        });
      }
      const parseSessionId = cacheWealthRegisterParseSession({
        tenantId,
        userId,
        result,
        fileHash,
        fileName: path.basename(file.originalname || "dbs-statement.pdf").replace(/[\r\n"]/g, "_").slice(0, 255),
        mimeType: file.mimetype || "application/pdf",
        fileData: Buffer.from(file.buffer),
      });
      res.json({ ...result, parseSessionId });
    } catch (err: any) {
      const passwordProtected = err?.code === "PASSWORD_REQUIRED" || /password|encrypted/i.test(err?.message || "");
      const processingLimit = err?.code === DBS_PDF_PROCESSING_LIMIT_CODE;
      const unrecognizedDbsLayout = err?.code === "DBS_LAYOUT_UNRECOGNIZED";
      res.status(passwordProtected ? 400 : unrecognizedDbsLayout ? 422 : processingLimit ? 504 : 500).json({
        ...(processingLimit || unrecognizedDbsLayout ? { code: err.code } : {}),
        message: passwordProtected
          ? "This PDF is password-protected. Upload an unlocked copy of the Wealth Register."
          : err.message || "Failed to parse file",
      });
    }
  });

  // Rechecks tenant-bound canonical preview rows after the analyst resolves an
  // entity or excludes a reviewable transaction; no PDF bytes leave the cache.
  app.post("/api/snapshots/recheck-wealth-register", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const { parseSessionId, selectedGroups, selectedTransactionRowIds, entitySelections } = req.body || {};
    if (typeof parseSessionId !== "string") { res.status(400).json({ message: "A preview session is required." }); return; }
    const validation = validateWealthRegisterParseSession(getWealthRegisterParseSession(parseSessionId), tenantId, userId, selectedGroups, Date.now(), selectedTransactionRowIds);
    if (!validation.ok) { res.status(400).json({ message: validation.message }); return; }
    if (validation.session.result.sourceKind !== "dbs-investment-statement") { res.json({ groups: validation.session.result.groups }); return; }
    const selections = entitySelections && typeof entitySelections === "object" ? entitySelections as Record<string, unknown> : {};
    try {
      const reconciliations = await withTenantDbContext(userId, tenantId, async tx => {
        const allPortfolios = (await storage.getPortfolios(undefined, tenantId, tx)).filter((p: any) => p.type === "FOREIGN_STOCKS");
        const allSnapshots = (await Promise.all(allPortfolios.map((p: any) => storage.getSnapshotsByPortfolio(p.id, tx)))).flat();
        const allHoldings = (await Promise.all(allSnapshots.map((s: any) => storage.getHoldingsBySnapshot(s.id, tx)))).flat();
        const result: Record<string, any> = {};
        for (const group of validation.session.result.groups.filter(g => validation.selectedGroupKeys.includes(g.groupKey))) {
          const selectedEntity = selections[group.groupKey];
          const entityId: string | null = typeof selectedEntity === "string"
            ? selectedEntity
            : group.entityResolution?.entityId || null;
          if (!entityId || !await tenantEntity(entityId, tenantId, tx)) {
            result[group.groupKey] = { status: "UNAVAILABLE", requiresAcknowledgment: true, key: `${group.groupKey}:entity-unresolved`, exceptions: ["Select an entity before reconciliation can use trusted predecessor evidence."] };
            continue;
          }
          result[group.groupKey] = reconcileDbsPreviewGroup({
            group, reportDate: group.asOfDate || validation.session.result.reportDate || "",
            transactions: dbsReconciliationTransactionsForGroup(
              group,
              validation.session.result.transactionEvents || [],
              new Set(validation.selectedTransactionRowIds),
            ),
            evidence: scopeDbsEntityEvidence({ entityId, portfolios: allPortfolios, snapshots: allSnapshots, holdings: allHoldings }),
          });
        }
        return result;
      });
      const reconciliationFingerprint = dbsReconciliationRequestFingerprint(
        parseSessionId,
        validation.selectedGroupKeys,
        validation.selectedTransactionRowIds,
        selections,
      );
      // Session mutation is atomic in this event-loop turn. A later completed
      // recheck replaces this receipt, so an earlier response cannot authorize.
      const reconciliationReceipt = crypto.randomBytes(32).toString("base64url");
      storeWealthReconciliationReceipt(validation.session, reconciliationFingerprint, reconciliationReceipt);
      res.json({
        reconciliations,
        reconciliationReceipt,
        reconciliationFingerprint,
      });
    } catch (err: any) { res.status(500).json({ message: err.message || "Could not recheck reconciliation." }); }
  });

  // ─── Wealth Register Confirm (create one portfolio per group) ──────────────────────────
  app.post("/api/snapshots/confirm-wealth-register", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const { parseSessionId, selectedGroups, selectedTransactionRowIds, unavailableReconciliationKeys, entitySelections, reconciliationReceipt, reconciliationFingerprint } = req.body as {
        parseSessionId?: unknown;
        selectedGroups?: unknown;
        selectedTransactionRowIds?: unknown;
        unavailableReconciliationKeys?: unknown;
        entitySelections?: unknown;
        reconciliationReceipt?: unknown;
        reconciliationFingerprint?: unknown;
      };
      if (typeof parseSessionId !== "string" || !parseSessionId) {
        res.status(400).json({ message: "A Wealth Register preview session is required." }); return;
      }
      const session = getWealthRegisterParseSession(parseSessionId);
      const validation = validateWealthRegisterParseSession(session, tenantId, userId, selectedGroups, Date.now(), selectedTransactionRowIds);
      if (!validation.ok) {
        res.status(400).json({ message: validation.message }); return;
      }
      const groups = validation.session.result.groups;
      const selectedSet = new Set(validation.selectedGroupKeys);
      const selectedTransactionSet = new Set(validation.selectedTransactionRowIds);
      const selectedTransactions = (validation.session.result.transactionEvents || [])
        .filter((row: any) => selectedTransactionSet.has(row.canonicalRowId));
      const selectedClassifications = new Set(groups
        .filter((group: any) => selectedSet.has(group.groupKey))
        .map((group: any) => String(group.classification || "").trim().toLowerCase()));
      const cashGroupSelected = groups.some((group: any) =>
        selectedSet.has(group.groupKey) &&
        /\bcash\b/i.test(String(group.classification || group.section || "")));
      const usedSelectedTransactions = selectedTransactions.filter((row: any) =>
        row.legKind === "SECURITY"
          ? selectedClassifications.has(String(row.classification || "").trim().toLowerCase())
          : cashGroupSelected);
      if (usedSelectedTransactions.some((row: any) =>
        !row.classification ||
        (row.legKind === "SECURITY" && !row.securityCode && !row.securityName))) {
        res.status(400).json({ message: "Selected transaction rows contain an unresolved security identity or statement classification. Exclude them or correct the source statement before confirming." });
        return;
      }
      const acknowledgedUnavailable = new Set(Array.isArray(unavailableReconciliationKeys)
        ? unavailableReconciliationKeys.filter((key): key is string => typeof key === "string")
        : []);
      const asOfDate = wealthRegisterReportDateToIso(validation.session.result.reportDate);
      const isDbsStatement = validation.session.result.sourceKind === "dbs-investment-statement";
      const selectedGroupsToImport = groups.filter((group: any) =>
        selectedSet.has(group.groupKey) &&
        Array.isArray(group.holdings) &&
        (group.holdings.length > 0 ||
          (isDbsStatement && selectedTransactions.some((row: any) =>
            row.legKind === "SECURITY" &&
            String(row.classification || "").trim().toLowerCase() ===
              String(group.classification || "").trim().toLowerCase()))));
      if (selectedGroupsToImport.length === 0) {
        res.status(400).json({ message: "Select at least one LRS group with holdings, a summary value, or sold-position activity." });
        return;
      }
      const preparedGroups: any[] = [];
      if (isDbsStatement && !dbsStatementReportingTotalsMatch(validation.session.result)) {
        res.status(409).json({
          message: "DBS section totals do not match the printed statement Total Asset. Nothing was imported; upload the statement again.",
        });
        return;
      }
      const reviewedEntitySelections = entitySelections && typeof entitySelections === "object"
        ? entitySelections as Record<string, unknown>
        : {};
      if (isDbsStatement) {
        const expectedReceipt = dbsReconciliationRequestFingerprint(
          parseSessionId,
          validation.selectedGroupKeys,
          validation.selectedTransactionRowIds,
          reviewedEntitySelections,
        );
        if (reconciliationFingerprint !== expectedReceipt ||
          !matchesWealthReconciliationReceipt(validation.session, reconciliationReceipt, expectedReceipt)) {
          res.status(409).json({ message: "Selections changed or were not rechecked. Recheck reconciliation before confirming." });
          return;
        }
      }
      const dbsFxRates: Record<string, number> = { INR: 1 };
      if (isDbsStatement) {
        const currencies = new Set<string>();
        for (const group of selectedGroupsToImport) {
          for (const holding of group.holdings) {
            currencies.add(String(holding.currency || group.currency || "INR").toUpperCase());
          }
        }
        for (const row of usedSelectedTransactions) {
          currencies.add(String(row.currency || "INR").toUpperCase());
        }
        for (const currency of Array.from(currencies)) {
          dbsFxRates[currency] = currency === "INR" ? 1 : await getClosingExchangeRate(currency, "INR");
        }
      }

      for (const group of selectedGroupsToImport) {
        const assetType: "FOREIGN_STOCKS" | "MUTUAL_FUND" | "DIRECT_EQUITY" =
          isDbsStatement ? "FOREIGN_STOCKS" :
          group.assetType === "MUTUAL_FUND" || group.assetType === "DIRECT_EQUITY"
            ? group.assetType
            : "FOREIGN_STOCKS";
        const isForeign = assetType === "FOREIGN_STOCKS";
        const holdingMarket = isForeign ? "Global" : "India";
        const dbsClassification = String(group.classification || "Investment").trim();
        const dbsSubcategory = String(group.subcategory || "").trim();
        const dbsPortfolioLabel = dbsSubcategory &&
          dbsSubcategory.toLowerCase() !== dbsClassification.toLowerCase()
          ? `${dbsClassification} – ${dbsSubcategory}`
          : dbsClassification;
        const portfolioName = isDbsStatement
          ? `LRS – DBS ${dbsPortfolioLabel}`
          : isForeign ? `LRS – ${group.subcategory}` : group.subcategory;
        // Values in Wealth Register Report are already INR-denominated totals
        const investmentCurrency = group.currency || (isForeign ? "USD" : "INR");
        const description = isDbsStatement
          ? `Classified LRS ${group.classification || "investment"} portfolio – ${group.subcategory}. Imported from DBS Investment Statement (${asOfDate}); native values converted to INR with audit metadata retained.`
          : isForeign
          ? `LRS portfolio – ${group.subcategory}. Imported from Wealth Register Report (${asOfDate}). Investment currency: ${investmentCurrency}.`
          : `${group.subcategory}. Imported from Wealth Register Report (${asOfDate}).`;

        const convertedHoldings = isDbsStatement ? group.holdings.map((holding: any) => {
          const nativeCurrency = String(holding.currency || group.currency || "INR").toUpperCase();
          const fxRate = dbsFxRates[nativeCurrency] || 1;
          return convertDbsHoldingToInr(holding, group.classification, fxRate);
        }) : group.holdings;
        const totalValue = convertedHoldings.reduce((s: number, h: any) => s + (h.currentValue || 0), 0);
        const selectedEntityId = isDbsStatement
          ? (typeof reviewedEntitySelections[group.groupKey] === "string"
            ? reviewedEntitySelections[group.groupKey] as string
            : group.entityResolution?.entityId)
          : null;
        if (isDbsStatement && !selectedEntityId) {
          res.status(400).json({ message: `Select an entity for ${group.classification || group.subcategory} before importing.` });
          return;
        }

        preparedGroups.push({
          portfolioName,
          assetType,
          holdingMarket,
          description,
          totalValue,
          holdings: convertedHoldings,
          investmentCurrency,
          selectedEntityId,
          sourceName: isDbsStatement
            ? `DBS Investment Statement:${validation.session.fileHash || "unknown"}`
            : "Wealth Register Report",
          classification: group.classification || null,
          groupKey: group.groupKey,
          sourceGroup: group,
          reportDate: group.asOfDate || validation.session.result.reportDate,
          fxRates: dbsFxRates,
          reconciliationTransactions: dbsReconciliationTransactionsForGroup(
            group,
            validation.session.result.transactionEvents || [],
            selectedTransactionSet,
          ),
          transactions: dbsPersistenceTransactionsForGroup(
            group,
            validation.session.result.transactionEvents || [],
            selectedTransactionSet,
          ),
        });
      }
      if (isDbsStatement && new Set(preparedGroups.map((group) => group.selectedEntityId)).size !== 1) {
        res.status(400).json({ message: "All sections in one DBS statement must be assigned to the same entity." });
        return;
      }

      const created = await withTenantDbContext(userId, tenantId, async tx => {
        if (isDbsStatement) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dbs-statement-import:${tenantId}:${validation.session.fileHash || "unknown"}`}))`);
        }
        const results: { portfolioName: string; holdings: number; classification: string | null; status: "imported" | "already imported" }[] = [];
        const statementSnapshots: string[] = [];
        const statementEvidenceKinds = new Set<string>();
        for (const group of preparedGroups) {
          let snapshotEvidenceKind: string | null = null;
          if (isDbsStatement && !await tenantEntity(group.selectedEntityId, tenantId, tx)) {
            throw new Error(`The reviewed entity for ${group.portfolioName} is not in the active tenant`);
          }
          if (isDbsStatement) {
            const allForeignPortfolios = (await storage.getPortfolios(undefined, tenantId, tx))
              .filter((candidate: any) => candidate.type === "FOREIGN_STOCKS");
            const candidateSnapshots = (await Promise.all(allForeignPortfolios.map((candidate: any) =>
              storage.getSnapshotsByPortfolio(candidate.id, tx)))).flat();
            const candidateHoldings = (await Promise.all(candidateSnapshots.map((candidate: any) =>
              storage.getHoldingsBySnapshot(candidate.id, tx)))).flat();
            const reconciliation = reconcileDbsPreviewGroup({
              group: group.sourceGroup,
              reportDate: group.reportDate || asOfDate,
              transactions: group.reconciliationTransactions,
              evidence: scopeDbsEntityEvidence({ entityId: group.selectedEntityId, portfolios: allForeignPortfolios, snapshots: candidateSnapshots, holdings: candidateHoldings }),
            });
            if (reconciliation.status === "MISMATCH") {
              throw new LedgerCorrectionError(409, `Selected ${group.classification || group.portfolioName} transactions do not reconcile: ${reconciliation.exceptions.join(" ")}`);
            }
            if (reconciliation.status === "UNAVAILABLE" && !acknowledgedUnavailable.has(reconciliation.key)) {
              throw new LedgerCorrectionError(400, `Acknowledge unavailable opening evidence for ${group.classification || group.portfolioName} before confirming.`);
            }
            snapshotEvidenceKind = reconciliation.status === "RECONCILED"
              ? "DBS_RECONCILED"
              : "HISTORY_ONLY";
          }
          if (isDbsStatement) {
            const lockKey = dbsStatementImportLockIdentity(
              tenantId,
              group.selectedEntityId,
              group.groupKey,
              validation.session.fileHash || "unknown",
            );
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
          }
          const priorPortfolios = (await storage.getPortfolios(undefined, tenantId, tx))
            .filter((portfolio: any) =>
              portfolio.name === group.portfolioName &&
              portfolio.type === group.assetType &&
              (!isDbsStatement || portfolio.entityId === group.selectedEntityId));
          const alreadyImported = (await Promise.all(
            priorPortfolios.map((portfolio: any) => storage.getSnapshotsByPortfolio(portfolio.id, tx)),
          )).flat().some((snapshot: any) =>
            isDbsStatement
              ? snapshot.sourceName === group.sourceName
              : snapshot.asOfDate === asOfDate && snapshot.sourceName === "Wealth Register Report");
          if (alreadyImported) {
            const existingSnapshots = (await Promise.all(
              priorPortfolios.map((portfolio: any) => storage.getSnapshotsByPortfolio(portfolio.id, tx)),
            )).flat().filter((snapshot: any) => snapshot.sourceName === group.sourceName);
            statementSnapshots.push(...existingSnapshots.map((snapshot: any) => snapshot.id));
            existingSnapshots.forEach((snapshot: any) =>
              statementEvidenceKinds.add(snapshot.evidenceKind || "HISTORY_ONLY"));
            results.push({ portfolioName: group.portfolioName, holdings: group.holdings.length, classification: group.classification, status: "already imported" });
            continue;
          }
          const portfolio = isDbsStatement && priorPortfolios.length > 0
            ? priorPortfolios[0]
            : await storage.createPortfolio({
            name: group.portfolioName,
            type: group.assetType,
            market: group.holdingMarket,
            currency: "INR",
            description: group.description,
            userId,
            tenantId,
             ...(isDbsStatement ? { entityId: group.selectedEntityId } : {}),
          }, tx);
          const snapshot = await storage.createSnapshot({
            asOfDate,
            sourceName: group.sourceName,
            evidenceKind: snapshotEvidenceKind,
            totalValue: group.totalValue || null,
            portfolioId: portfolio.id,
          }, tx);
          statementSnapshots.push(snapshot.id);
          statementEvidenceKinds.add(snapshotEvidenceKind || "HISTORY_ONLY");
          const holdingsToInsert = [];
          for (const holding of group.holdings) {
            const resolved = isDbsStatement
              ? { entityId: group.selectedEntityId, needsReview: false }
              : await resolveEntityId(holding.entityName || "", userId, tenantId, tx);
            holdingsToInsert.push({
              snapshotId: snapshot.id,
              entityId: resolved.entityId,
              companyName: holding.companyName,
              ticker: null,
              exchange: null,
              market: group.holdingMarket,
              // Wealth Register values are INR totals; DBS native values were
              // converted above and retain their originals in rawRowJson.
              currency: "INR",
              accountId: holding.accountId || null,
              quantity: holding.quantity,
              lotSize: holding.lotSize || null,
              avgCost: holding.avgCost || null,
              allocationPct: holding.allocationPct || null,
              purchaseValue: holding.purchaseValue || null,
              marketPrice: holding.marketPrice || null,
              currentValue: holding.currentValue || null,
              gainValue: holding.gainValue || null,
              gainPct: holding.gainPct || null,
              irr: holding.irrPct ?? null,
              purchaseDate: null,
              needsReview: isDbsStatement ? false : holding.needsReview || resolved.needsReview,
              rawHoldingText: holding.rawHoldingText || holding.companyName,
              rawRowJson: {
                ...(holding.rawRowJson || {}),
                investmentCurrency: holding.currency || group.investmentCurrency,
              },
            });
          }
          const createdHoldings = await storage.createHoldings(holdingsToInsert, tx);
          for (const row of group.transactions || []) {
            const normalizeIdentity = (value: unknown) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
            const matchedHolding = createdHoldings.find((holding: any) => {
              const raw = holding.rawRowJson || {};
              if (row.securityCode && (raw.securityCode || raw.ISIN)) {
                return normalizeIdentity(row.securityCode) === normalizeIdentity(raw.securityCode || raw.ISIN);
              }
              return row.securityName && normalizeIdentity(row.securityName) === normalizeIdentity(holding.companyName);
            });
            await storage.createTradeTransaction({
              tenantId,
              portfolioId: portfolio.id,
              portfolioName: portfolio.name,
              portfolioType: portfolio.type,
              entityId: group.selectedEntityId,
              action: row.action,
              name: row.securityName || row.cashAccount || `${row.currency} investment cash`,
              ticker: row.securityCode || null,
              isin: null,
              assetType: "foreign_stock",
              quantity: row.quantity || 0,
              price: row.price,
              amount: Math.abs(row.signedCashAmount || 0) * Number(group.fxRates?.[row.currency] || 1),
              currency: row.currency,
              tradeDate: row.transactionDate,
              valueDate: row.valueDate,
              statementClassification: row.classification,
              accountId: row.cashAccount,
              signedCashAmount: row.signedCashAmount,
              nativeDebit: row.nativeDebit,
              nativeCredit: row.nativeCredit,
              sourceReference: row.reference,
              linkedEventId: row.linkedEventId,
              legKind: row.legKind,
              tableSource: row.tableSource,
              evidenceJson: {
                rawText: row.rawText,
                warnings: row.warnings,
                canonicalRowId: row.canonicalRowId,
                fxRateToInr: Number(group.fxRates?.[row.currency] || 1),
                reportingCurrency: "INR",
              } as any,
              entryMode: "HISTORY_ONLY",
              appliedSnapshotId: snapshot.id,
              appliedHoldingId: matchedHolding?.id || null,
              sourceFileHash: validation.session.fileHash || null,
              parserVersion: "dbs-lrs-v1",
              confidence: row.confidence,
              needsReview: row.warnings.length > 0,
              reviewReasons: row.warnings,
              destinationKey: `dbs-lrs:${portfolio.id}`,
              rowFingerprint: row.rowFingerprint,
            }, tx);
          }
          results.push({ portfolioName: group.portfolioName, holdings: holdingsToInsert.length, classification: group.classification, status: "imported" });
        }
        if (
          isDbsStatement &&
          validation.session.fileData?.length &&
          validation.session.fileHash &&
          preparedGroups[0]?.selectedEntityId
        ) {
          const evidenceKind = statementEvidenceKinds.has("DBS_RECONCILED")
            ? "DBS_RECONCILED"
            : "HISTORY_ONLY";
          await tx.insert(dbsStatementDocuments).values({
            tenantId,
            entityId: preparedGroups[0].selectedEntityId,
            uploadedByUserId: userId,
            reportDate: asOfDate,
            reportingCurrency: validation.session.result.reportingCurrency || "SGD",
            reportingTotal: Number(validation.session.result.reportingTotal || 0),
            reconciliationStatus: evidenceKind === "DBS_RECONCILED" ? "RECONCILED" : "UNAVAILABLE",
            evidenceKind,
            classifications: preparedGroups.map((group) => group.classification).filter(Boolean),
            snapshotIds: Array.from(new Set(statementSnapshots)),
            fileName: validation.session.fileName || "dbs-statement.pdf",
            mimeType: validation.session.mimeType || "application/pdf",
            fileSize: validation.session.fileData.length,
            fileSha256: validation.session.fileHash,
            fileData: validation.session.fileData,
          }).onConflictDoNothing();
        }
        return results;
      });

      seedCompaniesFromHoldings().catch(() => {});

      res.json({ created });
    } catch (err: any) {
      if (err instanceof LedgerCorrectionError) {
        res.status(err.status).json({ message: err.message });
        return;
      }
      res.status(500).json({ message: err.message || "Failed to import portfolios" });
    }
  });

  app.get("/api/lrs/statements", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const rows = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
      tx.select({
        id: dbsStatementDocuments.id,
        entityId: dbsStatementDocuments.entityId,
        entityName: entities.name,
        reportDate: dbsStatementDocuments.reportDate,
        reportingCurrency: dbsStatementDocuments.reportingCurrency,
        reportingTotal: dbsStatementDocuments.reportingTotal,
        reconciliationStatus: dbsStatementDocuments.reconciliationStatus,
        evidenceKind: dbsStatementDocuments.evidenceKind,
        classifications: dbsStatementDocuments.classifications,
        fileName: dbsStatementDocuments.fileName,
        fileSize: dbsStatementDocuments.fileSize,
        createdAt: dbsStatementDocuments.createdAt,
      }).from(dbsStatementDocuments)
        .innerJoin(entities, eq(entities.id, dbsStatementDocuments.entityId))
        .where(eq(dbsStatementDocuments.tenantId, tenantId))
        .orderBy(desc(dbsStatementDocuments.reportDate), desc(dbsStatementDocuments.createdAt)),
    );
    res.json(rows);
  });

  app.get("/api/lrs/statements/:id/file", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const [document] = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
      tx.select().from(dbsStatementDocuments).where(and(
        eq(dbsStatementDocuments.id, param(req, "id")),
        eq(dbsStatementDocuments.tenantId, tenantId),
      )).limit(1),
    );
    if (!document) return res.status(404).json({ message: "Statement not found" });
    res.setHeader("Content-Type", document.mimeType);
    res.setHeader("Content-Length", String(document.fileSize));
    res.setHeader("Content-Disposition", `${req.query.download === "true" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(document.fileName)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.send(document.fileData);
  });

  app.delete("/api/lrs/statements/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const [deleted] = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
      tx.delete(dbsStatementDocuments).where(and(
        eq(dbsStatementDocuments.id, param(req, "id")),
        eq(dbsStatementDocuments.tenantId, tenantId),
      )).returning({ id: dbsStatementDocuments.id }),
    );
    if (!deleted) return res.status(404).json({ message: "Statement not found" });
    res.json({ success: true });
  });

  // ─── PMS Wealth Register Upload (preview mandates) ──────────────────────────
  // ─── Alternatives Wealth Register import (Commodity, Debentures, Insurance/Pension, Invits, Jewellery, …) ──
  app.post("/api/alternatives/upload-wealth-register", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) { res.status(400).json({ message: "No file uploaded" }); return; }
      const result = parseWealthRegisterAlternatives(file.buffer);
      if (!result) {
        res.status(400).json({ message: "File does not appear to be a Wealth Register Report. Please upload the correct Excel file." });
        return;
      }
      if (result.items.length === 0) {
        res.status(400).json({ message: "No Alternatives investments were found in this Wealth Register Report." });
        return;
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to parse file" });
    }
  });

  app.post("/api/alternatives/confirm-wealth-register", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const { items, reportDate } = req.body as {
        items: WealthAlternativeItem[];
        reportDate: string | null;
      };
      if (!items || !Array.isArray(items) || items.length === 0) {
        res.status(400).json({ message: "No alternatives provided" }); return;
      }

      // Dedupe guard: skip items that already exist as an ALTERNATIVES portfolio
      // (same normalized name + entity) so re-importing a file or retrying after
      // a partial failure never creates duplicates.
      const existing = await storage.getPortfolios(userId, tenantId);
      const existingKeys = new Set(
        existing
          .filter((p: any) => p.type === "ALTERNATIVES")
          .map((p: any) => `${(p.name || "").trim().toLowerCase()}::${p.entityId || ""}`)
      );

      const created: { portfolioName: string; entityName: string; category: string }[] = [];
      const skipped: { portfolioName: string; reason: string }[] = [];
      for (const m of items) {
        const { entityId, needsReview } = await resolveEntityId(m.entityName || "", userId, tenantId);
        const asOfDate = m.valuationDate || reportDate || new Date().toISOString().split("T")[0];
        const category = (m.subcategory || "").trim() || null;

        const dedupeKey = `${(m.name || "").trim().toLowerCase()}::${entityId || ""}`;
        if (existingKeys.has(dedupeKey)) {
          skipped.push({ portfolioName: m.name, reason: "already imported" });
          continue;
        }
        existingKeys.add(dedupeKey);

        const portfolio = await storage.createPortfolio({
          name: m.name,
          type: "ALTERNATIVES",
          category,
          market: "India",
          currency: m.currency || "INR",
          description: `Imported from Wealth Register Report (${reportDate || asOfDate}).`,
          entityId,
          userId,
          tenantId,
        });

        const snapshot = await storage.createSnapshot({
          asOfDate,
          sourceName: "Wealth Register Report",
          totalValue: m.currentValue ?? null,
          portfolioId: portfolio.id,
        });

        await storage.createHoldings([{
          snapshotId: snapshot.id,
          entityId,
          companyName: m.name,
          ticker: null,
          exchange: null,
          market: "India",
          currency: m.currency || "INR",
          accountId: m.accountId || null,
          quantity: 1,
          lotSize: null,
          avgCost: m.invested ?? null,
          allocationPct: m.allocationPct ?? null,
          purchaseValue: m.invested ?? null,
          marketPrice: m.currentValue ?? null,
          currentValue: m.currentValue ?? null,
          gainValue: m.gainValue ?? null,
          gainPct: m.gainPct ?? null,
          irr: m.irrPct ?? null,
          purchaseDate: null,
          needsReview: !m.entityName || needsReview,
          rawHoldingText: m.rawText || m.name,
          rawRowJson: { irr: m.irrPct, valuationDate: m.valuationDate, accountId: m.accountId, subcategory: m.subcategory, isAlternative: true },
        }]);

        created.push({ portfolioName: m.name, entityName: m.entityName || "", category: category || "" });
      }

      res.json({ created, skipped });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to import alternatives" });
    }
  });

  app.post("/api/pms/upload-wealth-register", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) { res.status(400).json({ message: "No file uploaded" }); return; }
      const result = parseWealthRegisterPms(file.buffer);
      if (!result) {
        res.status(400).json({ message: "File does not appear to be a Wealth Register Report. Please upload the correct Excel file." });
        return;
      }
      if (result.mandates.length === 0) {
        res.status(400).json({ message: "No Equity PMS mandates were found in this Wealth Register Report." });
        return;
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to parse file" });
    }
  });

  // ─── PMS Wealth Register Confirm (one PMS portfolio per mandate) ────────────
  app.post("/api/pms/confirm-wealth-register", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const { mandates, reportDate } = req.body as {
        mandates: WealthPmsMandate[];
        reportDate: string | null;
      };
      if (!mandates || !Array.isArray(mandates) || mandates.length === 0) {
        res.status(400).json({ message: "No PMS mandates provided" }); return;
      }

      const created: { portfolioName: string; entityName: string }[] = [];
      for (const m of mandates) {
        const { entityId, needsReview } = await resolveEntityId(m.entityName || "", userId, tenantId);
        const asOfDate = m.valuationDate || reportDate || new Date().toISOString().split("T")[0];

        const portfolio = await storage.createPortfolio({
          name: m.name,
          type: "PMS",
          market: "India",
          currency: "INR",
          description: `Imported from Wealth Register Report (${reportDate || asOfDate}).`,
          entityId,
          userId,
          tenantId,
        });

        const snapshot = await storage.createSnapshot({
          asOfDate,
          sourceName: "Wealth Register Report",
          totalValue: m.currentValue ?? null,
          portfolioId: portfolio.id,
        });

        await storage.createHoldings([{
          snapshotId: snapshot.id,
          entityId,
          companyName: m.name,
          ticker: null,
          exchange: null,
          market: "India",
          currency: "INR",
          accountId: m.accountId || null,
          quantity: 1,
          lotSize: null,
          avgCost: m.invested ?? null,
          allocationPct: m.allocationPct ?? null,
          purchaseValue: m.invested ?? null,
          marketPrice: m.currentValue ?? null,
          currentValue: m.currentValue ?? null,
          gainValue: m.gainValue ?? null,
          gainPct: m.gainPct ?? null,
          irr: m.irrPct ?? null,
          purchaseDate: null,
          needsReview: !m.entityName || needsReview,
          rawHoldingText: m.rawText || m.name,
          rawRowJson: { irr: m.irrPct, valuationDate: m.valuationDate, accountId: m.accountId, isPmsMandate: true },
        }]);

        created.push({ portfolioName: m.name, entityName: m.entityName || "" });
      }

      res.json({ created });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to import PMS mandates" });
    }
  });

  // ─── Parse a PMS statement without a target portfolio ──────────────────────
  // Used by the top-level "Import Excel/PDF" button: asset-manager statement
  // PDFs/images are parsed with AI and the client then picks (or creates) the
  // fund the figures belong to. Registered before the :portfolioId routes.
  app.post("/api/pms/statement/parse", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const file = req.file;
      if (!file) { res.status(400).json({ message: "No file uploaded" }); return; }
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const { parsePmsStatement } = await import("./screenshot-parser");
      const result = await parsePmsStatement(file.buffer, file.mimetype || "", file.originalname);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to parse statement" });
    }
  });

  // ─── Atomic create-new-PMS + first statement ────────────────────────────────
  // Used by the statement-file import dialog's "Create new PMS portfolio" path.
  // Creates the portfolio, its first statement snapshot, the summary holding,
  // and the file attachment in ONE transaction — a failure at any step rolls
  // everything back, so no empty portfolio row can ever be left behind.
  app.post("/api/pms/statement/import-new", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = (req.user as any)?.id as string;
      if (!await unlockReqPdfs(req, res, tenantId)) return;

      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      if (!name) { res.status(400).json({ message: "Portfolio name is required" }); return; }
      const entityId = typeof req.body?.entityId === "string" && req.body.entityId.trim() ? req.body.entityId.trim() : null;
      if (entityId) {
        const entities = await storage.getEntities(undefined, tenantId);
        if (!entities.some((e: any) => e.id === entityId)) {
          res.status(404).json({ message: "Entity not found" }); return;
        }
      }
      const manager = typeof req.body?.manager === "string" && req.body.manager.trim() ? req.body.manager.trim() : null;
      const market = typeof req.body?.market === "string" && req.body.market.trim() ? req.body.market.trim() : "India";
      const currency = typeof req.body?.currency === "string" && req.body.currency.trim() ? req.body.currency.trim() : "INR";

      const toNumOrNull = (v: any): number | null => {
        if (v == null || v === "") return null;
        const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
        return isFinite(n) ? n : null;
      };
      const invested = toNumOrNull(req.body?.invested);
      const currentValue = toNumOrNull(req.body?.currentValue);
      const irrPct = toNumOrNull(req.body?.irrPct);
      const rawDate = typeof req.body?.asOfDate === "string" ? req.body.asOfDate.trim() : "";
      const asOfDate = rawDate || new Date().toISOString().split("T")[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate) || isNaN(Date.parse(asOfDate))) {
        res.status(400).json({ message: "Statement date must be a valid YYYY-MM-DD date" }); return;
      }
      if (currentValue == null) {
        res.status(400).json({ message: "Current value is required" }); return;
      }
      const gainValue = invested != null ? currentValue - invested : null;
      const gainPct = invested != null && invested > 0 ? ((currentValue - invested) / invested) * 100 : null;
      const r1m = toNumOrNull(req.body?.r1m);
      const r3m = toNumOrNull(req.body?.r3m);
      const r1y = toNumOrNull(req.body?.r1y);
      const r3y = toNumOrNull(req.body?.r3y);
      const r5y = toNumOrNull(req.body?.r5y);
      const rSI = toNumOrNull(req.body?.rSI);

      // Capital flows extracted from the statement (optional). Even for a
      // "new" portfolio, the same fund may already exist as earlier re-import
      // rows — dedupe against the whole name+entity group before inserting.
      const { normalizeExtractedCapitalFlows, dedupeCapitalFlows, financialYearOf } =
        await import("./pms-capital-flows");
      let flowsToInsert: import("./pms-capital-flows").ExtractedCapitalFlow[] = [];
      let flowsSkipped = 0;
      if (typeof req.body?.capitalFlows === "string" && req.body.capitalFlows.trim()) {
        let rawFlows: unknown = null;
        try { rawFlows = JSON.parse(req.body.capitalFlows); } catch {
          res.status(400).json({ message: "capitalFlows must be valid JSON" }); return;
        }
        const { flows: candidates } = normalizeExtractedCapitalFlows(rawFlows);
        if (candidates.length > 0) {
          const existing = await withTenantDbContext(userId, tenantId, async (tx) => {
            const allPortfolios = await storage.getPortfolios(undefined, tenantId, tx);
            const groupIds = allPortfolios
              .filter((p: any) => p.type === "PMS"
                && p.name.trim().toUpperCase() === name.trim().toUpperCase()
                && (p.entityId || "") === (entityId || "")
                && String(p.currency || "INR").toUpperCase() === currency.toUpperCase())
              .map((p: any) => p.id);
            return (await Promise.all(
              groupIds.map((id: string) => storage.getPmsCashFlows(id, tx)),
            )).flat();
          });
          const deduped = dedupeCapitalFlows(candidates, existing);
          flowsToInsert = deduped.toInsert;
          flowsSkipped = deduped.skipped.length;
        }
      }

      const schema = await import("@shared/schema");
      const result = await withTenantDbContext(userId, tenantId, async (tx) => {
        const [portfolio] = await tx.insert(schema.portfolios).values({
          name,
          type: "PMS",
          market,
          currency,
          manager,
          entityId,
          userId,
          tenantId,
        }).returning();

        const [snapshot] = await tx.insert(schema.snapshots).values({
          asOfDate,
          sourceName: "PMS Statement",
          totalValue: currentValue,
          portfolioId: portfolio.id,
          r1m: r1m ?? undefined,
          r3m: r3m ?? undefined,
          r1y: r1y ?? undefined,
          r3y: r3y ?? undefined,
          r5y: r5y ?? undefined,
          rSI: rSI ?? undefined,
        }).returning();

        await tx.insert(schema.equityHoldings).values({
          snapshotId: snapshot.id,
          entityId,
          companyName: name,
          ticker: null,
          exchange: null,
          market,
          currency,
          accountId: null,
          quantity: 1,
          lotSize: null,
          avgCost: invested,
          allocationPct: null,
          purchaseValue: invested,
          marketPrice: currentValue,
          currentValue,
          gainValue,
          gainPct,
          irr: irrPct,
          purchaseDate: null,
          needsReview: false,
          rawHoldingText: name,
          rawRowJson: { irr: irrPct, asOfDate, source: "pms-statement", isPmsMandate: true },
        });

        if (req.file) {
          await tx.insert(schema.statementAttachments).values({
            snapshotId: snapshot.id,
            fileName: req.file.originalname || `statement-${asOfDate}`,
            mimeType: req.file.mimetype || "application/octet-stream",
            fileData: req.file.buffer,
          });
        }

       // Capital flows land in the same transaction — a failure rolls back
        // the portfolio, snapshot, holding, attachment, and flows together.
        const { buildPmsFundGroupKey } = await import("./pms-cash-flow-xirr");
        const fundGroupKey = buildPmsFundGroupKey({ name, entityId, currency });
        const evidence = `[from statement dated ${asOfDate}${req.file?.originalname ? `: ${req.file.originalname}` : ""}]`;
        for (const f of flowsToInsert) {
          await tx.insert(schema.pmsCashFlows).values({
            portfolioId: portfolio.id,
            date: f.date,
            amount: f.amount,
            type: f.type,
            financialYear: financialYearOf(f.date),
            description: (f.description ? `${f.description} ${evidence}` : evidence).slice(0, 400),
            tenantId,
            entityId,
            fundGroupKey,
            currency,
            sourceType: "STATEMENT",
            evidenceReference: req.file?.originalname || `statement-${asOfDate}`,
            evidenceMetadata: { statementDate: asOfDate },
            actorUserId: userId,
          });
        }

        return { portfolio, snapshot };
      });

      invalidateScorecardCache(tenantId);
      res.json({
        ok: true,
        portfolioId: result.portfolio.id,
        portfolioName: result.portfolio.name,
        snapshotId: result.snapshot.id,
        asOfDate, currentValue, invested, irrPct,
        flowsAdded: flowsToInsert.length, flowsSkipped,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to import statement" });
    }
  });

  // ─── PMS Statement Vault ───────────────────────────────────────────────────
  // Lists attachment metadata only. Original file bytes remain behind the
  // tenant-checked snapshot attachment endpoint.
  app.get("/api/pms/statements/vault", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const userId = getUserId(req);
      const schema = await import("@shared/schema");
      const rows = await withTenantDbContext(userId, tenantId, (tx) =>
        tx.select({
          attachmentId: schema.statementAttachments.id,
          snapshotId: schema.snapshots.id,
          statementDate: schema.snapshots.asOfDate,
          uploadedAt: schema.statementAttachments.createdAt,
          fileName: schema.statementAttachments.fileName,
          mimeType: schema.statementAttachments.mimeType,
          fileSize: sql<number>`octet_length(${schema.statementAttachments.fileData})`,
          portfolioId: schema.portfolios.id,
          portfolioName: schema.portfolios.name,
          entityId: schema.portfolios.entityId,
          entityName: schema.entities.name,
        })
          .from(schema.statementAttachments)
          .innerJoin(schema.snapshots, eq(schema.statementAttachments.snapshotId, schema.snapshots.id))
          .innerJoin(schema.portfolios, eq(schema.snapshots.portfolioId, schema.portfolios.id))
          .leftJoin(schema.entities, eq(schema.portfolios.entityId, schema.entities.id))
          .where(and(
            eq(schema.portfolios.tenantId, tenantId),
            eq(schema.portfolios.type, "PMS"),
          ))
          .orderBy(desc(schema.snapshots.asOfDate), desc(schema.statementAttachments.createdAt)));
      res.json(rows.map((row: any) => ({ ...row, fileSize: Number(row.fileSize || 0) })));
    } catch (err: any) {
      console.error("[pms-statement-vault] Error:", err);
      res.status(500).json({ message: err.message || "Failed to load PMS statement vault" });
    }
  });

  // ─── Add PMS Statement (AI-extracted, per fund) ─────────────────────────────
  // Step 1: upload a PMS statement (PDF/image) → AI extracts headline figures for review
  app.post("/api/pms/:portfolioId/statement/parse", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const portfolio = await storage.getPortfolio(param(req, "portfolioId"));
      if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
      const file = req.file;
      if (!file) { res.status(400).json({ message: "No file uploaded" }); return; }
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const { parsePmsStatement } = await import("./screenshot-parser");
      const expectedFundName = typeof req.body?.expectedFundName === "string" ? req.body.expectedFundName : undefined;
      const result = await parsePmsStatement(file.buffer, file.mimetype || "", file.originalname, expectedFundName);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to parse statement" });
    }
  });

  // Step 2: confirm reviewed figures → create a dated snapshot + one summary holding
  app.post("/api/pms/:portfolioId/statement", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const portfolio = await storage.getPortfolio(param(req, "portfolioId"));
      if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
      if (portfolio.type !== "PMS" && portfolio.type !== "ALTERNATIVES") { res.status(400).json({ message: "Statements can only be added to PMS or Alternatives portfolios" }); return; }
      if (!await unlockReqPdfs(req, res, tenantId)) return;

      const toNumOrNull = (v: any): number | null => {
        if (v == null || v === "") return null;
        const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
        return isFinite(n) ? n : null;
      };
      const invested = toNumOrNull(req.body?.invested);
      const currentValue = toNumOrNull(req.body?.currentValue);
      const irrPct = toNumOrNull(req.body?.irrPct);
      const rawDate = typeof req.body?.asOfDate === "string" ? req.body.asOfDate.trim() : "";
      const asOfDate = rawDate || new Date().toISOString().split("T")[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate) || isNaN(Date.parse(asOfDate))) {
        res.status(400).json({ message: "Statement date must be a valid YYYY-MM-DD date" }); return;
      }

      if (currentValue == null) {
        res.status(400).json({ message: "Current value is required" }); return;
      }

      const gainValue = invested != null ? currentValue - invested : null;
      const gainPct = invested != null && invested > 0 ? ((currentValue - invested) / invested) * 100 : null;
      let purchaseDate: string | null = selectPmsInceptionDate(portfolio.purchaseDate, []);
      if (!purchaseDate) {
        const priorSnapshots = await storage.getSnapshotsByPortfolio(portfolio.id);
        const sortedPrior = [...priorSnapshots].sort((a: any, b: any) => {
          const byDate = parseSnapshotDateMs(b.asOfDate) - parseSnapshotDateMs(a.asOfDate);
          if (byDate !== 0) return byDate;
          return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        });
        for (const priorSnapshot of sortedPrior) {
          const priorHoldings = await withTenantDbContext(getUserId(req), tenantId, async tx =>
            overlayHoldingRows(
              tx,
              tenantId,
              "equity_holding",
              await storage.getHoldingsBySnapshot(priorSnapshot.id, tx),
            ));
          purchaseDate = selectPmsInceptionDate(
            purchaseDate,
            priorHoldings.map((holding: any) => holding.purchaseDate),
          );
          if (purchaseDate) break;
        }
      }

      // Stated period returns from the statement (optional)
      const r1m = toNumOrNull(req.body?.r1m);
      const r3m = toNumOrNull(req.body?.r3m);
      const r1y = toNumOrNull(req.body?.r1y);
      const r3y = toNumOrNull(req.body?.r3y);
      const r5y = toNumOrNull(req.body?.r5y);
      const rSI = toNumOrNull(req.body?.rSI);

      // Record extracted/confirmed capital flows (contributions, withdrawals,
      // distributions) with per-row statement evidence. Statements usually
      // repeat the full flow history, so rows already recorded anywhere in
      // this fund's group (same name + entity across re-import rows) are
      // skipped — never double-counted.
      let capitalFlowCandidates: any[] = [];
      let capitalFlowTools: typeof import("./pms-capital-flows") | null = null;
      if (typeof req.body?.capitalFlows === "string" && req.body.capitalFlows.trim()) {
        capitalFlowTools = await import("./pms-capital-flows");
        let rawFlows: unknown = null;
        try { rawFlows = JSON.parse(req.body.capitalFlows); } catch {
          res.status(400).json({ message: "capitalFlows must be valid JSON" }); return;
        }
        capitalFlowCandidates = capitalFlowTools.normalizeExtractedCapitalFlows(rawFlows).flows;
      }

      const saved = await withTenantDbContext(getUserId(req), tenantId, async tx => {
        if (purchaseDate && !portfolio.purchaseDate) {
          await storage.updatePortfolio(portfolio.id, { purchaseDate }, tx);
        }
        const snapshot = await storage.createSnapshot({
          asOfDate,
          sourceName: "PMS Statement",
          totalValue: currentValue,
          portfolioId: portfolio.id,
          r1m: r1m ?? undefined,
          r3m: r3m ?? undefined,
          r1y: r1y ?? undefined,
          r3y: r3y ?? undefined,
          r5y: r5y ?? undefined,
          rSI: rSI ?? undefined,
        }, tx);
        await storage.createHoldings([{
          snapshotId: snapshot.id,
          entityId: portfolio.entityId || null,
          companyName: portfolio.name,
          ticker: null,
          exchange: null,
          market: portfolio.market || "India",
          currency: portfolio.currency || "INR",
          accountId: null,
          quantity: 1,
          lotSize: null,
          avgCost: invested,
          allocationPct: null,
          purchaseValue: invested,
          marketPrice: currentValue,
          currentValue,
          gainValue,
          gainPct,
          irr: irrPct,
          purchaseDate,
          needsReview: false,
          rawHoldingText: portfolio.name,
          rawRowJson: { irr: irrPct, asOfDate, source: "pms-statement", isPmsMandate: true },
        }], tx);
        if (req.file) {
          await storage.saveStatementAttachment(
            snapshot.id,
            req.file.originalname || `statement-${asOfDate}`,
            req.file.mimetype || "application/octet-stream",
            req.file.buffer,
            tx,
          );
        }

        let flowsAdded = 0;
        let flowsSkipped = 0;
        if (capitalFlowTools && capitalFlowCandidates.length > 0) {
          const allPortfolios = await storage.getPortfolios(undefined, tenantId, tx);
          const groupIds = allPortfolios
            .filter((p: any) => p.type === "PMS"
              && p.name.trim().toUpperCase() === portfolio.name.trim().toUpperCase()
              && (p.entityId || "") === (portfolio.entityId || "")
              && String(p.currency || "INR").toUpperCase() === String(portfolio.currency || "INR").toUpperCase())
            .map((p: any) => p.id);
          const existing = (await Promise.all(
            groupIds.map((id: string) => storage.getPmsCashFlows(id, tx)),
          )).flat();
          const { toInsert, skipped } = capitalFlowTools.dedupeCapitalFlows(
            capitalFlowCandidates,
            existing,
          );
          const evidence = `[from statement dated ${asOfDate}${req.file?.originalname ? `: ${req.file.originalname}` : ""}]`;
          const { buildPmsFundGroupKey } = await import("./pms-cash-flow-xirr");
          const fundGroupKey = buildPmsFundGroupKey({
            name: portfolio.name,
            entityId: portfolio.entityId,
            currency: portfolio.currency,
          });
          for (const f of toInsert) {
            await storage.createPmsCashFlow({
              portfolioId: portfolio.id,
              date: f.date,
              amount: f.amount,
              type: f.type,
              financialYear: capitalFlowTools.financialYearOf(f.date),
              description: (f.description ? `${f.description} ${evidence}` : evidence).slice(0, 400),
              tenantId,
              entityId: portfolio.entityId || null,
              fundGroupKey,
              currency: String(portfolio.currency || "INR").toUpperCase(),
              sourceType: "STATEMENT",
              evidenceReference: req.file?.originalname || `statement-${asOfDate}`,
              evidenceMetadata: { statementDate: asOfDate },
              actorUserId: getUserId(req),
            }, tx);
          }
          flowsAdded = toInsert.length;
          flowsSkipped = skipped.length;
        }
        return { snapshot, flowsAdded, flowsSkipped };
      });

      invalidateScorecardCache(tenantId);

      res.json({
        ok: true,
        snapshotId: saved.snapshot.id,
        asOfDate,
        currentValue,
        invested,
        irrPct,
        flowsAdded: saved.flowsAdded,
        flowsSkipped: saved.flowsSkipped,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to save statement" });
    }
  });

  // Record an additional contribution to an existing PMS mandate. This creates
  // a new dated snapshot so Invested and Current Value remain aligned until the
  // next manager statement supplies the actual valuation.
  app.post("/api/pms/:portfolioId/corpus", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const portfolio = await storage.getPortfolio(param(req, "portfolioId"));
      if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
      if (portfolio.type !== "PMS") {
        res.status(400).json({ message: "Corpus can only be added to a PMS fund" }); return;
      }

      const amount = Number(req.body?.amount);
      const date = typeof req.body?.date === "string" ? req.body.date.trim() : "";
      const description = typeof req.body?.description === "string"
        ? req.body.description.trim().slice(0, 400)
        : "";
      if (!Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({ message: "Amount must be a positive number" }); return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(`${date}T00:00:00Z`))) {
        res.status(400).json({ message: "Investment date must be a valid YYYY-MM-DD date" }); return;
      }
      const today = new Date().toISOString().slice(0, 10);
      if (date > today) {
        res.status(400).json({ message: "Investment date cannot be in the future" }); return;
      }

      const allSnapshots = await storage.getSnapshotsByPortfolio(portfolio.id);
      const latest = [...allSnapshots].sort((a: any, b: any) => {
        const byDate = String(b.asOfDate || "").localeCompare(String(a.asOfDate || ""));
        return byDate !== 0 ? byDate : new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      })[0];
      if (!latest) {
        res.status(400).json({ message: "Add the fund's first statement before adding more corpus" }); return;
      }
      if (date < latest.asOfDate) {
        res.status(400).json({ message: `Investment date cannot be before the latest valuation (${latest.asOfDate})` }); return;
      }
      const latestHoldings = await storage.getHoldingsBySnapshot(latest.id);
      const latestHolding = latestHoldings[0];
      const priorInvested = Number(latestHolding?.purchaseValue ?? latestHolding?.avgCost ?? 0);
      const priorValue = Number(latest.totalValue ?? latestHolding?.currentValue ?? 0);
      const invested = priorInvested + amount;
      const currentValue = priorValue + amount;
      const gainValue = currentValue - invested;
      const gainPct = invested > 0 ? (gainValue / invested) * 100 : null;
      const purchaseDate = latestHolding?.purchaseDate || portfolio.purchaseDate || null;
      const irrPct = computePmsCorpusXirrPct({
        priorInvested,
        purchaseDate,
        topUpAmount: amount,
        topUpDate: date,
        currentValue,
        fallbackIrrPct: latestHolding?.irr ?? null,
      });

      const result = await withTenantDbContext(getUserId(req), tenantId, async (tx: any) => {
        const snapshot = await storage.createSnapshot({
          portfolioId: portfolio.id,
          asOfDate: date,
          sourceName: "Manual PMS corpus",
          totalValue: currentValue,
        }, tx);
        const holding = await storage.createHolding({
          snapshotId: snapshot.id,
          entityId: portfolio.entityId || null,
          companyName: portfolio.name,
          ticker: null,
          exchange: null,
          market: portfolio.market || "India",
          currency: portfolio.currency || "INR",
          accountId: null,
          quantity: 1,
          lotSize: null,
          avgCost: invested,
          allocationPct: null,
          purchaseValue: invested,
          marketPrice: currentValue,
          currentValue,
          gainValue,
          gainPct,
          irr: irrPct,
          purchaseDate,
          needsReview: false,
          rawHoldingText: portfolio.name,
          rawRowJson: { irr: irrPct, asOfDate: date, source: "manual-pms-corpus", isPmsMandate: true },
        }, tx);
        const { buildPmsFundGroupKey } = await import("./pms-cash-flow-xirr");
        const [flow] = await tx.insert(pmsCashFlows).values({
          portfolioId: portfolio.id,
          date,
          amount,
          type: "INVESTMENT",
          financialYear: null,
          description: description || "Additional PMS corpus",
          tenantId,
          entityId: portfolio.entityId || null,
          fundGroupKey: buildPmsFundGroupKey({
            name: portfolio.name,
            entityId: portfolio.entityId,
            currency: portfolio.currency,
          }),
          currency: String(portfolio.currency || "INR").toUpperCase(),
          sourceType: "MANUAL",
          evidenceReference: "Manual PMS corpus",
          actorUserId: getUserId(req),
        }).returning();
        return { snapshot, holding, flow };
      });

      invalidateScorecardCache(tenantId);
      res.json({ ok: true, ...result, invested, currentValue, irrPct });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to add PMS corpus" });
    }
  });

  // ─── List PMS Statements (snapshots with headline figures) ──────────────────
  // Returns all statement snapshots for one PMS portfolio with invested/irr merged in.
  app.get("/api/pms/:portfolioId/statements", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const portfolio = await storage.getPortfolio(param(req, "portfolioId"));
      if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;

      const snaps = await storage.getSnapshotsByPortfolio(portfolio.id);
      const PMS_SOURCES = ["PMS Statement", "Wealth Register Report", "Manual PMS corpus"];
      // All PMS-relevant snapshots (statements + wealth register imports), newest first
      const stmtSnaps = snaps
        .filter((s: any) => PMS_SOURCES.includes(s.sourceName))
        .sort((a: any, b: any) => {
          const d = new Date(b.asOfDate || 0).getTime() - new Date(a.asOfDate || 0).getTime();
          return d !== 0 ? d : new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        });

      // Merge holding-level figures (invested, irr) into each snapshot row
      const result = await Promise.all(stmtSnaps.map(async (s: any) => {
        const [holdings, hasAttachment] = await Promise.all([
          storage.getHoldingsBySnapshot(s.id),
          storage.hasStatementAttachment(s.id),
        ]);
        const h = holdings[0];
        const invested = h?.purchaseValue ?? h?.avgCost ?? null;
        const currentValue = s.totalValue ?? h?.currentValue ?? null;
        const irrPct = h?.irr ?? (h?.rawRowJson as any)?.irr ?? null;
        const gainValue = invested != null && currentValue != null ? currentValue - invested : null;
        const gainPct = invested != null && invested > 0 && gainValue != null
          ? (gainValue / invested) * 100 : null;
        const source = s.sourceName === "Wealth Register Report"
          ? "wealth-register"
          : s.sourceName === "Manual PMS corpus" ? "manual-corpus" : "statement";
        return { snapshotId: s.id, asOfDate: s.asOfDate, createdAt: s.createdAt,
                 currentValue, invested, irrPct, gainValue, gainPct, hasAttachment, source,
                 r1m: s.r1m ?? null, r3m: s.r3m ?? null, r1y: s.r1y ?? null,
                 r3y: s.r3y ?? null, r5y: s.r5y ?? null, rSI: s.rSI ?? null };
      }));

      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to fetch statements" });
    }
  });

  // ─── Update period returns on an existing PMS snapshot ─────────────────────
  // Lets users enter the stated period returns (1M/3M/1Y/3Y/5Y/SI) that appear
  // on their PMS statement PDF without having to delete and re-import the snapshot.
  app.patch("/api/snapshots/:id/returns", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const snap = await storage.getSnapshot(param(req, "id"));
      if (!snap) { res.status(404).json({ message: "Snapshot not found" }); return; }
      // Verify tenant ownership via the portfolio that owns this snapshot.
      const portfolio = snap.portfolioId ? await storage.getPortfolio(snap.portfolioId) : null;
      if (!portfolio || !assertRecordBelongsToTenant(portfolio, tenantId, res)) return;

      const toNumOrNull = (v: any): number | null => {
        if (v == null || v === "") return null;
        const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
        return isFinite(n) ? n : null;
      };
      await storage.updateSnapshotReturns(snap.id, {
        r1m: toNumOrNull(req.body?.r1m),
        r3m: toNumOrNull(req.body?.r3m),
        r1y: toNumOrNull(req.body?.r1y),
        r3y: toNumOrNull(req.body?.r3y),
        r5y: toNumOrNull(req.body?.r5y),
        rSI: toNumOrNull(req.body?.rSI),
      });
      invalidateScorecardCache(tenantId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to update returns" });
    }
  });

  // ─── Re-parse a stored PMS statement attachment to extract period returns ───
  // Useful when a statement was imported before the vision fallback existed and
  // the period-return columns (r1m/r3m/r1y/…) are still null.  Re-runs the AI
  // parser on the stored file and writes back any returns it finds, without
  // touching fields that already have values.
  app.post("/api/snapshots/:id/reparse", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const snap = await storage.getSnapshot(param(req, "id"));
      if (!snap) { res.status(404).json({ message: "Snapshot not found" }); return; }
      const portfolio = snap.portfolioId ? await storage.getPortfolio(snap.portfolioId) : null;
      if (!portfolio || !assertRecordBelongsToTenant(portfolio, tenantId, res)) return;

      const att = await storage.getStatementAttachment(snap.id);
      if (!att) { res.status(404).json({ message: "No attachment stored for this snapshot" }); return; }

      const { parsePmsStatement } = await import("./screenshot-parser");
      const parsed = await parsePmsStatement(att.fileData, att.mimeType, att.fileName, portfolio.name ?? undefined);

      // Only write back fields that are currently null — never overwrite user edits.
      const updates: Record<string, number | null> = {};
      if (snap.r1m == null && parsed.r1m != null) updates.r1m = parsed.r1m;
      if (snap.r3m == null && parsed.r3m != null) updates.r3m = parsed.r3m;
      if (snap.r1y == null && parsed.r1y != null) updates.r1y = parsed.r1y;
      if (snap.r3y == null && parsed.r3y != null) updates.r3y = parsed.r3y;
      if (snap.r5y == null && parsed.r5y != null) updates.r5y = parsed.r5y;
      if (snap.rSI == null && parsed.rSI != null) updates.rSI = parsed.rSI;

      const filled = Object.keys(updates).length;
      if (filled > 0) {
        await storage.updateSnapshotReturns(snap.id, updates as any);
        invalidateScorecardCache(tenantId);
      }

      res.json({ ok: true, filled, extracted: { r1m: parsed.r1m, r3m: parsed.r3m, r1y: parsed.r1y, r3y: parsed.r3y, r5y: parsed.r5y, rSI: parsed.rSI } });
    } catch (err: any) {
      console.error("[reparse]", err);
      res.status(500).json({ message: err.message || "Re-parse failed" });
    }
  });

  // ─── Download PMS Statement Attachment ─────────────────────────────────────
  app.get("/api/snapshots/:id/attachment", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const snapshot = await storage.getSnapshot(param(req, "id"));
      if (!snapshot) { res.status(404).json({ message: "Snapshot not found" }); return; }
      const portfolio = snapshot.portfolioId ? await storage.getPortfolio(snapshot.portfolioId) : null;
      // Statement files are private financial documents. Unlike ordinary
      // legacy rows, a null tenant is never treated as accessible.
      if (!portfolio || portfolio.tenantId !== tenantId) {
        res.status(404).json({ message: "Statement not found" });
        return;
      }
      const att = await storage.getStatementAttachment(snapshot.id);
      if (!att) { res.status(404).json({ message: "No attachment for this statement" }); return; }
      res.setHeader("Content-Type", att.mimeType);
      const inline = req.query.inline === "1";
      const disposition = inline ? "inline" : "attachment";
      res.setHeader("Content-Disposition", `${disposition}; filename="${encodeURIComponent(att.fileName)}"`);
      res.send(att.fileData);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to fetch attachment" });
    }
  });

  // ─── Bulk MF Excel Import ──────────────────────────
  app.post("/api/mutual-funds/bulk-import-excel", upload.array("file", 1), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ message: "No file uploaded" });
        return;
      }
      if (!await unlockReqPdfs(req, res, tenantId)) return;

      const file = files[0];
      let excelBuffer = file.buffer;
      const isPdf = file.originalname?.toLowerCase().endsWith(".pdf") || file.mimetype === "application/pdf";

      if (isPdf) {
        try {
          // Buffer was already decrypted by unlockReqPdfs — parse without a password.
          const pdfResult = await convertPdfToExcelBuffer(file.buffer);
          excelBuffer = pdfResult.excelBuffer;
        } catch (pdfErr: any) {
          res.status(400).json({ message: pdfErr.message || "Failed to extract data from PDF", code: pdfErr.code });
          return;
        }
      }

      const result = parseExcelBuffer(excelBuffer);

      if (result.holdings.length === 0) {
        res.status(400).json({
          message: result.errors.join(", ") ||
            "No valid holding rows were found. If this is a contract note, use Import Contract Note instead.",
        });
        return;
      }

      const flaggedCount = annotateHoldings(result.holdings as any[]);

      const entityGroups: Record<string, typeof result.holdings> = {};
      for (const h of result.holdings) {
        const key = (h.entityName || "Unknown").trim();
        if (!entityGroups[key]) entityGroups[key] = [];
        entityGroups[key].push(h);
      }

      const parsedTotalValue = result.holdings.reduce((sum, h) => sum + (h.currentValue || 0), 0);

      res.json({
        entityGroups,
        asOfDate: result.asOfDate,
        errors: result.errors,
        totalHoldings: result.holdings.length,
        entityCount: Object.keys(entityGroups).length,
        flaggedCount,
        verification: {
          sourceTotalValue: null,
          sourceTotalCount: null,
          parsedTotalValue,
          parsedTotalCount: result.holdings.length,
          valueDifference: null,
          countDifference: null,
        },
      });
    } catch (err: any) {
      console.error("[bulk-mf-import-excel] Error:", err);
      res.status(500).json({ message: err.message || "Failed to parse file" });
    }
  });

  // ─── Bulk MF Screenshot Import ────────────────────
  app.post("/api/mutual-funds/bulk-import", upload.array("file", 10), async (req: Request, res: Response) => {
    try {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ message: "No files uploaded" });
        return;
      }

      const imageFiles = files.filter(f =>
        f.mimetype?.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(f.originalname || "")
      );

      if (imageFiles.length === 0) {
        res.status(400).json({ message: "No image files found. Please upload screenshots." });
        return;
      }

      const result = await parseMultipleScreenshots(
        imageFiles.map(f => ({ buffer: f.buffer, mimeType: f.mimetype || "image/png" }))
      );

      if (result.holdings.length === 0) {
        res.status(400).json({ message: result.errors.join(", ") || "No holdings found in screenshots" });
        return;
      }

      const flaggedCount = annotateHoldings(result.holdings as any[]);

      const entityGroups: Record<string, typeof result.holdings> = {};
      for (const h of result.holdings) {
        const key = (h.entityName || "Unknown").trim();
        if (!entityGroups[key]) entityGroups[key] = [];
        entityGroups[key].push(h);
      }

      const parsedTotalValue = result.holdings.reduce((sum, h) => sum + (h.currentValue || 0), 0);

      res.json({
        entityGroups,
        asOfDate: result.asOfDate,
        errors: result.errors,
        totalHoldings: result.holdings.length,
        entityCount: Object.keys(entityGroups).length,
        flaggedCount,
        verification: {
          sourceTotalValue: result.sourceTotalValue,
          sourceTotalCount: result.sourceTotalCount,
          parsedTotalValue,
          parsedTotalCount: result.holdings.length,
          valueDifference: result.sourceTotalValue != null ? parsedTotalValue - result.sourceTotalValue : null,
          countDifference: result.sourceTotalCount != null ? result.holdings.length - result.sourceTotalCount : null,
        },
      });
    } catch (err: any) {
      console.error("[bulk-mf-import] Error:", err);
      res.status(500).json({ message: err.message || "Failed to parse screenshots" });
    }
  });

  app.post("/api/mutual-funds/bulk-confirm", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const { entityGroups, asOfDate, sourceName: reqSourceName } = req.body;
      if (!entityGroups || typeof entityGroups !== "object") {
        res.status(400).json({ message: "No entity groups provided" });
        return;
      }

      const allEntities = await storage.getEntities(undefined, tenantId);
      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      const results: Array<{ entityName: string; portfolioId: string; portfolioName: string; holdingsCount: number }> = [];
      const droppedStockRows: string[] = [];

      for (const [entityName, holdings] of Object.entries(entityGroups) as [string, any[]][]) {
        if (!holdings || holdings.length === 0) continue;

        const { entityId } = await resolveEntityId(entityName, userId);

        let portfolio = allPortfolios.find(
          (p: any) => p.type === "MUTUAL_FUND" && p.entityId === entityId && entityId
        );

        if (!portfolio) {
          const entityObj = entityId ? allEntities.find(e => e.id === entityId) : null;
          const portfolioName = entityObj
            ? `Equity MFs — ${entityObj.name}`
            : `Equity MFs — ${entityName}`;

          const detectedCurrency = holdings[0]?.currency || "INR";
          const detectedMarket = detectedCurrency === "USD" ? "US" : detectedCurrency === "INR" ? "India" : "Global";

          portfolio = await storage.createPortfolio({
            name: portfolioName,
            type: "MUTUAL_FUND",
            market: detectedMarket,
            currency: detectedCurrency,
            entityId: entityId || null,
            userId,
            tenantId,
          });
          allPortfolios.push(portfolio);
        }

        const safeNum = (v: any): number | null => {
          if (v == null) return null;
          const n = Number(v);
          return isNaN(n) ? null : n;
        };

        // Defense-in-depth: independently re-classify each row server-side.
        // Rows that look like direct equity stocks are dropped unless the
        // client explicitly flagged them as an intentional override
        // (forceInclude), so non-fund rows can never silently land in a
        // mutual fund portfolio even from a stale/tampered client.
        const acceptedHoldings = holdings.filter((h: any) => {
          const qty = safeNum(h.quantity);
          if (!h.companyName || !qty || qty <= 0) return false;
          const cls = classifyImportedHolding(h.companyName);
          if (cls.likelyStock && !h.forceInclude) {
            droppedStockRows.push(`${entityName}: ${String(h.companyName).trim()}`);
            return false;
          }
          return true;
        });

        if (acceptedHoldings.length === 0) continue;

        let totalValue = 0;
        for (const h of acceptedHoldings) {
          const cv = safeNum(h.currentValue);
          if (cv) totalValue += cv;
        }

        // Carry forward user-entered purchase dates from the previous snapshot
        // so re-imports don't erase them (match by ISIN, else scheme name).
        const prevDateMap = await buildPriorPurchaseDateMap(portfolio.id);

        const snapshot = await storage.createSnapshot({
          asOfDate: asOfDate || new Date().toISOString().split("T")[0],
          sourceName: reqSourceName || `MF Import`,
          totalValue: totalValue || null,
          portfolioId: portfolio.id,
        });

        const holdingsToInsert = [];
        for (const h of acceptedHoldings) {
          const qty = safeNum(h.quantity);
          if (qty == null) continue;
          holdingsToInsert.push({
            snapshotId: snapshot.id,
            entityId: entityId,
            companyName: String(h.companyName).trim(),
            ticker: null,
            exchange: null,
            market: (h.currency && h.currency !== "INR") ? (h.currency === "USD" ? "US" : "Global") : "India",
            currency: h.currency || "INR",
            accountId: h.accountId || lookupPriorFolio(prevDateMap, h.rawRowJson?.isin || h.isin, String(h.companyName).trim()) || null,
            quantity: qty,
            lotSize: null,
            avgCost: safeNum(h.avgCost),
            allocationPct: safeNum(h.allocationPct),
            purchaseValue: safeNum(h.purchaseValue),
            marketPrice: safeNum(h.marketPrice),
            currentValue: safeNum(h.currentValue),
            gainValue: safeNum(h.gainValue),
            gainPct: safeNum(h.gainPct),
            needsReview: false,
            rawHoldingText: h.companyName || "",
            rawRowJson: h.rawRowJson || null,
            purchaseDate: lookupPriorPurchaseDate(
              prevDateMap,
              h.rawRowJson?.isin || h.isin,
              String(h.companyName).trim(),
            ),
          });
        }

        await storage.createHoldings(holdingsToInsert);
        results.push({
          entityName,
          portfolioId: portfolio.id,
          portfolioName: portfolio.name,
          holdingsCount: holdingsToInsert.length,
        });
      }

      if (droppedStockRows.length > 0) {
        console.warn(`[bulk-mf-confirm] Dropped ${droppedStockRows.length} non-fund row(s):`, droppedStockRows.join("; "));
      }

      seedCompaniesFromHoldings().catch(() => {});

      res.json({ results, totalPortfolios: results.length, droppedStockRows });
    } catch (err: any) {
      console.error("[bulk-mf-confirm] Error:", err);
      res.status(500).json({ message: err.message || "Failed to save MF holdings" });
    }
  });

  // ─── Snapshots ──────────────────────────────────────
  app.get("/api/snapshots", requireAuth, async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const data = await storage.getSnapshotsByTenantId(tenantId);
    res.json(data);
  });

  app.get("/api/snapshots/:id", async (req: Request, res: Response) => {
    const snap = await storage.getSnapshot(param(req, "id"));
    if (!snap) { res.status(404).json({ message: "Snapshot not found" }); return; }
    res.json(snap);
  });

  app.get("/api/snapshots/:id/holdings", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const snapId = param(req, "id");
    const snap = await storage.getSnapshot(snapId);
    if (!snap) { res.status(404).json({ message: "Snapshot not found" }); return; }
    if (!snap.portfolioId) { res.status(404).json({ message: "Portfolio not found" }); return; }
    const portfolio = await storage.getPortfolio(snap.portfolioId);
    if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    const sourceHoldings = await storage.getHoldingsBySnapshot(snapId);
    const { holdings, ledgerTransactions } = await withTenantDbContext(
      (req.user as any).id,
      tenantId,
      async tx => {
        const [overlaid, ledger] = await Promise.all([
          overlayHoldingRows(tx, tenantId, "equity_holding", sourceHoldings),
          portfolio.type === "DIRECT_EQUITY"
            ? tx.select().from(tradeTransactions).where(and(
                eq(tradeTransactions.tenantId, tenantId),
                eq(tradeTransactions.portfolioId, portfolio.id),
              ))
            : Promise.resolve([]),
        ]);
        return { holdings: overlaid, ledgerTransactions: ledger };
      },
    );
    const [securityResolver, allCompanies] = await Promise.all([
      loadSecurityQuoteResolver(),
      storage.getCompanies(),
    ]);
    // Live repricing for listed equities: same Yahoo batch-quote overlay the
    // dashboard uses (24h cache). Only approved database identities price;
    // unresolved rows retain their stored statement values.
    let liveQuotes: Record<string, { price: number; currency: string | null }> = {};
    const holdingSymbol = new Map<string, string>();
    if (portfolio && ["DIRECT_EQUITY", "FOREIGN_STOCKS"].includes(portfolio.type)) {
      for (const h of holdings as any[]) {
        if (!isLiveQuoteEligibleHolding(h, portfolio.type)) continue;
        const sym = resolveDatabaseFirstQuoteSymbol(h, securityResolver, portfolio.market);
        if (sym) holdingSymbol.set(h.id, sym);
      }
      const symbols = Array.from(new Set(holdingSymbol.values()));
      if (symbols.length > 0) liveQuotes = await getLiveQuotes(symbols);
    }
    const allEntities = portfolio?.tenantId ? await storage.getEntities(undefined, portfolio.tenantId) : [];
    const entityMap: Record<string, string> = {};
    for (const e of allEntities) entityMap[e.id] = e.name;
    const companyMap: Record<string, any> = {};
    for (const c of allCompanies) {
      companyMap[c.name.toLowerCase()] = c;
      const norm = c.name.toLowerCase().replace(/\s+(ltd\.?|limited|pvt\.?|private)$/gi, "").trim();
      if (!companyMap[norm]) companyMap[norm] = c;
    }
    const holdingIdentityCounts = new Map<string, number>();
    for (const holding of holdings as any[]) {
      const key = holdingCashFlowIdentityKey(holding);
      holdingIdentityCounts.set(key, (holdingIdentityCounts.get(key) || 0) + 1);
    }
    const ledgerByHoldingId = new Map<string, any[]>();
    const ledgerByIdentity = new Map<string, any[]>();
    for (const transaction of ledgerTransactions) {
      if (transaction.appliedHoldingId) {
        const exactRows = ledgerByHoldingId.get(transaction.appliedHoldingId) || [];
        exactRows.push(transaction);
        ledgerByHoldingId.set(transaction.appliedHoldingId, exactRows);
      }
      const identityRows = ledgerByIdentity.get(tradeCashFlowIdentityKey(transaction)) || [];
      identityRows.push(transaction);
      ledgerByIdentity.set(tradeCashFlowIdentityKey(transaction), identityRows);
    }
    const enriched = holdings.map((h: any) => {
      const match = companyMap[h.companyName.toLowerCase()] ||
        companyMap[h.companyName.toLowerCase().replace(/\s+(ltd\.?|limited|pvt\.?|private)$/gi, "").trim()];
      // Backfill IRR for holdings imported before the parser captured the "IRR %" column:
      // pull it from the preserved raw row so old snapshots show IRR without a re-import.
      let irr = h.irr;
      if (irr == null && h.rawRowJson && typeof h.rawRowJson === "object") {
        for (const [k, v] of Object.entries(h.rawRowJson as Record<string, any>)) {
          if (/^\s*x?irr\b/i.test(k)) {
            const n = parseLenientNumber(v);
            if (n != null) { irr = n; break; }
          }
        }
      }
      // Overlay live price when available; fall back to stored values.
      const sym = holdingSymbol.get(h.id);
      const livePrice = sym ? usableQuotePrice(liveQuotes[sym], portfolio?.currency) : undefined;
      const identityKey = holdingCashFlowIdentityKey(h);
      const exactLedgerRows = ledgerByHoldingId.get(h.id) || [];
      const allowIdentityMatch = holdingIdentityCounts.get(identityKey) === 1;
      const identityLedgerRows = allowIdentityMatch
        ? ledgerByIdentity.get(identityKey) || []
        : [];
      const exactIds = new Set(exactLedgerRows.map((row) => row.id));
      const ledgerCashFlows = portfolio.type === "DIRECT_EQUITY"
        ? buildHoldingLedgerCashFlows({
            holding: h,
            portfolioId: portfolio.id,
            transactions: [
              ...exactLedgerRows,
              ...identityLedgerRows.filter((row) => !exactIds.has(row.id)),
            ],
            allowIdentityMatch,
          })
        : null;
      const liveMetrics = livePrice && (h.quantity || 0) > 0
        ? computeLiveHoldingMetrics({
            quantity: h.quantity,
            livePrice,
            purchaseValue: h.purchaseValue,
            purchaseDate: h.purchaseDate,
            cashFlows: ledgerCashFlows,
            terminalDate: currentIstIsoDate(),
          })
        : null;
      const currentValue = liveMetrics?.currentValue ?? h.currentValue;
      return {
        ...h,
        irr: liveMetrics ? liveMetrics.irr : irr,
        marketPrice: livePrice ?? h.marketPrice,
        currentValue,
        gainValue: liveMetrics ? liveMetrics.gainValue : h.gainValue,
        gainPct: liveMetrics ? liveMetrics.gainPct : h.gainPct,
        livePriced: !!livePrice,
        sector: match?.sector || null,
        entityName: h.entityId ? (entityMap[h.entityId] || null) : null,
      };
    });
    res.json(enriched);
  });

  app.delete("/api/snapshots/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const snap = await storage.getSnapshot(id);
    if (!snap) { res.status(404).json({ message: "Snapshot not found" }); return; }
    if (!snap.portfolioId) { res.status(404).json({ message: "Portfolio not found" }); return; }
    const portfolio = await storage.getPortfolio(snap.portfolioId);
    if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    await storage.deleteSnapshot(id);
    res.json({ ok: true });
  });

  app.get("/api/holdings/:id/performance", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const holding = await storage.getHolding(param(req, "id"));
      if (!holding) return res.status(404).json({ message: "Holding not found" });
      const snapshot = await storage.getSnapshot(holding.snapshotId);
      if (!snapshot) return res.status(404).json({ message: "Snapshot not found" });
      const portfolio = await storage.getPortfolio(snapshot.portfolioId);
      if (!portfolio) return res.status(404).json({ message: "Portfolio not found" });
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;

      const [snapshotHoldings, transactions] = await Promise.all([
        storage.getHoldingsBySnapshot(snapshot.id),
        withTenantDbContext(getUserId(req), tenantId, (tx) =>
          storage.getTradeTransactions(tenantId, tx)),
      ]);
      const identityKey = holdingCashFlowIdentityKey(holding);
      const allowIdentityMatch = snapshotHoldings
        .filter((candidate: any) => holdingCashFlowIdentityKey(candidate) === identityKey)
        .length === 1;
      const { snapshotDateToIso } = await import("@shared/snapshot-date");
      const terminalIso = snapshotDateToIso(snapshot.asOfDate);
      const currency = String(holding.currency || portfolio.currency || "INR").toUpperCase();
      const identityTransactions = transactions.filter((transaction: any) => {
        if (transaction.portfolioId !== portfolio.id) return false;
        if ((transaction.entityId || null) !== (holding.entityId || null)) return false;
        if (transaction.appliedHoldingId === holding.id) return true;
        return allowIdentityMatch && tradeCashFlowIdentityKey(transaction) === identityKey;
      });
      const hasUnknownCurrency = identityTransactions.some((transaction: any) =>
        !transaction.currency || !String(transaction.currency).trim());
      const sameCurrencyTransactions = identityTransactions.filter((transaction: any) =>
        String(transaction.currency || "").trim().toUpperCase() === currency);
      const afterValuationTransactions = terminalIso
        ? sameCurrencyTransactions.filter((transaction: any) => {
            const effectiveDate = transaction.valueDate || transaction.tradeDate;
            return typeof effectiveDate === "string" && effectiveDate > terminalIso;
          })
        : [];
      const eligibleTransactions = terminalIso
        ? sameCurrencyTransactions.filter((transaction: any) => {
            const effectiveDate = transaction.valueDate || transaction.tradeDate;
            return typeof effectiveDate !== "string" || effectiveDate <= terminalIso;
          })
        : [];
      const ledgerCashFlows = hasUnknownCurrency
        ? null
        : buildHoldingLedgerCashFlows({
            holding,
            portfolioId: portfolio.id,
            transactions: eligibleTransactions,
            allowIdentityMatch,
          });
      const terminalValue = Number(holding.currentValue);
      const reportedXirr = typeof holding.irr === "number" && Number.isFinite(holding.irr)
        ? holding.irr
        : null;
      let calculatedXirr: number | null = null;
      let includedFlowCount = 0;
      if (ledgerCashFlows && terminalIso && Number.isFinite(terminalValue) && terminalValue > 0) {
        const flowsWithTerminal = [
          ...ledgerCashFlows,
          { date: new Date(`${terminalIso}T00:00:00.000Z`), amount: terminalValue },
        ];
        const { calculateXIRR } = await import("./xirr");
        const rate = calculateXIRR(flowsWithTerminal);
        calculatedXirr = rate == null || !Number.isFinite(rate) ? null : rate * 100;
        includedFlowCount = flowsWithTerminal.length;
      }

      res.json({
        rateUnit: "percentage-points",
        reportedXirr,
        reportedAsOfDate: reportedXirr != null ? terminalIso : null,
        calculatedXirr,
        calculatedPostTaxXirr: null,
        variancePercentagePoints: calculatedXirr != null && reportedXirr != null
          ? calculatedXirr - reportedXirr
          : null,
        includedFlowCount,
        afterValuationFlowCount: afterValuationTransactions.length,
        asOfDate: terminalIso,
        calculationStatus: calculatedXirr == null ? "incomplete" : "ok",
        unavailableReason: calculatedXirr == null
          ? hasUnknownCurrency
            ? "A matching ledger entry has no authoritative currency, so it cannot be included safely. No XIRR was inferred from purchase value."
            : "The existing transaction ledger does not fully reconcile to the current units, or the holding lacks a dated terminal valuation. No XIRR was inferred from purchase value."
          : null,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to calculate holding performance" });
    }
  });

  const snapPerfCache = new Map<string, { data: any; ts: number }>();

  app.get("/api/snapshots/:id/performance", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const id = param(req, "id");
    const snapshot = await storage.getSnapshot(id);
    if (!snapshot) return res.status(404).json({ message: "Snapshot not found" });
    if (!snapshot.portfolioId) return res.status(404).json({ message: "Portfolio not found" });
    const portfolio = await storage.getPortfolio(snapshot.portfolioId);
    if (!portfolio) return res.status(404).json({ message: "Portfolio not found" });
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    const cacheKey = `${tenantId}:${id}`;
    const cached = snapPerfCache.get(cacheKey);
    if (cached) return res.json(cached.data);
    const holdings = await storage.getHoldingsBySnapshot(id);
    const results: Record<string, { return1y: number | null; return3y: number | null; pe: number | null; theme: string | null }> = {};

    // Normal navigation uses only performance already persisted by the daily
    // research refresh. It never waits for Yahoo, Groww, or mfapi.in.
    const [allCompaniesSnap, allMfData] = await Promise.all([
      storage.getCompanies(),
      storage.getAllMutualFundData(),
    ]);
    const companyNameToId: Record<string, string> = {};
    for (const c of allCompaniesSnap) {
      companyNameToId[c.name.toLowerCase()] = c.id;
    }
    const mfDataByCompanyId: Record<string, any> = {};
    for (const d of allMfData) {
      mfDataByCompanyId[d.companyId] = d;
    }

    for (const h of holdings) {
      const perf = { return1y: null as number | null, return3y: null as number | null, pe: null as number | null, theme: null as string | null };
      const isin: string | undefined = (h.rawRowJson as any)?.isin;
      if (isin?.startsWith("INF")) {
        const companyId = companyNameToId[h.companyName.toLowerCase()];
        const mfData = companyId ? mfDataByCompanyId[companyId] : null;
        perf.return1y = mfData?.return1y ?? null;
        perf.return3y = mfData?.return3y ?? null;
        perf.theme = mfData?.subCategory || mfData?.category || null;
      }
      results[h.id] = perf;
    }

    snapPerfCache.set(cacheKey, { data: results, ts: Date.now() });
    res.json(results);
  });

  app.get("/api/snapshots/:id/classification", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const snapshotId = param(req, "id");
      const holdings = await storage.getHoldingsBySnapshot(snapshotId);
      if (!holdings.length) { res.json([]); return; }

      const snapshot = await storage.getSnapshot(snapshotId);
      let portfolioMarket = "India";
      if (snapshot?.portfolioId) {
        const portfolio = await storage.getPortfolio(snapshot.portfolioId);
        if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
        if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
        if (portfolio?.market) portfolioMarket = portfolio.market;
      }

      const companyTickerMap = getCompanyTickerMap();
      const allCompanies = await storage.getCompanies();
      const companyDbMap: Record<string, string> = {};
      const companyRecordMap: Record<string, any> = {};
      for (const c of allCompanies) {
        companyRecordMap[c.name.toUpperCase()] = c;
        if (c.ticker) {
          companyRecordMap[c.ticker.toUpperCase()] = c;
          companyDbMap[c.name.toUpperCase()] = c.ticker;
          companyDbMap[c.name.toUpperCase().replace(/\s+(LTD\.?|LIMITED|PVT\.?|PRIVATE)$/i, "")] = c.ticker;
        }
      }
      const uniqueStocks = new Map<string, { companyName: string; ticker: string | null; totalValue: number; totalQuantity: number }>();
      for (const h of holdings) {
        if (isNonResearchable(h.companyName)) continue;
        const resolvedTicker = h.ticker || companyTickerMap[h.companyName] || companyDbMap[h.companyName.toUpperCase()] || companyDbMap[h.companyName.toUpperCase().replace(/\s+(LTD\.?|LIMITED|PVT\.?|PRIVATE)$/i, "")] || null;
        const key = (resolvedTicker || h.companyName).toUpperCase();
        const existing = uniqueStocks.get(key);
        if (existing) {
          existing.totalValue += h.currentValue || 0;
          existing.totalQuantity += h.quantity || 0;
        } else {
          uniqueStocks.set(key, {
            companyName: h.companyName,
            ticker: resolvedTicker,
            totalValue: h.currentValue || 0,
            totalQuantity: h.quantity || 0,
          });
        }
      }

      const stockList = Array.from(uniqueStocks.values());
      const tickers = stockList.filter(s => s.ticker).map(s => s.ticker!);
      const closingQuotes = await getLiveQuotes(tickers);
      const totalPortfolioValue = stockList.reduce((s, h) => s + h.totalValue, 0);
      const sectorMap = getTickerSectorMap();

      const result = stockList.map(stock => {
        const company = (stock.ticker ? companyRecordMap[stock.ticker.toUpperCase()] : null)
          || companyRecordMap[stock.companyName.toUpperCase()];
        const quote = stock.ticker ? closingQuotes[stock.ticker] : undefined;
        const sector = (stock.ticker ? sectorMap[stock.ticker] : null) || company?.sector || "Other";

        return {
          companyName: stock.companyName,
          ticker: stock.ticker,
          classification: "Unclassified",
          sector,
          industry: null,
          yahooSector: null,
          marketCap: null,
          currentPrice: quote?.price || null,
          currency: quote?.currency || null,
          value: stock.totalValue,
          portfolioPct: totalPortfolioValue > 0 ? (stock.totalValue / totalPortfolioValue) * 100 : 0,
        };
      }).sort((a, b) => b.value - a.value);

      res.json(result);
    } catch (err: any) {
      console.error("[classification] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  app.patch("/api/holdings/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const holding = await storage.getHolding(id);
    if (!holding) { res.status(404).json({ message: "Holding not found" }); return; }
    const snap = await storage.getSnapshot(holding.snapshotId);
    if (!snap) { res.status(404).json({ message: "Snapshot not found" }); return; }
    const portfolio = await storage.getPortfolio(snap.portfolioId);
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    // Snapshot rows are source evidence (or projections affected by the trade
    // ledger). They must never be changed in place. The correction endpoint
    // creates an immutable reviewed overlay and performs conflict checks.
    res.status(409).json({
      message: "Snapshot-backed holdings cannot be overwritten; create a holding correction",
      correctionEndpoint: `/api/holding-corrections/equity_holding/${id}`,
    });
    return;
    const update: Record<string, any> = {};
    if ("entityId" in req.body) {
      const entityId = req.body.entityId || null;
      if (entityId) {
        const tenantEntities = await storage.getEntities(undefined, tenantId);
        if (!tenantEntities.some((e) => e.id === entityId)) {
          res.status(400).json({ message: "Invalid entity for this workspace" });
          return;
        }
      }
      update.entityId = entityId;
    }
    if ("purchaseDate" in req.body) {
      const pd = req.body.purchaseDate;
      if (pd != null && typeof pd !== "string") {
        res.status(400).json({ message: "purchaseDate must be a string or null" });
        return;
      }
      const trimmed = typeof pd === "string" ? pd.trim() : null;
      if (trimmed && trimmed.length > 40) {
        res.status(400).json({ message: "purchaseDate too long" });
        return;
      }
      const dateError = purchaseDateValidationError(trimmed);
      if (dateError) {
        res.status(400).json({ message: dateError });
        return;
      }
      update.purchaseDate = trimmed || null;
    }
    if ("accountId" in req.body) {
      const fol = req.body.accountId;
      if (fol != null && typeof fol !== "string") {
        res.status(400).json({ message: "accountId must be a string or null" });
        return;
      }
      const trimmedFol = typeof fol === "string" ? fol.trim() : null;
      if (trimmedFol && trimmedFol.length > 60) {
        res.status(400).json({ message: "folio number too long" });
        return;
      }
      update.accountId = trimmedFol || null;
    }
    // Row-edit dialog fields (shared chevron table "⋮ → Edit entry").
    if ("companyName" in req.body) {
      const nm = typeof req.body.companyName === "string" ? req.body.companyName.trim() : "";
      if (!nm) { res.status(400).json({ message: "name cannot be empty" }); return; }
      if (nm.length > 200) { res.status(400).json({ message: "name too long" }); return; }
      update.companyName = nm;
    }
    for (const numKey of ["quantity", "purchaseValue", "currentValue", "irr"] as const) {
      if (numKey in req.body) {
        const v = req.body[numKey];
        if (v == null || v === "") { update[numKey] = null; continue; }
        const n = Number(v);
        if (!isFinite(n)) { res.status(400).json({ message: `${numKey} must be a number` }); return; }
        update[numKey] = n;
      }
    }
    if ("currentValue" in update) {
      // Keep the snapshot's stored total in sync with its rows, atomically.
      const { db } = await import("./db");
      const updated = await db.transaction(async (tx: any) => {
        const row = await storage.updateHolding(id, update, tx);
        const all = await storage.getHoldingsBySnapshot(snap.id, tx);
        const newTotal = all.reduce((s, h) => s + (typeof h.currentValue === "number" ? h.currentValue : 0), 0);
        await storage.updateSnapshotTotalValue(snap.id, newTotal, tx);
        return row;
      });
      invalidateScorecardCache(tenantId);
      res.json(updated);
      return;
    }
    const updated = await storage.updateHolding(id, update);
    res.json(updated);
  });

  // Delete a single holding row (used by the row "⋮ → Delete" menus to remove
  // extra/duplicate imported entries). Keeps the snapshot's stored total in
  // sync by subtracting the deleted row's current value.
  app.delete("/api/holdings/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const holding = await storage.getHolding(id);
    if (!holding || !holding.snapshotId) { res.status(404).json({ message: "Holding not found" }); return; }
    const snap = await storage.getSnapshot(holding.snapshotId);
    if (!snap) { res.status(404).json({ message: "Snapshot not found" }); return; }
    if (!snap.portfolioId) { res.status(404).json({ message: "Portfolio not found" }); return; }
    const portfolio = await storage.getPortfolio(snap.portfolioId);
    if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    res.status(409).json({
      message: "Snapshot-backed holding evidence cannot be deleted; correct the holding or reverse its ledger transaction",
      correctionEndpoint: `/api/holding-corrections/equity_holding/${id}`,
    });
    return;
    // Delete + total recompute in one transaction so the stored snapshot total
    // always matches the remaining rows (concurrent deletes recompute from live data).
    const { db } = await import("./db");
    await db.transaction(async (tx: any) => {
      await storage.deleteHolding(id, tx);
      const remaining = await storage.getHoldingsBySnapshot(snap.id, tx);
      const newTotal = remaining.reduce((s, h) => s + (typeof h.currentValue === "number" ? h.currentValue : 0), 0);
      await storage.updateSnapshotTotalValue(snap.id, newTotal, tx);
    });
    invalidateScorecardCache(tenantId);
    res.json({ ok: true });
  });

  // Manual buy/sell entry for statement-backed portfolios (direct equity, MFs, LRS).
  // Applies the trade to the portfolio's LATEST snapshot so imported data and
  // manual entries live in one place; snapshot totalValue is recomputed.
  app.post("/api/portfolios/:id/manual-transaction", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const pathPortfolioId = param(req, "id");
    const pathPortfolio = await storage.getPortfolio(pathPortfolioId);
    if (!pathPortfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(pathPortfolio, tenantId, res)) return;

    const isBatch = Array.isArray(req.body?.transactions);
    const rows: any[] = isBatch ? req.body.transactions : [req.body || {}];
    const rowError = (index: number, message: string, status = 400) =>
      res.status(status).json({ message: `transactions[${index}]: ${message}`, row: index });
    if (isBatch && rows.length === 0) { rowError(0, "at least one transaction is required"); return; }
    const requestedPortfolioIds: string[] = [];
    for (let index = 0; index < rows.length; index++) {
      const input = rows[index];
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        rowError(index, "transaction must be an object"); return;
      }
      if (input.portfolioId != null && (typeof input.portfolioId !== "string" || !input.portfolioId.trim())) {
        rowError(index, "portfolioId must be a non-empty string"); return;
      }
      requestedPortfolioIds.push(input.portfolioId?.trim() || pathPortfolioId);
    }
    const uniquePortfolioIds = Array.from(new Set(requestedPortfolioIds));
    const fetchedPortfolios = await Promise.all(uniquePortfolioIds.map(id => storage.getPortfolio(id)));
    const portfolioById = new Map(fetchedPortfolios.filter(Boolean).map(portfolio => [portfolio!.id, portfolio!]));
    const supportedPortfolioTypes = new Set(["DIRECT_EQUITY", "MUTUAL_FUND", "FOREIGN_STOCKS"]);
    for (let index = 0; index < requestedPortfolioIds.length; index++) {
      const portfolio = portfolioById.get(requestedPortfolioIds[index]);
      if (!portfolio) { rowError(index, "Portfolio not found", 404); return; }
      if (portfolio.tenantId !== tenantId) { rowError(index, "Portfolio does not belong to this workspace", 403); return; }
      if (!supportedPortfolioTypes.has(portfolio.type)) {
        rowError(index, `Portfolio type '${portfolio.type}' does not support manual transactions`); return;
      }
    }
    const todayIsoIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const tenantEntities = await storage.getEntities(undefined, tenantId);
    const normalized: any[] = [];
    for (let index = 0; index < rows.length; index++) {
      const input = rows[index];
      const portfolio = portfolioById.get(requestedPortfolioIds[index])!;
      const { holdingId, name, ticker, quantity, price, entityId, currency, tradeDate } = input;
      const action = normalizeFundTransactionAction(input.action);
      const allowedActions = portfolio.type === "MUTUAL_FUND"
        ? ["BUY", "SELL", "SWITCH_IN", "SWITCH_OUT", "DIVIDEND"]
        : ["BUY", "SELL"];
      if (!action || !allowedActions.includes(action)) {
        rowError(index, portfolio.type === "MUTUAL_FUND"
          ? "action must be Subscription, Redemption, Switch In, Switch Out, or Dividend Received"
          : "action must be BUY or SELL"); return;
      }
      const qty = Number(quantity);
      const px = price != null && price !== "" ? Number(price) : null;
      const dividendAmount = input.amount != null && input.amount !== "" ? Number(input.amount) : px;
      if (action !== "DIVIDEND" && (!Number.isFinite(qty) || qty <= 0)) { rowError(index, "quantity must be a positive number"); return; }
      if (action === "DIVIDEND" && (!Number.isFinite(dividendAmount) || dividendAmount! <= 0)) {
        rowError(index, "amount must be a positive number for Dividend Received"); return;
      }
      if (px != null && (!Number.isFinite(px) || px < 0)) { rowError(index, "price must be a non-negative number"); return; }
      if (entityId && !tenantEntities.some(e => e.id === entityId)) {
        rowError(index, "Invalid entity for this workspace"); return;
      }
      let todayIso = todayIsoIst;
      if (tradeDate != null && tradeDate !== "") {
        if (typeof tradeDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) {
          rowError(index, "tradeDate must be in YYYY-MM-DD format"); return;
        }
        const [y, m, d] = tradeDate.split("-").map(Number);
        const parsed = new Date(Date.UTC(y, m - 1, d));
        if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== d) {
          rowError(index, "tradeDate is not a valid calendar date"); return;
        }
        if (tradeDate > todayIsoIst) { rowError(index, "tradeDate cannot be in the future"); return; }
        todayIso = tradeDate;
      }
      const todayStr = new Date(`${todayIso}T00:00:00Z`).toLocaleDateString("en-GB", {
        day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
      }).replace(/ /g, "-");
      const pairId = input.switchPairId ?? input.pairId ?? input.pairedTransactionId;
      normalized.push({ index, portfolio, action, holdingId, name, ticker,
        qty: action === "DIVIDEND" ? 0 : qty, px, dividendAmount, entityId, currency,
        notes: typeof input.notes === "string" ? input.notes.trim() || null : null,
        todayIso, todayStr, pairId: pairId == null || pairId === "" ? null : String(pairId) });
    }
    const switchPairs = new Map<string, any[]>();
    for (const row of normalized) {
      if (row.action !== "SWITCH_IN" && row.action !== "SWITCH_OUT") continue;
      if (!row.pairId) continue;
      const pair = switchPairs.get(row.pairId) || [];
      pair.push(row);
      switchPairs.set(row.pairId, pair);
    }
    for (const [pairId, pair] of Array.from(switchPairs.entries())) {
      const outgoing = pair.filter(row => row.action === "SWITCH_OUT");
      const incoming = pair.filter(row => row.action === "SWITCH_IN");
      if (pair.length !== 2 || outgoing.length !== 1 || incoming.length !== 1) {
        rowError(pair[0].index, `switch pair '${pairId}' must contain exactly one SWITCH_OUT and one SWITCH_IN`); return;
      }
      const out = outgoing[0];
      const incomingRow = incoming[0];
      if (out.portfolio.type !== "MUTUAL_FUND" || incomingRow.portfolio.type !== "MUTUAL_FUND" ||
          out.todayIso !== incomingRow.todayIso) {
        rowError(incomingRow.index, `switch pair '${pairId}' must use mutual-fund portfolios with the same tradeDate`); return;
      }
      if (out.px == null || out.px <= 0 || incomingRow.px == null || incomingRow.px <= 0) {
        rowError(incomingRow.index, `switch pair '${pairId}' requires positive source and destination NAVs`); return;
      }
      incomingRow.qty = destinationUnits(out.qty, out.px, incomingRow.px);
    }
    const resolveEntityName = async (eid: string | null | undefined): Promise<string | null> => {
      if (!eid) return null;
      return tenantEntities.find(e => e.id === eid)?.name || null;
    };
    class RowValidationError extends Error {
      constructor(readonly row: number, readonly status: number, message: string) { super(message); }
    }

    // Snapshot selection/creation, holding mutation, snapshot total, and
    // ledger insert all run in ONE tenant-context transaction: any failure
    // rolls back the whole trade (no orphan snapshots, no missing ledger
    // rows), and SET LOCAL app.active_tenant_id satisfies the
    // trade_transactions RLS policies on the same connection.
    try {
    const result = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
    for (const portfolioId of uniquePortfolioIds.sort()) {
      await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
    }
    const results: Array<{ snapshotId: string; total: number; count: number }> = [];
    for (const row of normalized) {
    const { index, portfolio, action, holdingId, name, ticker, qty, px, entityId, currency,
      todayIso, todayStr, pairId, notes, dividendAmount } = row;
    const ledgerAssetType = portfolio.type === "MUTUAL_FUND" ? "mutual_fund"
      : portfolio.type === "FOREIGN_STOCKS" ? "foreign_stock" : "equity";
    const ledgerCurrency = portfolio.currency || "INR";
    let ledgerRow: Omit<Parameters<typeof storage.createTradeTransaction>[0], "tenantId"> | null = null;

    // Direct Equity owners can have independently dated snapshots. Select the
    // newest statement containing the requested holding/owner rather than the
    // portfolio's newest snapshot for some other family member.
    const holdingsBySnapshot = new Map<string, Awaited<ReturnType<typeof storage.getHoldingsBySnapshot>>>();
    const allPortfolioSnapshots = await storage.getSnapshotsByPortfolio(portfolio!.id, tx);
    if (holdingId) {
      for (const historical of allPortfolioSnapshots.filter((candidate) => candidate.evidenceKind === "HISTORY_ONLY")) {
        const historicalHoldings = await storage.getHoldingsBySnapshot(historical.id, tx);
        holdingsBySnapshot.set(historical.id, historicalHoldings);
        if (historicalHoldings.some((holding) => holding.id === holdingId)) {
          throw new RowValidationError(index, 409, "Historical statement holdings are evidence only and cannot be changed");
        }
      }
    }
    const orderedSnapshots = sortSnapshotsByStatementDate(
      currentStateSnapshots(allPortfolioSnapshots),
    );
    let snapshot = null as typeof orderedSnapshots[number] | null;
    if (holdingId || entityId) {
      for (const candidate of orderedSnapshots) {
        const candidateHoldings = await storage.getHoldingsBySnapshot(candidate.id, tx);
        holdingsBySnapshot.set(candidate.id, candidateHoldings);
        const containsRequestedHolding = holdingId && candidateHoldings.some((holding) => holding.id === holdingId);
        const containsRequestedOwner = entityId && candidateHoldings.some(
          (holding) => (holding.entityId || portfolio!.entityId || null) === entityId,
        );
        if (containsRequestedHolding || (!holdingId && containsRequestedOwner)) {
          snapshot = candidate;
          break;
        }
      }
    }
    snapshot ||= orderedSnapshots[0] || null;
    if (!snapshot) {
      const asOf = todayStr;
      snapshot = await storage.createSnapshot({ portfolioId: portfolio!.id, asOfDate: asOf, sourceName: "Manual entry", totalValue: 0 }, tx);
    }
    const holdings = holdingsBySnapshot.get(snapshot.id) ||
      await storage.getHoldingsBySnapshot(snapshot.id, tx);

    // Recompute a holding's IRR after a manual trade. The imported statement
    // IRR is stale the moment quantities change, so we replace it with an
    // open-position XIRR (or null when it cannot be computed meaningfully,
    // which clears the stale figure and lets the client fall back).
    const { computeOpenPositionIrr } = await import("./xirr");
    const computeManualIrr = (opts: {
      oldPurchaseValue: number | null; purchaseDate: string | null;
      tradeAmount: number | null; newCurrentValue: number | null;
    }): number | null => computeOpenPositionIrr({ ...opts, tradeDateIso: todayIso });

    if (action === "DIVIDEND") {
      const requestedName = typeof name === "string" ? name.trim().toLowerCase() : "";
      const existing = holdingId
        ? holdings.find(h => h.id === holdingId)
        : holdings.find(h =>
            (!entityId || (h.entityId || portfolio!.entityId || null) === entityId) &&
            ((requestedName && h.companyName?.toLowerCase() === requestedName) ||
              (ticker && h.ticker?.toLowerCase() === String(ticker).toLowerCase())));
      if (!existing && !requestedName) throw new RowValidationError(index, 400, "name or holdingId is required for a dividend");
      ledgerRow = {
        portfolioId: portfolio!.id, portfolioName: portfolio!.name, portfolioType: portfolio!.type,
        entityId: existing?.entityId || entityId || portfolio!.entityId || null,
        entityName: await resolveEntityName(existing?.entityId || entityId || portfolio!.entityId),
        action, name: existing?.companyName || String(name).trim(), ticker: existing?.ticker || ticker || null,
        assetType: ledgerAssetType, quantity: 0, price: null, amount: dividendAmount,
        currency: ledgerCurrency, tradeDate: todayIso, notes,
        switchLinkState: "NOT_APPLICABLE",
        appliedSnapshotId: snapshot.id, appliedHoldingId: existing?.id || null,
      };
    } else if (action === "BUY" || action === "SWITCH_IN") {
      const requestedName = typeof name === "string" ? name.trim() : "";
      // Match an existing line by id, or by name/ticker (case-insensitive).
      const selectedHolding = holdingId
        ? holdings.find(h => h.id === holdingId)
        : null;
      const sameSecurity = (candidate: typeof holdings[number], reference: typeof holdings[number]) => {
        if (candidate.isin && reference.isin) return candidate.isin === reference.isin;
        if (candidate.ticker && reference.ticker) {
          return candidate.ticker.toLowerCase() === reference.ticker.toLowerCase() &&
            (!candidate.exchange || !reference.exchange || candidate.exchange === reference.exchange) &&
            (!candidate.series || !reference.series || candidate.series === reference.series);
        }
        return candidate.companyName?.toLowerCase() === reference.companyName?.toLowerCase();
      };
      let existing = selectedHolding || holdings.find(h =>
            (!entityId || (h.entityId || portfolio!.entityId || null) === entityId) &&
            ((requestedName && h.companyName?.toLowerCase() === requestedName.toLowerCase()) ||
              (ticker && h.ticker && h.ticker.toLowerCase() === String(ticker).toLowerCase())));
      if (
        existing &&
        entityId &&
        (existing.entityId || portfolio!.entityId || null) !== entityId
      ) {
        // For BUY, a selected holding identifies the security, not the owner.
        // Add to the chosen entity's matching line, or create an entity-specific
        // line from the selected security without mutating the original owner.
        existing = holdings.find(h =>
          (h.entityId || portfolio!.entityId || null) === entityId &&
          sameSecurity(h, selectedHolding!));
      }
      const nm = requestedName || selectedHolding?.companyName?.trim() || "";
      if (!existing && !nm) { throw new RowValidationError(index, 400, "name is required for a new holding"); }
      // A brand-new line with no price would be valued at zero forever — reject.
      if (!existing && px == null) { throw new RowValidationError(index, 400, "price is required when adding a new holding"); }
      if (existing) {
        const newQty = (existing.quantity || 0) + qty;
        const unitPx = px ?? existing.marketPrice ?? existing.avgCost ?? 0;
        const newPurchase = (existing.purchaseValue || 0) + qty * (px ?? existing.avgCost ?? unitPx);
        const newAvg = newQty > 0 ? newPurchase / newQty : null;
        const mkt = existing.marketPrice ?? px;
        const newCurrent = mkt != null ? newQty * mkt : (existing.currentValue || 0) + qty * unitPx;
        const updatedHolding = await storage.updateHolding(existing.id, {
          quantity: newQty, purchaseValue: newPurchase, avgCost: newAvg,
          currentValue: newCurrent,
          gainValue: newCurrent - newPurchase,
          gainPct: newPurchase > 0 ? ((newCurrent - newPurchase) / newPurchase) * 100 : null,
          ...(existing.purchaseDate ? {} : { purchaseDate: todayStr }),
          // The imported IRR no longer describes this position — replace it.
          irr: computeManualIrr({
            oldPurchaseValue: existing.purchaseValue ?? null,
            purchaseDate: existing.purchaseDate ?? null,
            tradeAmount: qty * (px ?? existing.avgCost ?? unitPx),
            newCurrentValue: newCurrent,
          }),
        }, tx);
        ledgerRow = {
          portfolioId: portfolio!.id, portfolioName: portfolio!.name, portfolioType: portfolio!.type,
          entityId: existing.entityId || portfolio!.entityId || null,
          entityName: await resolveEntityName(existing.entityId || portfolio!.entityId),
          action, name: existing.companyName, ticker: existing.ticker || null,
          assetType: ledgerAssetType, quantity: qty, price: px ?? existing.avgCost ?? null,
          amount: px != null ? qty * px : (existing.avgCost != null ? qty * existing.avgCost : null),
          currency: ledgerCurrency, tradeDate: todayIso,
          notes, switchPairId: pairId, switchLinkState: switchLinkState(action, pairId),
          appliedSnapshotId: snapshot.id, appliedHoldingId: updatedHolding?.id || existing.id,
        };
      } else {
        const value = px != null ? qty * px : null;
        const createdHolding = await storage.createHolding({
          snapshotId: snapshot.id,
          companyName: nm,
          ticker: ticker || selectedHolding?.ticker || null,
          isin: selectedHolding?.isin || null,
          exchange: selectedHolding?.exchange || null,
          series: selectedHolding?.series || null,
          quantity: qty, avgCost: px, marketPrice: px,
          purchaseValue: value, currentValue: value, gainValue: value != null ? 0 : null, gainPct: value != null ? 0 : null,
          // Always inherit the portfolio currency — mixed currencies would corrupt snapshot totals.
          currency: portfolio!.currency || currency || "INR",
          market: portfolio!.market || null,
          entityId: entityId || portfolio!.entityId || null,
          purchaseDate: todayStr,
          needsReview: false,
        }, tx);
        ledgerRow = {
          portfolioId: portfolio!.id, portfolioName: portfolio!.name, portfolioType: portfolio!.type,
          entityId: entityId || portfolio!.entityId || null,
          entityName: await resolveEntityName(entityId || portfolio!.entityId),
          action, name: nm, ticker: ticker || selectedHolding?.ticker || null,
          assetType: ledgerAssetType, quantity: qty, price: px,
          amount: px != null ? qty * px : null,
          currency: ledgerCurrency, tradeDate: todayIso,
          notes, switchPairId: pairId, switchLinkState: switchLinkState(action, pairId),
          appliedSnapshotId: snapshot.id, appliedHoldingId: createdHolding.id,
        };
      }
    } else {
      const requestedName = typeof name === "string" ? name.trim().toLowerCase() : "";
      const existing = holdingId
        ? holdings.find(h => h.id === holdingId)
        : holdings.find(h =>
            (!entityId || (h.entityId || portfolio!.entityId || null) === entityId) &&
            ((requestedName && h.companyName?.toLowerCase() === requestedName) ||
              (ticker && h.ticker?.toLowerCase() === String(ticker).toLowerCase())));
      if (!existing) { throw new RowValidationError(index, 404, "Holding to sell not found in the latest snapshot"); }
      const existingEntityId = existing.entityId || portfolio!.entityId || null;
      if (entityId && existingEntityId !== entityId) {
        throw new RowValidationError(index, 400, "Selected holding does not belong to the chosen entity");
      }
      if (qty > (existing.quantity || 0)) {
        throw new RowValidationError(index, 400, `Cannot ${action === "SWITCH_OUT" ? "switch out" : "sell"} ${qty}: only ${existing.quantity} held`);
      }
      // Capture cost basis BEFORE mutating/deleting the holding.
      const avgCostAtSale = existing.avgCost ?? (existing.purchaseValue != null && existing.quantity ? existing.purchaseValue / existing.quantity : null);
      const sellPx = px ?? existing.marketPrice ?? null;
      ledgerRow = {
        portfolioId: portfolio!.id, portfolioName: portfolio!.name, portfolioType: portfolio!.type,
        entityId: existing.entityId || portfolio!.entityId || null,
        entityName: await resolveEntityName(existing.entityId || portfolio!.entityId),
        action, name: existing.companyName, ticker: existing.ticker || null,
        assetType: ledgerAssetType, quantity: qty, price: sellPx,
        amount: sellPx != null ? qty * sellPx : null,
        avgCostAtSale,
        realizedGain: sellPx != null && avgCostAtSale != null ? (sellPx - avgCostAtSale) * qty : null,
        currency: ledgerCurrency, tradeDate: todayIso,
        notes, switchPairId: pairId, switchLinkState: switchLinkState(action, pairId),
        appliedSnapshotId: snapshot.id, appliedHoldingId: existing.id,
      };
      const newQty = (existing.quantity || 0) - qty;
      if (newQty <= 0) {
        await storage.deleteHolding(existing.id, tx);
      } else {
        const ratio = newQty / (existing.quantity || 1);
        const newPurchase = existing.purchaseValue != null ? existing.purchaseValue * ratio : null;
        const mkt = px ?? existing.marketPrice;
        const newCurrent = mkt != null ? newQty * mkt : (existing.currentValue != null ? existing.currentValue * ratio : null);
        await storage.updateHolding(existing.id, {
          quantity: newQty, purchaseValue: newPurchase,
          currentValue: newCurrent,
          gainValue: newCurrent != null && newPurchase != null ? newCurrent - newPurchase : null,
          gainPct: newPurchase && newCurrent != null ? ((newCurrent - newPurchase) / newPurchase) * 100 : null,
          // Remaining-position IRR on the reduced basis (sale proceeds excluded:
          // basis was scaled down proportionally, so no positive flow is added).
          irr: computeManualIrr({
            oldPurchaseValue: newPurchase,
            purchaseDate: existing.purchaseDate ?? null,
            tradeAmount: null,
            newCurrentValue: newCurrent,
          }),
        }, tx);
      }
    }

    // Recompute snapshot total from its holdings.
    const after = await storage.getHoldingsBySnapshot(snapshot.id, tx);
    const total = after.reduce((s, h) => s + (h.currentValue || 0), 0);
    await storage.updateSnapshotTotalValue(snapshot.id, total, tx);
    if (ledgerRow) await storage.createTradeTransaction({ ...ledgerRow, tenantId }, tx);
    results.push({ snapshotId: snapshot.id, total, count: after.length });
    }
    return results;
    }); // end withTenantDbContext transaction

    if (isBatch) {
      res.json({ ok: true, transactions: result.map(item => ({
        snapshotId: item.snapshotId, totalValue: item.total, holdings: item.count,
      })) });
    } else {
      const item = result[0];
      res.json({ ok: true, snapshotId: item.snapshotId, totalValue: item.total, holdings: item.count });
    }
    } catch (error) {
      if (error instanceof RowValidationError) {
        rowError(error.row, error.message, error.status);
        return;
      }
      throw error;
    }
  });

  // ─── Trade Transactions (permanent buy/sell ledger) ────────────────
  app.post("/api/portfolios/:portfolioId/snapshots/:snapshotId/holdings/:holdingId/history-transactions", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const portfolioId = param(req, "portfolioId");
    const snapshotId = param(req, "snapshotId");
    const holdingId = param(req, "holdingId");
    const rows = Array.isArray(req.body?.transactions) ? req.body.transactions : [];
    if (rows.length === 0) {
      res.status(400).json({ message: "At least one transaction is required" });
      return;
    }
    if (rows.length > 250) {
      res.status(400).json({ message: "A batch can contain at most 250 transactions" });
      return;
    }

    const todayIsoIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const normalized: Array<{
      index: number;
      action: "BUY" | "SELL";
      quantity: number;
      price: number;
      amount: number;
      tradeDate: string;
      notes: string | null;
    }> = [];
    for (let index = 0; index < rows.length; index++) {
      const input = rows[index];
      const action = normalizeFundTransactionAction(input?.action);
      const quantity = Number(input?.quantity);
      const price = Number(input?.price);
      const tradeDate = input?.tradeDate;
      if (action !== "BUY" && action !== "SELL") {
        res.status(400).json({ message: `transactions[${index}]: action must be BUY or SELL`, row: index });
        return;
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        res.status(400).json({ message: `transactions[${index}]: quantity must be a positive number`, row: index });
        return;
      }
      if (!Number.isFinite(price) || price <= 0) {
        res.status(400).json({ message: `transactions[${index}]: price must be a positive number`, row: index });
        return;
      }
      if (typeof tradeDate !== "string" || !isValidIso(tradeDate) || tradeDate > todayIsoIst) {
        res.status(400).json({ message: `transactions[${index}]: tradeDate must be a valid date no later than today`, row: index });
        return;
      }
      normalized.push({
        index,
        action,
        quantity,
        price,
        amount: quantity * price,
        tradeDate,
        notes: typeof input.notes === "string" ? input.notes.trim() || null : null,
      });
    }
    normalized.sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.index - b.index);

    try {
      const created = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        const portfolio = await storage.getPortfolioForTenant(portfolioId, tenantId, tx);
        if (!portfolio) throw new LedgerCorrectionError(404, "Portfolio not found");
        if (portfolio.type !== "DIRECT_EQUITY") {
          throw new LedgerCorrectionError(400, "Share history is only available for Direct Equity portfolios");
        }
        const snapshot = await storage.getSnapshot(snapshotId);
        if (!snapshot || snapshot.portfolioId !== portfolio.id) {
          throw new LedgerCorrectionError(409, "Snapshot does not belong to the selected portfolio");
        }
        const holdings = await storage.getHoldingsBySnapshot(snapshot.id, tx);
        const holding = holdings.find(candidate => candidate.id === holdingId);
        if (!holding) {
          throw new LedgerCorrectionError(409, "Holding does not belong to the selected snapshot");
        }
        const entityId = holding.entityId || portfolio.entityId || null;
        const tenantEntities = await storage.getEntities(undefined, tenantId, tx);
        const entityName = entityId ? tenantEntities.find(entity => entity.id === entityId)?.name || null : null;

        const results = [];
        for (const row of normalized) {
          results.push(await storage.createTradeTransaction({
            tenantId,
            portfolioId: portfolio.id,
            portfolioName: portfolio.name,
            portfolioType: portfolio.type,
            entityId,
            entityName,
            action: row.action,
            name: holding.companyName,
            ticker: holding.ticker || null,
            isin: holding.isin || null,
            exchange: holding.exchange || null,
            series: holding.series || null,
            assetType: "equity",
            quantity: row.quantity,
            price: row.price,
            amount: row.amount,
            currency: holding.currency || portfolio.currency || "INR",
            tradeDate: row.tradeDate,
            notes: row.notes,
            entryMode: "HISTORY_ONLY",
            switchLinkState: "NOT_APPLICABLE",
            appliedSnapshotId: snapshot.id,
            appliedHoldingId: holding.id,
          }, tx));
        }
        return results;
      });
      res.json({ ok: true, transactions: created });
    } catch (error) {
      if (error instanceof LedgerCorrectionError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  app.post("/api/portfolios/:portfolioId/snapshots/:snapshotId/holdings/:holdingId/history-reconstruction/confirm", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const portfolioId = param(req, "portfolioId");
    const snapshotId = param(req, "snapshotId");
    const holdingId = param(req, "holdingId");
    const rows = Array.isArray(req.body?.transactions) ? req.body.transactions : [];
    const expectedIds = Array.isArray(req.body?.expectedActiveTransactionIds)
      ? req.body.expectedActiveTransactionIds.filter((id: unknown): id is string => typeof id === "string")
      : null;
    if (!expectedIds) {
      res.status(400).json({ message: "The active transaction version is required" });
      return;
    }
    if (rows.length === 0 || rows.length > 500) {
      res.status(400).json({ message: rows.length === 0 ? "At least one transaction is required" : "History can contain at most 500 transactions" });
      return;
    }

    const todayIsoIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const normalized: Array<{
      sourceId: string | null; action: "BUY" | "SELL" | "SUBSCRIPTION" | "REDEMPTION" | "DIVIDEND" | "INTEREST" | "FEE" | "SPLIT"; quantity: number;
      price: number | null; amount: number; grossAmount: number | null; withholdingTax: number | null; taxJurisdiction: string | null;
      tradeDate: string; notes: string | null;
    }> = [];
    const submittedSourceIds = new Set<string>();
    for (let index = 0; index < rows.length; index++) {
      const input = rows[index];
      const submittedAction = String(input?.action || "").trim().toUpperCase();
      const action = submittedAction as "BUY" | "SELL" | "SUBSCRIPTION" | "REDEMPTION" | "DIVIDEND" | "INTEREST" | "FEE" | "SPLIT";
      const quantity = Number(input?.quantity);
      const price = Number(input?.price);
      const amount = Number(input?.amount);
      const grossAmount = input?.grossAmount;
      const withholdingTax = input?.withholdingTax;
      const tradeDate = input?.tradeDate;
      const sourceId = typeof input?.sourceId === "string" && input.sourceId ? input.sourceId : null;
      if (sourceId && submittedSourceIds.has(sourceId)) {
        res.status(400).json({ message: `transactions[${index}]: source transaction is duplicated`, row: index });
        return;
      }
      if (sourceId) submittedSourceIds.add(sourceId);
      const allowedActions = new Set(["BUY", "SELL", "SUBSCRIPTION", "REDEMPTION", "DIVIDEND", "INTEREST", "FEE", "SPLIT"]);
      if (!allowedActions.has(action)) {
        res.status(400).json({ message: `transactions[${index}]: action is not supported for position history`, row: index });
        return;
      }
      const isCashOnlyAction = action === "DIVIDEND" || action === "INTEREST" || action === "FEE";
      if (!isCashOnlyAction && (!Number.isFinite(quantity) || (action === "SPLIT" ? quantity === 0 : quantity <= 0))) {
        res.status(400).json({ message: `transactions[${index}]: quantity must be a ${action === "SPLIT" ? "nonzero signed" : "positive"} number`, row: index });
        return;
      }
      if (!isCashOnlyAction && action !== "SPLIT" && (!Number.isFinite(price) || price <= 0)) {
        res.status(400).json({ message: `transactions[${index}]: price must be a positive number`, row: index });
        return;
      }
      if (isCashOnlyAction && (!Number.isFinite(amount) || amount <= 0)) {
        res.status(400).json({ message: `transactions[${index}]: cash amount must be a positive number`, row: index });
        return;
      }
      const { normalizeWithholdingPayment } = await import("./withholding-tax");
      const normalizedPayment = isCashOnlyAction
        ? normalizeWithholdingPayment({
            type: action,
            amount,
            grossAmount: grossAmount == null || grossAmount === "" ? amount : grossAmount,
            withholdingTax,
            taxJurisdiction: input?.taxJurisdiction,
          })
        : null;
      if (normalizedPayment && !normalizedPayment.ok) {
        res.status(400).json({ message: `transactions[${index}]: ${normalizedPayment.message}`, row: index });
        return;
      }
      if (typeof tradeDate !== "string" || !isValidIso(tradeDate) || tradeDate > todayIsoIst) {
        res.status(400).json({ message: `transactions[${index}]: tradeDate must be a valid date no later than today`, row: index });
        return;
      }
      normalized.push({
        sourceId, action,
        quantity: isCashOnlyAction ? 0 : quantity,
        price: isCashOnlyAction || action === "SPLIT" ? null : price,
        amount: normalizedPayment?.ok ? normalizedPayment.netAmount : action === "SPLIT" ? 0 : quantity * price,
        grossAmount: normalizedPayment?.ok ? normalizedPayment.grossAmount : null,
        withholdingTax: normalizedPayment?.ok ? normalizedPayment.withholdingTax : null,
        taxJurisdiction: normalizedPayment?.ok ? normalizedPayment.taxJurisdiction : null,
        tradeDate,
        notes: typeof input.notes === "string" ? input.notes.trim() || null : null,
      });
    }

    try {
      const confirmed = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"stock-history-confirm:" + tenantId + ":" + holdingId}))`);
        const portfolio = await storage.getPortfolioForTenant(portfolioId, tenantId, tx);
        if (!portfolio) throw new LedgerCorrectionError(404, "Portfolio not found");
        if (portfolio.type !== "DIRECT_EQUITY" && portfolio.type !== "FOREIGN_STOCKS") {
          throw new LedgerCorrectionError(400, "Position history is only available for Direct Equity and LRS portfolios");
        }
        const snapshot = await storage.getSnapshot(snapshotId);
        if (!snapshot || snapshot.portfolioId !== portfolio.id) throw new LedgerCorrectionError(409, "Snapshot does not belong to the selected portfolio");
        const holdings = await storage.getHoldingsBySnapshot(snapshot.id, tx);
        const holding = holdings.find(candidate => candidate.id === holdingId);
        if (!holding) throw new LedgerCorrectionError(409, "Holding does not belong to the selected snapshot");

        const normalizeIdentity = (value: unknown) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const matchesPosition = (trade: any) => {
          if (trade.appliedHoldingId === holding.id) return true;
          if (trade.portfolioId !== portfolio.id) return false;
          if (holding.entityId && trade.entityId !== holding.entityId) return false;
          if (holding.isin && trade.isin) return normalizeIdentity(holding.isin) === normalizeIdentity(trade.isin);
          if (holding.ticker && trade.ticker) return normalizeIdentity(holding.ticker) === normalizeIdentity(trade.ticker);
          return normalizeIdentity(holding.companyName) === normalizeIdentity(trade.name);
        };
        const all = await storage.getTradeTransactions(tenantId, tx);
        const supersededIds = new Set(all.flatMap((trade: any) => [
          trade.reversalOfTransactionId, trade.correctionOfTransactionId,
        ]).filter(Boolean));
        const active = all.filter((trade: any) =>
          !trade.reversalOfTransactionId &&
          !supersededIds.has(trade.id) &&
          isEditableStockHistoryRow(trade) &&
          matchesPosition(trade));
        const actualIds = active.map((trade: any) => trade.id).sort();
        const expectedSorted = Array.from(new Set<string>(expectedIds as string[])).sort();
        if (!sameStockHistoryVersion(expectedSorted, actualIds)) {
          throw new LedgerCorrectionError(409, "Transaction history changed while you were editing. Reload and review the latest version before confirming.");
        }
        if (Array.from(submittedSourceIds).some(id => !actualIds.includes(id))) {
          throw new LedgerCorrectionError(409, "A submitted source transaction is no longer active. Reload and review the history.");
        }

        const currentQuantity = Number(holding.quantity || 0);
        const reconciliation = reconcileStockHistory(normalized, currentQuantity);
        if (!reconciliation.reconciled) {
          throw new LedgerCorrectionError(409, `History does not reconcile: net transactions are ${reconciliation.netQuantity}, but the current position is ${currentQuantity}`);
        }

        for (const row of active) {
          await appendReversalEvidenceOnly(tx, row, getUserId(req), "Superseded by confirmed full-history reconstruction");
        }
        const entityId = holding.entityId || portfolio.entityId || null;
        const tenantEntities = await storage.getEntities(undefined, tenantId, tx);
        const entityName = entityId ? tenantEntities.find(entity => entity.id === entityId)?.name || null : null;
        const activeById = new Map(active.map((trade: any) => [trade.id, trade]));
        const created = [];
        for (const row of normalized.sort((a, b) => a.tradeDate.localeCompare(b.tradeDate))) {
          const source: any = row.sourceId ? activeById.get(row.sourceId) : null;
          created.push(await storage.createTradeTransaction({
            tenantId, portfolioId: portfolio.id, portfolioName: portfolio.name, portfolioType: portfolio.type,
            entityId, entityName, action: row.action, name: holding.companyName,
            ticker: holding.ticker || null, isin: holding.isin || null, exchange: holding.exchange || null,
             series: holding.series || null, assetType: portfolio.type === "FOREIGN_STOCKS" ? "foreign_stock" : "equity", quantity: row.quantity, price: row.price,
            amount: row.amount, currency: holding.currency || portfolio.currency || "INR",
            grossAmount: row.grossAmount,
            withholdingTax: portfolio.type === "FOREIGN_STOCKS" ? row.withholdingTax : null,
            taxJurisdiction: portfolio.type === "FOREIGN_STOCKS" ? row.taxJurisdiction : null,
            tradeDate: row.tradeDate, notes: row.notes, entryMode: "HISTORY_ONLY",
            switchLinkState: "NOT_APPLICABLE", appliedSnapshotId: snapshot.id, appliedHoldingId: holding.id,
            correctionOfTransactionId: row.sourceId, correctedByUserId: getUserId(req),
            linkedEventId: source?.linkedEventId || null,
            legKind: source?.legKind || null,
            valueDate: source?.valueDate || null,
            transactionClassification: source?.transactionClassification || null,
          }, tx));
        }
        return created;
      });
      res.json({ ok: true, transactions: confirmed });
    } catch (error) {
      if (error instanceof LedgerCorrectionError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  app.get("/api/trade-transactions", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const data = await withTenantDbContext(getUserId(req), tenantId, async (tx) =>
      storage.getTradeTransactions(tenantId, tx));
    res.json(data);
  });

  app.get("/api/trade-transactions/direct-equity-complete-history", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const rawEntityIds = typeof req.query.entityIds === "string"
        ? req.query.entityIds.split(",").map((id) => id.trim()).filter(Boolean)
        : null;
      const includeUnassigned = req.query.includeUnassigned === "1";
      const userId = getUserId(req);
      const data = await withTenantDbContext(userId, tenantId, async (tx) => {
        const [transactions, workspaceEntities, tenantPortfolios, promoterRows, iiflRows] = await Promise.all([
          storage.getTradeTransactions(tenantId, tx),
          storage.getEntities(undefined, tenantId, tx),
          storage.getPortfolios(undefined, tenantId, tx),
          storage.getEquityLineHoldings("PROMOTER", undefined, tenantId, tx),
          storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx),
        ]);
        const directPortfolios = tenantPortfolios.filter((portfolio: any) => portfolio.type === "DIRECT_EQUITY");
        const portfolioEvidence = await Promise.all(directPortfolios.map(async (portfolio: any) => {
          const portfolioSnapshots = await storage.getSnapshotsByPortfolio(portfolio.id, tx);
          const entries = await Promise.all(portfolioSnapshots.map(async (snapshot: any) => ({
            latest: snapshot,
            holdings: await storage.getHoldingsBySnapshot(snapshot.id, tx),
          })));
          const selected = selectDashboardSnapshotForScope(portfolio, entries, null, false);
          const normalizeHolding = (holding: any) => ({
            ...holding,
            entityId: holding.entityId || portfolio.entityId || null,
            entityName: null,
            currency: holding.currency || portfolio.currency || "INR",
          });
          const currentHoldings = (selected?.holdings || []).map(normalizeHolding);
          const quantitySnapshots = entries
            .filter((entry: any) => entry.latest.evidenceKind === "HISTORY_ONLY" && parseSnapshotAsOf(entry.latest.asOfDate))
            .map((entry: any) => ({
              id: entry.latest.id,
              portfolioId: portfolio.id,
              asOfDate: parseSnapshotAsOf(entry.latest.asOfDate)!,
              evidenceKind: "HISTORY_ONLY",
              holdings: entry.holdings.map(normalizeHolding),
            }));
          if (selected?.latest) {
            const currentEntityIds = new Set(currentHoldings.map((holding: any) => holding.entityId || null));
            const latestHistoricalByEntity = new Map<string | null, any[]>();
            for (const snapshot of quantitySnapshots) {
              for (const holding of snapshot.holdings) {
                latestHistoricalByEntity.set(holding.entityId || null, snapshot.holdings.filter(
                  (candidate: any) => (candidate.entityId || null) === (holding.entityId || null),
                ));
              }
            }
            const zeroExitRows = Array.from(latestHistoricalByEntity.entries())
              .filter(([entityId]) => !currentEntityIds.has(entityId))
              .flatMap(([, holdings]) => holdings.map((holding: any) => ({
                ...holding,
                id: `current-zero:${holding.id}`,
                quantity: 0,
                purchaseValue: 0,
                currentValue: 0,
              })));
            quantitySnapshots.push({
              id: `current:${portfolio.id}`,
              portfolioId: portfolio.id,
              asOfDate: currentIstIsoDate(),
              evidenceKind: "CURRENT",
              holdings: [...currentHoldings, ...zeroExitRows],
            });
          }
          return {
            portfolioId: portfolio.id,
            currentHoldings,
            quantitySnapshots,
            hasAuthoritativeCurrent: !!selected?.latest && selected.latest.evidenceKind !== "HISTORY_ONLY",
          };
        }));
        return {
          transactions,
          workspaceEntities,
          currentPortfolioHoldings: portfolioEvidence.flatMap((item) => item.currentHoldings),
          quantitySnapshots: portfolioEvidence.flatMap((item) => item.quantitySnapshots),
          missingAuthoritativeCurrentPortfolioIds: portfolioEvidence
            .filter((item) => !item.hasAuthoritativeCurrent)
            .map((item) => item.portfolioId),
          equityLineRows: [...promoterRows, ...iiflRows],
        };
      });
      const validEntityIds = new Set(data.workspaceEntities.map((entity: any) => entity.id));
      if (rawEntityIds?.some((id) => !validEntityIds.has(id))) {
        return res.status(400).json({ message: "One or more selected entities are not in this workspace" });
      }
      const selectedEntityIds = rawEntityIds ? new Set(rawEntityIds) : null;
      const entityNameCounts = new Map<string, number>();
      for (const entity of data.workspaceEntities) {
        const key = entity.name.trim().toUpperCase();
        entityNameCounts.set(key, (entityNameCounts.get(key) || 0) + 1);
      }
      const uniqueEntityByName = new Map<string, any>();
      for (const entity of data.workspaceEntities) {
        const key = entity.name.trim().toUpperCase();
        if (entityNameCounts.get(key) === 1) uniqueEntityByName.set(key, entity);
      }
      const uniqueSelectedNames = new Set<string>();
      for (const entity of data.workspaceEntities) {
        if (!selectedEntityIds || selectedEntityIds.has(entity.id)) {
          const key = entity.name.trim().toUpperCase();
          if (entityNameCounts.get(key) === 1) uniqueSelectedNames.add(key);
        }
      }
      const scope = {
        entityIds: selectedEntityIds,
        uniqueEntityNames: selectedEntityIds ? uniqueSelectedNames : null,
        includeUnassigned,
      };
      const entityNames = Object.fromEntries(
        data.workspaceEntities.map((entity: any) => [entity.id, entity.name]),
      );
      const snapshotHoldings = data.currentPortfolioHoldings.map((holding: any) => ({
        ...holding,
        entityName: holding.entityId ? entityNames[holding.entityId] || null : null,
      }));
      const lineHoldings = data.equityLineRows.map((holding: any) => {
        const exactEntity = holding.entityName
          ? uniqueEntityByName.get(holding.entityName.trim().toUpperCase())
          : null;
        return {
          id: holding.id,
          entityId: exactEntity?.id || null,
          entityName: exactEntity?.name || holding.entityName || null,
          companyName: holding.name,
          ticker: holding.ticker,
          isin: holding.isin,
          exchange: holding.exchange,
          series: holding.series,
          quantity: holding.quantity,
          purchaseValue: holding.purchaseValue,
          currentValue: holding.currentValue,
          currency: "INR",
        };
      });
      const currentHoldings = [...snapshotHoldings, ...lineHoldings]
        .filter((holding: any) => matchesIdentitySafeEntityScope(holding, scope));
      const ledgerRows = data.transactions
        .filter((row: any) => row.portfolioType === "DIRECT_EQUITY" && row.assetType === "equity")
        .filter((row: any) => matchesIdentitySafeEntityScope(row, scope));
      const quantitySnapshots = data.quantitySnapshots.map((snapshot: any) => ({
        ...snapshot,
        holdings: snapshot.holdings.filter((holding: any) => matchesIdentitySafeEntityScope(holding, scope)),
      })).filter((snapshot: any) => snapshot.holdings.length > 0);
      const {
        buildDirectEquityCompleteHistory,
        buildDirectEquitySnapshotQuantityChecks,
      } = await import("./direct-equity-complete-history");
      const snapshotQuantityChecks = buildDirectEquitySnapshotQuantityChecks({
        ledgerRows,
        snapshots: quantitySnapshots,
        entityNames,
        requireAuthoritativeCurrentForPortfolioIds: data.missingAuthoritativeCurrentPortfolioIds,
        terminalDate: currentIstIsoDate(),
      });
      const report = buildDirectEquityCompleteHistory({
        ledgerRows,
        holdings: currentHoldings,
        entityNames,
        terminalDate: currentIstIsoDate(),
        snapshotQuantityChecks,
      });
      res.json({
        ...report,
        snapshotQuantityChecks,
        terminalDate: currentIstIsoDate(),
        currentHoldingCount: currentHoldings.length,
        ledgerRowCount: ledgerRows.length,
      });
    } catch (err: any) {
      console.error("[direct-equity-complete-history] Error:", err);
      res.status(500).json({ message: err.message || "Could not build complete direct-stock history" });
    }
  });

  // A computed projection over the permanent ledger. No feed or rollup rows
  // are stored: the default seven-day window is only a presentation policy.
  app.get("/api/dashboard/activity", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const todayIst = currentIstIsoDate();
    const defaultStart = addDaysIso(todayIst, -6);
    const startDate = typeof req.query.startDate === "string" ? req.query.startDate : defaultStart;
    const endDate = typeof req.query.endDate === "string" ? req.query.endDate : todayIst;
    if (!isValidIso(startDate) || !isValidIso(endDate) || startDate > endDate || endDate > todayIst) {
      res.status(400).json({ message: "Choose a valid date range ending today or earlier" });
      return;
    }
    const rawEntityIds = typeof req.query.entityIds === "string"
      ? req.query.entityIds.split(",").map((id) => id.trim()).filter(Boolean)
      : null;
    const includeUnassigned = req.query.includeUnassigned === "1";
    const dbData = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
      const [transactions, workspaceEntities, tenantPortfolios] = await Promise.all([
        storage.getTradeTransactions(tenantId, tx),
        storage.getEntities(undefined, tenantId, tx),
        storage.getPortfolios(undefined, tenantId, tx),
      ]);
      return { transactions, workspaceEntities, tenantPortfolios };
    });
    const validEntityIds = new Set(dbData.workspaceEntities.map((entity) => entity.id));
    if (rawEntityIds?.some((id) => !validEntityIds.has(id))) {
      res.status(400).json({ message: "One or more selected entities are not in this workspace" });
      return;
    }
    const selectedEntityIds = rawEntityIds ? new Set(rawEntityIds) : null;
    const uniqueNames = new Set<string>();
    const nameCounts = new Map<string, number>();
    dbData.workspaceEntities.forEach((entity) => {
      const name = entity.name.trim().toUpperCase();
      nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    });
    dbData.workspaceEntities.forEach((entity) => {
      const name = entity.name.trim().toUpperCase();
      if ((!selectedEntityIds || selectedEntityIds.has(entity.id)) && nameCounts.get(name) === 1) uniqueNames.add(name);
    });
    const matchesEntity = (entityId: string | null, entityName: string | null) =>
      matchesIdentitySafeEntityScope(
        { entityId, entityName },
        { entityIds: selectedEntityIds, uniqueEntityNames: selectedEntityIds ? uniqueNames : null, includeUnassigned },
      );
    const accountNames = new Map(dbData.tenantPortfolios.map((portfolio) => [portfolio.id, portfolio.name]));
    const items = dbData.transactions
      .filter((row) => row.tradeDate >= startDate && row.tradeDate <= endDate)
      .filter((row) => matchesEntity(row.entityId, row.entityName))
      .map((row) => {
        const charges = Number.isFinite(row.charges) ? Number(row.charges) : 0;
        const rawAmount = Number.isFinite(row.amount) ? Number(row.amount) : 0;
        const isInflow = row.action === "SELL" || row.action === "SWITCH_OUT" || row.action === "DIVIDEND";
        const forwardAmount = isInflow ? rawAmount - charges : -(rawAmount + charges);
        return {
          id: row.id,
          date: row.tradeDate,
          recordedAt: row.createdAt,
          action: row.action,
          name: row.name,
          assetClass: DASHBOARD_ASSET_CLASS_LABELS[row.portfolioType || ""]
            || DASHBOARD_ASSET_CLASS_LABELS[row.assetType === "equity" ? "DIRECT_EQUITY" : row.assetType === "mutual_fund" ? "MUTUAL_FUND" : row.assetType === "foreign_stock" ? "FOREIGN_STOCKS" : ""]
            || row.portfolioType || row.assetType || "Investment",
          amount: row.reversalOfTransactionId ? -forwardAmount : forwardAmount,
          currency: (row.currency || "INR").toUpperCase(),
          entityId: row.entityId,
          entityName: row.entityName,
          accountName: row.portfolioName || (row.portfolioId ? accountNames.get(row.portfolioId) : null),
          source: row.contractNoteImportId ? "Contract note" : "Manual ledger",
          isCorrection: !!row.correctionOfTransactionId,
          isReversal: !!row.reversalOfTransactionId,
          notes: row.notes,
        };
      });
    res.json({
      startDate,
      endDate,
      defaultWindow: { days: 7, startDate: defaultStart, endDate: todayIst },
      items,
      warnings: [],
      storagePolicy: "computed-on-demand",
    });
  });

  class LedgerCorrectionError extends Error {
    constructor(readonly status: number, message: string, readonly fields?: Record<string, string>) { super(message); }
  }

  const applyLedgerHoldingEffect = async (
    tx: any,
    tenantId: string,
    actorUserId: string,
    row: any,
    multiplier: 1 | -1,
  ): Promise<{ snapshotId: string | null; holdingId: string | null }> => {
    if (row.entryMode === "HISTORY_ONLY") {
      return {
        snapshotId: row.appliedSnapshotId || null,
        holdingId: row.appliedHoldingId || null,
      };
    }
    const action = normalizeFundTransactionAction(row.action);
    if (!action) throw new LedgerCorrectionError(400, `Unsupported transaction type '${row.action}'`);
    if (action === "DIVIDEND") return { snapshotId: row.appliedSnapshotId || null, holdingId: row.appliedHoldingId || null };
    const signed = (action === "BUY" || action === "SWITCH_IN" ? 1 : -1) * multiplier;
    const qtyDelta = signed * Number(row.quantity || 0);
    if (!Number.isFinite(qtyDelta) || qtyDelta === 0) throw new LedgerCorrectionError(400, "Units must be a positive number");
    // Undoing an outflow restores the cost that was removed, never its sale
    // NAV. This is essential for a redemption corrected into a switch-out:
    // the resulting holding and cost basis must be exactly unchanged.
    const unitCost = multiplier === -1 && (action === "SELL" || action === "SWITCH_OUT")
      ? row.avgCostAtSale ?? row.price ?? 0
      : row.price ?? row.avgCostAtSale ?? 0;

    if (row.portfolioType === "SHORT_TERM_FUNDS" || row.assetType === "short_term_fund") {
      const lockKey = stfTradeIdentityLockKey({
        tenantId,
        requestedName: row.name,
        requestedEntityName: row.entityName || "",
      });
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
      const holdings = await storage.getEquityLineHoldings("STF", undefined, tenantId, tx);
      let holding = (row.appliedHoldingId && holdings.find(h => h.id === row.appliedHoldingId)) ||
        holdings.find(h => h.name.toLowerCase() === String(row.name).toLowerCase() &&
          String(h.entityName || "").toLowerCase() === String(row.entityName || "").toLowerCase());
      if (qtyDelta < 0) {
        if (!holding || (holding.quantity || 0) + 1e-9 < -qtyDelta) {
          throw new LedgerCorrectionError(409, `Correction would make ${row.name} units negative`);
        }
        const oldQty = holding.quantity || 0;
        const nextQty = oldQty + qtyDelta;
        if (nextQty <= 1e-9) await storage.deleteEquityLineHolding(holding.id, tx);
        else {
          const oldBasis = holding.purchaseValue ?? oldQty * (holding.avgCost || 0);
          const reversesAcquisition = multiplier === -1 && (action === "BUY" || action === "SWITCH_IN");
          const basis = Math.max(0, reversesAcquisition
            ? oldBasis - (-qtyDelta * unitCost)
            : oldBasis * nextQty / oldQty);
          holding = await storage.updateEquityLineHolding(holding.id, {
            quantity: nextQty, purchaseValue: basis,
            currentValue: (holding.marketPrice ?? row.price ?? 0) * nextQty,
            avgCost: nextQty ? basis / nextQty : null, irrPct: null,
          }, tx);
        }
      } else if (holding) {
        const oldQty = holding.quantity || 0;
        const nextQty = oldQty + qtyDelta;
        const basis = (holding.purchaseValue ?? oldQty * (holding.avgCost || 0)) + qtyDelta * unitCost;
        holding = await storage.updateEquityLineHolding(holding.id, {
          quantity: nextQty, purchaseValue: basis, avgCost: nextQty ? basis / nextQty : null,
          currentValue: (holding.marketPrice ?? row.price ?? unitCost) * nextQty, irrPct: null,
        }, tx);
      } else {
        holding = await storage.createEquityLineHolding({
          tenantId, userId: actorUserId, bucket: "STF", name: row.name,
          entityName: row.entityName || null, ticker: row.ticker || null, isin: row.isin || null,
          exchange: row.exchange || null, series: row.series || null, quantity: qtyDelta,
          avgCost: unitCost, marketPrice: row.price ?? unitCost, purchaseValue: qtyDelta * unitCost,
          currentValue: qtyDelta * (row.price ?? unitCost), purchaseDate: row.tradeDate,
          source: "Ledger correction", needsReview: false,
        }, tx);
      }
      return { snapshotId: null, holdingId: holding?.id || row.appliedHoldingId || null };
    }

    if (!row.portfolioId) throw new LedgerCorrectionError(409, "Transaction is no longer attached to a portfolio");
    const portfolio = await storage.getPortfolioForTenant(row.portfolioId, tenantId, tx);
    if (!portfolio) throw new LedgerCorrectionError(404, "Portfolio not found");
    await acquirePortfolioWriteLock(tx, tenantId, portfolio.id);
    const allSnapshots = await storage.getSnapshotsByPortfolio(portfolio.id, tx);
    if (row.appliedSnapshotId && allSnapshots.some(
      (snapshot) => snapshot.id === row.appliedSnapshotId && snapshot.evidenceKind === "HISTORY_ONLY",
    )) {
      throw new LedgerCorrectionError(409, "Historical statement holdings are evidence only and cannot be corrected");
    }
    const snapshots = sortSnapshotsByStatementDate(currentStateSnapshots(allSnapshots));
    const snapshot = (row.appliedSnapshotId && snapshots.find(s => s.id === row.appliedSnapshotId)) || snapshots[0];
    if (!snapshot) throw new LedgerCorrectionError(409, "No portfolio snapshot is available for this correction");
    const holdings = await storage.getHoldingsBySnapshot(snapshot.id, tx);
    let holding = (row.appliedHoldingId && holdings.find(h => h.id === row.appliedHoldingId)) ||
      holdings.find(h =>
        (row.isin ? h.isin === row.isin : row.ticker ? h.ticker?.toLowerCase() === String(row.ticker).toLowerCase() :
          h.companyName.toLowerCase() === String(row.name).toLowerCase()) &&
        (row.entityId ? (h.entityId || portfolio.entityId) === row.entityId : true));
    if (qtyDelta < 0) {
      if (!holding || (holding.quantity || 0) + 1e-9 < -qtyDelta) {
        throw new LedgerCorrectionError(409, `Correction would make ${row.name} units negative`);
      }
      const oldQty = holding.quantity || 0;
      const nextQty = oldQty + qtyDelta;
      if (nextQty <= 1e-9) await storage.deleteHolding(holding.id, tx);
      else {
        const oldBasis = holding.purchaseValue ?? oldQty * (holding.avgCost || 0);
        const reversesAcquisition = multiplier === -1 && (action === "BUY" || action === "SWITCH_IN");
        const basis = Math.max(0, reversesAcquisition
          ? oldBasis - (-qtyDelta * unitCost)
          : oldBasis * nextQty / oldQty);
        const current = (holding.marketPrice ?? row.price ?? 0) * nextQty;
        holding = await storage.updateHolding(holding.id, {
          quantity: nextQty, purchaseValue: basis, avgCost: nextQty ? basis / nextQty : null,
          currentValue: current, gainValue: current - basis,
          gainPct: basis ? (current - basis) / basis * 100 : null, irr: null,
        }, tx);
      }
    } else if (holding) {
      const oldQty = holding.quantity || 0;
      const nextQty = oldQty + qtyDelta;
      const basis = (holding.purchaseValue ?? oldQty * (holding.avgCost || 0)) + qtyDelta * unitCost;
      const current = (holding.marketPrice ?? row.price ?? unitCost) * nextQty;
      holding = await storage.updateHolding(holding.id, {
        quantity: nextQty, purchaseValue: basis, avgCost: nextQty ? basis / nextQty : null,
        currentValue: current, gainValue: current - basis,
        gainPct: basis ? (current - basis) / basis * 100 : null, irr: null,
      }, tx);
    } else {
      holding = await storage.createHolding({
        snapshotId: snapshot.id, companyName: row.name, ticker: row.ticker || null,
        isin: row.isin || null, exchange: row.exchange || null, series: row.series || null,
        entityId: row.entityId || portfolio.entityId || null, quantity: qtyDelta,
        avgCost: unitCost, marketPrice: row.price ?? unitCost, purchaseValue: qtyDelta * unitCost,
        currentValue: qtyDelta * (row.price ?? unitCost), gainValue: 0, gainPct: 0,
        currency: row.currency || portfolio.currency || "INR", purchaseDate: row.tradeDate,
        needsReview: false,
      }, tx);
    }
    const after = await storage.getHoldingsBySnapshot(snapshot.id, tx);
    await storage.updateSnapshotTotalValue(snapshot.id, after.reduce((sum, h) => sum + (h.currentValue || 0), 0), tx);
    return { snapshotId: snapshot.id, holdingId: holding?.id || row.appliedHoldingId || null };
  };

  const appendLedgerReversal = async (tx: any, row: any, actorUserId: string, reason: string) => {
    const links = await applyLedgerHoldingEffect(tx, row.tenantId, actorUserId, row, -1);
    const action = normalizeFundTransactionAction(row.action)!;
    return storage.createTradeTransaction({
      ...row, id: undefined, createdAt: undefined, contractNoteImportId: null,
      action: oppositeFundAction(action),
      // Period-performance reversals negate their own calculated cash flow.
      // A dividend reversal has the same action as its forward row, so its
      // stored amount must remain positive (unlike a BUY/SELL inverse).
      amount: action === "DIVIDEND" ? row.amount : (row.amount != null ? -row.amount : null),
      realizedGain: row.realizedGain != null ? -row.realizedGain : null,
      reversalOfTransactionId: row.id, reversalReason: reason,
      correctionOfTransactionId: null, correctedByUserId: actorUserId,
      appliedSnapshotId: links.snapshotId, appliedHoldingId: links.holdingId,
      destinationKey: null, rowFingerprint: null,
    }, tx);
  };

  // Direct-stock statement balances are materialized, rather than being a
  // transaction-derived position.  Consequently an old applied row cannot be
  // inverted in isolation: later sales may have consumed some of its basis.
  // Rebuild the statement delta from its imported baseline instead.  This is
  // deliberately append-only; the temporary unwind is a database operation,
  // not ledger evidence.
  const appendReversalEvidenceOnly = async (tx: any, row: any, actorUserId: string, reason: string) =>
    storage.createTradeTransaction({
      ...row, id: undefined, createdAt: undefined, contractNoteImportId: null,
      action: oppositeFundAction(normalizeFundTransactionAction(row.action)!),
      amount: row.action === "DIVIDEND" ? row.amount : (row.amount != null ? -row.amount : null),
      realizedGain: row.realizedGain != null ? -row.realizedGain : null,
      reversalOfTransactionId: row.id, reversalReason: reason,
      correctionOfTransactionId: null, correctedByUserId: actorUserId,
      destinationKey: null, rowFingerprint: null,
    }, tx);

  const rebaseDirectEquityCorrection = async (
    tx: any, tenantId: string, actorUserId: string, target: any,
    replacement: any | null, reason: string,
  ) => {
    const all = await storage.getTradeTransactions(tenantId, tx);
    // Scope by snapshot AND security/owner identity. When a correction moves
    // the row to another owner/security, include both source and destination
    // scopes; unrelated positions in a combined statement remain untouched.
    const headsById = new Map(
      activeDirectEquityScopeHeads(all, target).map((head) => [head.id, head]),
    );
    if (replacement) {
      for (const head of activeDirectEquityScopeHeads(all, replacement)) {
        headsById.set(head.id, head);
      }
    }
    const heads = Array.from(headsById.values()).sort(compareDirectEquityLedgerRows);

    // Recover the imported statement baseline exactly by undoing the active
    // heads newest-first.  Failure (including an impossible inverse) aborts
    // this enclosing transaction, so no audit rows or balances leak out.
    const ordered = heads;
    for (const head of [...ordered].reverse()) {
      await applyLedgerHoldingEffect(tx, tenantId, actorUserId, head, -1);
    }

    await appendReversalEvidenceOnly(tx, target, actorUserId, reason);
    let replacementRow: any = null;
    if (replacement) {
      replacementRow = await storage.createTradeTransaction({
        ...replacement, id: undefined, createdAt: undefined, contractNoteImportId: null,
        correctionOfTransactionId: target.id, correctedByUserId: actorUserId,
        reversalOfTransactionId: null, reversalReason: null,
        destinationKey: null, rowFingerprint: null,
      }, tx);
    }

    const replay = ordered.filter((head) => head.id !== target.id);
    // The replacement was just inserted, but represents the original event
    // for ordering purposes (particularly for multiple same-day trades).
    if (replacementRow) replay.push({ ...replacementRow, createdAt: target.createdAt });
    let returned = replacementRow;
    for (const head of replay.sort(compareDirectEquityLedgerRows)) {
      // A sale's basis is derived from the replayed balance, not from the old
      // evidence.  If it changed, preserve both values through a new reversal
      // and replacement lineage rather than mutating the old sale record.
      let derivedAvg: number | null = null;
      if (head.action === "SELL" || head.action === "SWITCH_OUT") {
        const portfolio = await storage.getPortfolioForTenant(head.portfolioId, tenantId, tx);
        const snapshots = sortSnapshotsByStatementDate(currentStateSnapshots(
          await storage.getSnapshotsByPortfolio(head.portfolioId, tx),
        ));
        const snapshot = snapshots.find((item) => item.id === head.appliedSnapshotId);
        const holdings = snapshot ? await storage.getHoldingsBySnapshot(snapshot.id, tx) : [];
        const holding = (head.appliedHoldingId && holdings.find((item) => item.id === head.appliedHoldingId)) ||
          holdings.find((item) =>
            (head.isin ? item.isin === head.isin : head.ticker ? item.ticker?.toLowerCase() === String(head.ticker).toLowerCase() :
              item.companyName.toLowerCase() === String(head.name).toLowerCase()) &&
            (head.entityId ? (item.entityId || portfolio?.entityId || null) === head.entityId : true));
        derivedAvg = holding?.avgCost ?? (holding?.purchaseValue != null && holding.quantity
          ? holding.purchaseValue / holding.quantity : null);
      }
      await applyLedgerHoldingEffect(tx, tenantId, actorUserId, head, 1);
      if (derivedAvg != null && (head.avgCostAtSale == null || Math.abs(head.avgCostAtSale - derivedAvg) > 1e-7)) {
        await appendReversalEvidenceOnly(tx, head, actorUserId, "Sale basis recalculated during Direct Stocks rebase");
        const corrected = await storage.createTradeTransaction({
          ...head, id: undefined, createdAt: undefined, contractNoteImportId: null,
          avgCostAtSale: derivedAvg,
          realizedGain: head.price != null ? (head.price - derivedAvg) * head.quantity : null,
          correctionOfTransactionId: head.id, correctedByUserId: actorUserId,
          reversalOfTransactionId: null, reversalReason: null,
          destinationKey: null, rowFingerprint: null,
        }, tx);
        if (head.id === replacementRow?.id) returned = corrected;
      }
    }
    return returned;
  };

  // User-visible delete is an audited undo. Imported evidence and the original
  // ledger row remain immutable.
  app.delete("/api/trade-transactions/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    try {
      await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
      const row = await storage.getTradeTransaction(param(req, "id"), tx);
      if (!row) { res.status(404).json({ message: "Transaction not found" }); return; }
      if (!assertRecordBelongsToTenant(row, tenantId, res)) return;
      const correctionLock = `trade-correction:${tenantId}:${row.switchPairId || row.id}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${correctionLock}))`);
      if (row.reversalOfTransactionId) throw new LedgerCorrectionError(409, "A reversal row cannot be deleted again");
      const all = await storage.getTradeTransactions(tenantId, tx);
      if (all.some(candidate => candidate.reversalOfTransactionId === row.id) ||
          all.some(candidate => candidate.correctionOfTransactionId === row.id)) {
        throw new LedgerCorrectionError(409, "Transaction has already been reversed");
      }
      const affected = row.switchPairId && row.switchLinkState === "LINKED"
        ? (await storage.getTradeTransactionsBySwitchPair(tenantId, row.switchPairId, tx))
          .filter(candidate => !candidate.reversalOfTransactionId &&
            !all.some(descendant => descendant.reversalOfTransactionId === candidate.id) &&
            !all.some(descendant => descendant.correctionOfTransactionId === candidate.id))
        : [row];
      const portfolioIds = Array.from(new Set(affected.map(candidate => candidate.portfolioId).filter(Boolean))).sort() as string[];
      for (const portfolioId of portfolioIds) await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
      const stfKeys = affected
        .filter(candidate => candidate.portfolioType === "SHORT_TERM_FUNDS" || candidate.assetType === "short_term_fund")
        .map(candidate => stfTradeIdentityLockKey({
          tenantId, requestedName: candidate.name, requestedEntityName: candidate.entityName || "",
        })).sort();
      for (const key of Array.from(new Set(stfKeys))) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
      }
      for (const candidate of affected.sort((a, b) => a.id.localeCompare(b.id))) {
        if (isRebasableDirectEquityRow(candidate)) {
          await rebaseDirectEquityCorrection(tx, tenantId, getUserId(req), candidate, null, "Deleted by analyst");
        } else {
          await appendLedgerReversal(tx, candidate, getUserId(req), "Deleted by analyst");
        }
      }
      res.json({ ok: true, reversedTransactionIds: affected.map(candidate => candidate.id) });
      });
    } catch (error) {
      if (error instanceof LedgerCorrectionError) {
        res.status(error.status).json({ message: error.message, fields: error.fields });
        return;
      }
      throw error;
    }
  });

  // Edit is reversal + replacement, never an in-place evidence mutation.
  app.patch("/api/trade-transactions/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    try {
      await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
      const row = await storage.getTradeTransaction(param(req, "id"), tx);
      if (!row) { res.status(404).json({ message: "Transaction not found" }); return; }
      if (!assertRecordBelongsToTenant(row, tenantId, res)) return;
      const correctionLock = `trade-correction:${tenantId}:${row.switchPairId || row.id}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${correctionLock}))`);
      if (row.reversalOfTransactionId) throw new LedgerCorrectionError(409, "A reversal row cannot be edited");
      const { tradeDate, quantity, price, amount, entityId, notes, name, action: rawAction, switchPairId } = req.body || {};
      const patch: Record<string, any> = {};
      const fields: Record<string, string> = {};
      if (row.entryMode === "HISTORY_ONLY") {
        Object.assign(fields, historyOnlyCorrectionErrors(req.body || {}));
      }

      if (tradeDate !== undefined) {
        if (typeof tradeDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) {
          fields.tradeDate = "Trade date must be in YYYY-MM-DD format";
        }
        const [y, m, d] = tradeDate.split("-").map(Number);
        const parsed = new Date(Date.UTC(y, m - 1, d));
        if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== d) {
          fields.tradeDate = "Trade date is not a valid calendar date";
        }
        const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
        if (tradeDate > todayIst) fields.tradeDate = "Trade date cannot be in the future";
        patch.tradeDate = tradeDate;
      }
      if (quantity !== undefined) {
        const q = Number(quantity);
        if (!isFinite(q) || q <= 0) fields.quantity = "Units must be a positive number";
        patch.quantity = q;
      }
      if (price !== undefined) {
        if (price === null || price === "") patch.price = null;
        else {
          const p = Number(price);
          if (!isFinite(p) || p < 0) fields.price = "NAV must be a non-negative number";
          patch.price = p;
        }
      }
      if (entityId !== undefined) {
        if (entityId === null || entityId === "") { patch.entityId = null; patch.entityName = null; }
        else {
          const ents = await storage.getEntities(undefined, tenantId, tx);
          const ent = ents.find(e => e.id === entityId);
          if (!ent) fields.entityId = "Unknown entity";
          else {
          patch.entityId = ent.id; patch.entityName = ent.name;
          }
        }
      }
      if (rawAction !== undefined) {
        const normalized = normalizeFundTransactionAction(rawAction);
        if (!normalized) fields.action = "Unknown transaction type";
        else if (normalized === "DIVIDEND" && row.assetType !== "mutual_fund" && row.assetType !== "short_term_fund") {
          fields.action = "Dividend Received is only supported for funds";
        } else patch.action = normalized;
      }
      if (name !== undefined) {
        if (typeof name !== "string" || !name.trim()) fields.name = "Fund/instrument is required";
        else patch.name = name.trim();
      }
      if (notes !== undefined) patch.notes = typeof notes === "string" ? notes.trim() || null : null;
      if (amount !== undefined) {
        const value = Number(amount);
        if (!Number.isFinite(value) || value <= 0) fields.amount = "Amount must be a positive number";
        else patch.amount = value;
      }
      if (switchPairId !== undefined) {
        if (switchPairId) fields.switchPairId = "Use the link-switch operation to choose and validate the counterpart";
        else patch.switchPairId = null;
      }
      if (Object.keys(fields).length) throw new LedgerCorrectionError(400, "Correction contains invalid fields", fields);
      if (Object.keys(patch).length === 0) { res.status(400).json({ message: "Nothing to update" }); return; }

      const all = await storage.getTradeTransactions(tenantId, tx);
      if (all.some(candidate => candidate.reversalOfTransactionId === row.id) ||
          all.some(candidate => candidate.correctionOfTransactionId === row.id)) {
        throw new LedgerCorrectionError(409, "Transaction has already been reversed");
      }
      if (row.switchPairId && row.switchLinkState === "LINKED" && req.body?.unlinkSwitch !== true) {
        throw new LedgerCorrectionError(409, "Linked switch legs must be edited together or explicitly unlinked");
      }
      const counterpart = row.switchPairId && row.switchLinkState === "LINKED"
        ? all.find(candidate =>
            candidate.id !== row.id &&
            candidate.switchPairId === row.switchPairId &&
            !candidate.reversalOfTransactionId &&
            !all.some(descendant => descendant.reversalOfTransactionId === candidate.id) &&
            !all.some(descendant => descendant.correctionOfTransactionId === candidate.id))
        : null;
      if (row.switchLinkState === "LINKED" && req.body?.unlinkSwitch === true && !counterpart) {
        throw new LedgerCorrectionError(409, "Linked switch counterpart is missing; no changes were made");
      }
      const correctionRows = counterpart ? [row, counterpart] : [row];
      const correctionPortfolioIds = Array.from(new Set(correctionRows.map(candidate => candidate.portfolioId).filter(Boolean))).sort() as string[];
      for (const portfolioId of correctionPortfolioIds) await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
      const correctionStfKeys = correctionRows
        .filter(candidate => candidate.portfolioType === "SHORT_TERM_FUNDS" || candidate.assetType === "short_term_fund")
        .map(candidate => stfTradeIdentityLockKey({
          tenantId, requestedName: candidate.name, requestedEntityName: candidate.entityName || "",
        })).sort();
      for (const key of Array.from(new Set(correctionStfKeys))) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
      }
      const newQty = patch.quantity ?? row.quantity;
      const newPrice = "price" in patch ? patch.price : row.price;
      const correctedAction = patch.action || row.action;
      if (correctedAction !== "DIVIDEND") patch.amount = newPrice != null ? newQty * newPrice : null;
      patch.switchLinkState = switchLinkState(correctedAction, patch.switchPairId ?? row.switchPairId);
      if (correctedAction === "SELL" || correctedAction === "SWITCH_OUT") {
        patch.realizedGain = (newPrice != null && row.avgCostAtSale != null)
          ? (newPrice - row.avgCostAtSale) * newQty : null;
      } else {
        patch.avgCostAtSale = null;
        patch.realizedGain = null;
      }
      if (counterpart) {
        await appendLedgerReversal(tx, counterpart, getUserId(req), "Switch pair explicitly unlinked");
        const counterpartReplacement = {
          ...counterpart, switchPairId: null, switchLinkState: "UNLINKED",
        };
        const counterpartLinks = await applyLedgerHoldingEffect(tx, tenantId, getUserId(req), counterpartReplacement, 1);
        await storage.createTradeTransaction({
          ...counterpartReplacement, id: undefined, createdAt: undefined, contractNoteImportId: null,
          correctionOfTransactionId: counterpart.id, correctedByUserId: getUserId(req),
          reversalOfTransactionId: null, reversalReason: null,
          appliedSnapshotId: counterpartLinks.snapshotId, appliedHoldingId: counterpartLinks.holdingId,
          destinationKey: null, rowFingerprint: null,
        }, tx);
        patch.switchPairId = null;
        patch.switchLinkState = "UNLINKED";
      }
      const replacement = { ...row, ...patch };
       const updated = isRebasableDirectEquityRow(row)
         ? await rebaseDirectEquityCorrection(tx, tenantId, getUserId(req), row, replacement, "Corrected by analyst")
         : await (async () => {
             await appendLedgerReversal(tx, row, getUserId(req), "Corrected by analyst");
             const links = await applyLedgerHoldingEffect(tx, tenantId, getUserId(req), replacement, 1);
             return storage.createTradeTransaction({
               ...replacement, id: undefined, createdAt: undefined, contractNoteImportId: null,
               correctionOfTransactionId: row.id, correctedByUserId: getUserId(req),
               reversalOfTransactionId: null, reversalReason: null,
               appliedSnapshotId: links.snapshotId, appliedHoldingId: links.holdingId,
               destinationKey: null, rowFingerprint: null,
             }, tx);
           })();
      res.json(updated);
      });
    } catch (error) {
      if (error instanceof LedgerCorrectionError) {
        res.status(error.status).json({ message: error.message, fields: error.fields });
        return;
      }
      throw error;
    }
  });

  // Optional second step for pairing two previously-unlinked switch legs.
  // Pairing is itself an audited correction, and destination units are derived
  // from transferred value rather than trusting a second independently-entered
  // quantity.
  app.post("/api/trade-transactions/link-switch", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const outId = typeof req.body?.switchOutTransactionId === "string" ? req.body.switchOutTransactionId : "";
    const inId = typeof req.body?.switchInTransactionId === "string" ? req.body.switchInTransactionId : "";
    if (!outId || !inId || outId === inId) {
      res.status(400).json({ message: "Choose one Switch Out and one Switch In transaction",
        fields: { switchOutTransactionId: "Required", switchInTransactionId: "Required" } });
      return;
    }
    try {
      const linked = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        for (const id of [outId, inId].sort()) {
          const correctionLock = `trade-correction:${tenantId}:${id}`;
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${correctionLock}))`);
        }
        const all = await storage.getTradeTransactions(tenantId, tx);
        const outgoing = all.find(candidate => candidate.id === outId);
        const incoming = all.find(candidate => candidate.id === inId);
        if (!outgoing || !incoming) throw new LedgerCorrectionError(404, "Switch transaction not found");
        const isCurrentHead = (candidate: any) => !candidate.reversalOfTransactionId &&
          !all.some(descendant => descendant.reversalOfTransactionId === candidate.id) &&
          !all.some(descendant => descendant.correctionOfTransactionId === candidate.id);
        if (!isCurrentHead(outgoing) || !isCurrentHead(incoming)) {
          throw new LedgerCorrectionError(409, "A selected switch leg has already been corrected, linked, or reversed");
        }
        if (outgoing.action !== "SWITCH_OUT" || incoming.action !== "SWITCH_IN") {
          throw new LedgerCorrectionError(400, "The selected transactions must be Switch Out and Switch In");
        }
        if (outgoing.switchLinkState === "LINKED" || incoming.switchLinkState === "LINKED") {
          throw new LedgerCorrectionError(409, "One of the selected switch legs is already linked");
        }
        if (outgoing.tradeDate !== incoming.tradeDate) {
          throw new LedgerCorrectionError(400, "Linked switch legs must use the same date", { tradeDate: "Dates do not match" });
        }
        if (outgoing.price == null || outgoing.price <= 0 || incoming.price == null || incoming.price <= 0) {
          throw new LedgerCorrectionError(400, "Both switch legs require a positive NAV", { price: "NAV is required" });
        }
        const pairId = crypto.randomUUID();
        const replacements = [
          { ...outgoing, switchPairId: pairId, switchLinkState: "LINKED" },
          {
            ...incoming, switchPairId: pairId, switchLinkState: "LINKED",
            quantity: destinationUnits(outgoing.quantity, outgoing.price, incoming.price),
            amount: outgoing.quantity * outgoing.price,
          },
        ];
        const portfolioIds = Array.from(new Set(replacements.map(candidate => candidate.portfolioId).filter(Boolean))).sort() as string[];
        for (const portfolioId of portfolioIds) await acquirePortfolioWriteLock(tx, tenantId, portfolioId);
        const stfKeys = replacements
          .filter(candidate => candidate.portfolioType === "SHORT_TERM_FUNDS" || candidate.assetType === "short_term_fund")
          .map(candidate => stfTradeIdentityLockKey({
            tenantId, requestedName: candidate.name, requestedEntityName: candidate.entityName || "",
          })).sort();
        for (const key of Array.from(new Set(stfKeys))) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
        }
        for (const original of [outgoing, incoming].sort((a, b) => a.id.localeCompare(b.id))) {
          await appendLedgerReversal(tx, original, getUserId(req), "Linked to switch counterpart");
        }
        const created = [];
        for (const replacement of replacements) {
          const links = await applyLedgerHoldingEffect(tx, tenantId, getUserId(req), replacement, 1);
          created.push(await storage.createTradeTransaction({
            ...replacement, id: undefined, createdAt: undefined, contractNoteImportId: null,
            correctionOfTransactionId: replacement.id, correctedByUserId: getUserId(req),
            reversalOfTransactionId: null, reversalReason: null,
            appliedSnapshotId: links.snapshotId, appliedHoldingId: links.holdingId,
            destinationKey: null, rowFingerprint: null,
          }, tx));
        }
        return { pairId, transactions: created };
      });
      res.json(linked);
    } catch (error) {
      if (error instanceof LedgerCorrectionError) {
        res.status(error.status).json({ message: error.message, fields: error.fields });
        return;
      }
      throw error;
    }
  });

  // Date-aware realised + unrealised gains statement.
  app.get("/api/trade-transactions/gains-summary", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const currentFy = currentIndianFy(todayIst);
    const startDate = typeof req.query.startDate === "string" ? req.query.startDate : currentFy.start;
    const endDate = typeof req.query.endDate === "string" ? req.query.endDate : todayIst;
    if (!isValidIso(startDate) || !isValidIso(endDate)) {
      res.status(400).json({ message: "startDate and endDate must be valid YYYY-MM-DD dates" });
      return;
    }
    if (startDate > endDate) {
      res.status(400).json({ message: "startDate cannot be after endDate" });
      return;
    }
    if (endDate > todayIst) {
      res.status(400).json({ message: "endDate cannot be in the future" });
      return;
    }
    const openingDate = addDaysIso(startDate, -1);
    const rawEntityIds = typeof req.query.entityIds === "string"
      ? req.query.entityIds.split(",").map((id) => id.trim()).filter(Boolean)
      : null;
    const includeUnassigned = req.query.includeUnassigned === "1";

    const dbData = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
      const [txns, entities, ports, snaps, promoterRows, iiflRows] = await Promise.all([
        storage.getTradeTransactions(tenantId, tx),
        storage.getEntities(undefined, tenantId, tx),
        storage.getPortfolios(undefined, tenantId, tx),
        storage.getSnapshotsByTenantId(tenantId, tx),
        storage.getEquityLineHoldings("PROMOTER", undefined, tenantId, tx),
        storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx),
      ]);
      const eligible = ports.filter((p) =>
        ["DIRECT_EQUITY", "MUTUAL_FUND", "FOREIGN_STOCKS"].includes(p.type));
      const selectedSnapshotIds = new Set<string>();
      for (const portfolio of eligible) {
        const portfolioSnapshots = snaps.filter((snapshot) => snapshot.portfolioId === portfolio.id);
        for (const boundary of [openingDate, endDate]) {
          const snapshot = selectSnapshotOnOrBefore(portfolioSnapshots, boundary);
          if (snapshot) selectedSnapshotIds.add(snapshot.id);
        }
      }
      const holdings = new Map<string, Awaited<ReturnType<typeof storage.getHoldingsBySnapshot>>>();
      await Promise.all(Array.from(selectedSnapshotIds).map(async (snapshotId) => {
        holdings.set(snapshotId, await storage.getHoldingsBySnapshot(snapshotId, tx));
      }));
      return { txns, entities, ports, snaps, promoterRows, iiflRows, holdings };
    });

    const validEntityIds = new Set(dbData.entities.map((entity) => entity.id));
    if (rawEntityIds?.some((id) => !validEntityIds.has(id))) {
      res.status(400).json({ message: "One or more selected entities are not in this workspace" });
      return;
    }
    const selectedEntityIds = rawEntityIds ? new Set(rawEntityIds) : null;
    const entityNameCounts = new Map<string, number>();
    for (const entity of dbData.entities) {
      const name = entity.name.trim().toUpperCase();
      entityNameCounts.set(name, (entityNameCounts.get(name) || 0) + 1);
    }
    const selectedEntityNames = rawEntityIds
      ? new Set(dbData.entities
        .filter((entity) => selectedEntityIds!.has(entity.id))
        .map((entity) => entity.name.trim().toUpperCase())
        .filter((name) => entityNameCounts.get(name) === 1))
      : null;
    const ambiguousSelectedNames = rawEntityIds
      ? dbData.entities
        .filter((entity) =>
          selectedEntityIds!.has(entity.id) &&
          (entityNameCounts.get(entity.name.trim().toUpperCase()) || 0) > 1)
        .map((entity) => entity.name)
      : [];
    const scope: EntityScope = {
      entityIds: selectedEntityIds,
      includeUnassigned,
    };
    const matchesEntity = (entityId: string | null | undefined, entityName: string | null | undefined) => {
      return matchesIdentitySafeEntityScope(
        { entityId, entityName },
        {
          entityIds: selectedEntityIds,
          uniqueEntityNames: selectedEntityNames,
          includeUnassigned,
        },
      );
    };

    const scopedTransactions = dbData.txns.filter((txn) =>
      matchesEntity(txn.entityId, txn.entityName));
    const periodTransactions = scopedTransactions.filter((txn) =>
      txn.tradeDate >= startDate && txn.tradeDate <= endDate);
    const realized = aggregateRealizedGains(scopedTransactions, startDate, endDate);
    const realizedTotals: Record<string, number> = {};
    const realizedByHolding: Array<{
      name: string;
      ticker: string | null;
      isin: string | null;
      currency: string;
      realizedGain: number;
      sellCount: number;
    }> = [];
    for (const [currency, holdings] of Array.from(realized.entries())) {
      for (const holding of Array.from(holdings.values())) {
        realizedTotals[currency] = (realizedTotals[currency] || 0) + holding.realizedGain;
        realizedByHolding.push({ ...holding, currency });
      }
    }
    realizedByHolding.sort((a, b) => b.realizedGain - a.realizedGain);

    const byFinancialYear: Record<string, Record<string, number>> = {};
    const realizedPeriodRows = periodTransactions.filter((txn) =>
      (txn.action === "SELL" || !!txn.reversalOfTransactionId) &&
      txn.realizedGain != null);
    for (const txn of realizedPeriodRows) {
      const fy = currentIndianFy(txn.tradeDate).label;
      const currency = (txn.currency || "INR").toUpperCase();
      byFinancialYear[fy] ||= {};
      byFinancialYear[fy][currency] =
        (byFinancialYear[fy][currency] || 0) + (txn.realizedGain || 0);
    }

    const getHoldings = async (snapshotId: string) => dbData.holdings.get(snapshotId) || [];
    const [openingValuation, closingValuation] = await Promise.all([
      buildBoundaryValuation({
        requestedDate: openingDate,
        portfolios: dbData.ports,
        snapshots: dbData.snaps,
        getHoldings,
        scope,
        positionTransactions: scopedTransactions,
      }),
      buildBoundaryValuation({
        requestedDate: endDate,
        portfolios: dbData.ports,
        snapshots: dbData.snaps,
        getHoldings,
        scope,
        positionTransactions: scopedTransactions,
      }),
    ]);

    const unsupportedRows = [...dbData.promoterRows, ...dbData.iiflRows]
      .filter((row) => matchesEntity(null, row.entityName));
    const addUnsupportedWarning = (valuation: BoundaryValuation) => {
      if (unsupportedRows.length === 0) return;
      const existing = valuation.totals.INR || {
        gain: null,
        cost: null,
        value: null,
        partialGain: 0,
        partialCost: 0,
        partialValue: 0,
        holdingCount: 0,
        pricedCount: 0,
        statementPricedCount: 0,
        historicalPricedCount: 0,
        unpricedCount: 0,
        complete: false,
      };
      existing.gain = null;
      existing.cost = null;
      existing.value = null;
      existing.holdingCount += unsupportedRows.length;
      existing.unpricedCount += unsupportedRows.length;
      existing.complete = false;
      valuation.totals.INR = existing;
      valuation.complete = false;
      valuation.warnings.push(
        `${unsupportedRows.length} Promoter/IIFL holding${unsupportedRows.length === 1 ? "" : "s"} lack dated position history and are excluded from historical unrealised gain.`,
      );
    };
    addUnsupportedWarning(openingValuation);
    addUnsupportedWarning(closingValuation);

    const openingMap = new Map(Object.entries(openingValuation.totals)
      .map(([currency, total]) => [currency, total.gain] as const));
    const closingMap = new Map(Object.entries(closingValuation.totals)
      .map(([currency, total]) => [currency, total.gain] as const));
    const merged = mergeUnrealizedChange(openingMap, closingMap, realized);
    const unrealizedChange = Object.fromEntries(merged.unrealizedChange);
    const periodGain = Object.fromEntries(merged.totalPeriodGain);

    // Backward-compatible alias for older clients; only complete closing
    // valuations receive a numeric gain/cost/value.
    const unrealized = Object.fromEntries(Object.entries(closingValuation.totals).map(
      ([currency, total]) => [currency, {
        gain: total.gain,
        cost: total.cost,
        value: total.value,
        complete: total.complete,
      }],
    ));

    res.json({
      period: {
        startDate,
        endDate,
        openingDate,
        inclusive: true,
      },
      realized: {
        totals: realizedTotals,
        byFinancialYear,
        byHolding: realizedByHolding,
      },
      valuations: {
        opening: openingValuation,
        closing: closingValuation,
      },
      unrealizedChange,
      periodGain,
      unrealized,
      transactionCount: periodTransactions.length,
      totalTransactionCount: scopedTransactions.length,
      sellCount: realizedPeriodRows.reduce((count, row) =>
        count + (row.reversalOfTransactionId ? -1 : 1), 0),
      availableFinancialYears: Array.from(new Set(
        scopedTransactions.map((txn) => currentIndianFy(txn.tradeDate).label),
      )).sort().reverse(),
      warnings: ambiguousSelectedNames.length > 0
        ? [`Legacy rows recorded only by the duplicate entity name${ambiguousSelectedNames.length === 1 ? "" : "s"} ${ambiguousSelectedNames.join(", ")} were excluded from this entity-scoped statement.`]
        : [],
    });
  });

  // Period performance report: money-weighted IRR (XIRR) between two dates,
  // per investment, per asset class, and combined — with explicit
  // unavailability instead of guessed values.
  const periodPerformanceHandler = async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const currentFy = currentIndianFy(todayIst);
      const startDate = typeof req.query.startDate === "string" ? req.query.startDate : currentFy.start;
      const endDate = typeof req.query.endDate === "string" ? req.query.endDate : todayIst;
      if (!isValidIso(startDate) || !isValidIso(endDate)) {
        res.status(400).json({ message: "startDate and endDate must be valid YYYY-MM-DD dates" });
        return;
      }
      if (startDate > endDate) {
        res.status(400).json({ message: "startDate cannot be after endDate" });
        return;
      }
      if (endDate > todayIst) {
        res.status(400).json({ message: "endDate cannot be in the future" });
        return;
      }
      const openingDate = addDaysIso(startDate, -1);
      const rawEntityIds = typeof req.query.entityIds === "string"
        ? req.query.entityIds.split(",").map((id) => id.trim()).filter(Boolean)
        : null;
      const includeUnassigned = req.query.includeUnassigned === "1";

      const dbData = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        const [txns, entities, ports, snaps, promoterRows, iiflRows] = await Promise.all([
          storage.getTradeTransactions(tenantId, tx),
          storage.getEntities(undefined, tenantId, tx),
          storage.getPortfolios(undefined, tenantId, tx),
          storage.getSnapshotsByTenantId(tenantId, tx),
          storage.getEquityLineHoldings("PROMOTER", undefined, tenantId, tx),
          storage.getEquityLineHoldings("IIFL", undefined, tenantId, tx),
        ]);
        const eligible = ports.filter((p) =>
          ["DIRECT_EQUITY", "MUTUAL_FUND", "FOREIGN_STOCKS"].includes(p.type));
        const selectedSnapshotIds = new Set<string>();
        for (const portfolio of eligible) {
          const portfolioSnapshots = snaps.filter((snapshot) => snapshot.portfolioId === portfolio.id);
          for (const boundary of [openingDate, endDate]) {
            const snapshot = selectSnapshotOnOrBefore(portfolioSnapshots, boundary);
            if (snapshot) selectedSnapshotIds.add(snapshot.id);
          }
        }
        const holdings = new Map<string, Awaited<ReturnType<typeof storage.getHoldingsBySnapshot>>>();
        await Promise.all(Array.from(selectedSnapshotIds).map(async (snapshotId) => {
          holdings.set(snapshotId, await storage.getHoldingsBySnapshot(snapshotId, tx));
        }));
        return { txns, entities, ports, snaps, promoterRows, iiflRows, holdings };
      });

      const validEntityIds = new Set(dbData.entities.map((entity) => entity.id));
      if (rawEntityIds?.some((id) => !validEntityIds.has(id))) {
        res.status(400).json({ message: "One or more selected entities are not in this workspace" });
        return;
      }
      const selectedEntityIds = rawEntityIds ? new Set(rawEntityIds) : null;
      const entityNameCounts = new Map<string, number>();
      for (const entity of dbData.entities) {
        const name = entity.name.trim().toUpperCase();
        entityNameCounts.set(name, (entityNameCounts.get(name) || 0) + 1);
      }
      const selectedEntityNames = rawEntityIds
        ? new Set(dbData.entities
          .filter((entity) => selectedEntityIds!.has(entity.id))
          .map((entity) => entity.name.trim().toUpperCase())
          .filter((name) => entityNameCounts.get(name) === 1))
        : null;
      const matchesEntity = (entityId: string | null | undefined, entityName: string | null | undefined) =>
        matchesIdentitySafeEntityScope(
          { entityId, entityName },
          {
            entityIds: selectedEntityIds,
            uniqueEntityNames: selectedEntityNames,
            includeUnassigned,
          },
        );

      const pmsPortfolios = dbData.ports.filter((p) => p.type === "PMS");
      const pmsCashFlows = (await Promise.all(pmsPortfolios.map(async (p) =>
        (await storage.getPmsCashFlows(p.id)).map((flow) => ({
          portfolioId: p.id,
          date: flow.date,
          amount: flow.amount,
          type: flow.type,
        })),
      ))).flat();

      const report = await buildPeriodPerformanceReport({
        startDate,
        endDate,
        portfolios: dbData.ports,
        snapshots: dbData.snaps,
        getHoldings: async (snapshotId) => dbData.holdings.get(snapshotId) || [],
        tradeTransactions: dbData.txns,
        pmsCashFlows,
        matchesEntity,
        entities: dbData.entities.map((entity) => ({ id: entity.id, name: entity.name })),
        requireExactPmsBoundaries: req.path.endsWith("/dashboard/bridge"),
      });

      const unsupportedRows = [...dbData.promoterRows, ...dbData.iiflRows]
        .filter((row) => matchesEntity(null, row.entityName));
      if (unsupportedRows.length > 0) {
        report.excludedAssetClasses.push({
          assetClass: "PROMOTER_IIFL_EQUITY_LINES",
          reason: `${unsupportedRows.length} Promoter/IIFL holding${unsupportedRows.length === 1 ? "" : "s"} lack dated position history and are excluded.`,
        });
      }
      res.json(req.path.endsWith("/dashboard/bridge") ? buildDashboardBridge(report) : report);
    } catch (err: any) {
      console.error("[period-performance] Error:", err);
      res.status(500).json({ message: err.message || "Failed to build period performance report" });
    }
  };
  app.get("/api/period-performance", periodPerformanceHandler);
  app.get("/api/dashboard/bridge", periodPerformanceHandler);

  // Statement-date coverage per asset class — no holdings loads, no price
  // lookups, so this is safe to serve on page load.
  app.get("/api/period-performance/coverage", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const rawEntityIds = typeof req.query.entityIds === "string"
        ? req.query.entityIds.split(",").map((id) => id.trim()).filter(Boolean)
        : null;
      const includeUnassigned = req.query.includeUnassigned === "1";

      const dbData = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        const [entities, ports, snaps] = await Promise.all([
          storage.getEntities(undefined, tenantId, tx),
          storage.getPortfolios(undefined, tenantId, tx),
          storage.getSnapshotsByTenantId(tenantId, tx),
        ]);
        return { entities, ports, snaps };
      });

      const validEntityIds = new Set(dbData.entities.map((entity) => entity.id));
      if (rawEntityIds?.some((id) => !validEntityIds.has(id))) {
        res.status(400).json({ message: "One or more selected entities are not in this workspace" });
        return;
      }
      const selectedEntityIds = rawEntityIds ? new Set(rawEntityIds) : null;
      const entityNameCounts = new Map<string, number>();
      for (const entity of dbData.entities) {
        const name = entity.name.trim().toUpperCase();
        entityNameCounts.set(name, (entityNameCounts.get(name) || 0) + 1);
      }
      const selectedEntityNames = rawEntityIds
        ? new Set(dbData.entities
          .filter((entity) => selectedEntityIds!.has(entity.id))
          .map((entity) => entity.name.trim().toUpperCase())
          .filter((name) => entityNameCounts.get(name) === 1))
        : null;
      const matchesEntity = (entityId: string | null | undefined, entityName: string | null | undefined) =>
        matchesIdentitySafeEntityScope(
          { entityId, entityName },
          {
            entityIds: selectedEntityIds,
            uniqueEntityNames: selectedEntityNames,
            includeUnassigned,
          },
        );

      res.json({ classes: computePeriodCoverage(dbData.ports, dbData.snaps, matchesEntity) });
    } catch (err: any) {
      console.error("[period-performance] Coverage error:", err);
      res.status(500).json({ message: err.message || "Failed to compute data coverage" });
    }
  });

  // ─── Contract Note Import (direct stocks) ───────────
  // Parse a broker contract note into a source-preserving trade preview.
  // Nothing is written until the user reviews and confirms selected rows.
  app.post("/api/contract-notes/parse", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const file = req.file;
      if (!file) return res.status(400).json({ message: "No file uploaded" });
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      if (req.body?.entryMode && req.body.entryMode !== "HISTORY_ONLY") {
        return res.status(409).json({
          message: "Contract notes are reconciliation evidence only. They cannot change the manually maintained current holdings.",
          code: "HISTORY_ONLY_REQUIRED",
        });
      }
      const entryMode = "HISTORY_ONLY" as const;

      const requestedBucket = req.body?.bucket === "PROMOTER" || req.body?.bucket === "IIFL"
        ? req.body.bucket
        : null;
      const requestedPortfolioId = typeof req.body?.portfolioId === "string"
        ? req.body.portfolioId.trim()
        : null;
      if ((!requestedBucket && !requestedPortfolioId) || (requestedBucket && requestedPortfolioId)) {
        return res.status(400).json({ message: "Choose exactly one destination book before parsing." });
      }
      if (requestedPortfolioId) {
        const portfolio = await storage.getPortfolio(requestedPortfolioId);
        if (!portfolio || portfolio.tenantId !== tenantId) {
          return res.status(404).json({ message: "Destination portfolio not found" });
        }
        if (portfolio.type !== "DIRECT_EQUITY") {
          return res.status(400).json({ message: "Contract notes can only be applied to direct equity portfolios" });
        }
      }
      const destinationLabel = requestedPortfolioId
        ? `PF:${requestedPortfolioId}`
        : requestedBucket!;

      const { parseContractNoteFile } = await import("./contract-note-parser");
      const result = await parseContractNoteFile(file.buffer, file.originalname, file.mimetype);

      // Duplicate status is target/book-aware: the same source file may
      // legitimately belong to a different direct-equity book.
      let alreadyImported = false;
      const destinationKey = crypto.createHash("sha256")
        .update(`dest:${tenantId}:${destinationLabel}`, "utf8").digest("hex");
      if (result.fileHash || (result.noteNumber && result.tradeDate)) {
        const { contractNoteImports } = await import("@shared/schema");
        const { and: andOp, eq: eqOp, or: orOp } = await import("drizzle-orm");
        const [existing] = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
          tx.select().from(contractNoteImports).where(andOp(
            eqOp(contractNoteImports.tenantId, tenantId),
            eqOp(contractNoteImports.destinationKey, destinationKey),
            orOp(
              ...(result.fileHash ? [eqOp(contractNoteImports.sourceFileHash, result.fileHash)] : []),
              ...(result.noteNumber && result.tradeDate ? [andOp(
                eqOp(contractNoteImports.noteNumber, result.noteNumber),
                eqOp(contractNoteImports.tradeDate, result.tradeDate),
              )] : []),
            ),
          )));
        alreadyImported = !!existing;
      }

      const parseSessionId = cacheContractNoteParseSession({
        tenantId,
        userId: getUserId(req),
        destinationLabel,
        entryMode,
        result,
      });
      res.json({ ...result, alreadyImported, parseSessionId, entryMode });
    } catch (err: any) {
      if (err?.code === "PASSWORD_REQUIRED") {
        return res.status(400).json({ message: err.message, code: "PASSWORD_REQUIRED" });
      }
      console.error("[contract-note-parse] Error:", err);
      res.status(422).json({ message: err.message || "Failed to parse contract note" });
    }
  });

  app.post("/api/contract-notes/reconcile-preview", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const parsed = sifZ.object({
        parseSessionId: sifZ.string().uuid(),
        tradeDate: sifZ.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        bucket: sifZ.enum(["PROMOTER", "IIFL"]).optional(),
        portfolioId: sifZ.string().trim().min(1).max(100).optional(),
        entityName: sifZ.string().trim().max(200).nullish(),
        selectedRowIds: sifZ.array(sifZ.string().regex(/^[a-f0-9]{64}$/i)).max(1000).optional(),
      }).safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid reconciliation preview request" });
      }
      const { parseSessionId, tradeDate, bucket, portfolioId, entityName, selectedRowIds } = parsed.data;
      if ((!bucket && !portfolioId) || (bucket && portfolioId)) {
        return res.status(400).json({ message: "Choose exactly one destination book." });
      }
      const userId = getUserId(req);
      const session = getContractNoteParseSession(parseSessionId);
      if (!session || session.tenantId !== tenantId || session.userId !== userId) {
        return res.status(410).json({
          message: "This review session expired. Parse the source file again.",
          code: "PARSE_SESSION_EXPIRED",
        });
      }
      if (session.entryMode !== "HISTORY_ONLY") {
        return res.status(409).json({
          message: "This older review session is not protected. Parse the source file again.",
          code: "HISTORY_ONLY_REQUIRED",
        });
      }
      const destinationLabel = portfolioId ? `PF:${portfolioId}` : bucket!;
      if (session.destinationLabel !== destinationLabel) {
        return res.status(400).json({ message: "The reviewed rows belong to a different destination book." });
      }
      const sourceDate = /^\d{4}-\d{2}-\d{2}$/.test(session.result.tradeDate || "")
        ? session.result.tradeDate!
        : tradeDate;
      if (!sourceDate) {
        return res.json({ items: [], summary: { UNAVAILABLE: session.result.trades.length } });
      }
      const selectedSet = selectedRowIds ? new Set(selectedRowIds) : null;
      const trades = session.result.trades.filter((trade) => !selectedSet || selectedSet.has(trade.rowId!));
      if (selectedSet && trades.length !== selectedSet.size) {
        return res.status(400).json({ message: "One or more selected rows are not in this review session." });
      }
      const tenantEntities = await storage.getEntities(undefined, tenantId);
      const selectedEntity = entityName
        ? tenantEntities.find((entity: any) => entity.name === entityName)
        : undefined;
      if (entityName && !selectedEntity) {
        return res.status(400).json({ message: "Select one exact family member from this workspace." });
      }
      let portfolioName = bucket === "PROMOTER" ? "Promoter Stocks" : "IIFL Stocks";
      let reconciliationCurrency = "INR";
      if (portfolioId) {
        const portfolio = await storage.getPortfolioForTenant(portfolioId, tenantId);
        if (!portfolio || portfolio.type !== "DIRECT_EQUITY") {
          return res.status(404).json({ message: "Direct Equity portfolio not found." });
        }
        portfolioName = portfolio.name;
        reconciliationCurrency = portfolio.currency || "INR";
      }
      const { previewHistoryOnlyContractNoteReconciliation } = await import("./contractNotes");
      const classifications = await withTenantDbContext(userId, tenantId, (tx) =>
        previewHistoryOnlyContractNoteReconciliation(tx, {
          tenantId,
          trades,
          tradeDate: sourceDate,
          portfolioId: portfolioId || null,
          portfolioName,
          entityId: selectedEntity?.id || null,
          currency: reconciliationCurrency,
        }));
      const items = trades.map((trade) => classifications[trade.rowId!]).filter(Boolean);
      const summary = items.reduce<Record<string, number>>((counts, item) => {
        counts[item.status] = (counts[item.status] || 0) + 1;
        return counts;
      }, {});
      res.json({ items, summary });
    } catch (err: any) {
      console.error("[contract-note-reconcile-preview] Error:", err);
      res.status(500).json({ message: err.message || "Could not reconcile the reviewed trades" });
    }
  });

  // Apply reviewed contract-note trades: one tenant transaction that inserts
  // ledger rows AND mutates the direct stock holdings (weighted avg cost on
  // buys, realized gain on sells). The note fingerprint blocks double imports.
  app.post("/api/contract-notes/import", async (req: Request, res: Response) => {
    const importStartedAt = Date.now();
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;

      const bodySchema = sifZ.object({
        parseSessionId: sifZ.string().uuid(),
        noteNumber: sifZ.string().trim().min(1).max(100).optional(),
        tradeDate: sifZ.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        bucket: sifZ.enum(["PROMOTER", "IIFL"]).optional(),
        portfolioId: sifZ.string().trim().min(1).max(100).optional(),
        entityName: sifZ.string().trim().max(200).nullish(),
        selectedRowIds: sifZ.array(sifZ.string().regex(/^[a-f0-9]{64}$/i)).min(1).max(1000),
        reviewedRowIds: sifZ.array(sifZ.string().regex(/^[a-f0-9]{64}$/i)).max(1000).default([]),
        holdingLinks: sifZ.array(sifZ.object({
          rowId: sifZ.string().regex(/^[a-f0-9]{64}$/i),
          holdingId: sifZ.string().uuid(),
        })).max(1000).default([]),
      });
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Invalid import payload", errors: parsed.error.flatten() });
      }
      const {
        parseSessionId, noteNumber, tradeDate, bucket, portfolioId, entityName,
        selectedRowIds, reviewedRowIds, holdingLinks,
      } = parsed.data;
      console.info(
        `[contract-note-import] started destination=${portfolioId ? "portfolio" : "bucket"} rows=${selectedRowIds.length}`,
      );
      if (!bucket && !portfolioId) return res.status(400).json({ message: "Either bucket or portfolioId is required" });
      if (bucket && portfolioId) return res.status(400).json({ message: "Provide either bucket or portfolioId, not both" });
      if (new Set(selectedRowIds).size !== selectedRowIds.length) {
        return res.status(400).json({ message: "The same parsed row was selected more than once." });
      }
      if (new Set(holdingLinks.map((link) => link.rowId)).size !== holdingLinks.length) {
        return res.status(400).json({ message: "The same trade row has more than one holding link." });
      }

      const userId = getUserId(req);
      const session = getContractNoteParseSession(parseSessionId);
      if (!session || session.tenantId !== tenantId || session.userId !== userId) {
        return res.status(410).json({
          message: "This review session expired or is no longer available. Parse the source file again.",
          code: "PARSE_SESSION_EXPIRED",
        });
      }
      if (session.entryMode !== "HISTORY_ONLY") {
        return res.status(409).json({
          message: "This older review session allowed balance changes. Parse the document again in the protected history-only workflow.",
          code: "HISTORY_ONLY_REQUIRED",
        });
      }
      const destinationLabel = portfolioId ? `PF:${portfolioId}` : bucket!;
      if (session.destinationLabel !== destinationLabel) {
        return res.status(400).json({ message: "The reviewed rows belong to a different destination book." });
      }
      const tradesById = new Map(session.result.trades.map((trade) => [trade.rowId, trade]));
      const trades = selectedRowIds.map((rowId) => tradesById.get(rowId));
      if (trades.some((trade) => !trade)) {
        return res.status(400).json({ message: "One or more selected rows are not part of this server review session." });
      }
      const authoritativeTrades = trades.filter((trade): trade is NonNullable<typeof trade> => !!trade);
      const selectedRowIdSet = new Set(selectedRowIds);
      const linkedTradesById = new Map(authoritativeTrades.map((trade) => [trade.rowId, trade]));
      for (const link of holdingLinks) {
        const linkedTrade = linkedTradesById.get(link.rowId);
        if (!selectedRowIdSet.has(link.rowId) || !linkedTrade || linkedTrade.action !== "SELL") {
          return res.status(400).json({
            message: "Holding links may only reference selected sale rows from this review session.",
          });
        }
      }
      const { findIneligibleContractNoteTrades } = await import("./contract-note-import-policy");
      const ineligibleTrades = findIneligibleContractNoteTrades(authoritativeTrades);
      if (ineligibleTrades.length > 0) {
        return res.status(422).json({
          message: `${ineligibleTrades.length} selected row(s) are not cash-equity trades and cannot be imported into Direct Equity.`,
          code: "INELIGIBLE_ASSET_CLASS",
          rows: ineligibleTrades.map(({ trade, reason }) => ({
            rowId: trade.rowId,
            name: trade.name,
            reason,
          })),
        });
      }
      const reviewedSet = new Set(reviewedRowIds);
      const documentNeedsReview =
        !["CONTRACT_NOTE", "STATEMENT_OF_TRADES"].includes(session.result.documentType || "") ||
        session.result.documentConfidence == null ||
        session.result.documentConfidence < 0.8;
      const unreviewed = authoritativeTrades.filter((trade) =>
        (documentNeedsReview || trade.needsReview) && !reviewedSet.has(trade.rowId!));
      if (unreviewed.length > 0) {
        return res.status(422).json({
          message: `${unreviewed.length} uncertain trade row(s) require explicit review before import.`,
          code: "REVIEW_REQUIRED",
        });
      }

      const parsedHeaderNote = String(session.result.noteNumber || "").trim();
      const sourceNoteNumber = parsedHeaderNote && parsedHeaderNote.length <= 100
        ? parsedHeaderNote
        : null;
      const sourceTradeDate = /^\d{4}-\d{2}-\d{2}$/.test(session.result.tradeDate || "")
        ? session.result.tradeDate!
        : null;
      const effectiveNoteNumber = sourceNoteNumber || noteNumber;
      const effectiveTradeDate = sourceTradeDate || tradeDate;
      if (!effectiveNoteNumber || !effectiveTradeDate) {
        return res.status(400).json({
          message: "The source did not contain a complete note number/date. Enter the missing value before importing.",
        });
      }

      const [ty, tm, td] = effectiveTradeDate.split("-").map(Number);
      const tdParsed = new Date(Date.UTC(ty, tm - 1, td));
      if (tdParsed.getUTCFullYear() !== ty || tdParsed.getUTCMonth() !== tm - 1 || tdParsed.getUTCDate() !== td) {
        return res.status(400).json({ message: "Trade date is not a valid calendar date" });
      }
      const todayIsoIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      if (effectiveTradeDate > todayIsoIst) return res.status(400).json({ message: "Trade date cannot be in the future" });

      let authoritativeEntityName: string | null = null;
      if (entityName) {
        const tenantEntities = await storage.getEntities(undefined, tenantId);
        const uniqueEntityName = findUniqueContractNoteEntityName(entityName, tenantEntities);
        if (!uniqueEntityName || uniqueEntityName !== entityName) {
          return res.status(400).json({
            message: "The selected family member is not one unique exact entity in this workspace.",
            code: "ENTITY_REVIEW_REQUIRED",
          });
        }
        authoritativeEntityName = uniqueEntityName;
      }
      const { applyContractNoteImport, applyContractNoteImportToPortfolio } = await import("./contractNotes");
      const sourceMeta = {
        sourceFileHash: session.result.fileHash,
        parserVersion: session.result.parserVersion,
        sourceFormat: session.result.sourceFormat,
        documentType: session.result.documentType,
        documentConfidence: session.result.documentConfidence,
        identityDate: sourceTradeDate || `source:${session.result.fileHash}`,
        sourceMetadata: {
          ...session.result.sourceMetadata,
          parsedHeader: {
            broker: session.result.broker,
            noteNumber: session.result.noteNumber,
            tradeDate: session.result.tradeDate,
            clientName: session.result.clientName,
          },
        },
      };
      const broker = session.result.broker;
      let outcome;
      if (portfolioId) {
        const portfolio = await storage.getPortfolio(portfolioId);
        if (!portfolio || portfolio.tenantId !== tenantId) return res.status(404).json({ message: "Portfolio not found" });
        if (portfolio.type !== "DIRECT_EQUITY") return res.status(400).json({ message: "Contract notes can only be applied to direct equity portfolios" });
        outcome = await withTenantDbContext(userId, tenantId, (tx) =>
          applyContractNoteImportToPortfolio(tx, {
            tenantId, userId, broker, noteNumber: effectiveNoteNumber, tradeDate: effectiveTradeDate,
            portfolio, entityName: authoritativeEntityName, trades: authoritativeTrades, sourceMeta,
            entryMode: "HISTORY_ONLY",
            legacyHoldingLinks: Object.fromEntries(
              holdingLinks.map((link) => [link.rowId, link.holdingId]),
            ),
          }));
      } else {
        outcome = await withTenantDbContext(userId, tenantId, (tx) =>
          applyContractNoteImport(tx, {
            tenantId, userId, broker, noteNumber: effectiveNoteNumber, tradeDate: effectiveTradeDate,
            bucket: bucket!, entityName: authoritativeEntityName, trades: authoritativeTrades, sourceMeta,
            entryMode: "HISTORY_ONLY",
          }));
      }

      console.info(
        `[contract-note-import] completed imported=${outcome.results.length} duplicates=${outcome.duplicatesSkipped || 0} durationMs=${Date.now() - importStartedAt}`,
      );
      res.json({
        ok: true,
        imported: outcome.results.length,
        duplicatesSkipped: outcome.duplicatesSkipped || 0,
        entryMode: "HISTORY_ONLY",
        reconciliationSummary: outcome.results.reduce((counts: Record<string, number>, row: any) => {
          const status = row.reconciliationStatus || "UNAVAILABLE";
          counts[status] = (counts[status] || 0) + 1;
          return counts;
        }, {}),
        results: outcome.results,
      });
    } catch (err: any) {
      if (err?.statusCode) {
        return res.status(err.statusCode).json({
          message: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.linkRequest ? { linkRequest: err.linkRequest } : {}),
        });
      }
      if (String(err?.code) === "55P03" || /lock timeout/i.test(String(err?.message))) {
        return res.status(409).json({
          message: "Another update is still finishing. Please wait a few seconds and try again.",
        });
      }
      console.error(`[contract-note-import] failed durationMs=${Date.now() - importStartedAt}:`, err);
      res.status(500).json({ message: err.message || "Failed to import contract note" });
    }
  });

  // Recent contract-note imports for a bucket (newest first) — powers the
  // per-bucket "recent imports" list with an Undo action.
  app.get("/api/contract-notes/recent", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const bucket = typeof req.query.bucket === "string" ? req.query.bucket : undefined;
      const portfolioId = typeof req.query.portfolioId === "string" ? req.query.portfolioId : undefined;
      const { contractNoteImports } = await import("@shared/schema");
      const { and: andOp, eq: eqOp, desc: descOp } = await import("drizzle-orm");
      const conds = [eqOp(contractNoteImports.tenantId, tenantId)];
      if (portfolioId) conds.push(eqOp(contractNoteImports.portfolioId, portfolioId));
      else if (bucket) conds.push(eqOp(contractNoteImports.bucket, bucket));
      const rows = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        tx.select().from(contractNoteImports)
          .where(andOp(...conds))
          .orderBy(descOp(contractNoteImports.createdAt))
          .limit(50));
      const reversedIds = new Set(rows
        .map((row) => row.reversalOfImportId)
        .filter((id): id is string => !!id));
      res.json(rows
        .filter((row) => !row.reversalOfImportId)
        .slice(0, 20)
        .map((row) => ({ ...row, reversed: reversedIds.has(row.id) })));
    } catch (err: any) {
      console.error("[contract-note-recent] Error:", err);
      res.status(500).json({ message: err.message || "Failed to list contract-note imports" });
    }
  });

  // Reverse a contract-note import with compensating, append-only ledger rows.
  // Original imports, transactions and snapshots remain auditable.
  app.post("/api/contract-notes/:id/undo", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const noteId = param(req, "id");
      const userId = getUserId(req);

      const { undoContractNoteImport } = await import("./contractNotes");
      const outcome = await withTenantDbContext(userId, tenantId, (tx) =>
        undoContractNoteImport(tx, { tenantId, noteId }));

      res.json({ ok: true, reversed: outcome.reversed, entryMode: outcome.entryMode });
    } catch (err: any) {
      if (err?.statusCode) return res.status(err.statusCode).json({ message: err.message });
      console.error("[contract-note-undo] Error:", err);
      res.status(500).json({ message: err.message || "Failed to undo contract note import" });
    }
  });

  // ─── Companies ──────────────────────────────────────
  app.get("/api/companies", async (req: Request, res: Response) => {
    const q = req.query.q as string;
    if (q) {
      const results = await storage.searchCompanies(q);
      res.json(results.filter((c: any) => !isNonResearchable(c.name)));
    } else {
      const data = await storage.getCompanies();
      res.json(data.filter((c: any) => !isNonResearchable(c.name)));
    }
  });

  app.get("/api/companies/by-portfolio", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const [allPortfolios, allSnapshots, allCompanies] = await Promise.all([
        storage.getPortfolios(undefined, tenantId),
        storage.getSnapshotsByTenantId(tenantId),
        storage.getCompanies(),
      ]);

      const companyByName: Record<string, any> = {};
      const companyByTicker: Record<string, any> = {};
      allCompanies.forEach((c: any) => {
        companyByName[c.name.toLowerCase()] = c;
        if (c.ticker) companyByTicker[c.ticker.toLowerCase()] = c;
      });

      const resolveCompany = (holdingName: string, holdingTicker?: string | null) => {
        const byName = companyByName[holdingName.toLowerCase()];
        if (byName) return byName;
        if (holdingTicker) {
          const byTicker = companyByTicker[holdingTicker.toLowerCase()];
          if (byTicker) return byTicker;
        }
        const normalized = holdingName.toLowerCase().replace(/\s+(ltd\.?|limited|pvt\.?|private)$/gi, "").trim();
        for (const c of allCompanies) {
          const cn = c.name.toLowerCase().replace(/\s+(ltd\.?|limited|pvt\.?|private)$/gi, "").trim();
          if (cn === normalized) return c;
        }
        return null;
      };

      const latestSnapshotByPortfolio: Record<string, any> = {};
      for (const s of allSnapshots) {
        if (!s.portfolioId) continue;
        const existing = latestSnapshotByPortfolio[s.portfolioId];
        if (!existing || new Date(s.createdAt).getTime() > new Date(existing.createdAt).getTime()) {
          latestSnapshotByPortfolio[s.portfolioId] = s;
        }
      }

      const snapshotIds = Object.values(latestSnapshotByPortfolio).map((s: any) => s.id);
      const allHoldings = await Promise.all(snapshotIds.map(id => storage.getHoldingsBySnapshot(id)));
      const holdingsBySnapshot: Record<string, any[]> = {};
      snapshotIds.forEach((id, i) => { holdingsBySnapshot[id] = allHoldings[i]; });

      const allEntities = await storage.getEntities(undefined, tenantId);
      const entityMap: Record<string, string> = {};
      allEntities.forEach((e: any) => { entityMap[e.id] = e.name; });

      const groups: any[] = [];
      const allPortfolioCompanyIds = new Set<string>();
      for (const portfolio of allPortfolios) {
        const latestSnapshot = latestSnapshotByPortfolio[portfolio.id];
        if (!latestSnapshot) continue;
        const holdings = holdingsBySnapshot[latestSnapshot.id] || [];
        const seen = new Set<string>();
        const companyIds: string[] = [];
        for (const h of holdings) {
          if (portfolio.type !== "MUTUAL_FUND" && isNonResearchable(h.companyName)) continue;
          const company = resolveCompany(h.companyName, h.ticker);
          if (company && !seen.has(company.id)) {
            seen.add(company.id);
            companyIds.push(company.id);
            allPortfolioCompanyIds.add(company.id);
          }
        }

        const companyDetails = portfolio.type === "MUTUAL_FUND"
          ? companyIds.map(id => {
              const c = allCompanies.find((co: any) => co.id === id);
              return c ? { id: c.id, name: c.name } : { id, name: "Unknown Fund" };
            })
          : undefined;

        groups.push({
          portfolioId: portfolio.id,
          portfolioName: portfolio.name,
          portfolioType: portfolio.type,
          market: portfolio.market,
          currency: portfolio.currency,
          entityName: portfolio.entityId ? entityMap[portfolio.entityId] || null : null,
          companyIds,
          ...(companyDetails ? { companyDetails } : {}),
        });
      }

      const allMfData = await storage.getAllMutualFundData();
      const mfCompanyIds = allMfData.map((m: any) => m.companyId);
      const researchedMfIds = mfCompanyIds.filter((id: string) => !allPortfolioCompanyIds.has(id));
      if (researchedMfIds.length > 0) {
        const companyDetails = researchedMfIds.map((id: string) => {
          const c = allCompanies.find((co: any) => co.id === id);
          return c ? { id: c.id, name: c.name } : { id, name: "Unknown Fund" };
        }).filter((c: any) => c.name !== "Unknown Fund");
        if (companyDetails.length > 0) {
          groups.push({
            portfolioId: "__researched_mf__",
            portfolioName: "Researched Funds",
            portfolioType: "MUTUAL_FUND",
            market: "India",
            currency: "INR",
            entityName: null,
            companyIds: companyDetails.map((c: any) => c.id),
            companyDetails,
          });
        }
      }

      const researchedEqIds = await storage.getResearchedEquityIds(undefined, tenantId);
      const filteredResearchedEqIds = researchedEqIds.filter((id: string) => !allPortfolioCompanyIds.has(id));
      groups.push({
        portfolioId: "__researched_equity__",
        portfolioName: "Researched Direct Equity",
        portfolioType: "DIRECT_EQUITY",
        market: "India",
        currency: "INR",
        entityName: null,
        companyIds: filteredResearchedEqIds,
      });

      res.json(groups);
    } catch (err: any) {
      console.error("[by-portfolio] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  async function runBulkMetricsFetch(visibleUserIds: string[]): Promise<any[]> {
    let allCompanies = await storage.getCompanies();
    allCompanies = allCompanies.filter((c: any) => !isNonResearchable(c.name));

    const foreignCompanyIds = new Set<string>();
    try {
      const allPortfolios = await storage.getPortfolios(visibleUserIds);
      const foreignPortfolioIds = allPortfolios
        .filter((p: any) => p.type === "FOREIGN_STOCKS")
        .map((p: any) => p.id);
      if (foreignPortfolioIds.length > 0) {
        for (const pid of foreignPortfolioIds) {
          const snaps = await storage.getSnapshotsByPortfolio(pid);
          for (const snap of snaps) {
            const holdings = await storage.getHoldingsBySnapshot(snap.id);
            for (const h of holdings) { foreignCompanyIds.add(h.companyId); }
          }
        }
      }
    } catch (err: any) {
      console.warn("[bulk-metrics] Could not determine foreign portfolios:", err.message);
    }

    const noTicker = allCompanies.filter((c: any) => !c.ticker);
    if (noTicker.length > 0) {
      const tickerMap = getCompanyTickerMap();
      const BATCH = 5;
      for (let i = 0; i < noTicker.length; i += BATCH) {
        const batch = noTicker.slice(i, i + BATCH);
        await Promise.all(batch.map(async (c: any) => {
          const fromMap = tickerMap[c.name];
          const isForeign = foreignCompanyIds.has(c.id);
          const companyMarket = c.market || (isForeign ? "US" : "India");
          if (isForeign && !c.market) {
            await storage.updateCompany(c.id, { market: "US", exchange: "US" });
            c.market = "US"; c.exchange = "US";
          }
          const resolved = fromMap || await resolveYahooTicker(c.name, c.name, companyMarket);
          if (resolved) {
            const isIN = isIndianTicker(resolved);
            await storage.updateCompany(c.id, {
              ticker: resolved,
              exchange: isIN ? (resolved.endsWith(".BO") ? "BSE" : "NSE") : "US",
              market: isIN ? "India" : "US"
            });
            c.ticker = resolved;
            c.market = isIN ? "India" : "US";
            console.log(`[bulk-metrics] Resolved ${c.name} -> ${resolved} (${isIN ? "India" : "US"})`);
          }
        }));
      }
    }

    const needSector = allCompanies.filter((c: any) => c.ticker && !c.sector);
    if (needSector.length > 0) {
      const companyNames: Record<string, string> = {};
      const sectorMarketMap: Record<string, string> = {};
      needSector.forEach((c: any) => {
        companyNames[c.ticker!] = c.name;
        if (c.market) sectorMarketMap[c.ticker!] = c.market;
      });
      const profiles = await getMultipleStockProfiles(needSector.map((c: any) => c.ticker!), companyNames, null, sectorMarketMap);
      for (const c of needSector) {
        const profile = profiles[c.ticker!];
        if (profile?.sector) {
          await storage.updateCompany(c.id, { sector: profile.sector });
          (c as any).sector = profile.sector;
        }
      }
    }

    const withTickers = allCompanies.filter((c: any) => c.ticker);
    const tickers = withTickers.map((c: any) => c.ticker!);
    const screenerMap = getScreenerTickerMap();
    const companyNameMap: Record<string, string> = {};
    const marketMap: Record<string, string> = {};
    withTickers.forEach((c: any) => {
      if (c.ticker) { companyNameMap[c.ticker] = c.name; if (c.market) marketMap[c.ticker] = c.market; }
    });
    const metricsMap = tickers.length > 0
      ? await getMultipleStockMetrics(tickers, screenerMap, companyNameMap, null, marketMap)
      : {};
    return allCompanies.map((c: any) => ({
      ...c,
      metrics: c.ticker ? (metricsMap[c.ticker] || null) : null,
      sectorPE: getSectorPE(c.sector),
    }));
  }

  const BULK_METRICS_DB_CACHE_KEY = "bulk_metrics_result";
  const BULK_METRICS_DB_CACHE_TTL = 2 * 60 * 60 * 1000; // 2 hours

  app.get("/api/companies/bulk-metrics", async (req: Request, res: Response) => {
    try {
      const force = req.query.force === "1";
      const now = Date.now();
      const cacheValid = bulkMetricsResultCache && (now - bulkMetricsResultCache.timestamp < BULK_METRICS_RESULT_TTL);

      if (!force && cacheValid) {
        return res.json(bulkMetricsResultCache!.data);
      }

      // FORCE refresh requested by user (Refresh button): NEVER block. Return whatever
      // we have (in-memory cache → DB cache → empty array) and kick off the refresh in
      // the background. Yahoo's quoteSummary frequently times out at 15s × 26 tickers,
      // so a synchronous fetch hangs the UI for over a minute.
      if (force) {
        let staleData: any[] = [];
        if (bulkMetricsResultCache) {
          staleData = bulkMetricsResultCache.data;
        } else {
          const dbCache = await storage.getSystemCache(BULK_METRICS_DB_CACHE_KEY).catch(() => undefined);
          if (dbCache) {
            try {
              const parsed = JSON.parse(dbCache.value);
              const age = now - new Date(dbCache.updatedAt).getTime();
              bulkMetricsResultCache = { data: parsed, timestamp: Date.now() - age };
              staleData = parsed;
            } catch {}
          }
        }
        if (!bulkMetricsRefreshing) {
          bulkMetricsRefreshing = true;
          getVisibleUserIds(req).then(ids => runBulkMetricsFetch(ids)).then(async data => {
            bulkMetricsResultCache = { data, timestamp: Date.now() };
            bulkMetricsRefreshing = false;
            await storage.setSystemCache(BULK_METRICS_DB_CACHE_KEY, JSON.stringify(data)).catch(() => {});
            console.log("[bulk-metrics] Forced background refresh complete.");
          }).catch(err => {
            bulkMetricsRefreshing = false;
            console.error("[bulk-metrics] Forced background refresh failed:", err.message);
          });
        }
        return res.json(staleData);
      }

      // Stale in-memory cache: serve stale and refresh in background
      if (!force && bulkMetricsResultCache && !cacheValid && !bulkMetricsRefreshing) {
        const staleData = bulkMetricsResultCache.data;
        bulkMetricsRefreshing = true;
        getVisibleUserIds(req).then(ids => runBulkMetricsFetch(ids)).then(async data => {
          bulkMetricsResultCache = { data, timestamp: Date.now() };
          bulkMetricsRefreshing = false;
          await storage.setSystemCache(BULK_METRICS_DB_CACHE_KEY, JSON.stringify(data)).catch(() => {});
          console.log("[bulk-metrics] Background refresh complete, DB cache updated.");
        }).catch(err => {
          bulkMetricsRefreshing = false;
          console.error("[bulk-metrics] Background refresh failed:", err.message);
        });
        return res.json(staleData);
      }

      // Cold start: check DB cache first
      if (!force && !bulkMetricsResultCache) {
        const dbCache = await storage.getSystemCache(BULK_METRICS_DB_CACHE_KEY).catch(() => undefined);
        if (dbCache) {
          const age = now - new Date(dbCache.updatedAt).getTime();
          const parsed = JSON.parse(dbCache.value);
          bulkMetricsResultCache = { data: parsed, timestamp: Date.now() - age };
          console.log(`[bulk-metrics] Served from DB cache (age: ${Math.round(age / 60000)}m), refreshing in background...`);
          // Always kick off a background refresh to keep metrics fresh
          if (!bulkMetricsRefreshing) {
            bulkMetricsRefreshing = true;
            getVisibleUserIds(req).then(ids => runBulkMetricsFetch(ids)).then(async data => {
              bulkMetricsResultCache = { data, timestamp: Date.now() };
              bulkMetricsRefreshing = false;
              await storage.setSystemCache(BULK_METRICS_DB_CACHE_KEY, JSON.stringify(data)).catch(() => {});
              console.log("[bulk-metrics] Background refresh after DB warm-up complete.");
            }).catch(err => {
              bulkMetricsRefreshing = false;
              console.error("[bulk-metrics] Background refresh failed:", err.message);
            });
          }
          return res.json(parsed);
        }
      }

      // True cold start: no cache at all. Return empty array immediately and fetch
      // in the background — synchronous fetch hangs the UI for 60+ seconds when
      // Yahoo's quoteSummary times out on a dozen+ tickers (which is routine).
      if (!bulkMetricsRefreshing) {
        bulkMetricsRefreshing = true;
        getVisibleUserIds(req).then(ids => runBulkMetricsFetch(ids)).then(async data => {
          bulkMetricsResultCache = { data, timestamp: Date.now() };
          bulkMetricsRefreshing = false;
          await storage.setSystemCache(BULK_METRICS_DB_CACHE_KEY, JSON.stringify(data)).catch(() => {});
          console.log("[bulk-metrics] Cold-start background fetch complete.");
        }).catch(err => {
          bulkMetricsRefreshing = false;
          console.error("[bulk-metrics] Cold-start background fetch failed:", err.message);
        });
      }
      res.json([]);
    } catch (err: any) {
      console.error("[bulk-metrics] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // Bulk ticker resolution writes to global companies table — system admin only.
  app.post("/api/companies/auto-resolve-tickers", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    try {
      const allCompanies = await storage.getCompanies();
      const noTicker = allCompanies.filter((c: any) => !c.ticker && !isNonResearchable(c.name));
      const results: { name: string; ticker: string | null }[] = [];
      const BATCH_SIZE = 3;
      for (let i = 0; i < noTicker.length; i += BATCH_SIZE) {
        const batch = noTicker.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async (c: any) => {
            const companyMarket = c.market || "India";
            const resolved = await resolveYahooTicker(c.name, c.name, companyMarket);
            if (resolved) {
              const isIN = isIndianTicker(resolved);
              await storage.updateCompany(c.id, { 
                ticker: resolved,
                exchange: isIN ? (resolved.endsWith(".BO") ? "BSE" : "NSE") : "US",
                market: isIN ? "India" : "US"
              });
              console.log(`[auto-resolve] ${c.name} -> ${resolved}`);
            } else {
              console.log(`[auto-resolve] ${c.name} -> no ticker found`);
            }
            return { name: c.name, ticker: resolved };
          })
        );
        results.push(...batchResults);
      }
      const needSector = allCompanies.filter((c: any) => c.ticker && (!c.sector || c.sector === ''));
      if (needSector.length > 0) {
        const tickersForSector = needSector.map((c: any) => c.ticker!);
        const companyNames: Record<string, string> = {};
        const autoMarketMap: Record<string, string> = {};
        needSector.forEach((c: any) => { 
          companyNames[c.ticker!] = c.name;
          if (c.market) autoMarketMap[c.ticker!] = c.market;
        });
        const profiles = await getMultipleStockProfiles(tickersForSector, companyNames, null, autoMarketMap);
        for (const c of needSector) {
          const profile = profiles[c.ticker!];
          if (profile?.sector) {
            await storage.updateCompany(c.id, { sector: profile.sector });
            console.log(`[auto-resolve] ${c.name} sector -> ${profile.sector}`);
          }
        }
      }
      res.json({ resolved: results.filter(r => r.ticker).length, total: noTicker.length, results, sectorsUpdated: needSector.length });
    } catch (err: any) {
      console.error("[auto-resolve] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/companies/:id", async (req: Request, res: Response) => {
    const company = await storage.getCompany(param(req, "id"));
    if (!company) { res.status(404).json({ message: "Company not found" }); return; }
    res.json(company);
  });

  // Per-company ticker resolution writes to global companies table — system admin only.
  app.post("/api/companies/:id/resolve-ticker", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company) { res.status(404).json({ message: "Company not found" }); return; }
      const market = company.market || "US";
      const resolved = await resolveYahooTicker(company.name, company.name, market);
      if (!resolved) {
        res.json({ ticker: null, message: "Could not resolve a ticker for this company" });
        return;
      }
      const isIN = isIndianTicker(resolved);
      const updated = await storage.updateCompany(company.id, {
        ticker: resolved,
        exchange: isIN ? (resolved.endsWith(".BO") ? "BSE" : "NSE") : "US",
        market: isIN ? "India" : "US",
      });
      res.json(updated);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  // companies is global reference data — system admin only.
  app.post("/api/companies", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    const created = await storage.createCompany(req.body);
    res.json(created);
  });

  // companies is global reference data (no tenant_id). System admin only.
  // Phase B: upgraded from session-only auth. Internal server-side calls to
  // storage.updateCompany (ticker resolver, sector enrichment, CAS import,
  // seed scripts) bypass this route and remain unaffected.
  app.patch("/api/companies/:id", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    const updated = await storage.updateCompany(param(req, "id"), req.body);
    res.json(updated);
  });

  // ─── Notes ──────────────────────────────────────────
  // Phase 7E pre-work: both routes now use tenant-aware storage methods.
  // getNotesByCompany(companyId, tenantId) uses idx_notes_tenant_company so
  // each tenant gets its own note per company — no cross-tenant contamination.
  // upsertNote looks up and writes by (company_id, tenant_id) pair, preventing
  // Tenant B from ever overwriting Tenant A's note for the same global company.

  app.get("/api/companies/:id/notes", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const note = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getNotesByCompany(param(req, "id"), tenantId);
    });
    if (note && !assertRecordBelongsToTenant(note, tenantId, res)) return;
    res.json(note || null);
  });

  app.post("/api/companies/:id/notes", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const note = await withTenantDbContext(userId, tenantId, async () => {
      return storage.upsertNote({ ...body, companyId: param(req, "id"), userId, tenantId });
    });
    res.json(note);
  });

  // ─── Catalysts ──────────────────────────────────────
  // Phase 7H pre-work: all four routes are now tenant-aware.
  // getCatalystsByCompany(companyId, tenantId) filters at DB level.
  // PATCH and DELETE were completely unauthenticated before this change.
  // POST had a missing await on checkTenantRole (silently allowed viewers).
  // All routes wrapped in withTenantDbContext for Phase 7H FORCE readiness.

  app.get("/api/companies/:id/catalysts", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const data = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getCatalystsByCompany(param(req, "id"), tenantId);
    });
    res.json(data);
  });

  app.post("/api/companies/:id/catalysts", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const created = await withTenantDbContext(userId, tenantId, async () => {
      return storage.createCatalyst({ ...body, companyId: param(req, "id"), userId, tenantId });
    });
    res.json(created);
  });

  app.patch("/api/catalysts/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getCatalyst(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const updated = await withTenantDbContext(userId, tenantId, async () => {
      return storage.updateCatalyst(id, body);
    });
    res.json(updated);
  });

  app.delete("/api/catalysts/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getCatalyst(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await withTenantDbContext(userId, tenantId, async () => {
      await storage.deleteCatalyst(id);
    });
    res.json({ ok: true });
  });

  // ─── Triggers ───────────────────────────────────────
  // Phase 7G pre-work: all four routes are now tenant-aware.
  // getTriggersByCompany(companyId, tenantId) filters at DB level.
  // PATCH and DELETE were completely unauthenticated before this change.
  // POST had a missing await on checkTenantRole (silently allowed viewers).
  // All routes wrapped in withTenantDbContext for Phase 7H FORCE readiness.

  app.get("/api/companies/:id/triggers", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const data = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getTriggersByCompany(param(req, "id"), tenantId);
    });
    res.json(data);
  });

  app.post("/api/companies/:id/triggers", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const created = await withTenantDbContext(userId, tenantId, async () => {
      return storage.createTrigger({ ...body, companyId: param(req, "id"), userId, tenantId });
    });
    res.json(created);
  });

  app.patch("/api/triggers/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getTrigger(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const updated = await withTenantDbContext(userId, tenantId, async () => {
      return storage.updateTrigger(id, body);
    });
    res.json(updated);
  });

  app.delete("/api/triggers/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getTrigger(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await withTenantDbContext(userId, tenantId, async () => {
      await storage.deleteTrigger(id);
    });
    res.json({ ok: true });
  });

  // ─── Decisions ──────────────────────────────────────
  // Phase 7F pre-work: all four routes use tenant-aware storage.
  // getDecisionsByCompany(companyId, tenantId) filters at DB level with
  // WHERE company_id = $1 AND tenant_id = $2, replacing the previous
  // in-memory filter(d => !d.tenantId || d.tenantId === tenantId).
  // All routes wrapped in withTenantDbContext — GUC set for Phase 7H FORCE.

  app.get("/api/decisions", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const data = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getDecisions(undefined, tenantId);
    });
    res.json(data);
  });

  app.get("/api/companies/:id/decisions", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const data = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getDecisionsByCompany(param(req, "id"), tenantId);
    });
    res.json(data);
  });

  app.post("/api/decisions", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const created = await withTenantDbContext(userId, tenantId, async () => {
      return storage.createDecision({ ...body, userId, tenantId });
    });
    res.json(created);
  });

  app.patch("/api/decisions/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getDecision(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const updated = await withTenantDbContext(userId, tenantId, async () => {
      return storage.updateDecision(id, body);
    });
    res.json(updated);
  });

  // ─── Watchlist ──────────────────────────────────────
  // Phase 7D: all four routes wrapped in withTenantDbContext.
  // Exact same pattern as rebalance_targets (Phase 7B) — 4 routes, no audit events.
  // withTenantDbContext sets app.active_tenant_id / app.current_user_id via SET LOCAL
  // so DB-layer isolation is ready for FORCE ROW LEVEL SECURITY (Phase 7H).

  app.get("/api/watchlist", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const data = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getWatchlist(undefined, tenantId);
    });
    res.json(data);
  });

  app.post("/api/watchlist", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const created = await withTenantDbContext(userId, tenantId, async () => {
      return storage.addToWatchlist({ ...body, userId, tenantId });
    });
    res.json(created);
  });

  app.patch("/api/watchlist/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getWatchlistItem(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const updated = await withTenantDbContext(userId, tenantId, async () => {
      return storage.updateWatchlistItem(id, body);
    });
    res.json(updated);
  });

  app.delete("/api/watchlist/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getWatchlistItem(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await withTenantDbContext(userId, tenantId, async () => {
      await storage.removeFromWatchlist(id);
    });
    res.json({ ok: true });
  });

  // ─── Themes ─────────────────────────────────────────
  app.get("/api/themes", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const data = await storage.getThemes(undefined, tenantId);
    res.json(data);
  });

  app.get("/api/themes/:id", async (req: Request, res: Response) => {
    const theme = await storage.getTheme(param(req, "id"));
    if (!theme) { res.status(404).json({ message: "Theme not found" }); return; }
    const themeCompanies = await storage.getThemeCompanies(theme.id);
    const sources = await storage.getThemeSources(theme.id);
    res.json({ ...theme, companies: themeCompanies, sources });
  });

  app.post("/api/themes", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const theme = await storage.createTheme({ ...req.body, userId: getUserId(req), tenantId });
    res.json(theme);
  });

  app.post("/api/themes/:id/companies", async (req: Request, res: Response) => {
    const created = await storage.createThemeCompany({ ...req.body, themeId: param(req, "id") });
    res.json(created);
  });

  app.post("/api/themes/:id/sources", async (req: Request, res: Response) => {
    const created = await storage.createThemeSource({ ...req.body, themeId: param(req, "id") });
    res.json(created);
  });

  // ─── Ad-hoc ticker metrics (Valuation Dashboard inline lookup) ────
  // Returns a single row in the same shape as bulk-metrics for a ticker
  // that may not exist in the global companies table. Used when the user
  // types a name in the dashboard filter and we want to show numbers
  // inline without persisting the company.
  app.get("/api/metrics-by-ticker", async (req: Request, res: Response) => {
    try {
      const ticker = (req.query.ticker as string || "").trim();
      if (!ticker) { res.status(400).json({ error: "ticker required" }); return; }
      const name = (req.query.name as string || ticker).trim();
      const market = (req.query.market as string || (isIndianTicker(ticker) ? "India" : "US")).trim();
      const screenerMap = getScreenerTickerMap();
      const screenerTicker = screenerMap[ticker] || undefined;
      const metrics = await getStockMetrics(ticker, screenerTicker, name, market);
      const sector = (metrics as any)?.sector || null;
      res.json({
        id: `adhoc-${ticker}`,
        name,
        ticker,
        sector,
        market,
        exchange: isIndianTicker(ticker) ? (ticker.endsWith(".BO") ? "BSE" : "NSE") : market,
        sectorPE: sector ? getSectorPE(sector) : null,
        metrics,
        isAdhoc: true,
      });
    } catch (err: any) {
      console.error("[metrics-by-ticker] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Security Search (Yahoo Finance + Screener fallback for Indian smallcaps) ─
  app.get("/api/search/securities", async (req: Request, res: Response) => {
    const q = (req.query.q as string || "").trim();
    if (!q) { res.json([]); return; }
    try {
      // Run Yahoo and Screener slug lookup in parallel; merge unique results.
      // Screener catches Indian small/mid-caps (e.g. Bhagiradha Chemicals, BHAGCHEM)
      // that Yahoo's search index sometimes misses.
      const [yahooResults, screenerSlug] = await Promise.all([
        searchYahooFinance(q).catch(() => []),
        searchScreenerSlug(q).catch(() => null),
      ]);
      const merged = [...yahooResults];
      if (screenerSlug) {
        const tickerNS = `${screenerSlug}.NS`;
        const tickerBO = `${screenerSlug}.BO`;
        const alreadyHas = merged.some(r => r.ticker === tickerNS || r.ticker === tickerBO || r.ticker === screenerSlug);
        if (!alreadyHas) {
          // Verify via Yahoo (one quick lookup) so we get the canonical name + exchange.
          try {
            const verify = await searchYahooFinance(tickerNS);
            const match = (verify as any[]).find(r => r.ticker === tickerNS || r.ticker === tickerBO);
            if (match) {
              merged.unshift(match); // put Screener-resolved match first
            } else {
              // Fallback: add a synthetic NSE entry so the user can still save it for research.
              merged.push({
                name: q,
                ticker: tickerNS,
                exchange: "NSE",
                market: "India",
                currency: "INR",
              });
            }
          } catch {
            merged.push({
              name: q,
              ticker: tickerNS,
              exchange: "NSE",
              market: "India",
              currency: "INR",
            });
          }
        }
      }
      res.json(merged);
    } catch (err: any) {
      console.error("[search] Error:", err.message);
      res.json([]);
    }
  });

  // ─── Financial Data ─────────────────────────────────
  app.get("/api/companies/:id/metrics", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company?.ticker) {
        res.json({ error: "No ticker configured for this company" });
        return;
      }
      const screenerMap = getScreenerTickerMap();
      const screenerTicker = screenerMap[company.ticker] || undefined;
      const inferredMarket = company.market ||
        (isIndianTicker(company.ticker) ? "India" : "US");
      const metrics = await getStockMetrics(company.ticker, screenerTicker, company.name, inferredMarket);
      res.json(metrics);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/companies/:id/news", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company) {
        res.json({ company: [], industry: [] });
        return;
      }

      let companyName = company.name;
      const looksGarbled = company.name.startsWith("(") || company.name.startsWith("OF ") ||
        company.name.length < 8 || /^\W/.test(company.name);

      if (looksGarbled && company.ticker) {
        try {
          const result: any = await yahooFinanceRoutes.quoteSummary(company.ticker, { modules: ["price"] });
          const properName = result?.price?.longName || result?.price?.shortName;
          if (properName && properName.length > 3) {
            companyName = properName;
            storage.updateCompany(company.id, { name: properName }).catch(() => {});
          }
        } catch {}
      }

      const companyMarket = company.market || "India";
      const news = await getCompanyNews(companyName, company.ticker, company.sector, 8, companyMarket);
      res.json(news);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/companies/:id/screener", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company?.ticker) {
        res.json({ pros: [], cons: [] });
        return;
      }
      const screenerMap = getScreenerTickerMap();
      const screenerTicker = screenerMap[company.ticker];
      if (!screenerTicker) {
        res.json({ pros: [], cons: [] });
        return;
      }
      const data = await getScreenerData(screenerTicker);
      res.json(data);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/companies/:id/screener-peers", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company?.ticker) {
        res.json([]);
        return;
      }
      const screenerMap = getScreenerTickerMap();
      const screenerTicker = screenerMap[company.ticker];

      const [screenerPeers, yahooPeers] = await Promise.all([
        screenerTicker ? getScreenerPeers(screenerTicker).catch(() => [] as any[]) : Promise.resolve([]),
        getYahooPeers(company.ticker).catch(() => [] as any[]),
      ]);

      const selfScreener = screenerTicker?.toUpperCase() || '';
      const selfYahoo = company.ticker.toUpperCase();

      const screenerFiltered = screenerPeers.filter(
        (p: any) => p.screenerTicker.toUpperCase() !== selfScreener
      );
      const yahooFiltered = yahooPeers.filter(
        (p: any) => p.ticker.toUpperCase() !== selfYahoo
      );

      const companySector = (company as any).sector?.toLowerCase() || '';
      const yahooSectors = new Set(
        yahooFiltered
          .map((p: any) => p.sector?.toLowerCase())
          .filter(Boolean)
      );
      if (companySector) yahooSectors.add(companySector);

      const yahooTickerKeys = new Set<string>();
      for (const yp of yahooFiltered) {
        yahooTickerKeys.add(yp.ticker.toUpperCase().replace(/\.(NS|BO)$/i, ''));
      }

      const screenerByKey = new Map<string, any>();
      for (const p of screenerFiltered) {
        screenerByKey.set(p.screenerTicker.toUpperCase(), p);
      }

      const merged: any[] = [];
      const usedKeys = new Set<string>();

      for (const yp of yahooFiltered) {
        const yahooKey = yp.ticker.toUpperCase().replace(/\.(NS|BO)$/i, '');
        usedKeys.add(yahooKey);
        const sp = screenerByKey.get(yahooKey);
        if (sp) {
          merged.push({ ...sp, _priority: 1 });
        } else {
          merged.push({
            name: yp.name,
            screenerTicker: yp.ticker,
            cmp: yp.cmp,
            pe: yp.pe,
            marketCap: yp.marketCap,
            divYield: yp.divYield,
            roce: null,
            npQtr: null,
            qtrProfitVar: null,
            salesQtr: null,
            qtrSalesVar: null,
            _priority: 2,
          });
        }
      }

      if (merged.length < 8) {
        for (const sp of screenerFiltered) {
          const key = sp.screenerTicker.toUpperCase();
          if (usedKeys.has(key)) continue;

          const peerTicker = screenerMap
            ? Object.entries(screenerMap).find(([, v]) => v.toUpperCase() === key)?.[0]
            : null;
          if (peerTicker) {
            const peerCompany = (await storage.getCompanies()).find(
              (c: any) => c.ticker?.toUpperCase() === peerTicker.toUpperCase()
            );
            if (peerCompany && (peerCompany as any).sector) {
              const peerSector = (peerCompany as any).sector.toLowerCase();
              if (companySector && peerSector !== companySector && !yahooSectors.has(peerSector)) {
                continue;
              }
            }
          }

          usedKeys.add(key);
          merged.push({ ...sp, _priority: 3 });
        }
      }

      merged.sort((a, b) => a._priority - b._priority);

      const result = merged.slice(0, 10).map(({ _priority, ...rest }) => rest);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Peers ──────────────────────────────────────────
  app.get("/api/companies/:id/peers", async (req: Request, res: Response) => {
    const peersList = await storage.getPeersByCompany(param(req, "id"));
    res.json(peersList);
  });

  app.post("/api/companies/:id/peers", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!checkTenantRole(req, res, tenantId, "analyst")) return;
    const { peerName, peerTicker } = req.body;
    if (!peerName) { res.status(400).json({ message: "peerName required" }); return; }

    let resolvedTicker = peerTicker || null;
    let resolvedName = peerName;

    if (!resolvedTicker) {
      try {
        const searchResults = await searchYahooFinance(peerName);
        if (searchResults && searchResults.length > 0) {
          const best = searchResults[0];
          resolvedTicker = best.ticker || null;
          if (best.name) {
            resolvedName = best.name;
          }
          console.log(`[peers] Auto-resolved "${peerName}" -> ${resolvedName} (${resolvedTicker})`);
        }
      } catch (err: any) {
        console.error(`[peers] Auto-resolve failed for "${peerName}":`, err.message);
      }
    }

    const created = await storage.createPeer({ companyId: param(req, "id"), peerName: resolvedName, peerTicker: resolvedTicker, tenantId });
    res.json(created);
  });

  // peers is tenant-owned: require auth + role + ownership before delete.
  app.delete("/api/peers/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const existing = await storage.getPeer(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await storage.deletePeer(id);
    res.json({ ok: true });
  });

  // ─── Peer Comps Table (fetch metrics for all peers) ─
  app.get("/api/companies/:id/peer-comps", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      const peersList = await storage.getPeersByCompany(param(req, "id"));

      for (const p of peersList) {
        if (!p.peerTicker) {
          try {
            const searchResults = await searchYahooFinance(p.peerName);
            if (searchResults && searchResults.length > 0) {
              const best = searchResults[0];
              p.peerTicker = best.ticker || null;
              const resolvedName = best.name || p.peerName;
              await storage.updatePeer(p.id, { peerTicker: p.peerTicker, peerName: resolvedName });
              p.peerName = resolvedName;
              console.log(`[peer-comps] Auto-resolved "${p.peerName}" -> ${resolvedName} (${p.peerTicker})`);
            }
          } catch {}
        }
      }

      const tickers: string[] = [];
      if (company?.ticker) tickers.push(company.ticker);
      for (const p of peersList) {
        if (p.peerTicker) tickers.push(p.peerTicker);
      }
      if (tickers.length === 0) { res.json([]); return; }
      const companyMarket = company?.market || detectMarket(company?.ticker || "");
      const screenerMap = getScreenerTickerMap();
      const companyNames: Record<string, string> = {};
      if (company?.ticker) companyNames[company.ticker] = company.name;
      for (const p of peersList) {
        if (p.peerTicker) companyNames[p.peerTicker] = p.peerName;
      }
      const metricsMap = await getMultipleStockMetrics(tickers, screenerMap, companyNames, companyMarket);
      const result = tickers.map((t) => ({
        ticker: t,
        name: t === company?.ticker ? company.name : peersList.find(p => p.peerTicker === t)?.peerName || t,
        isSubject: t === company?.ticker,
        ...metricsMap[t],
      }));
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Available Sectors ─────────────────────────────
  app.get("/api/sectors", (_req: Request, res: Response) => {
    res.json(AVAILABLE_SECTORS);
  });

  // ─── Theme Generation with Sector Templates ─────────────────────────

  app.post("/api/themes/generate", async (req: Request, res: Response) => {
    const { query, sectorKey, geography } = req.body;
    if (!query && !sectorKey) { res.status(400).json({ message: "Query or sector required" }); return; }

    const template = sectorKey ? (SECTOR_TEMPLATES[sectorKey] || null) : getThemeTemplate(query);
    const sectorLabel = sectorKey
      ? (AVAILABLE_SECTORS.find(s => s.key === sectorKey)?.label || sectorKey)
      : query;

    if (!template) {
      res.status(400).json({ message: `No sector data available for "${query || sectorKey}". Try selecting from the available sectors list.` });
      return;
    }

    const theme = await storage.createTheme({
      name: sectorLabel,
      geography: geography || "India",
      keywordsJson: (query || sectorLabel).split(" "),
      industryBrief: template.brief,
      risksText: template.risks,
      indicatorsJson: template.indicators,
    });

    const companies = template.companies;
    for (const c of companies) {
      await storage.createThemeCompany({ ...c, themeId: theme.id });
    }

    const sources = template.sources;
    for (const s of sources) {
      await storage.createThemeSource({ ...s, themeId: theme.id });
    }

    const themeWithDetails = await storage.getTheme(theme.id);
    const themeCompanies = await storage.getThemeCompanies(theme.id);
    const themeSources = await storage.getThemeSources(theme.id);

    res.json({ ...themeWithDetails, companies: themeCompanies, sources: themeSources });
  });

  app.get("/api/themes/:id/financials", async (req: Request, res: Response) => {
    try {
      const theme = await storage.getTheme(param(req, "id"));
      const themeGeo = theme?.geography || "India";
      const themeCompanies = await storage.getThemeCompanies(param(req, "id"));
      const companiesWithTickers = themeCompanies.filter(c => c.ticker);
      const tickers = companiesWithTickers.map(c => c.ticker!);
      if (tickers.length === 0) { res.json([]); return; }
      const companyNameMap: Record<string, string> = {};
      companiesWithTickers.forEach(c => { if (c.ticker) companyNameMap[c.ticker] = c.companyName; });
      const tickerMarketMap: Record<string, string> = {};
      const themeDbCompanies = await storage.getCompanies();
      const themeDbMarket: Record<string, string> = {};
      themeDbCompanies.forEach((c: any) => { if (c.ticker && c.market) themeDbMarket[c.ticker] = c.market; });
      companiesWithTickers.forEach(c => { if (c.ticker) tickerMarketMap[c.ticker] = themeDbMarket[c.ticker] || themeGeo; });
      const screenerMap = getScreenerTickerMap();
      const metricsMap = await getMultipleStockMetrics(tickers, screenerMap, companyNameMap, null, tickerMarketMap);
      const results = companiesWithTickers
        .filter(c => c.ticker && metricsMap[c.ticker!])
        .map(c => ({
          companyName: c.companyName,
          ticker: c.ticker,
          ...metricsMap[c.ticker!],
        }));
      res.json(results);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Dashboard Classification (aggregated) ─────────
  // Load all snapshot/holding rows needed by Dashboard in one database query.
  // Selection and ownership rules are still applied by the existing helpers.
  async function loadDashboardSnapshotEntries(portfolioIds: string[]) {
    const byPortfolio = new Map<string, { latest: any; holdings: any[] }[]>();
    if (portfolioIds.length === 0) return byPortfolio;
    const rows = await db
      .select({ snapshot: snapshots, holding: equityHoldings })
      .from(snapshots)
      .leftJoin(equityHoldings, eq(equityHoldings.snapshotId, snapshots.id))
      .where(inArray(snapshots.portfolioId, portfolioIds));
    const bySnapshot = new Map<string, { portfolioId: string; latest: any; holdings: any[] }>();
    for (const row of rows) {
      const portfolioId = row.snapshot.portfolioId;
      if (!portfolioId) continue;
      let entry = bySnapshot.get(row.snapshot.id);
      if (!entry) {
        entry = { portfolioId, latest: row.snapshot, holdings: [] };
        bySnapshot.set(row.snapshot.id, entry);
      }
      if (row.holding) entry.holdings.push(row.holding);
    }
    for (const entry of bySnapshot.values()) {
      const list = byPortfolio.get(entry.portfolioId) ?? [];
      list.push({ latest: entry.latest, holdings: entry.holdings });
      byPortfolio.set(entry.portfolioId, list);
    }
    return byPortfolio;
  }

  // Helper: do the actual expensive fetch (Yahoo quoteSummary for all tickers)
  async function runClassificationFetch(
    tenantId: string,
    entityFilter: Set<string> | null = null,
    includeUnassigned = false,
    allowExternalFetch = true,
  ): Promise<any> {
    const allPortfoliosRaw = await storage.getPortfolios(undefined, tenantId);
    const allPortfolios = allPortfoliosRaw.filter(p => {
      const n = (p.name || "").trim().toUpperCase();
      return !(n.startsWith("ALL ") || n.includes("CONSOLIDATED") || n.includes("COMBINED") || n === "ALL");
    });
    const allCompanies = await storage.getCompanies();
    const companyTickerMap = getCompanyTickerMap();
    const companyDbMap: Record<string, string> = {};
    for (const c of allCompanies) {
      if (c.ticker) {
        companyDbMap[c.name.toUpperCase()] = c.ticker;
        companyDbMap[c.name.toUpperCase().replace(/\s+(LTD\.?|LIMITED|PVT\.?|PRIVATE)$/i, "")] = c.ticker;
      }
    }

    const uniqueStocks = new Map<string, { companyName: string; ticker: string | null; totalValue: number }>();
    const classEntriesRaw: { portfolio: any; latest: any; holdings: any[] }[] = [];
    const snapshotEntriesByPortfolio = await loadDashboardSnapshotEntries(allPortfolios.map(p => p.id));
    for (const portfolio of allPortfolios) {
      const snapshotEntries = snapshotEntriesByPortfolio.get(portfolio.id) ?? [];
       const selected = selectCanonicalSnapshot(
        portfolio,
        snapshotEntries,
        entityFilter,
        includeUnassigned,
      );
      if (selected) classEntriesRaw.push({ portfolio, ...selected });
    }
    for (const { portfolio, holdings } of dedupePortfolioEntries(classEntriesRaw)) {
      for (const h of holdings) {
        if (entityFilter) {
          const rowEntityId = h.entityId || portfolio.entityId || "";
          if (rowEntityId ? !entityFilter.has(rowEntityId) : !includeUnassigned) continue;
        }
        if (isNonResearchable(h.companyName)) continue;
        const resolvedTicker = h.ticker || companyTickerMap[h.companyName] || companyDbMap[h.companyName.toUpperCase()] || companyDbMap[h.companyName.toUpperCase().replace(/\s+(LTD\.?|LIMITED|PVT\.?|PRIVATE)$/i, "")] || null;
        const key = (resolvedTicker || h.companyName).toUpperCase();
        const existing = uniqueStocks.get(key);
        if (existing) {
          existing.totalValue += h.currentValue || 0;
        } else {
          uniqueStocks.set(key, { companyName: h.companyName, ticker: resolvedTicker, totalValue: h.currentValue || 0 });
        }
      }
    }

    const stockList = Array.from(uniqueStocks.values());
    const tickers = stockList.filter(s => s.ticker && !s.ticker.includes("-UNLISTED")).map(s => s.ticker!);
    const screenerMap = getScreenerTickerMap();
    const companyNameMap: Record<string, string> = {};
    stockList.forEach(s => { if (s.ticker) companyNameMap[s.ticker] = s.companyName; });

    const dashMarketMap: Record<string, string> = {};
    const dbCompanyMarket: Record<string, string> = {};
    const dbCompanySector: Record<string, string> = {};
    const dbCompanyIndustry: Record<string, string> = {};
    allCompanies.forEach((c: any) => {
      if (c.ticker && c.market) dbCompanyMarket[c.ticker] = c.market;
      if (c.name) dbCompanyMarket[c.name.toUpperCase()] = c.market || "India";
      if (c.sector) {
        if (c.ticker) dbCompanySector[c.ticker] = c.sector;
        dbCompanySector[c.name.toUpperCase()] = c.sector;
      }
      if (c.industry) {
        if (c.ticker) dbCompanyIndustry[c.ticker] = c.industry;
        dbCompanyIndustry[c.name.toUpperCase()] = c.industry;
      }
    });
    stockList.forEach(s => {
      if (s.ticker) dashMarketMap[s.ticker] = dbCompanyMarket[s.ticker] || dbCompanyMarket[s.companyName.toUpperCase()] || detectMarket(s.ticker);
    });
    const [metricsMap, profilesMap] = allowExternalFetch
      ? await Promise.all([
          tickers.length > 0 ? getMultipleStockMetrics(tickers, screenerMap, companyNameMap, null, dashMarketMap) : Promise.resolve({} as Record<string, any>),
          tickers.length > 0 ? getMultipleStockProfiles(tickers, companyNameMap, null, dashMarketMap) : Promise.resolve({} as Record<string, any>),
        ])
      : [{}, {}] as [Record<string, any>, Record<string, any>];

    const totalPortfolioValue = stockList.reduce((s, h) => s + h.totalValue, 0);
    const sectorMap = getTickerSectorMap();
    const mcapBreakdown: Record<string, number> = {};
    const sectorBreakdown: Record<string, number> = {};
    const industryBreakdown: Record<string, number> = {};

    for (const stock of stockList) {
      const metrics = stock.ticker ? metricsMap[stock.ticker] : null;
      const profile = stock.ticker ? profilesMap[stock.ticker] : null;
      const mcap = metrics?.marketCap || null;
      const tickerMarket = stock.ticker ? detectMarket(stock.ticker) : "India";
      const classification = classifyMarketCap(mcap, tickerMarket);
      const sector = (stock.ticker ? sectorMap[stock.ticker] : null)
        || profile?.sector
        || (stock.ticker ? dbCompanySector[stock.ticker] : null)
        || dbCompanySector[stock.companyName.toUpperCase()]
        || "Other";
      const industry = profile?.industry
        || (stock.ticker ? dbCompanyIndustry[stock.ticker] : null)
        || dbCompanyIndustry[stock.companyName.toUpperCase()]
        || sector;

      mcapBreakdown[classification] = (mcapBreakdown[classification] || 0) + stock.totalValue;
      sectorBreakdown[sector] = (sectorBreakdown[sector] || 0) + stock.totalValue;
      industryBreakdown[industry] = (industryBreakdown[industry] || 0) + stock.totalValue;

      if (sector !== "Other" && stock.ticker) {
        const dbCompany = allCompanies.find((c: any) => c.ticker === stock.ticker);
        if (dbCompany && !dbCompany.sector) {
          storage.updateCompany(dbCompany.id, {
            sector,
            industry: industry !== sector ? industry : dbCompany.industry || null
          }).catch(() => {});
        }
      }
    }

    return { mcapBreakdown, sectorBreakdown, industryBreakdown, totalPortfolioValue };
  }

  // Per-entity classification results (small subsets; underlying metric fetches
  // are themselves cached, so a filtered run is cheap after the unfiltered one).
  const classificationEntityCache = new Map<string, { data: any; timestamp: number }>();

  app.get("/api/dashboard/classification", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const now = Date.now();
    const cacheKey = `${CLASSIFICATION_DB_CACHE_KEY}:${tenantId}`;

    // Entity-filtered requests bypass the tenant-wide cache pipeline. The id is
    // validated against the tenant's entities before any work or caching.
    const entityIdParam = typeof req.query.entityId === "string" ? req.query.entityId.trim() : "";
    const entityIdsParam = typeof req.query.entityIds === "string" ? req.query.entityIds.trim() : "";
    const requestedIds = entityIdsParam
      ? entityIdsParam.split(",").map(s => s.trim()).filter(Boolean)
      : entityIdParam ? [entityIdParam] : [];
    if (requestedIds.length > 0) {
      const tenantEntities = await storage.getEntities(undefined, tenantId);
      const tenantIds = new Set(tenantEntities.map(e => e.id));
      if (!requestedIds.every(id => tenantIds.has(id))) {
        return res.status(400).json({ error: "Unknown entity" });
      }
      const includeUnassigned = req.query.includeUnassigned === "1" || req.query.includeUnassigned === "true";
      const idSet = new Set(requestedIds);
      const ecKey = `${tenantId}:${[...idSet].sort().join(",")}:${includeUnassigned ? "u1" : "u0"}`;
      const cached = classificationEntityCache.get(ecKey);
      if (cached && now - cached.timestamp < CLASSIFICATION_CACHE_TTL) {
        return res.json(cached.data);
      }
      try {
        // Entity-filtered views use stored company classifications only. They
        // must not trigger Yahoo/Screener traffic during navigation.
        const data = await runClassificationFetch(tenantId, idSet, includeUnassigned, false);
        // Bounded cache: evict oldest entries beyond a small cap.
        if (classificationEntityCache.size >= 200) {
          const oldest = Array.from(classificationEntityCache.entries())
            .sort((a, b) => a[1].timestamp - b[1].timestamp)[0];
          if (oldest) classificationEntityCache.delete(oldest[0]);
        }
        classificationEntityCache.set(ecKey, { data, timestamp: Date.now() });
        return res.json(data);
      } catch (err: any) {
        console.error("[dashboard-classification] entity-filtered fetch failed:", err.message);
        return res.status(500).json({ error: err.message });
      }
    }

    try {
      // Warm in-memory cache
      const tenantCache = classificationCacheByTenant.get(tenantId);
      if (tenantCache) {
        return res.json(tenantCache.data);
      }

      // Cold in-memory: try DB cache
      const dbCache = await storage.getSystemCache(cacheKey).catch(() => undefined);
      if (dbCache) {
        const age = now - new Date(dbCache.updatedAt).getTime();
        const parsed = JSON.parse(dbCache.value);
        classificationCacheByTenant.set(tenantId, { data: parsed, timestamp: Date.now() - age });
        console.log(`[classification] Served end-of-day DB cache (age: ${Math.round(age / 60000)}m)`);
        return res.json(parsed);
      }

      // True cold start: remain fast and let the scheduled EOD job populate it.
      console.log("[classification] No end-of-day cache — returning empty.");
      return res.json({ mcapBreakdown: {}, sectorBreakdown: {}, industryBreakdown: {}, totalPortfolioValue: 0 });
    } catch (err: any) {
      console.error("[dashboard-classification] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Dashboard Summary ─────────────────────────────
  app.get("/api/dashboard", async (req: Request, res: Response) => {
    const requestStartedAt = Date.now();
    const timings: Record<string, number> = {};
    let phaseStartedAt = requestStartedAt;
    const phase = (name: string) => {
      const now = Date.now();
      timings[name] = now - phaseStartedAt;
      phaseStartedAt = now;
    };
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    phase("tenant");
    const [allPortfolios, allEntities] = await Promise.all([
      storage.getPortfolios(undefined, tenantId),
      storage.getEntities(undefined, tenantId),
    ]);
    phase("scope_data");
    const entityMap = Object.fromEntries(allEntities.map(e => [e.id, e.name]));

    // Optional entity filter: ?entityId=<id> narrows every dashboard number to
    // that entity. Row-level sources filter by their own entityId; snapshot
    // holdings fall back to the portfolio's entity when untagged.
    const entityFilterRaw = typeof req.query.entityId === "string" ? req.query.entityId.trim() : "";
    const entityIdsRaw = typeof req.query.entityIds === "string" ? req.query.entityIds.trim() : "";
    const requestedEntityIds = entityIdsRaw
      ? entityIdsRaw.split(",").map(s => s.trim()).filter(Boolean)
      : entityFilterRaw ? [entityFilterRaw] : [];
    if (requestedEntityIds.some(id => !entityMap[id])) {
      return res.status(400).json({ error: "Unknown entity" });
    }
    // includeUnassigned=1: untagged rows count toward the filtered total (used
    // by family-group selections that own the unassigned bucket).
    const includeUnassigned = req.query.includeUnassigned === "1" || req.query.includeUnassigned === "true";
    const entityFilter: Set<string> | null = requestedEntityIds.length > 0 ? new Set(requestedEntityIds) : null;
    const entityFilterNames: Set<string> | null = entityFilter
      ? new Set([...entityFilter].map(id => normalizeEntityName(entityMap[id])).filter(Boolean))
      : null;
    const rowMatches = (rowEntityId: string | null | undefined) =>
      !entityFilter || (rowEntityId ? entityFilter.has(rowEntityId) : includeUnassigned);
    // equity_line_holdings carry free-text entityName instead of an entityId.
    // Shared rule with the Family Summary bucketing: names that match no known
    // entity fall into the unassigned bucket instead of being silently dropped.
    const allKnownEntityNames = new Set(
      allEntities.map(e => normalizeEntityName(e.name)).filter(Boolean),
    );
    const rowNameMatches = makeFreeTextNameMatcher(
      entityFilterNames,
      allKnownEntityNames,
      includeUnassigned,
    );
    const responseCacheKey = dashboardScopeKey(tenantId, requestedEntityIds, includeUnassigned);
    const cachedResponse = dashboardResponseCache.get(responseCacheKey);
    if (cachedResponse) {
      console.log(`[dashboard-timing] tenant=${tenantId} scope=${responseCacheKey} cache=hit total=${Date.now() - requestStartedAt}ms`);
      return res.json(cachedResponse);
    }

    const dashboardPortfolios = allPortfolios.filter(isCanonicalPortfolio);

    let grandTotal = 0;
    let allHoldings: any[] = [];
    const portfolioBreakdown: {
      name: string;
      type: string;
      value: number;
      valueInr: number;
      snapshotDate: string | null;
      currency: string;
      market: string;
      fxRate: number;
      valuationSource?: PortfolioValuationSource;
      priceDate?: string | null;
      valuationStale?: boolean;
    }[] = [];
    const typeBreakdown: Record<string, number> = {};

    const uniqueCurrencies = Array.from(new Set(dashboardPortfolios.map(p => (p.currency || "INR").toUpperCase())));
    const dashboardPortfolioFx = await resolveCanonicalInrRates(uniqueCurrencies, async (currency) =>
      getClosingExchangeRate(currency, "INR"));
    const fxRates: Record<string, number> = Object.fromEntries(dashboardPortfolioFx.rates);
    if (dashboardPortfolioFx.unavailable.length) {
      console.warn(`[dashboard] Excluded portfolios with unavailable INR rates: ${dashboardPortfolioFx.unavailable.join(", ")}`);
    }

    // Phase 1: gather latest snapshot + holdings for every portfolio so listed
    // equity holdings can be batch re-priced from persisted closing quotes.
    const LIVE_PRICED_TYPES = new Set(["DIRECT_EQUITY", "FOREIGN_STOCKS"]);
    const [
      snapshotEntriesByPortfolio,
      rawPiInvestments,
      rawPeFunds,
      insurancePolicies,
      rawDebtFunds,
      rawRealEstateItems,
      rawFixedIncomeItems,
      rawPromoterHoldings,
      rawIiflHoldings,
      bankCashRows,
      rawStfHoldings,
      decisions,
      watchlistItems,
      themes,
      dashboardSecurityResolver,
    ] = await Promise.all([
      loadDashboardSnapshotEntries(dashboardPortfolios.map(p => p.id)),
      storage.getPrivateInvestments(undefined, tenantId),
      storage.getPrivateEquityFunds(undefined, tenantId),
      storage.getInsurancePolicies(undefined, tenantId),
      storage.getDebtFunds(undefined, tenantId),
      storage.getRealEstateProperties(undefined, tenantId),
      storage.getFixedIncomeHoldings(undefined, tenantId),
      storage.getEquityLineHoldings("PROMOTER", undefined, tenantId),
      storage.getEquityLineHoldings("IIFL", undefined, tenantId),
      withBankCashTenantDbContext(getUserId(req), tenantId,
        (tx) => bankAccountSummaries(tenantId, true, tx)),
      storage.getEquityLineHoldings("STF", undefined, tenantId),
      storage.getDecisions(undefined, tenantId),
      storage.getWatchlist(undefined, tenantId),
      storage.getThemes(undefined, tenantId),
      loadSecurityQuoteResolver(),
    ]);
    phase("bulk_load");
    // Use the same canonical latest-account projection as Bank & Cash and
    // Family Summary. This excludes converted legacy CASH rows, retains only
    // genuinely unconverted legacy rows, and never treats foreign cash 1:1.
    const dashboardBankCashCurrencies: string[] = Array.from(new Set<string>(
      bankCashRows
        .map((row: any) => String(row.currency || "INR").trim().toUpperCase())
        .filter((currency: string) => currency !== "INR"),
    ));
    const dashboardBankCashRates = new Map<string, number>();
    await Promise.all(dashboardBankCashCurrencies.map(async (currency) => {
      const rate = await getExchangeRate(currency, "INR");
      if (Number.isFinite(rate) && rate > 0 && rate !== 1) dashboardBankCashRates.set(currency, rate);
    }));
    const {
      rows: cashHoldings,
      excludedCurrencies: dashboardExcludedBankCashCurrencies,
    } = convertBankCashRowsToInr(bankCashRows, dashboardBankCashRates);
    if (dashboardExcludedBankCashCurrencies.length) {
      console.warn(`[dashboard] Excluded bank balances with unavailable INR rates: ${dashboardExcludedBankCashCurrencies.join(", ")}`);
    }
    // Corrections can change ownership and DBS identity fields, so they must be
    // applied before current-snapshot selection, duplicate projection, or LRS
    // supersession. Family Summary follows this same order.
    const allDashboardSnapshotHoldings = Array.from(snapshotEntriesByPortfolio.values())
      .flatMap((entries) => entries.flatMap((entry) => entry.holdings));
    const correctionSets = [
      { family: "equity_holding" as const, rows: allDashboardSnapshotHoldings },
      { family: "private_investment" as const, rows: rawPiInvestments },
      { family: "private_equity" as const, rows: rawPeFunds },
      { family: "debt_fund" as const, rows: rawDebtFunds },
      { family: "real_estate" as const, rows: rawRealEstateItems },
      { family: "fixed_income" as const, rows: rawFixedIncomeItems },
      { family: "equity_line" as const, rows: rawPromoterHoldings },
      { family: "equity_line" as const, rows: rawIiflHoldings },
      { family: "equity_line" as const, rows: rawStfHoldings },
    ];
    const correctedSets = await withTenantDbContext((req.user as any).id, tenantId,
      tx => overlayHoldingRowSets(tx, tenantId, correctionSets));
    let correctedSetIndex = 0;
    const correctedDashboardHoldings = correctedSets[correctedSetIndex++];
    for (const [portfolioId, entries] of snapshotEntriesByPortfolio) {
      snapshotEntriesByPortfolio.set(
        portfolioId,
        applyCanonicalHoldingCorrections(entries, correctedDashboardHoldings),
      );
    }
    const piInvestments = correctedSets[correctedSetIndex++];
    const peFunds = correctedSets[correctedSetIndex++];
    const debtFunds = correctedSets[correctedSetIndex++];
    const realEstateItems = correctedSets[correctedSetIndex++];
    const fixedIncomeItems = correctedSets[correctedSetIndex++];
    const promoterHoldings = correctedSets[correctedSetIndex++];
    const iiflHoldings = correctedSets[correctedSetIndex++];
    const stfHoldings = correctedSets[correctedSetIndex++];
    phase("corrections");
    const holdingQuoteSymbol = (h: any, portfolio: any): string | undefined =>
      isLiveQuoteEligibleHolding(h, portfolio?.type)
        ? resolveDatabaseFirstQuoteSymbol(h, dashboardSecurityResolver, portfolio?.market)
        : undefined;
    const portfolioEntriesRaw: { portfolio: any; latest: any; holdings: any[] }[] = [];
    const livePortfolioGroups = new Map<string, any[]>();
    for (const portfolio of dashboardPortfolios) {
      // Select over every canonical duplicate set before deduplication. This
      // preserves the newest statement for PMS/MF/Alternatives too, and lets
      // partial owner merges follow the same rule as Family Summary.
      const entityPart = portfolio.type === "MUTUAL_FUND" ? "" : (portfolio.entityId || "");
      const key = `${portfolio.type}::${(portfolio.name || "").trim().toUpperCase()}::${entityPart}`;
      if (!livePortfolioGroups.has(key)) livePortfolioGroups.set(key, []);
      livePortfolioGroups.get(key)!.push(portfolio);
    }
    const processedLivePortfolioIds = new Set<string>();
    for (const portfolio of dashboardPortfolios) {
      let candidatePortfolios = [portfolio];
      if (processedLivePortfolioIds.has(portfolio.id)) continue;
      const entityPart = portfolio.type === "MUTUAL_FUND" ? "" : (portfolio.entityId || "");
      const key = `${portfolio.type}::${(portfolio.name || "").trim().toUpperCase()}::${entityPart}`;
      candidatePortfolios = livePortfolioGroups.get(key) ?? [portfolio];
      candidatePortfolios.forEach((candidate) => processedLivePortfolioIds.add(candidate.id));
      const snapshotOwners = new Map<string, any>();
      const snapshotEntries: { latest: any; holdings: any[] }[] = [];
      for (const candidate of candidatePortfolios) {
        const candidateEntries = materializePortfolioHoldingOwners(
          snapshotEntriesByPortfolio.get(candidate.id) ?? [],
          candidate.entityId,
        );
        for (const entry of candidateEntries) {
          snapshotOwners.set(entry.latest.id, candidate);
          snapshotEntries.push(entry);
        }
      }
      const selected = selectCanonicalSnapshot(
        portfolio,
        snapshotEntries,
        entityFilter,
        includeUnassigned,
      );
      if (selected) {
        const sourcePortfolio = snapshotOwners.get(selected.latest.id) ?? portfolio;
        portfolioEntriesRaw.push({ portfolio: sourcePortfolio, ...selected });
      }
    }
    // Resolve every non-portfolio class through the same status/value/FX policy
    // consumed by Family Summary. Bank rows are already INR-projected above.
    const rowCurrencies = [
      ...piInvestments, ...peFunds, ...insurancePolicies, ...debtFunds,
      ...realEstateItems, ...fixedIncomeItems, ...promoterHoldings,
      ...iiflHoldings, ...stfHoldings,
    ].map((row: any) => row.currency || "INR");
    const canonicalRowRates = await resolveCanonicalInrRates(rowCurrencies, async (currency) =>
      getClosingExchangeRate(currency, "INR"));
    const canonicalRows = buildCanonicalRowSlices({
      privateInvestments: piInvestments,
      privateEquity: peFunds,
      insurance: insurancePolicies,
      debtFunds,
      realEstate: realEstateItems,
      fixedIncome: fixedIncomeItems,
      promoter: promoterHoldings,
      iifl: iiflHoldings,
      bankCash: cashHoldings.map((row: any) => ({ ...row, currency: "INR" })),
      shortTermFunds: stfHoldings,
    }, canonicalRowRates.rates);
    const canonicalRowValue = new Map(
      canonicalRows.slices.map((slice) => [`${slice.sourceType}:${slice.sourceId}`, slice.valueInr]),
    );
    if (canonicalRows.excludedCurrencies.length) {
      console.warn(`[dashboard] Excluded current-value rows with unavailable INR rates: ${canonicalRows.excludedCurrencies.join(", ")}`);
    }
    // Drop duplicate same-name portfolios (same register imported by more
    // than one shared-group user) before totalling — keep the newest snapshot.
    let portfolioEntries = applyLrsCurrentView(
       dedupePortfolioEntries(portfolioEntriesRaw),
    );
    if (entityFilter) {
      // Keep a portfolio when it belongs to the entity, or when it contains
      // holdings tagged to the entity (holding tag overrides portfolio tag).
      portfolioEntries = portfolioEntries
        .map(entry => {
          const { portfolio, holdings } = entry;
          const kept = holdings.filter(h => {
            const rowEntityId = h.entityId || portfolio.entityId || "";
            return rowEntityId ? entityFilter.has(rowEntityId) : includeUnassigned;
          });
          if (portfolio.entityId && entityFilter.has(portfolio.entityId) && kept.length === holdings.length) return entry;
          if (kept.length === 0) return null;
          return { ...entry, holdings: kept, partial: true } as any;
        })
        .filter((e): e is NonNullable<typeof e> => e !== null);
    }
    const liveSymbols: string[] = [];
    for (const { portfolio, holdings } of portfolioEntries) {
      if (LIVE_PRICED_TYPES.has(portfolio.type)) {
        for (const h of holdings) {
          const sym = holdingQuoteSymbol(h, portfolio);
          if (sym) liveSymbols.push(sym);
        }
      }
    }
    const liveQuoteMap = liveSymbols.length > 0 ? await getLiveQuotes(liveSymbols) : {};

    // Live AMFI NAV overlay for mutual fund portfolios — same repricing as
    // /api/portfolios/mf-consolidated so Dashboard MF totals stay in sync.
    const hasMfPortfolios = portfolioEntries.some(e => e.portfolio.type === "MUTUAL_FUND");
    const mfOverlay = hasMfPortfolios ? await buildMfLiveNavOverlay() : null;
    phase("market_overlays");

    // One consolidated dashboard line per Alternatives subcategory (e.g. all
    // jewellery items roll up into "Alternatives — Jewellery").
    const altBreakdownByCategory = new Map<string, { name: string; type: string; value: number; valueInr: number; snapshotDate: string | null; currency: string; market: string; fxRate: number }>();

    // Phase 2: total each portfolio. Listed equity holdings use quantity ×
    // persisted close when available; anything unpriced falls back to the stored
    // snapshot value so a feed outage never zeroes out the total.
    for (const entry of portfolioEntries) {
      const { portfolio, latest, holdings } = entry;
      const isPartial = !!(entry as any).partial;
      let pValue: number;
      let valuationSource: PortfolioValuationSource | undefined;
      let priceDate: string | null = null;
      let valuationStale = false;
      const usesLivePricing = LIVE_PRICED_TYPES.has(portfolio.type) && holdings.length > 0;
      if (usesLivePricing) {
        let pricedHoldings = 0;
        let eligibleHoldings = 0;
        const cachedDates: string[] = [];
        pValue = 0;
        for (const h of holdings) {
          if ((h.quantity || 0) > 0) eligibleHoldings++;
          const sym = holdingQuoteSymbol(h, portfolio);
          const livePrice = sym ? usableQuotePrice(liveQuoteMap[sym], portfolio.currency) : undefined;
          const liveValue = livePrice ? livePrice * h.quantity : null;
          if (liveValue) {
            h.currentValue = Math.round(liveValue * 100) / 100;
            pricedHoldings++;
            const cached = sym ? liveQuoteCache.get(sym) : undefined;
            if (cached) cachedDates.push(new Date(cached.ts).toISOString());
          }
          pValue += liveValue ?? (h.currentValue || 0);
        }
        valuationSource = classifyValuationSource(pricedHoldings, eligibleHoldings);
        if (valuationSource && valuationSource !== "statement") {
          priceDate = lastCompletedQuoteDate || latestValuationDate(cachedDates);
          valuationStale = isValuationDateStale(priceDate);
        }
      } else if (portfolio.type === "MUTUAL_FUND" && mfOverlay) {
        // Snapshot base + persisted AMFI NAV delta; unmatched holdings keep
        // statement values. Mutates matched holdings' currentValue so the
        // entity breakdown below stays consistent with the repriced total.
        const base = canonicalSnapshotBaseValue(entry);
        const { delta, eligibleHoldings, pricedLive, latestNavDate } = computeMfLiveDelta(mfOverlay, holdings, {
          mutateHoldings: true,
          portfolioCurrency: portfolio.currency,
        });
        pValue = base + delta;
        valuationSource = classifyValuationSource(pricedLive, eligibleHoldings);
        if (valuationSource && valuationSource !== "statement") {
          priceDate = latestNavDate;
          valuationStale = isAmfiNavDateStale(latestNavDate);
        }
      } else {
        pValue = canonicalSnapshotBaseValue(entry);
      }
      const currency = (portfolio.currency || "INR").toUpperCase();
      const fxRate = fxRates[currency];
      if (!fxRate) continue;
      const valueInr = pValue * fxRate;
      grandTotal += valueInr;

      const entityName = portfolio.entityId ? entityMap[portfolio.entityId] || null : null;
      const displayName = entityName ? `${portfolio.name} — ${entityName}` : portfolio.name;
      if (portfolio.type === "ALTERNATIVES") {
        // Alternatives (jewellery, commodities, …) are itemized as one portfolio
        // per item; the dashboard list shows one consolidated line per
        // subcategory instead of every individual item.
        const catLabel = (portfolio.category || "").trim() || "Uncategorized";
        let agg = altBreakdownByCategory.get(catLabel);
        if (!agg) {
          agg = { name: `Alternatives — ${catLabel}`, type: "ALTERNATIVES", value: 0, valueInr: 0, snapshotDate: latest.asOfDate || null, currency: portfolio.currency || "INR", market: portfolio.market || "India", fxRate };
          altBreakdownByCategory.set(catLabel, agg);
        }
        agg.value += pValue;
        agg.valueInr += valueInr;
        if (!agg.snapshotDate && latest.asOfDate) agg.snapshotDate = latest.asOfDate;
      } else {
        portfolioBreakdown.push({
          name: displayName,
          type: portfolio.type,
          value: pValue,
          valueInr,
          snapshotDate: latest.asOfDate || null,
          currency: portfolio.currency || "INR",
          market: portfolio.market || "India",
          fxRate,
          valuationSource,
          priceDate,
          valuationStale,
        });
      }

      const typeLabel = canonicalPortfolioClass(portfolio);
      typeBreakdown[typeLabel] = (typeBreakdown[typeLabel] || 0) + valueInr;

      allHoldings.push(...holdings.map(h => ({ ...h, portfolioName: displayName, portfolioType: portfolio.type, fxRate })));
    }

    for (const agg of Array.from(altBreakdownByCategory.values())) {
      portfolioBreakdown.push(agg);
    }

    let entityBreakdown: Record<string, number> = {};
    for (const h of allHoldings) {
      const entityName = (h.entityId && entityMap[h.entityId]) || "Unassigned";
      entityBreakdown[entityName] = (entityBreakdown[entityName] || 0) + ((h.currentValue || 0) * (h.fxRate || 1));
    }

    // Include private investments in aggregation (FX-normalized to INR)
    const activePi = piInvestments.filter(i =>
      canonicalRowValue.has(`PRIVATE_INVESTMENT:${i.id}`) && rowMatches(i.entityId));
    const piByEntity: Record<string, number> = {};
    for (const pi of activePi) {
      const valInr = canonicalRowValue.get(`PRIVATE_INVESTMENT:${pi.id}`) || 0;
      grandTotal += valInr;
      typeBreakdown["Private Investments"] = (typeBreakdown["Private Investments"] || 0) + valInr;
      const entityName = pi.entityId ? entityMap[pi.entityId] || "Unassigned" : "Unassigned";
      entityBreakdown[entityName] = (entityBreakdown[entityName] || 0) + valInr;
      const piKey = entityName || "Private Investments";
      piByEntity[piKey] = (piByEntity[piKey] || 0) + valInr;
    }
    for (const [piName, piVal] of Object.entries(piByEntity)) {
      portfolioBreakdown.push({
        name: `Private Investments — ${piName}`,
        type: "PRIVATE_INVESTMENT",
        value: piVal,
        valueInr: piVal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    // Include private equity funds in aggregation (FX-normalized to INR)
    const activePe = peFunds.filter(f =>
      canonicalRowValue.has(`PRIVATE_EQUITY:${f.id}`) && rowMatches(f.entityId));
    const peByEntity: Record<string, number> = {};
    for (const pe of activePe) {
      const valInr = canonicalRowValue.get(`PRIVATE_EQUITY:${pe.id}`) || 0;
      grandTotal += valInr;
      typeBreakdown["Private Equity"] = (typeBreakdown["Private Equity"] || 0) + valInr;
      const entityName = pe.entityId ? entityMap[pe.entityId] || "Unassigned" : "Unassigned";
      entityBreakdown[entityName] = (entityBreakdown[entityName] || 0) + valInr;
      const peKey = entityName || "Private Equity";
      peByEntity[peKey] = (peByEntity[peKey] || 0) + valInr;
    }
    for (const [peName, peVal] of Object.entries(peByEntity)) {
      portfolioBreakdown.push({
        name: `Private Equity — ${peName}`,
        type: "PRIVATE_EQUITY",
        value: peVal,
        valueInr: peVal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    // Resolves an entity_line_holdings entityName (free text) to a canonical
    // entity name for entityBreakdown: exact case-insensitive match wins,
    // otherwise the raw text is kept, otherwise "Unassigned".
    const entityNameLookup = new Map(allEntities.map(e => [(e.name || "").trim().toUpperCase(), e.name]));
    const resolveEntityNameText = (raw: string | null | undefined): string => {
      const t = (raw || "").trim();
      if (!t) return "Unassigned";
      return entityNameLookup.get(t.toUpperCase()) || t;
    };
    const addEntityValue = (entityId: string | null | undefined, val: number) => {
      const name = entityId ? entityMap[entityId] || "Unassigned" : "Unassigned";
      entityBreakdown[name] = (entityBreakdown[name] || 0) + val;
    };

    let insuranceInvestmentTotal = 0;
    for (const policy of insurancePolicies) {
      if (!canonicalRowValue.has(`INSURANCE_INVESTMENT:${policy.id}`)) continue;
      if (!rowMatches(policy.entityId)) continue;
      const value = canonicalRowValue.get(`INSURANCE_INVESTMENT:${policy.id}`) || 0;
      insuranceInvestmentTotal += value;
      if (value) addEntityValue(policy.entityId, value);
    }
    if (insuranceInvestmentTotal > 0) {
      grandTotal += insuranceInvestmentTotal;
      typeBreakdown["Insurance Investments"] = (typeBreakdown["Insurance Investments"] || 0) + insuranceInvestmentTotal;
      portfolioBreakdown.push({
        name: "Insurance Investments",
        type: "INSURANCE_INVESTMENT",
        value: insuranceInvestmentTotal,
        valueInr: insuranceInvestmentTotal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    let debtFundsTotal = 0;
    for (const df of debtFunds) {
      if (!rowMatches(df.entityId)) continue;
      const dfVal = canonicalRowValue.get(`DEBT_FUND:${df.id}`) || 0;
      debtFundsTotal += dfVal;
      if (dfVal) addEntityValue(df.entityId, dfVal);
    }
    if (debtFundsTotal > 0) {
      grandTotal += debtFundsTotal;
      typeBreakdown["Debt Funds"] = (typeBreakdown["Debt Funds"] || 0) + debtFundsTotal;
      portfolioBreakdown.push({
        name: "Debt Funds",
        type: "DEBT_FUND",
        value: debtFundsTotal,
        valueInr: debtFundsTotal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    let realEstateTotal = 0;
    for (const re of realEstateItems) {
      if (!canonicalRowValue.has(`REAL_ESTATE:${re.id}`) || !rowMatches(re.entityId)) continue;
      const reVal = canonicalRowValue.get(`REAL_ESTATE:${re.id}`) || 0;
      realEstateTotal += reVal;
      if (reVal) addEntityValue(re.entityId, reVal);
    }
    if (realEstateTotal > 0) {
      grandTotal += realEstateTotal;
      typeBreakdown["Real Estate"] = (typeBreakdown["Real Estate"] || 0) + realEstateTotal;
      portfolioBreakdown.push({
        name: "Real Estate",
        type: "REAL_ESTATE",
        value: realEstateTotal,
        valueInr: realEstateTotal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    let fixedIncomeTotal = 0;
    for (const fi of fixedIncomeItems) {
      if (!rowMatches(fi.entityId)) continue;
      const fiVal = canonicalRowValue.get(`FIXED_INCOME:${fi.id}`) || 0;
      fixedIncomeTotal += fiVal;
      if (fiVal) addEntityValue(fi.entityId, fiVal);
    }
    if (fixedIncomeTotal > 0) {
      grandTotal += fixedIncomeTotal;
      typeBreakdown["Fixed Income"] = (typeBreakdown["Fixed Income"] || 0) + fixedIncomeTotal;
      portfolioBreakdown.push({
        name: "Fixed Income",
        type: "FIXED_INCOME",
        value: fixedIncomeTotal,
        valueInr: fixedIncomeTotal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    let promoterTotal = 0;
    for (const ph of promoterHoldings) {
      if (!rowNameMatches(ph.entityName)) continue;
      const phVal = canonicalRowValue.get(`PROMOTER:${ph.id}`) || 0;
      promoterTotal += phVal;
      if (phVal) {
        const en = resolveEntityNameText(ph.entityName);
        entityBreakdown[en] = (entityBreakdown[en] || 0) + phVal;
      }
    }
    if (promoterTotal > 0) {
      grandTotal += promoterTotal;
      typeBreakdown["Promoter Investments"] = (typeBreakdown["Promoter Investments"] || 0) + promoterTotal;
      portfolioBreakdown.push({
        name: "Promoter Investments",
        type: "PROMOTER",
        value: promoterTotal,
        valueInr: promoterTotal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    let iiflTotal = 0;
    for (const ih of iiflHoldings) {
      if (!rowNameMatches(ih.entityName)) continue;
      const ihVal = canonicalRowValue.get(`IIFL:${ih.id}`) || 0;
      iiflTotal += ihVal;
      if (ihVal) {
        const en = resolveEntityNameText(ih.entityName);
        entityBreakdown[en] = (entityBreakdown[en] || 0) + ihVal;
      }
    }
    if (iiflTotal > 0) {
      grandTotal += iiflTotal;
      typeBreakdown["IIFL"] = (typeBreakdown["IIFL"] || 0) + iiflTotal;
      portfolioBreakdown.push({
        name: "IIFL",
        type: "IIFL",
        value: iiflTotal,
        valueInr: iiflTotal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    let cashTotal = 0;
    for (const ch of cashHoldings as any[]) {
      if (ch.entityId ? !rowMatches(ch.entityId) : !rowNameMatches(ch.entityName)) continue;
      const chVal = canonicalRowValue.get(`CASH:${ch.id}`) || 0;
      cashTotal += chVal;
      if (chVal) {
        if (ch.entityId) addEntityValue(ch.entityId, chVal);
        else {
          const en = resolveEntityNameText(ch.entityName);
          entityBreakdown[en] = (entityBreakdown[en] || 0) + chVal;
        }
      }
    }
    if (cashTotal > 0) {
      grandTotal += cashTotal;
      typeBreakdown["Bank Cash"] = (typeBreakdown["Bank Cash"] || 0) + cashTotal;
      portfolioBreakdown.push({
        name: "Bank Cash",
        type: "CASH",
        value: cashTotal,
        valueInr: cashTotal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    let stfTotal = 0;
    for (const sh of stfHoldings) {
      if (!rowNameMatches(sh.entityName)) continue;
      const shVal = canonicalRowValue.get(`STF:${sh.id}`) || 0;
      stfTotal += shVal;
      if (shVal) {
        const en = resolveEntityNameText(sh.entityName);
        entityBreakdown[en] = (entityBreakdown[en] || 0) + shVal;
      }
    }
    if (stfTotal > 0) {
      grandTotal += stfTotal;
      typeBreakdown["Short Term Funds"] = (typeBreakdown["Short Term Funds"] || 0) + stfTotal;
      portfolioBreakdown.push({
        name: "Short Term Funds",
        type: "STF",
        value: stfTotal,
        valueInr: stfTotal,
        snapshotDate: null,
        currency: "INR",
        market: "India",
        fxRate: 1,
      });
    }

    const pendingDecisions = decisions.filter(d => d.reviewDate && new Date(d.reviewDate) <= new Date());

    const topPositions = [...allHoldings]
      .sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0))
      .slice(0, 10);

    const biggestMovers = [...allHoldings]
      .filter(h => h.gainPct !== null)
      .sort((a, b) => Math.abs(b.gainPct || 0) - Math.abs(a.gainPct || 0))
      .slice(0, 5);
    const marketPricedRows = portfolioBreakdown.filter((p) => p.valuationSource);

    const responseBody = {
      hasSnapshot: entityFilter
        ? (allHoldings.length > 0 || grandTotal > 0)
        : (allHoldings.length > 0 || piInvestments.length > 0 || peFunds.length > 0 || debtFunds.length > 0 || fixedIncomeItems.length > 0),
      totalValue: grandTotal,
      holdingsCount: allHoldings.length,
      portfolioBreakdown,
      typeBreakdown,
      entityBreakdown,
      topPositions,
      biggestMovers,
      pendingReviews: pendingDecisions.length,
      watchlistCount: watchlistItems.length,
      themesCount: themes.length,
      needsReviewCount: allHoldings.filter(h => h.needsReview).length,
      portfolioCount: entityFilter ? portfolioEntries.length : dashboardPortfolios.length,
      privateInvestmentsCount: piInvestments.length,
      fxRates,
      priceFreshness: {
        eligiblePortfolios: marketPricedRows.length,
        cachedPortfolios: marketPricedRows.filter((p) => p.valuationSource === "cached").length,
        mixedPortfolios: marketPricedRows.filter((p) => p.valuationSource === "mixed").length,
        statementPortfolios: marketPricedRows.filter((p) => p.valuationSource === "statement").length,
        staleCachedPortfolios: marketPricedRows.filter((p) => p.valuationStale && p.valuationSource !== "statement").length,
        latestMarketPriceAt: latestValuationDate(marketPricedRows.map((p) => p.priceDate)),
        refreshPending: false,
      },
    };
    phase("aggregate");
    dashboardResponseCache.set(responseCacheKey, responseBody);
    console.log(`[dashboard-timing] tenant=${tenantId} scope=${responseCacheKey} cache=miss total=${Date.now() - requestStartedAt}ms phases=${JSON.stringify(timings)}`);
    res.json(responseBody);
  });

  // ─── Performance Scorecard ───────────────────────────
  app.get("/api/performance-scorecard", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const data = await buildScorecard(tenantId);
      res.json(data);
    } catch (err: any) {
      console.error("[performance-scorecard] failed:", err?.message || err);
      res.status(500).json({ message: err?.message || "Failed to build scorecard" });
    }
  });

  // Manual PMS portfolio → catalog scheme overrides (tenant-owned). Lets users
  // pin a boutique/renamed PMS to the correct scheme when fuzzy matching misses.
  app.get("/api/pms-scheme-overrides", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try {
      const rows = await storage.getPmsSchemeOverrides(tenantId);
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({ message: err?.message || "Failed to load overrides" });
    }
  });

  // Upsert an override. tenant_id is set server-side; portfolio ownership and
  // the target scheme's existence are verified before writing.
  app.put("/api/pms-scheme-overrides", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    try {
      const portfolioId = String(req.body?.portfolioId || "");
      const schemeId = String(req.body?.schemeId || "");
      if (!portfolioId || !schemeId) {
        return res.status(400).json({ message: "portfolioId and schemeId are required" });
      }
      // Verify the portfolio belongs to the active tenant and is a PMS.
      const portfolio = await storage.getPortfolio(portfolioId);
      if (!portfolio) return res.status(404).json({ message: "Portfolio not found" });
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
      if (portfolio.type !== "PMS") {
        return res.status(400).json({ message: "Overrides only apply to PMS portfolios" });
      }
      // Verify the target scheme exists in the global catalog.
      const schemes = await storage.getPmsIndustrySchemes();
      if (!schemes.some((s) => s.id === schemeId)) {
        return res.status(404).json({ message: "Catalog scheme not found" });
      }
      const row = await storage.upsertPmsSchemeOverride({ tenantId, portfolioId, schemeId });
      invalidateScorecardCache(tenantId);
      res.json(row);
    } catch (err: any) {
      res.status(400).json({ message: err?.message || "Failed to save override" });
    }
  });

  // Clear an override, reverting the PMS back to fuzzy auto-matching.
  app.delete("/api/pms-scheme-overrides/:portfolioId", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    try {
      const portfolioId = param(req, "portfolioId");
      await storage.deletePmsSchemeOverride(tenantId, portfolioId);
      invalidateScorecardCache(tenantId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ message: err?.message || "Failed to clear override" });
    }
  });

  // ─── Mutual Fund Data ────────────────────────────────
  app.get("/api/mf/search", async (req: Request, res: Response) => {
    const q = (req.query.q as string) || "";
    if (!q.trim()) { res.json([]); return; }

    const MF_ABBREVS: Record<string, string> = {
      "pru": "prudential", "hdfc": "hdfc", "sbi": "sbi",
      "dsp": "dsp", "uti": "uti", "kotak": "kotak",
      "nipp": "nippon", "nip": "nippon", "nippon": "nippon india",
      "mot": "motilal oswal", "motilal": "motilal oswal",
      "boi": "bank of india", "ppfas": "parag parikh",
      "pp": "parag parikh", "adit": "aditya birla",
      "absl": "aditya birla sun life", "birla": "aditya birla",
      "frank": "franklin", "temp": "templeton",
      "inv": "invesco", "can": "canara robeco",
      "canara": "canara robeco", "mirae": "mirae asset",
      "quant": "quant", "tata": "tata", "axis": "axis",
      "mf": "", "fund": "", "funds": "",
    };

    const STOP_WORDS = new Set(["fund", "funds", "mf", "scheme", "plan", "growth", "direct", "idcw", "dividend", "option", "regular", "the", "and", "of", "in", "for"]);

    // Expand abbreviations in query
    const expandWords = (input: string) =>
      input.toLowerCase().split(/\s+/).map(w => MF_ABBREVS[w] !== undefined ? MF_ABBREVS[w] : w).filter(Boolean).join(" ");

    // Score a fund name against query keywords (0-1 per keyword matched)
    const scoreResult = (name: string, keywords: string[]): number => {
      const nameLower = name.toLowerCase();
      return keywords.reduce((sum, kw) => sum + (nameLower.includes(kw) ? 1 : 0), 0) / Math.max(keywords.length, 1);
    };

    // Extract meaningful keywords from query
    const rawWords = q.toLowerCase().split(/\s+/);
    const keywords = rawWords
      .map(w => MF_ABBREVS[w] !== undefined ? MF_ABBREVS[w] : w)
      .filter(w => w.length >= 3 && !STOP_WORDS.has(w));

    // Build multiple search queries to run in parallel
    const searchQueries = new Set<string>();
    searchQueries.add(q);                                        // exact user query
    searchQueries.add(expandWords(q));                           // abbreviation-expanded
    // Also search with just the distinctive keywords (skip fund house words if >3 keywords)
    if (keywords.length >= 2) {
      searchQueries.add(keywords.join(" "));
      // Try last N keywords (usually the most distinctive part of the name)
      if (keywords.length >= 3) searchQueries.add(keywords.slice(1).join(" "));
      if (keywords.length >= 4) searchQueries.add(keywords.slice(-3).join(" "));
    }

    // Run all searches in parallel
    const allResultArrays = await Promise.all([...searchQueries].map(sq => searchMutualFunds(sq)));

    // Merge and deduplicate by schemeCode
    const seen = new Map<string, { schemeCode: string; schemeName: string; fundHouse?: string; score: number }>();
    for (const results of allResultArrays) {
      for (const r of results) {
        const sc = String(r.schemeCode);
        const score = scoreResult(r.schemeName, keywords);
        const existing = seen.get(sc);
        if (!existing || score > existing.score) {
          seen.set(sc, { schemeCode: String(r.schemeCode), schemeName: r.schemeName, fundHouse: (r as any).fundHouse, score });
        }
      }
    }

    // Sort by score descending, then alphabetically
    const sorted = [...seen.values()]
      .sort((a, b) => b.score - a.score || a.schemeName.localeCompare(b.schemeName))
      .slice(0, 200)
      .map(({ schemeCode, schemeName, fundHouse }) => ({ schemeCode, schemeName, fundHouse: fundHouse ?? null }));

    res.json(sorted);
  });

  // ─── MF Research: comprehensive fund data for any fund by scheme code ───
  app.get("/api/mf/research", async (req: Request, res: Response) => {
    const schemeCode = (req.query.schemeCode as string) || "";
    const fundName = (req.query.fundName as string) || "";
    if (!schemeCode) { res.status(400).json({ message: "schemeCode required" }); return; }
    try {
      const [perf, growwDetails] = await Promise.all([
        calculateMfPerformance(schemeCode),
        fetchGrowwFundDetails(fundName || `Scheme ${schemeCode}`, schemeCode),
      ]);

      if (!perf) { res.status(404).json({ message: "No NAV data found for this scheme." }); return; }

      // Fetch top holdings if we have Groww search ID
      let holdings: any = null;
      if (growwDetails?.searchId) {
        try { holdings = await fetchMfHoldings(growwDetails.searchId); } catch {}
      }

      // Score the fund via the decision engine
      const fundInput: FundInput = {
        companyId: "",
        companyName: fundName || perf.schemeName || `Scheme ${schemeCode}`,
        schemeCode,
        portfolioName: "Research",
        entityName: null,
        currentValue: null,
        investedValue: null,
        units: null,
        purchaseDate: null,
        fundManager: growwDetails?.fundManager || null,
        managerSince: growwDetails?.managerSince || null,
        cachedReturn1y: perf.return1y,
        cachedReturn3y: perf.return3y,
        cachedReturn5y: perf.return5y,
        cachedSharpe: perf.sharpeRatio,
        cachedSortino: perf.sortinoRatio,
        cachedMaxDD: perf.maxDrawdown,
        cachedStdDev: perf.stdDeviation,
      };
      let scoreResult: any = null;
      try {
        const engineResult = await runDecisionEngine([fundInput]);
        scoreResult = engineResult.funds[0] || null;
      } catch {}

      res.json({
        schemeCode,
        schemeName: perf.schemeName || fundName,
        fundHouse: perf.fundHouse || growwDetails?.fundHouse || null,
        category: perf.category || growwDetails?.category || null,
        benchmark: perf.benchmark?.label || null,
        inceptionDate: perf.inceptionDate || null,
        fundAge: perf.fundAge || null,
        navLatest: perf.navLatest,
        navDate: perf.navDate,
        aum: growwDetails?.aum ?? null,
        expenseRatio: growwDetails?.expenseRatio ?? null,
        fundManager: growwDetails?.fundManager || null,
        managerSince: growwDetails?.managerSince || null,
        returns: {
          return6m: perf.return6m,
          return1y: perf.return1y,
          return3y: perf.return3y,
          return5y: perf.return5y,
          returnSinceInception: perf.returnSinceInception,
        },
        benchmarkReturns: perf.benchmark ? {
          label: perf.benchmark.label,
          return6m: perf.benchmark.return6m,
          return1y: perf.benchmark.return1y,
          return3y: perf.benchmark.return3y,
          return5y: perf.benchmark.return5y,
        } : null,
        risk: {
          sharpeRatio: perf.sharpeRatio,
          sortinoRatio: perf.sortinoRatio,
          stdDeviation: perf.stdDeviation,
          maxDrawdown: perf.maxDrawdown,
        },
        navHistory: perf.navHistory,
        holdings: (holdings?.holdings || []).map(h => ({
          companyName: h.companyName,
          percentage: h.corpusPct,
          sector: h.sector ?? undefined,
          instrument: h.instrument,
        })),
        portfolioDate: holdings?.portfolioDate || null,
        equityPct: holdings?.equityPct ?? null,
        debtPct: holdings?.debtPct ?? null,
        totalHoldings: holdings?.totalHoldings ?? null,
        topSectors: holdings?.topSectors ?? [],
        score: scoreResult ? {
          compositeScore: scoreResult.compositeScore,
          decision: scoreResult.decision,
          decisionLabel: scoreResult.decisionLabel,
          decisionReason: scoreResult.decisionReason,
          scoreReturns: scoreResult.scoreReturns,
          scoreSortino: scoreResult.scoreSortino,
          scoreSharpe: scoreResult.scoreSharpe,
          scoreDrawdown: scoreResult.scoreDrawdown,
          scoreDiversification: scoreResult.scoreDiversification,
          scoreCost: scoreResult.scoreCost,
          scoreAUM: scoreResult.scoreAUM,
          scoreFundAge: scoreResult.scoreFundAge,
          scoreConcentration: scoreResult.scoreConcentration,
        } : null,
      });
    } catch (err: any) {
      console.error("[mf-research] Error:", err.message);
      res.status(500).json({ message: err.message || "Research failed" });
    }
  });

  // ─── ETF Research endpoints ────────────────────────────────────────────────
  const etfResearchCache = new Map<string, { ts: number; data: any }>();
  const ETF_TTL = 10 * 60 * 1000; // 10-minute cache

  // ETF search: returns matching ETFs from Yahoo Finance
  app.get("/api/etf/search", async (req: Request, res: Response) => {
    const q = ((req.query.q as string) || "").trim();
    if (!q) { res.status(400).json({ message: "q required" }); return; }
    try {
      const result: any = await yahooFinanceRoutes.search(q, { newsCount: 0, quotesCount: 20 } as any);
      const etfs = (result.quotes || [])
        .filter((r: any) => r.quoteType === "ETF" || r.typeDisp === "ETF")
        .slice(0, 15)
        .map((r: any) => ({
          ticker: r.symbol,
          name: r.shortname || r.longname || r.symbol,
          exchange: r.exchDisp || r.exchange || null,
        }));
      res.json(etfs);
    } catch (err: any) {
      console.error("[etf-search]", err.message);
      res.status(500).json({ message: err.message });
    }
  });

  // ETF research: full profile from Yahoo Finance
  app.get("/api/etf/research", async (req: Request, res: Response) => {
    const ticker = ((req.query.ticker as string) || "").trim().toUpperCase();
    if (!ticker) { res.status(400).json({ message: "ticker required" }); return; }

    const cached = etfResearchCache.get(ticker);
    if (cached && Date.now() - cached.ts < ETF_TTL) { res.json(cached.data); return; }

    try {
      const sixYearsAgo = new Date(Date.now() - 6 * 365.25 * 24 * 60 * 60 * 1000);
      const [summaryResult, chartResult] = await Promise.allSettled([
        yahooFinanceRoutes.quoteSummary(ticker, {
          modules: ["price", "summaryDetail", "fundProfile", "topHoldings", "defaultKeyStatistics"] as any,
        }),
        yahooFinanceRoutes.chart(ticker, {
          period1: sixYearsAgo,
          period2: new Date(),
          interval: "1wk" as any,
        }),
      ]);

      const s: any = summaryResult.status === "fulfilled" ? summaryResult.value : null;
      const c: any = chartResult.status === "fulfilled" ? chartResult.value : null;
      if (!s) { res.status(404).json({ message: "ETF not found on Yahoo Finance" }); return; }

      const price = s.price || {};
      const sd = s.summaryDetail || {};
      const fp = s.fundProfile || {};
      const th = s.topHoldings || {};
      const ks = s.defaultKeyStatistics || {};

      const quotes: any[] = (c?.quotes || []).filter((q: any) => q.close != null);
      const currentPrice: number = price.regularMarketPrice ?? (quotes.at(-1)?.close ?? null);

      // Compute return from chart data for a given number of days back (with ≤45-day gap tolerance)
      function chartReturn(daysBack: number): number | null {
        if (!quotes.length || !currentPrice) return null;
        const targetMs = Date.now() - daysBack * 24 * 60 * 60 * 1000;
        let best: any = null;
        for (const q of quotes) {
          const qms = typeof q.date === "number" ? q.date * 1000 : new Date(q.date).getTime();
          if (qms <= targetMs) best = { ...q, ms: qms };
          else break;
        }
        if (!best || !best.close) return null;
        const gapDays = (targetMs - best.ms) / (24 * 60 * 60 * 1000);
        if (gapDays > 45) return null;
        return ((currentPrice - best.close) / best.close) * 100;
      }

      const ytdDays = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 1).getTime()) / (24 * 60 * 60 * 1000));

      // Price history for chart (weekly, sampled)
      const priceHistory = quotes.map((q: any) => ({
        date: typeof q.date === "number" ? new Date(q.date * 1000).toISOString().slice(0, 10) : q.date,
        close: q.close,
      }));

      // Holdings
      const holdings = (th.holdings || []).slice(0, 25).map((h: any) => ({
        ticker: h.symbol || null,
        name: h.holdingName || h.symbol || "—",
        pct: h.holdingPercent != null ? h.holdingPercent * 100 : null,
      }));

      // Sector weights
      const sectorWeights = (th.sectorWeightings || [])
        .map((sw: any) => {
          const entries = Object.entries(sw).filter(([k]) => k !== "realestate" || true);
          const [sector, pct] = entries[0] || [];
          return { sector: sector as string, pct: pct != null ? (pct as number) * 100 : null };
        })
        .filter((s: any) => s.sector && s.pct != null && s.pct > 0)
        .sort((a: any, b: any) => b.pct - a.pct);

      // Also try pre-computed returns from Yahoo if chart data is thin
      const return1y = chartReturn(365) ?? (ks.oneYearReturn != null ? ks.oneYearReturn * 100 : null);
      const return3y = chartReturn(365 * 3) ?? (ks.threeYearAverageReturn != null ? ks.threeYearAverageReturn * 100 : null);
      const return5y = chartReturn(365 * 5) ?? (ks.fiveYearAverageReturn != null ? ks.fiveYearAverageReturn * 100 : null);

      const payload = {
        ticker,
        name: price.longName || price.shortName || ticker,
        exchange: price.exchangeName || null,
        currency: price.currency || "USD",
        currentPrice,
        previousClose: price.regularMarketPreviousClose ?? null,
        dayChange: price.regularMarketChange ?? null,
        dayChangePct: price.regularMarketChangePercent != null ? price.regularMarketChangePercent * 100 : null,
        dayHigh: price.regularMarketDayHigh ?? null,
        dayLow: price.regularMarketDayLow ?? null,
        week52High: sd.fiftyTwoWeekHigh ?? null,
        week52Low: sd.fiftyTwoWeekLow ?? null,
        volume: price.regularMarketVolume ?? null,
        aum: sd.totalAssets ?? fp.totalNetAssets ?? null,
        expenseRatio: fp.annualReportExpenseRatio ?? null,
        yieldPct: sd.yield != null ? sd.yield * 100 : null,
        category: fp.categoryName ?? null,
        fundFamily: fp.family ?? null,
        inceptionDate: fp.fundInceptionDate ?? null,
        beta: sd.beta ?? ks.beta3Year ?? null,
        returns: {
          return1m: chartReturn(30),
          return6m: chartReturn(182),
          returnYtd: chartReturn(ytdDays),
          return1y,
          return3y,
          return5y,
        },
        holdings,
        sectorWeights,
        priceHistory,
      };

      etfResearchCache.set(ticker, { ts: Date.now(), data: payload });
      res.json(payload);
    } catch (err: any) {
      console.error("[etf-research]", err.message);
      res.status(500).json({ message: err.message });
    }
  });

  // ETF compare: lightweight multi-ticker summary (no chart history, fast)
  const etfCompareCache = new Map<string, { ts: number; data: any }>();
  const ETF_COMPARE_TTL = 15 * 60 * 1000;

  // Helper: compute point-in-time return from an array of {date,close} closes
  function etfChartReturn(closes: { date: Date; close: number }[], cutoff: Date): number | null {
    if (closes.length === 0) return null;
    const latest = closes[closes.length - 1];
    // find the last close ON or BEFORE cutoff
    const ref = [...closes].reverse().find(c => c.date <= cutoff);
    if (!ref || ref.close === 0) return null;
    return ((latest.close - ref.close) / ref.close) * 100;
  }

  // Helper: annualised CAGR between two closes
  function etfCagr(from: number, to: number, years: number): number | null {
    if (from <= 0 || years <= 0) return null;
    return (Math.pow(to / from, 1 / years) - 1) * 100;
  }

  app.get("/api/etf/compare", async (req: Request, res: Response) => {
    const tickers = ((req.query.tickers as string) || "")
      .split(",").map(t => t.trim().toUpperCase()).filter(Boolean).slice(0, 12);
    if (tickers.length === 0) { res.status(400).json({ message: "tickers required" }); return; }

    const cacheKey = tickers.join(",");
    const cached = etfCompareCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < ETF_COMPARE_TTL) { res.json(cached.data); return; }

    try {
      const settled = await Promise.allSettled(tickers.map(async ticker => {
        const s = await yahooFinanceRoutes.quoteSummary(ticker, {
          modules: ["price", "summaryDetail", "fundProfile", "defaultKeyStatistics"] as any,
        }) as any;

        const price = s.price || {};
        const sd = s.summaryDetail || {};
        const fp = s.fundProfile || {};
        const ks = s.defaultKeyStatistics || {};

        let returnYtd: number | null   = ks.ytdReturn != null ? ks.ytdReturn * 100 : null;
        let return1y: number | null    = ks.oneYearReturn != null ? ks.oneYearReturn * 100 : null;
        let return3y: number | null    = ks.threeYearAverageReturn != null ? ks.threeYearAverageReturn * 100 : null;
        let return5y: number | null    = ks.fiveYearAverageReturn != null ? ks.fiveYearAverageReturn * 100 : null;

        // Pre-computed stats are often absent for Indian / non-US ETFs.
        // Fall back to computing from 5-year weekly chart data.
        if (returnYtd == null && return1y == null && return3y == null && return5y == null) {
          try {
            const fiveYearsAgo = new Date();
            fiveYearsAgo.setFullYear(fiveYearsAgo.getFullYear() - 5);
            const chart = await yahooFinanceRoutes.chart(ticker, {
              period1: fiveYearsAgo,
              interval: "1wk" as any,
            }) as any;

            const closes: { date: Date; close: number }[] = (chart.quotes || [])
              .filter((q: any) => q.close != null)
              .map((q: any) => ({ date: new Date(q.date), close: q.close as number }));

            if (closes.length > 0) {
              const now = new Date();
              const latest = closes[closes.length - 1];

              // YTD: from Jan 1 of current year
              const jan1 = new Date(now.getFullYear(), 0, 1);
              returnYtd = etfChartReturn(closes, jan1);

              // 1Y: 1 year ago
              const oneYearAgo = new Date(now);
              oneYearAgo.setFullYear(now.getFullYear() - 1);
              return1y = etfChartReturn(closes, oneYearAgo);

              // 3Y annualised CAGR
              const threeYearsAgo = new Date(now);
              threeYearsAgo.setFullYear(now.getFullYear() - 3);
              const ref3y = [...closes].reverse().find(c => c.date <= threeYearsAgo);
              if (ref3y) return3y = etfCagr(ref3y.close, latest.close, 3);

              // 5Y annualised CAGR
              const fiveYrsAgo2 = new Date(now);
              fiveYrsAgo2.setFullYear(now.getFullYear() - 5);
              const ref5y = [...closes].reverse().find(c => c.date <= fiveYrsAgo2);
              if (ref5y) return5y = etfCagr(ref5y.close, latest.close, 5);
            }
          } catch (chartErr: any) {
            console.warn(`[etf-compare] chart fallback failed for ${ticker}:`, chartErr.message);
          }
        }

        return {
          ticker,
          name: price.longName || price.shortName || ticker,
          exchange: price.exchangeName || null,
          currency: price.currency || "USD",
          currentPrice: price.regularMarketPrice ?? null,
          dayChangePct: price.regularMarketChangePercent != null
            ? price.regularMarketChangePercent * 100 : null,
          aum: sd.totalAssets ?? fp.totalNetAssets ?? null,
          expenseRatio: fp.annualReportExpenseRatio ?? null,
          yieldPct: sd.yield != null ? sd.yield * 100 : null,
          category: fp.categoryName ?? null,
          returnYtd,
          return1y,
          return3y,
          return5y,
          week52High: sd.fiftyTwoWeekHigh ?? null,
          week52Low: sd.fiftyTwoWeekLow ?? null,
        };
      }));

      const funds = settled
        .filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled")
        .map(r => r.value);

      const payload = { funds };
      etfCompareCache.set(cacheKey, { ts: Date.now(), data: payload });
      res.json(payload);
    } catch (err: any) {
      console.error("[etf-compare]", err.message);
      res.status(500).json({ message: err.message });
    }
  });

  // ── Debt Research: live fund data per debt MF category ──────────────────
  const debtCategoryCache = new Map<string, { data: any; ts: number }>();
  const DEBT_CATEGORY_TTL = 2 * 60 * 60 * 1000; // 2 hours

  const DEBT_CATEGORY_QUERIES: Record<string, string> = {
    "overnight":       "overnight fund direct growth",
    "liquid":          "liquid direct growth",
    "money-market":    "money market fund direct growth",
    "ultra-short":     "ultra short duration direct growth",
    "low-duration":    "low duration direct growth",
    "short-duration":  "short duration debt direct growth",
    "medium-duration": "medium duration direct growth",
    "medium-long":     "medium to long duration direct growth",
    "long-duration":   "long duration fund direct growth",
    "dynamic-bond":    "dynamic bond fund direct growth",
    "corporate-bond":  "corporate bond direct growth",
    "banking-psu":     "banking psu debt direct growth",
    "floater":         "floater fund direct growth",
    "gilt":            "gilt direct growth",
    "credit-risk":     "credit risk fund direct growth",
  };

  app.get("/api/debt-research/category-funds", async (req: Request, res: Response) => {
    const categoryId = ((req.query.categoryId as string) || "").trim();
    if (!categoryId || !DEBT_CATEGORY_QUERIES[categoryId]) {
      res.status(400).json({ message: "Invalid categoryId" }); return;
    }

    const cached = debtCategoryCache.get(categoryId);
    if (cached && Date.now() - cached.ts < DEBT_CATEGORY_TTL) { res.json(cached.data); return; }

    const query = DEBT_CATEGORY_QUERIES[categoryId];
    try {
      const allMatches = await searchMutualFunds(query);
      let candidates = allMatches.filter(s => /direct/i.test(s.schemeName) && /growth/i.test(s.schemeName));
      if (candidates.length === 0) candidates = allMatches;
      candidates = candidates.slice(0, 10);

      const CONCURRENCY = 4;
      const results: any[] = [];
      for (let i = 0; i < candidates.length; i += CONCURRENCY) {
        const batch = candidates.slice(i, i + CONCURRENCY);
        const settled = await Promise.allSettled(
          batch.map(async (scheme) => {
            const [perfRes, growwRes] = await Promise.allSettled([
              calculateMfPerformance(String(scheme.schemeCode), 0),
              fetchGrowwFundDetails(scheme.schemeName, String(scheme.schemeCode)).catch(() => null),
            ]);
            const p = perfRes.status === "fulfilled" ? perfRes.value : null;
            const g = growwRes.status === "fulfilled" ? growwRes.value : null;
            if (!p) return null;
            return {
              schemeCode: String(scheme.schemeCode),
              schemeName: scheme.schemeName,
              fundHouse: scheme.fundHouse || p.fundHouse || null,
              navLatest: p.navLatest,
              navDate: p.navDate,
              return1y: p.return1y,
              return3y: p.return3y,
              return5y: p.return5y,
              returnSinceInception: p.returnSinceInception,
              aum: g?.aum ?? null,
              expenseRatio: g?.expenseRatio ?? null,
              ytm: g?.ytm ?? null,
              modifiedDuration: g?.modifiedDuration ?? null,
              averageMaturity: g?.averageMaturity ?? null,
              categoryAvgReturn1y: g?.categoryAvgReturn1y ?? null,
              categoryAvgReturn3y: g?.categoryAvgReturn3y ?? null,
            };
          })
        );
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value) results.push(r.value);
        }
      }

      // Sort by AUM descending (largest, most established funds first)
      results.sort((a, b) => (b.aum ?? 0) - (a.aum ?? 0));

      const payload = { categoryId, funds: results, fetchedAt: new Date().toISOString() };
      debtCategoryCache.set(categoryId, { data: payload, ts: Date.now() });
      res.json(payload);
    } catch (err: any) {
      console.error("[debt-category-funds]", err.message);
      res.status(500).json({ message: err.message || "Failed to fetch category funds" });
    }
  });

  // ── Thematic Screener: search + rank all matching funds by performance ──
  const screenerCache = new Map<string, { ts: number; data: any }>();
  const SCREENER_TTL = 30 * 60 * 1000;

  app.get("/api/mf/screener", async (req: Request, res: Response) => {
    const q = ((req.query.q as string) || "").trim();
    const limit = Math.min(parseInt((req.query.limit as string) || "30"), 50);
    if (!q || q.length < 2) { res.status(400).json({ message: "Query must be at least 2 characters" }); return; }

    const cacheKey = `${q.toLowerCase()}:${limit}`;
    const cached = screenerCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < SCREENER_TTL) { res.json(cached.data); return; }

    try {
      const allMatches = await searchMutualFunds(q);

      // Prefer Direct + Growth plans; fall back progressively
      let candidates = allMatches.filter(s => /direct/i.test(s.schemeName) && /growth/i.test(s.schemeName));
      if (candidates.length === 0) candidates = allMatches.filter(s => /direct/i.test(s.schemeName));
      if (candidates.length === 0) candidates = allMatches;
      candidates = candidates.slice(0, limit);

      if (candidates.length === 0) { res.json({ query: q, funds: [], total: 0 }); return; }

      // Fetch performance in parallel with concurrency=6 batches
      const CONCURRENCY = 6;
      const results: any[] = [];

      for (let i = 0; i < candidates.length; i += CONCURRENCY) {
        const batch = candidates.slice(i, i + CONCURRENCY);
        const settled = await Promise.allSettled(
          batch.map(async (scheme) => {
            const [perf, growwDetails] = await Promise.allSettled([
              calculateMfPerformance(scheme.schemeCode),
              fetchGrowwFundDetails(scheme.schemeName, scheme.schemeCode).catch(() => null),
            ]);
            const p = perf.status === "fulfilled" ? perf.value : null;
            const g = growwDetails.status === "fulfilled" ? growwDetails.value : null;
            if (!p) return null;
            return {
              schemeCode: scheme.schemeCode,
              schemeName: scheme.schemeName,
              fundHouse: scheme.fundHouse || p.fundHouse || null,
              category: p.category || null,
              fundAge: p.fundAge || null,
              navDate: p.navDate || null,
              aum: (g as any)?.aum ?? null,
              expenseRatio: (g as any)?.expenseRatio ?? null,
              return6m: p.return6m,
              return1y: p.return1y,
              return3y: p.return3y,
              return5y: p.return5y,
              returnSinceInception: p.returnSinceInception,
              sharpeRatio: p.sharpeRatio,
              sortinoRatio: p.sortinoRatio,
              stdDeviation: p.stdDeviation,
              maxDrawdown: p.maxDrawdown,
            };
          })
        );
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value) results.push(r.value);
        }
      }

      // Default sort: 1Y return descending
      results.sort((a, b) => (b.return1y ?? -999) - (a.return1y ?? -999));

      const payload = { query: q, funds: results, total: results.length };
      screenerCache.set(cacheKey, { ts: Date.now(), data: payload });
      res.json(payload);
    } catch (err: any) {
      console.error("[mf-screener]", err.message);
      res.status(500).json({ message: err.message || "Screener failed" });
    }
  });

  app.post("/api/mf/research-add", async (req: Request, res: Response) => {
    try {
      const { schemeName, schemeCode } = req.body;
      if (!schemeName || !schemeCode) {
        res.status(400).json({ message: "schemeName and schemeCode are required" });
        return;
      }

      const allCompanies = await storage.getCompanies();
      let company = allCompanies.find((c: any) =>
        c.name.toLowerCase() === schemeName.toLowerCase() ||
        c.name.toLowerCase().replace(/\s+/g, " ") === schemeName.toLowerCase().replace(/\s+/g, " ")
      );

      if (!company) {
        company = await storage.createCompany({
          name: schemeName,
          ticker: null,
          exchange: null,
          market: "India",
          currency: "INR",
          sector: "Mutual Fund",
        });
      }

      await storage.upsertMutualFundData({
        companyId: company.id,
        schemeCode: String(schemeCode),
        fundHouse: null,
        category: null,
      });

      try {
        const perf = await calculateMfPerformance(String(schemeCode));
        if (perf) {
          const updateData: any = { companyId: company.id };
          if (perf.navLatest) updateData.navLatest = perf.navLatest;
          if (perf.return1y != null) updateData.return1y = perf.return1y;
          if (perf.return3y != null) updateData.return3y = perf.return3y;
          if (perf.return5y != null) updateData.return5y = perf.return5y;
          if ((perf as any).returnSinceInception != null) updateData.returnSinceInception = (perf as any).returnSinceInception;
          if ((perf as any).sharpeRatio != null) updateData.sharpeRatio = (perf as any).sharpeRatio;
          if ((perf as any).sortinoRatio != null) updateData.sortinoRatio = (perf as any).sortinoRatio;
          if ((perf as any).maxDrawdown != null) updateData.maxDrawdown = (perf as any).maxDrawdown;
          if ((perf as any).stdDev1y != null) updateData.stdDev = (perf as any).stdDev1y;
          await storage.upsertMutualFundData(updateData);
        }
      } catch (perfErr) {
        console.warn("[mf-research] Performance fetch error (non-fatal):", (perfErr as any).message);
      }

      try {
        const details = await fetchGrowwFundDetails(schemeName, String(schemeCode));
        if (details) {
          const updateData: any = { companyId: company.id };
          if (details.fundManager) updateData.fundManager = details.fundManager;
          if (details.aum != null) updateData.aum = details.aum;
          if (details.expenseRatio != null) updateData.expenseRatio = details.expenseRatio;
          if (details.exitLoad) updateData.exitLoad = details.exitLoad;
          if (details.fundHouse) updateData.fundHouse = details.fundHouse;
          if (details.category) updateData.category = details.category;
          if (details.subCategory) updateData.subCategory = details.subCategory;
          if (details.benchmark) updateData.benchmark = details.benchmark;
          if (details.launchDate) updateData.launchDate = details.launchDate;
          await storage.upsertMutualFundData(updateData);
        }
      } catch (detailsErr) {
        console.warn("[mf-research] Details fetch error (non-fatal):", (detailsErr as any).message);
      }

      const finalMfData = await storage.getMutualFundData(company.id);
      res.json({ company, mfData: finalMfData });
    } catch (err: any) {
      console.error("[mf-research-add] Error:", err);
      res.status(500).json({ message: err.message || "Failed to add fund for research" });
    }
  });

  app.post("/api/equity/research-add", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { name, ticker, exchange, market, currency } = req.body;
      if (!name || !ticker) {
        res.status(400).json({ message: "name and ticker are required" });
        return;
      }

      const allCompanies = await storage.getCompanies();
      let company = allCompanies.find((c: any) =>
        c.ticker === ticker ||
        c.name.toLowerCase().replace(/\s+/g, " ") === name.toLowerCase().replace(/\s+/g, " ")
      );

      if (!company) {
        company = await storage.createCompany({
          name,
          ticker,
          exchange: exchange || null,
          market: market || "India",
          currency: currency || "INR",
          sector: null,
        });
      } else if (!company.ticker && ticker) {
        await storage.updateCompany(company.id, { ticker });
        company = { ...company, ticker };
      }

      await storage.addResearchedEquity(company.id, getUserId(req), tenantId);

      res.json({ company });
    } catch (err: any) {
      console.error("[equity-research-add] Error:", err);
      res.status(500).json({ message: err.message || "Failed to add equity for research" });
    }
  });

  app.delete("/api/equity/research-remove/:companyId", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const companyId = param(req, "companyId");
      await storage.removeResearchedEquity(companyId, undefined, tenantId);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/mf-data/bulk", async (req: Request, res: Response) => {
    try {
      const allMfData = await storage.getAllMutualFundData();
      res.json(allMfData);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/mf-data/top-ranked", async (_req: Request, res: Response) => {
    try {
      const topFunds = await fetchMarketTopFunds();
      res.json(topFunds);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/mf-data/benchmark", async (_req: Request, res: Response) => {
    try {
      const benchmark = await calculateBenchmarkReturns();
      res.json(benchmark);
    } catch (err: any) {
      console.error("Benchmark fetch error:", err.message);
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/mf-data/bulk-refresh", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      const mfPortfolios = allPortfolios.filter((p: any) => p.type === "MUTUAL_FUND");
      if (mfPortfolios.length === 0) {
        res.json({ refreshed: 0, total: 0, results: [] });
        return;
      }

      const allSnapshots = await storage.getSnapshotsByTenantId(tenantId);
      const allCompanies = await storage.getCompanies();
      const companyByName: Record<string, any> = {};
      allCompanies.forEach((c: any) => { companyByName[c.name.toLowerCase()] = c; });

      const latestSnapshotByPortfolio: Record<string, any> = {};
      for (const s of allSnapshots) {
        if (!s.portfolioId) continue;
        const existing = latestSnapshotByPortfolio[s.portfolioId];
        if (!existing || new Date(s.createdAt).getTime() > new Date(existing.createdAt).getTime()) {
          latestSnapshotByPortfolio[s.portfolioId] = s;
        }
      }

      const mfCompanyIds = new Set<string>();
      for (const portfolio of mfPortfolios) {
        const snap = latestSnapshotByPortfolio[portfolio.id];
        if (!snap) continue;
        const holdings = await storage.getHoldingsBySnapshot(snap.id);
        for (const h of holdings) {
          if (isNonResearchable(h.companyName)) continue;
          const company = companyByName[h.companyName.toLowerCase()];
          if (company) mfCompanyIds.add(company.id);
        }
      }

      const existingMfData = await storage.getAllMutualFundData();
      const existingMap = new Map<string, any>();
      existingMfData.forEach((d: any) => existingMap.set(d.companyId, d));

      const toRefresh: { id: string; name: string }[] = [];
      for (const cid of Array.from(mfCompanyIds)) {
        const existing = existingMap.get(cid);
        if (!existing || !existing.schemeCode || !existing.navLatest) {
          const company = allCompanies.find((c: any) => c.id === cid);
          if (company) toRefresh.push({ id: cid, name: company.name });
        }
      }

      const results: { companyId: string; name: string; status: string }[] = [];
      const BATCH_SIZE = 3;
      for (let i = 0; i < toRefresh.length; i += BATCH_SIZE) {
        const batch = toRefresh.slice(i, i + BATCH_SIZE);
        await Promise.all(batch.map(async (item) => {
          try {
            let existing = existingMap.get(item.id);
            let schemeCode = existing?.schemeCode;

            if (!schemeCode) {
              const match = await searchAndMatchScheme(item.name);
              if (match) {
                schemeCode = String(match.schemeCode);
                await storage.upsertMutualFundData({
                  companyId: item.id,
                  schemeCode,
                  fundHouse: null,
                  category: null,
                });
              }
            }

            if (!schemeCode) {
              results.push({ companyId: item.id, name: item.name, status: "no_scheme" });
              return;
            }

            const perf = await calculateMfPerformance(schemeCode);
            if (!perf) {
              results.push({ companyId: item.id, name: item.name, status: "no_data" });
              return;
            }

            let returnSinceInception: number | null = null;
            const existingData = existingMap.get(item.id);
            const purchaseDateForCalc = existingData?.manualPurchaseDate;
            if (purchaseDateForCalc && perf.navLatest && schemeCode) {
              returnSinceInception = await calculateReturnSinceInceptionAsync(schemeCode, purchaseDateForCalc, perf.navLatest);
            }

            await storage.upsertMutualFundData({
              companyId: item.id,
              schemeCode,
              fundHouse: perf.fundHouse || null,
              category: perf.category || null,
              navLatest: perf.navLatest,
              return1y: perf.return1y,
              return3y: perf.return3y,
              return5y: perf.return5y,
              returnSinceInception,
              sharpeRatio: perf.sharpeRatio,
              stdDeviation: perf.stdDeviation,
              maxDrawdown: perf.maxDrawdown,
              return6m: perf.return6m,
            });

            results.push({ companyId: item.id, name: item.name, status: "refreshed" });
          } catch (err: any) {
            console.error(`[mf-bulk-refresh] Error for ${item.name}:`, err.message);
            results.push({ companyId: item.id, name: item.name, status: "error" });
          }
        }));
      }

      const refreshedMfData = await storage.getAllMutualFundData();

      const needsGrowwPopulation = refreshedMfData.filter((d: any) =>
        d.companyId && mfCompanyIds.has(d.companyId) && (!d.categoryRank || !d.fundManager)
      );
      for (let i = 0; i < needsGrowwPopulation.length; i += BATCH_SIZE) {
        const batch = needsGrowwPopulation.slice(i, i + BATCH_SIZE);
        await Promise.all(batch.map(async (d: any) => {
          try {
            const company = allCompanies.find((c: any) => c.id === d.companyId);
            if (!company) return;
            const growwDetails = await fetchGrowwFundDetails(company.name, d.schemeCode || undefined);
            if (!growwDetails) return;

            const updateData: any = { companyId: d.companyId };
            if (growwDetails.fundManager && !d.fundManager) updateData.fundManager = growwDetails.fundManager;
            if (growwDetails.aum != null) updateData.aum = growwDetails.aum;
            if (growwDetails.expenseRatio != null && !d.expenseRatio) updateData.expenseRatio = growwDetails.expenseRatio;
            if (growwDetails.exitLoad && !d.exitLoad) updateData.exitLoad = growwDetails.exitLoad;
            if (growwDetails.fundHouse && !d.fundHouse) updateData.fundHouse = growwDetails.fundHouse;
            if (growwDetails.category && !d.category) updateData.category = growwDetails.category;
            if (growwDetails.subCategory && !d.subCategory) updateData.subCategory = growwDetails.subCategory;
            if (growwDetails.benchmark && !d.benchmark) updateData.benchmark = growwDetails.benchmark;
            if (growwDetails.launchDate && !d.launchDate) updateData.launchDate = growwDetails.launchDate;
            if (growwDetails.categoryRank1y != null) updateData.categoryRank = growwDetails.categoryRank1y;

            const outlookParts: string[] = [];
            if (growwDetails.categoryRank1y != null) {
              outlookParts.push(`1Y Rank: #${growwDetails.categoryRank1y}${growwDetails.categoryRank3y != null ? ` | 3Y Rank: #${growwDetails.categoryRank3y}` : ""}${growwDetails.categoryRank5y != null ? ` | 5Y Rank: #${growwDetails.categoryRank5y}` : ""}`);
            }
            if (growwDetails.analysisPros.length > 0) {
              outlookParts.push("Strengths: " + growwDetails.analysisPros.join("; "));
            }
            if (growwDetails.analysisCons.length > 0) {
              outlookParts.push("Watchouts: " + growwDetails.analysisCons.join("; "));
            }
            if (outlookParts.length > 0 && !d.categoryOutlook) {
              updateData.categoryOutlook = outlookParts.join("\n");
            }

            await storage.upsertMutualFundData(updateData);
            // Auto-track manager history
            if (growwDetails.fundManager) {
              storage.upsertMfManagerCurrent(d.companyId, growwDetails.fundManager, growwDetails.managerSince || null, "groww").catch(() => {});
            }
          } catch (err: any) {
            console.error(`[mf-bulk-refresh] Groww populate error for ${d.companyId}:`, err.message);
          }
        }));
      }

      const needsInceptionCalc = refreshedMfData.filter((d: any) =>
        d.schemeCode && d.manualPurchaseDate && d.navLatest && d.returnSinceInception == null
      );
      for (const d of needsInceptionCalc) {
        try {
          const sinceInception = await calculateReturnSinceInceptionAsync(d.schemeCode!, d.manualPurchaseDate!, d.navLatest!);
          if (sinceInception !== null) {
            await storage.upsertMutualFundData({
              companyId: d.companyId,
              schemeCode: d.schemeCode,
              returnSinceInception: sinceInception,
            });
          }
        } catch (err: any) {
          console.error(`[mf-bulk-refresh] Inception calc error for ${d.companyId}:`, err.message);
        }
      }

      const allMfDataFinal = await storage.getAllMutualFundData();
      res.json({
        refreshed: results.filter(r => r.status === "refreshed").length,
        total: mfCompanyIds.size,
        results,
        data: allMfDataFinal,
      });
    } catch (err: any) {
      console.error("[mf-bulk-refresh] Error:", err.message);
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/companies/:id/mf-data", async (req: Request, res: Response) => {
    const companyId = param(req, "id");
    const data = await storage.getMutualFundData(companyId);
    res.json(data || null);
  });

  app.post("/api/companies/:id/mf-data", async (req: Request, res: Response) => {
    const companyId = param(req, "id");
    const data = await storage.upsertMutualFundData({ ...req.body, companyId });
    res.json(data);
  });

  app.get("/api/companies/:id/mf-fund-details", async (req: Request, res: Response) => {
    try {
      const companyId = param(req, "id");
      const company = await storage.getCompany(companyId);
      if (!company) { res.status(404).json({ message: "Company not found" }); return; }

      const existing = await storage.getMutualFundData(companyId);
      const schemeCode = existing?.schemeCode || undefined;
      const schemeName = company.name;

      const details = await fetchGrowwFundDetails(schemeName, schemeCode);
      if (!details) {
        res.json({ error: "not_found", message: "Could not find fund details" });
        return;
      }

      res.json(details);
    } catch (err) {
      console.error("Fund details fetch error:", err);
      res.status(500).json({ message: "Failed to fetch fund details" });
    }
  });

  app.get("/api/companies/:id/mf-holdings", async (req: Request, res: Response) => {
    try {
      const companyId = param(req, "id");
      const company = await storage.getCompany(companyId);
      if (!company) { res.status(404).json({ message: "Company not found" }); return; }

      const existing = await storage.getMutualFundData(companyId);
      const schemeCode = existing?.schemeCode || undefined;
      const schemeName = company.name;

      const isEtf = /\bETF\b/i.test(schemeName);
      const details = await fetchGrowwFundDetails(schemeName, schemeCode);
      if (!details?.searchId) {
        res.json({
          error: "not_found",
          message: isEtf
            ? "ETF portfolio data is not available via Groww. ETFs track their underlying index — holdings mirror the index composition."
            : "Could not find fund on Groww"
        });
        return;
      }

      let holdings = await fetchMfHoldings(details.searchId);
      if (!holdings) {
        res.json({ error: "no_holdings", message: "No holdings data available for this fund." });
        return;
      }

      let holdingsSource: "exact" | "approximate" = "exact";
      let sourceNote: string | undefined;

      if (isEtf && details.searchId && !details.searchId.toLowerCase().includes(schemeName.toLowerCase().replace(/\s+/g, "-").replace(/etf/gi, "").replace(/-+/g, "-").replace(/^-|-$/g, ""))) {
        holdingsSource = "approximate";
        sourceNote = "Holdings shown are from a similar index-tracking fund, as ETF portfolio data is not directly available.";
      }

      if (holdings.holdings.length <= 2 && holdings.holdings.some((h: any) => /\bETF\b/i.test(h.companyName))) {
        const etfHolding = holdings.holdings.find((h: any) => /\bETF\b/i.test(h.companyName));
        if (etfHolding) {
          try {
            const etfName = etfHolding.companyName
              .replace(/\bETF\b/gi, "")
              .replace(/\s*-\s*(Growth|IDCW|Dividend)\s*$/i, "")
              .replace(/\s+/g, " ").trim();
            const etfSchemeSearch = await fetchGrowwFundDetails(etfName + " Index Fund Direct Growth");
            if (etfSchemeSearch?.searchId) {
              const underlyingHoldings = await fetchMfHoldings(etfSchemeSearch.searchId);
              if (underlyingHoldings && underlyingHoldings.holdings.length > 1) {
                holdings = {
                  ...underlyingHoldings,
                  portfolioDate: holdings.portfolioDate || underlyingHoldings.portfolioDate,
                };
                holdingsSource = "approximate";
                sourceNote = "Holdings shown are from the underlying index fund, as direct ETF portfolio data is not available.";
              }
            }
          } catch {}
        }
      }

      res.json({ ...holdings, holdingsSource, sourceNote });
    } catch (err) {
      console.error("MF holdings fetch error:", err);
      res.status(500).json({ message: "Failed to fetch fund holdings" });
    }
  });

  app.post("/api/companies/:id/mf-auto-populate", async (req: Request, res: Response) => {
    try {
      const companyId = param(req, "id");
      const company = await storage.getCompany(companyId);
      if (!company) { res.status(404).json({ message: "Company not found" }); return; }

      const existing = await storage.getMutualFundData(companyId);
      const schemeCode = existing?.schemeCode || undefined;

      const details = await fetchGrowwFundDetails(company.name, schemeCode);
      if (!details) {
        res.json({ error: "not_found", message: "Could not find fund details online" });
        return;
      }

      const updateData: any = { companyId };
      if (details.fundManager && !existing?.fundManager) updateData.fundManager = details.fundManager;
      if (details.aum != null) updateData.aum = details.aum;
      if (details.expenseRatio != null && !existing?.expenseRatio) updateData.expenseRatio = details.expenseRatio;
      if (details.exitLoad && !existing?.exitLoad) updateData.exitLoad = details.exitLoad;
      if (details.fundHouse && !existing?.fundHouse) updateData.fundHouse = details.fundHouse;
      if (details.category && !existing?.category) updateData.category = details.category;
      if (details.subCategory && !existing?.subCategory) updateData.subCategory = details.subCategory;
      if (details.benchmark && !existing?.benchmark) updateData.benchmark = details.benchmark;
      if (details.launchDate && !existing?.launchDate) updateData.launchDate = details.launchDate;

      if (details.categoryRank1y != null) updateData.categoryRank = details.categoryRank1y;

      const outlookParts: string[] = [];
      if (details.categoryRank1y != null) {
        outlookParts.push(`1Y Rank: #${details.categoryRank1y}${details.categoryRank3y != null ? ` | 3Y Rank: #${details.categoryRank3y}` : ""}${details.categoryRank5y != null ? ` | 5Y Rank: #${details.categoryRank5y}` : ""}`);
      }
      if (details.analysisPros.length > 0) {
        outlookParts.push("Strengths: " + details.analysisPros.join("; "));
      }
      if (details.analysisCons.length > 0) {
        outlookParts.push("Watchouts: " + details.analysisCons.join("; "));
      }
      if (outlookParts.length > 0 && !existing?.categoryOutlook) {
        updateData.categoryOutlook = outlookParts.join("\n");
      }

      const saved = await storage.upsertMutualFundData(updateData);
      // Auto-track manager history
      if (details.fundManager) {
        storage.upsertMfManagerCurrent(companyId, details.fundManager, details.managerSince || null, "groww").catch(() => {});
      }
      res.json({ saved, fetched: details });
    } catch (err) {
      console.error("Auto-populate error:", err);
      res.status(500).json({ message: "Failed to auto-populate fund details" });
    }
  });

  // ─── MF Manager History routes ─────────────────────────────────────────────
  app.get("/api/mf-manager-history/:companyId", async (req: Request, res: Response) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Unauthorized" });
    try {
      const entries = await storage.getMfManagerHistory(req.params.companyId);
      res.json(entries);
    } catch (err) {
      res.status(500).json({ message: "Failed to fetch manager history" });
    }
  });

  // mf_manager_history is global reference data (no tenant_id). System admin only.
  app.post("/api/mf-manager-history", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    try {
      const { companyId, managerName, startDate, endDate, isCurrent, notes } = req.body;
      if (!companyId || !managerName) return res.status(400).json({ message: "companyId and managerName are required" });
      const entry = await storage.addMfManagerHistoryEntry({
        companyId,
        managerName: managerName.trim(),
        startDate: startDate || null,
        endDate: endDate || null,
        isCurrent: !!isCurrent,
        source: "manual",
        notes: notes || null,
      });
      res.json(entry);
    } catch (err) {
      res.status(500).json({ message: "Failed to add manager history entry" });
    }
  });

  app.delete("/api/mf-manager-history/:id", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    try {
      await storage.deleteMfManagerHistoryEntry(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ message: "Failed to delete manager history entry" });
    }
  });

  app.get("/api/companies/:id/mf-performance", async (req: Request, res: Response) => {
    try {
      const companyId = param(req, "id");
      const existing = await storage.getMutualFundData(companyId);
      let schemeCode = existing?.schemeCode;

      if (!schemeCode) {
        const company = await storage.getCompany(companyId);
        if (!company) { res.status(404).json({ message: "Company not found" }); return; }
        const match = await searchAndMatchScheme(company.name);
        if (match) {
          schemeCode = String(match.schemeCode);
          await storage.upsertMutualFundData({
            companyId,
            schemeCode,
            fundHouse: null,
            category: null,
          });
        }
      }

      if (!schemeCode) {
        res.json({ error: "no_scheme", message: "Could not find matching scheme code. Please search and link manually." });
        return;
      }

      const perf = await calculateMfPerformance(schemeCode);
      if (!perf) {
        res.json({ error: "no_data", message: "Could not fetch NAV data for this scheme." });
        return;
      }

      const mfData = await storage.getMutualFundData(companyId);
      const manualDate = mfData?.manualPurchaseDate;

      const company = await storage.getCompany(companyId);
      if (company) {
        const holdings = await storage.getHoldingsByCompanyName(company.name);
        if (holdings.length > 0) {
          const totalQty = holdings.reduce((s, h) => s + (h.quantity || 0), 0);
          const totalCost = holdings.reduce((s, h) => s + (h.purchaseValue || 0), 0);
          const totalCurrentValue = holdings.reduce((s, h) => s + (h.currentValue || 0), 0);
          if (totalCurrentValue > 0) {
            (perf as any).investmentCurrentValue = Math.round(totalCurrentValue);
            (perf as any).investmentCost = Math.round(totalCost);
            (perf as any).investmentUnits = Math.round(totalQty * 100) / 100;
            (perf as any).investmentCurrency = holdings[0]?.currency || "INR";
          }
        }
      }

      if (manualDate && schemeCode) {
        perf.manualPurchaseDate = manualDate;
        const result = await findNavOnDate(schemeCode, manualDate, perf.navHistory);
        if (result) {
          perf.purchaseNav = result.purchaseNav;
          perf.purchaseDate = result.chartDate || result.purchaseDate;
          if (!result.chartDate && result.extendedHistory && result.extendedHistory.length > 0) {
            perf.navHistory = result.extendedHistory;
            perf.purchaseDate = result.purchaseDate;
          }
        }
      } else if (company) {
        const holdings = await storage.getHoldingsByCompanyName(company.name);
        if (holdings.length > 0) {
          const totalQty = holdings.reduce((s, h) => s + (h.quantity || 0), 0);
          const totalCost = holdings.reduce((s, h) => s + (h.purchaseValue || 0), 0);
          const weightedAvgCost = totalQty > 0 ? totalCost / totalQty : null;
          if (weightedAvgCost && weightedAvgCost > 0) {
            perf.purchaseNav = Math.round(weightedAvgCost * 100) / 100;
            const { purchaseDate, chartDate, extendedHistory } = await findPurchaseDateFromScheme(schemeCode, weightedAvgCost, perf.navHistory);
            perf.purchaseDate = chartDate || purchaseDate;
            if (!chartDate && extendedHistory && extendedHistory.length > 0) {
              perf.navHistory = extendedHistory;
              perf.purchaseDate = purchaseDate;
            }
          }
        }
      }

    const effectivePurchaseDate = perf.manualPurchaseDate || perf.purchaseDate;
    if (effectivePurchaseDate && schemeCode && perf.navLatest) {
      const sinceInception = await calculateReturnSinceInceptionAsync(schemeCode, effectivePurchaseDate, perf.navLatest);
      perf.returnSinceInception = sinceInception;
    }

    try {
      const benchmarkData = await calculateBenchmarkReturns(effectivePurchaseDate);
      perf.benchmark = {
        label: benchmarkData.label,
        return6m: benchmarkData.return6m,
        return1y: benchmarkData.return1y,
        return3y: benchmarkData.return3y,
        return5y: benchmarkData.return5y,
        returnSinceDate: benchmarkData.returnSinceDate,
      };
    } catch (benchErr: any) {
      console.error("Benchmark fetch failed, continuing without:", benchErr.message);
      perf.benchmark = null;
    }

    await storage.upsertMutualFundData({
      companyId,
      schemeCode,
      return6m: perf.return6m,
      return1y: perf.return1y,
      return3y: perf.return3y,
      return5y: perf.return5y,
      returnSinceInception: perf.returnSinceInception,
      navLatest: perf.navLatest,
      navDate: perf.navDate,
      sharpeRatio: perf.sharpeRatio,
      stdDeviation: perf.stdDeviation,
      maxDrawdown: perf.maxDrawdown,
      fundHouse: perf.fundHouse || existing?.fundHouse || null,
      category: perf.category || existing?.category || null,
    });

    res.json(perf);
    } catch (err: any) {
      console.error("MF performance error:", err);
      res.json({ error: "fetch_error", message: err.message || "Failed to fetch MF performance" });
    }
  });

  app.post("/api/companies/:id/mf-link-scheme", async (req: Request, res: Response) => {
    const companyId = param(req, "id");
    const { schemeCode, schemeName } = req.body;
    if (!schemeCode) { res.status(400).json({ message: "schemeCode required" }); return; }

    const perf = await calculateMfPerformance(String(schemeCode));
    const data: any = {
      companyId,
      schemeCode: String(schemeCode),
    };
    if (perf) {
      data.return6m = perf.return6m;
      data.return1y = perf.return1y;
      data.return3y = perf.return3y;
      data.return5y = perf.return5y;
      data.navLatest = perf.navLatest;
      data.navDate = perf.navDate;
      data.sharpeRatio = perf.sharpeRatio;
      data.stdDeviation = perf.stdDeviation;
      data.maxDrawdown = perf.maxDrawdown;
      data.fundHouse = perf.fundHouse;
      data.category = perf.category;
    }

    const saved = await storage.upsertMutualFundData(data);
    res.json({ saved, performance: perf });
  });

  app.post("/api/companies/:id/mf-purchase-date", async (req: Request, res: Response) => {
    try {
      const companyId = param(req, "id");
      const { purchaseDate } = req.body;
      const existing = await storage.getMutualFundData(companyId);
      if (!existing) {
        res.status(404).json({ message: "No mutual fund data found for this company" });
        return;
      }
      if (purchaseDate && !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
        res.status(400).json({ message: "Invalid date format. Use YYYY-MM-DD." });
        return;
      }
      if (purchaseDate) {
        const d = new Date(purchaseDate);
        if (isNaN(d.getTime()) || d > new Date()) {
          res.status(400).json({ message: "Invalid or future date." });
          return;
        }
      }
      await storage.upsertMutualFundData({
        companyId,
        schemeCode: existing.schemeCode,
        manualPurchaseDate: purchaseDate || null,
      });
      res.json({ success: true, manualPurchaseDate: purchaseDate || null });
    } catch (err: any) {
      console.error("MF purchase date error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/mf/suggest-peers", async (req: Request, res: Response) => {
    try {
      const { category, currentSchemeCode } = req.body;
      if (!category) {
        res.status(400).json({ message: "category required" });
        return;
      }
      const suggestions = await suggestPeerFunds(category, currentSchemeCode || "");
      res.json(suggestions);
    } catch (err: any) {
      console.error("MF peer suggestion error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/mf/compare", async (req: Request, res: Response) => {
    try {
      const { schemeCodes } = req.body;
      if (!schemeCodes || !Array.isArray(schemeCodes) || schemeCodes.length === 0) {
        res.status(400).json({ message: "schemeCodes array required" });
        return;
      }
      const limited = schemeCodes.slice(0, 10).map(String);
      const results = await calculateMfComparison(limited);
      res.json(results);
    } catch (err: any) {
      console.error("MF comparison error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  // ─── Private Investments ────────────────────────────
  app.post("/api/private-investments/import-excel", upload.array("file", 1), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ message: "No file uploaded" });
        return;
      }
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const file = files[0];
      let buffer = file.buffer;
      if (file.originalname.toLowerCase().endsWith(".pdf")) {
        buffer = await convertPdfToExcelBuffer(buffer);
      }
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(buffer, { type: "buffer" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rawRows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });

      const headers = rawRows[3] || [];
      const colIRR = 1;
      const colAllocation = 2;
      const colQuantity = 3;
      const colAvgCost = 5;
      const colMarketPrice = 6;
      const colValuationDate = 7;
      const colPurchaseValue = 8;
      const colCurrentValue = 9;

      let asOfDate: string | null = null;
      if (typeof headers[colMarketPrice] === "string") {
        const match = headers[colMarketPrice].match(/on\s+(.+)/i);
        if (match) asOfDate = match[1].trim();
      }

      let inPrivateSection = false;
      const parsed: any[] = [];

      for (let i = 4; i < rawRows.length; i++) {
        const row = rawRows[i];
        if (!row || row.length === 0) continue;
        const firstCell = row[0];
        if (!firstCell || typeof firstCell !== "string") continue;
        const cellLower = firstCell.toLowerCase().trim();

        if (cellLower === "private investments") {
          inPrivateSection = true;
          continue;
        }
        if (cellLower === "total" && inPrivateSection) {
          break;
        }
        if (!inPrivateSection) continue;

        const qty = row[colQuantity];
        // Zero is a valid terminal position (for example, fully exited or
        // written off). Only missing, non-finite, or negative quantities are
        // excluded from the private-investment section.
        if (typeof qty !== "number" || !Number.isFinite(qty) || qty < 0) continue;

        const holdingText = firstCell;
        const entityRegex = /\(([^)]*?:[^)]*?:[^)]*?)\)/g;
        const matches: RegExpExecArray[] = [];
        let m: RegExpExecArray | null;
        while ((m = entityRegex.exec(holdingText)) !== null) matches.push(m);

        let companyName = holdingText;
        let entityName = "";
        let currency = "INR";

        if (matches.length > 0) {
          const match = matches[matches.length - 1];
          companyName = holdingText.replace(match[0], "").replace(/\n/g, " ").trim();
          const parts = match[1].split(":");
          if (parts.length >= 3) {
            entityName = parts[0].trim();
            currency = parts[2].trim();
          }
        } else {
          const lines = holdingText.split(/\n/);
          if (lines.length >= 2) {
            const lastLine = lines[lines.length - 1].trim();
            const colonParts = lastLine.split(":");
            if (colonParts.length >= 3) {
              entityName = colonParts[0].trim();
              currency = colonParts[2].trim();
            }
            companyName = lines[0].trim();
          }
        }

        companyName = companyName.replace(/\s*-\d+$/, "").trim();

        const getNum = (idx: number): number | null => {
          const val = row[idx];
          return typeof val === "number" ? val : null;
        };

        const purchaseValue = getNum(colPurchaseValue);
        const currentValue = getNum(colCurrentValue);
        const irr = getNum(colIRR);
        const avgCost = getNum(colAvgCost);
        const marketPrice = getNum(colMarketPrice);
        const valuationDate = row[colValuationDate] || null;

        let moic: number | null = null;
        if (purchaseValue && currentValue && purchaseValue > 0) {
          moic = currentValue / purchaseValue;
        }

        const { entityId } = await resolveEntityId(entityName, getUserId(req));

        parsed.push({
          companyName,
          entityName,
          entityId,
          currency: currency || "INR",
          quantity: qty,
          avgCost,
          marketPrice,
          investmentDate: typeof valuationDate === "string" ? valuationDate : null,
          amountInvested: purchaseValue,
          currentValuation: currentValue,
          irr: typeof irr === "number" ? irr : null,
          moic,
          instrumentType: "Equity",
          status: "Active",
        });
      }

      if (parsed.length === 0) {
        const result = parseExcelBuffer(buffer);
        if (result.holdings.length > 0) {
          for (const h of result.holdings) {
            const { entityId } = await resolveEntityId(h.entityName, getUserId(req));
            let moic: number | null = null;
            if (h.purchaseValue && h.currentValue && h.purchaseValue > 0) {
              moic = h.currentValue / h.purchaseValue;
            }
            parsed.push({
              companyName: h.companyName,
              entityName: h.entityName,
              entityId,
              currency: h.currency || "INR",
              quantity: h.quantity,
              avgCost: h.avgCost,
              marketPrice: h.marketPrice,
              investmentDate: null,
              amountInvested: h.purchaseValue,
              currentValuation: h.currentValue,
              irr: null,
              moic,
              instrumentType: "Equity",
              status: "Active",
            });
          }
        }
      }

      res.json({ investments: parsed, asOfDate, count: parsed.length });
    } catch (err: any) {
      console.error("[pi-import-excel] Error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/private-investments/bulk-create", async (req: Request, res: Response) => {
    try {
      const { investments } = req.body;
      if (!Array.isArray(investments) || investments.length === 0) {
        res.status(400).json({ message: "No investments to import" });
        return;
      }
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      let normalizedInvestments: any[];
      try {
        normalizedInvestments = investments.map((investment: any) => normalizePrivateInvestmentPricing(investment));
      } catch (error: any) {
        res.status(400).json({ message: error.message });
        return;
      }
      const allExistingInvestments = await storage.getPrivateInvestments(undefined, tenantId);
      const created: any[] = [];
      const skippedManual: Array<{ id: string; companyName: string; entityId: string | null }> = [];
      for (const inv of normalizedInvestments) {
        if (!inv.companyName) continue;
        const existing = allExistingInvestments.find(
          (e) => e.companyName.toLowerCase() === inv.companyName.toLowerCase() && e.entityId === inv.entityId
        );
        if (existing) {
          if (isManualPrivateInvestmentSource(existing.source)) {
            skippedManual.push({ id: existing.id, companyName: existing.companyName, entityId: existing.entityId });
            continue;
          }
          const mergedForIRR = {
            ...existing,
            quantity: inv.quantity ?? existing.quantity,
            avgCost: inv.avgCost ?? existing.avgCost,
            marketPrice: inv.marketPrice ?? existing.marketPrice,
            currentValuation: inv.currentValuation ?? existing.currentValuation,
            amountInvested: inv.amountInvested ?? existing.amountInvested,
            investmentDate: inv.investmentDate ?? existing.investmentDate,
            status: inv.status ?? existing.status,
            exitDate: inv.exitDate ?? existing.exitDate,
            exitAmount: inv.exitAmount ?? existing.exitAmount,
          };
          const pricedMerged = normalizePrivateInvestmentPricing(mergedForIRR);
          const updateData: any = {
            quantity: pricedMerged.quantity,
            avgCost: pricedMerged.avgCost,
            marketPrice: pricedMerged.marketPrice,
            currentValuation: pricedMerged.currentValuation,
            amountInvested: pricedMerged.amountInvested,
            ...calculatePrivateInvestmentMetrics(pricedMerged),
            currency: inv.currency || existing.currency,
            source: "Import",
          };
          if (inv.investmentDate) updateData.investmentDate = inv.investmentDate;
          if (inv.status) updateData.status = inv.status;
          if (inv.exitDate) updateData.exitDate = inv.exitDate;
          if (inv.exitAmount != null) updateData.exitAmount = inv.exitAmount;
          const updated = await storage.updatePrivateInvestment(existing.id, updateData);
          created.push({ ...updated, action: "updated" });
        } else {
          const data: any = {
            companyName: inv.companyName,
            entityId: inv.entityId || null,
            currency: inv.currency || "INR",
            instrumentType: inv.instrumentType || "Equity",
            source: "Import",
            investmentDate: inv.investmentDate || null,
            quantity: inv.quantity ?? null,
            avgCost: inv.avgCost ?? null,
            marketPrice: inv.marketPrice ?? null,
            amountInvested: inv.amountInvested,
            currentValuation: inv.currentValuation,
            status: inv.status || "Active",
            exitDate: inv.exitDate ?? null,
            exitAmount: inv.exitAmount ?? null,
          };
          const pricedData = normalizePrivateInvestmentPricing(data);
          Object.assign(pricedData, calculatePrivateInvestmentMetrics(pricedData));
          const c = await storage.createPrivateInvestment({ ...pricedData, userId: getUserId(req), tenantId });
          created.push({ ...c, action: "created" });
        }
      }
      res.json({ imported: created.length, investments: created, skippedManual: skippedManual.length, skippedManualDetails: skippedManual });
    } catch (err: any) {
      console.error("[pi-bulk-create] Error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/private-investments", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const investments = await overlayHoldingRead(req, tenantId, "private_investment",
        await storage.getPrivateInvestments(undefined, tenantId));
      res.json(investments);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/private-investments/summary", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const investments = await overlayHoldingRead(req, tenantId, "private_investment",
        await storage.getPrivateInvestments(undefined, tenantId));
      const allEntities = await storage.getEntities(undefined, tenantId);
      const entityMap = Object.fromEntries(allEntities.map(e => [e.id, e.name]));

      const fxCache: Record<string, number> = { INR: 1 };
      const getFx = async (cur: string) => {
        const c = (cur || "INR").toUpperCase();
        if (!fxCache[c]) fxCache[c] = await getClosingExchangeRate(c, "INR");
        return fxCache[c] || 1;
      };

      const active = investments.filter(i => i.status === "Active");
      const exited = investments.filter(i => i.status === "Exited");
      const writtenOff = investments.filter(i => i.status === "Written Off");

      let totalInvested = 0;
      let totalCurrentValue = 0;
      let totalExitProceeds = 0;
      for (const inv of investments) {
        const fx = await getFx(inv.currency || "INR");
        totalInvested += (inv.amountInvested || 0) * fx;
      }
      for (const inv of active) {
        const fx = await getFx(inv.currency || "INR");
        totalCurrentValue += (inv.currentValuation || 0) * fx;
      }
      for (const inv of exited) {
        const fx = await getFx(inv.currency || "INR");
        totalExitProceeds += (inv.exitAmount || 0) * fx;
      }
      const overallMoic = totalInvested > 0 ? (totalCurrentValue + totalExitProceeds) / totalInvested : 0;

      const entityGroups: Record<string, any[]> = {};
      for (const inv of investments) {
        const entityName = inv.entityId ? entityMap[inv.entityId] || "Unassigned" : "Unassigned";
        if (!entityGroups[entityName]) entityGroups[entityName] = [];
        entityGroups[entityName].push(inv);
      }

      res.json({
        totalInvestments: investments.length,
        activeCount: active.length,
        exitedCount: exited.length,
        writtenOffCount: writtenOff.length,
        totalInvested,
        totalCurrentValue,
        totalExitProceeds,
        overallMoic,
        entityGroups,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/private-investments/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const inv = await storage.getPrivateInvestment(param(req, "id"));
      if (!inv) { res.status(404).json({ message: "Not found" }); return; }
      if (!assertRecordBelongsToTenant(inv, tenantId, res)) return;
      res.json((await overlayHoldingRead(req, tenantId, "private_investment", [inv]))[0]);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  function computePrivateInvestmentIRR(inv: any): number | null {
    return calculatePrivateInvestmentMetrics(inv).irr;
  }

  app.post("/api/private-investments", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const body = req.body;
      const investmentDateError = purchaseDateValidationError(body.investmentDate);
      if (investmentDateError) return res.status(400).json({ message: investmentDateError });
      if (!body.companyName || typeof body.companyName !== "string" || !body.companyName.trim()) {
        res.status(400).json({ message: "Company name is required" });
        return;
      }
      const data: any = {
        companyName: body.companyName.trim(),
        entityId: body.entityId || null,
        sector: body.sector || null,
        stage: body.stage || null,
        instrumentType: body.instrumentType || null,
        source: "Manual",
        investmentDate: body.investmentDate || null,
        quantity: body.quantity,
        avgCost: body.avgCost,
        marketPrice: body.marketPrice,
        amountInvested: body.amountInvested != null ? Number(body.amountInvested) : null,
        currentValuation: body.currentValuation != null ? Number(body.currentValuation) : null,
        stakePct: body.stakePct != null ? Number(body.stakePct) : null,
        currency: body.currency || "INR",
        status: body.status || "Active",
        exitDate: body.exitDate || null,
        exitAmount: body.exitAmount != null ? Number(body.exitAmount) : null,
        notes: body.notes || null,
        contactPerson: body.contactPerson || null,
        irr: body.irr != null ? Number(body.irr) : null,
      };
      try {
        Object.assign(data, normalizePrivateInvestmentPricing(data));
      } catch (error: any) {
        res.status(400).json({ message: error.message });
        return;
      }
      Object.assign(data, calculatePrivateInvestmentMetrics(data));
      const created = await storage.createPrivateInvestment({ ...data, userId: getUserId(req), tenantId });
      res.json(created);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.patch("/api/private-investments/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const existing = await storage.getPrivateInvestment(param(req, "id"));
      if (!existing) { res.status(404).json({ message: "Not found" }); return; }
      if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
      if (!canLegacyDirectHoldingUpdate("private_investment", existing)) {
        return res.status(409).json({ message: "Source-backed holdings cannot be overwritten; create a holding correction", correctionEndpoint: `/api/holding-corrections/private_investment/${existing.id}` });
      }
      const body = req.body;
      const investmentDateError = purchaseDateValidationError(body.purchaseDate ?? body.investmentDate);
      if (investmentDateError) return res.status(400).json({ message: investmentDateError });
      const data: any = {};
      if (body.companyName !== undefined) data.companyName = body.companyName;
      if (body.entityId !== undefined) data.entityId = body.entityId || null;
      if (body.sector !== undefined) data.sector = body.sector || null;
      if (body.stage !== undefined) data.stage = body.stage || null;
      if (body.instrumentType !== undefined) data.instrumentType = body.instrumentType;
      if (body.investmentDate !== undefined) data.investmentDate = body.investmentDate || null;
      // Shared chevron table edits send `purchaseDate`; map it to investmentDate.
      if (body.purchaseDate !== undefined) data.investmentDate = body.purchaseDate || null;
      if (body.quantity !== undefined) data.quantity = body.quantity;
      if (body.avgCost !== undefined) data.avgCost = body.avgCost;
      if (body.marketPrice !== undefined) data.marketPrice = body.marketPrice;
      if (body.amountInvested !== undefined) data.amountInvested = body.amountInvested != null ? Number(body.amountInvested) : null;
      if (body.currentValuation !== undefined) data.currentValuation = body.currentValuation != null ? Number(body.currentValuation) : null;
      if (body.stakePct !== undefined) data.stakePct = body.stakePct != null ? Number(body.stakePct) : null;
      if (body.currency !== undefined) data.currency = body.currency;
      if (body.status !== undefined) data.status = body.status;
      if (body.exitDate !== undefined) data.exitDate = body.exitDate || null;
      if (body.exitAmount !== undefined) data.exitAmount = body.exitAmount != null ? Number(body.exitAmount) : null;
      if (body.notes !== undefined) data.notes = body.notes || null;
      if (body.contactPerson !== undefined) data.contactPerson = body.contactPerson || null;
      if (body.irr !== undefined) data.irr = body.irr != null ? Number(body.irr) : null;
      let merged: any;
      try {
        merged = normalizePrivateInvestmentPricing({ ...existing, ...data });
      } catch (error: any) {
        res.status(400).json({ message: error.message });
        return;
      }
      for (const field of ["quantity", "avgCost", "marketPrice", "amountInvested", "currentValuation"]) {
        data[field] = merged[field];
      }
      Object.assign(data, calculatePrivateInvestmentMetrics(merged));
      const updated = await storage.updatePrivateInvestment(param(req, "id"), data);
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/private-investments/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const inv = await storage.getPrivateInvestment(id);
      if (!inv) { res.status(404).json({ message: "Not found" }); return; }
      if (!assertRecordBelongsToTenant(inv, tenantId, res)) return;
      await storage.deletePrivateInvestment(id);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/private-investments", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const deleted = await storage.deleteAllPrivateInvestments(tenantId);
      res.json({ ok: true, deleted });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ─── Private Equity Funds ────────────────────────────
  function computePEMetrics(fund: any) {
    const committed = fund.committedCapital || 0;
    const called = fund.calledCapital || 0;
    const distributed = fund.distributions || 0;
    const nav = fund.nav || 0;
    const metrics: any = {};
    if (called > 0) {
      metrics.dpi = distributed / called;
      metrics.rvpi = nav / called;
      metrics.tvpi = (distributed + nav) / called;
    }
    return metrics;
  }

  app.post("/api/private-equity/import", upload.array("file", 5), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ message: "No file uploaded" });
        return;
      }
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const file = files[0];
      const isImage = file.mimetype?.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(file.originalname || "");
      const isPdf = file.originalname?.toLowerCase().endsWith(".pdf") || file.mimetype === "application/pdf";
      const isExcel = /\.(xlsx|xls|csv)$/i.test(file.originalname || "");

      const PE_EXTRACTION_PROMPT = `You are a financial data extraction expert specializing in private equity fund statements.
Analyze this document and extract all PE/VC fund commitment data into structured JSON.

For each fund, extract:
- fundName: The fund name (e.g., "India Value Fund V", "KKR Asia Fund III")
- fundManager: The GP/fund manager name (e.g., "KKR", "Chrys Capital")
- strategy: One of: Buyout, Growth Equity, Venture Capital, Distressed, Mezzanine, Real Estate, Infrastructure, Secondaries, Fund of Funds, Co-Investment, Other
- vintageYear: The vintage/inception year (number)
- committedCapital: Total commitment amount (number, no commas/symbols)
- calledCapital: Capital called/drawn so far (number)
- distributions: Total distributions received (number)
- nav: Current NAV/market value (number)
- irr: Fund-reported IRR percentage (number, e.g., 18.5 for 18.5%)
- currency: Currency code (INR, USD, EUR, GBP, SGD)
- status: One of: Active, Fully Realized, Partially Realized, Committed
- entityName: The investing entity/account holder name if visible
- investmentDate: Date of initial investment if visible (YYYY-MM-DD)

Also extract:
- asOfDate: Report date if shown

Return JSON: { "funds": [...], "asOfDate": "..." }

RULES:
- Extract ALL funds visible, even if some fields are missing
- Convert all monetary amounts to plain numbers (no commas, no currency symbols)
- If amounts are in lakhs/crores, convert to absolute numbers (1 Cr = 10000000, 1 L = 100000)
- If IRR shows negative, keep it negative
- Infer currency from symbols: ₹=INR, $=USD, €=EUR, £=GBP, S$=SGD`;

      let parsed: any[] = [];
      let asOfDate: string | null = null;

      async function parseGptResponse(text: string): Promise<{ funds: any[]; asOfDate: string | null }> {
        const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/) || text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) return { funds: [], asOfDate: null };
        try {
          const data = JSON.parse(jsonMatch[1] || jsonMatch[0]);
          return { funds: Array.isArray(data.funds) ? data.funds : [], asOfDate: data.asOfDate || null };
        } catch {
          return { funds: [], asOfDate: null };
        }
      }

      if (isImage) {
        const imageFiles = files.filter(f =>
          f.mimetype?.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(f.originalname || "")
        );
        const { openai } = await import("./replit_integrations/image/client");
        const imageContent: any[] = [{ type: "text", text: PE_EXTRACTION_PROMPT }];
        for (const img of imageFiles) {
          const base64 = img.buffer.toString("base64");
          const mimeType = img.mimetype || "image/png";
          imageContent.push({ type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } });
        }
        const response = await openai.chat.completions.create({
          model: "gpt-5",
          max_completion_tokens: 4096,
          messages: [{ role: "user", content: imageContent }],
        });
        const result = await parseGptResponse(response.choices[0]?.message?.content || "");
        parsed = result.funds;
        asOfDate = result.asOfDate;
      } else if (isPdf || isExcel) {
        let textContent = "";

        if (isPdf) {
          try {
            const excelBuffer = await convertPdfToExcelBuffer(file.buffer);
            const XLSX = await import("xlsx");
            const workbook = XLSX.read(excelBuffer, { type: "buffer" });
            for (const sheetName of workbook.SheetNames) {
              const sheet = workbook.Sheets[sheetName];
              const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
              textContent += rows.map(r => r.map(String).join("\t")).join("\n") + "\n";
            }
          } catch {
            const pdfParse = await import("pdf-parse");
            try {
              const pdfData = await (pdfParse as any).default(file.buffer);
              textContent = pdfData.text || "";
            } catch {
              textContent = "";
            }
          }
        } else {
          const XLSX = await import("xlsx");
          const workbook = XLSX.read(file.buffer, { type: "buffer" });
          for (const sheetName of workbook.SheetNames) {
            const sheet = workbook.Sheets[sheetName];
            const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
            textContent += rows.map(r => r.map(String).join("\t")).join("\n") + "\n";
          }
        }

        if (textContent.length > 50) {
          const { openai } = await import("./replit_integrations/image/client");
          const response = await openai.chat.completions.create({
            model: "gpt-5",
            max_completion_tokens: 4096,
            messages: [{
              role: "user",
              content: PE_EXTRACTION_PROMPT + "\n\nHere is the document content:\n\n" + textContent.substring(0, 60000),
            }],
          });
          const result = await parseGptResponse(response.choices[0]?.message?.content || "");
          parsed = result.funds;
          asOfDate = result.asOfDate;
        }
      } else {
        res.status(400).json({ message: "Unsupported file type. Please upload an Excel (.xlsx), PDF, or image file." });
        return;
      }

      if (parsed.length === 0) {
        res.status(400).json({ message: "Could not extract any PE fund data from the uploaded file. Try a different format or add funds manually." });
        return;
      }

      const results: any[] = [];
      for (const fund of parsed) {
        const { entityId } = await resolveEntityId(fund.entityName || "", getUserId(req));
        const committed = fund.committedCapital ? parseFloat(String(fund.committedCapital)) : null;
        const called = fund.calledCapital ? parseFloat(String(fund.calledCapital)) : null;
        const distributed = fund.distributions ? parseFloat(String(fund.distributions)) : null;
        const nav = fund.nav ? parseFloat(String(fund.nav)) : null;
        results.push({
          fundName: fund.fundName || "Unknown Fund",
          fundManager: fund.fundManager || null,
          strategy: fund.strategy || null,
          vintageYear: fund.vintageYear ? parseInt(String(fund.vintageYear)) : null,
          committedCapital: committed,
          calledCapital: called,
          distributions: distributed,
          nav,
          irr: fund.irr != null ? parseFloat(String(fund.irr)) : null,
          currency: fund.currency || "INR",
          status: fund.status || "Active",
          entityName: fund.entityName || "",
          entityId,
          investmentDate: fund.investmentDate || null,
        });
      }

      res.json({ funds: results, asOfDate, count: results.length });
    } catch (err: any) {
      console.error("[pe-import] Error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/private-equity/bulk-create", async (req: Request, res: Response) => {
    try {
      const { funds } = req.body;
      if (!Array.isArray(funds) || funds.length === 0) {
        res.status(400).json({ message: "No funds to import" });
        return;
      }
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const created = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        const allExistingFunds = await storage.getPrivateEquityFunds(undefined, tenantId, tx);
        const results: any[] = [];
        for (const fund of funds) {
          if (!fund.fundName) continue;
          const existing = allExistingFunds.find(
            (e) => e.fundName.toLowerCase() === fund.fundName.toLowerCase() && e.entityId === fund.entityId
          );
          if (existing) {
            const mergeData: any = {};
            if (fund.committedCapital != null) mergeData.committedCapital = fund.committedCapital;
            if (fund.calledCapital != null) mergeData.calledCapital = fund.calledCapital;
            if (fund.distributions != null) mergeData.distributions = fund.distributions;
            if (fund.nav != null) mergeData.nav = fund.nav;
            if (fund.irr != null) mergeData.irr = fund.irr;
            if (fund.fundManager) mergeData.fundManager = fund.fundManager;
            if (fund.strategy) mergeData.strategy = fund.strategy;
            if (fund.vintageYear) mergeData.vintageYear = fund.vintageYear;
            if (fund.currency) mergeData.currency = fund.currency;
            if (fund.status) mergeData.status = fund.status;
            if (fund.investmentDate) mergeData.investmentDate = fund.investmentDate;
            const merged = { ...existing, ...mergeData };
            const metrics = computePEMetrics(merged);
            const updated = await storage.updatePrivateEquityFund(existing.id, { ...mergeData, ...metrics }, tx);
            results.push({ ...updated, action: "updated" });
          } else {
            const data: any = {
              fundName: fund.fundName,
              entityId: fund.entityId || null,
              fundManager: fund.fundManager || null,
              strategy: fund.strategy || null,
              vintageYear: fund.vintageYear || null,
              committedCapital: fund.committedCapital || null,
              calledCapital: fund.calledCapital || null,
              distributions: fund.distributions || null,
              nav: fund.nav || null,
              irr: fund.irr || null,
              currency: fund.currency || "INR",
              status: fund.status || "Active",
              investmentDate: fund.investmentDate || null,
            };
            const metrics = computePEMetrics(data);
            const createdFund = await storage.createPrivateEquityFund({ ...data, ...metrics, userId: getUserId(req), tenantId }, tx);
            results.push({ ...createdFund, action: "created" });
          }
        }
        return results;
      });
      res.json({ imported: created.length, funds: created });
    } catch (err: any) {
      console.error("[pe-bulk-create] Error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/private-equity", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const rawFunds = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.getPrivateEquityFunds(undefined, tenantId, tx));
      const funds = await overlayHoldingRead(req, tenantId, "private_equity", rawFunds);
      res.json(funds);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/private-equity/summary", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const rawFunds = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.getPrivateEquityFunds(undefined, tenantId, tx));
      const funds = await overlayHoldingRead(req, tenantId, "private_equity", rawFunds);
      const totalsByCurrency = Array.from(funds.reduce((map: Map<string, any>, fund: any) => {
        const currency = /^[A-Z]{3}$/.test(String(fund.currency || "").toUpperCase())
          ? String(fund.currency).toUpperCase()
          : "INR";
        const totals = map.get(currency) || {
          currency, totalFunds: 0, activeFunds: 0, totalCommitted: 0, totalCalled: 0,
          totalDistributed: 0, totalNav: 0,
        };
        totals.totalFunds += 1;
        if (fund.status === "Active") {
          totals.activeFunds += 1;
          totals.totalNav += fund.nav || 0;
        }
        totals.totalCommitted += fund.committedCapital || 0;
        totals.totalCalled += fund.calledCapital || 0;
        totals.totalDistributed += fund.distributions || 0;
        map.set(currency, totals);
        return map;
      }, new Map<string, any>()).values()).map((totals: any) => ({
        ...totals,
        uncalledCapital: totals.totalCommitted - totals.totalCalled,
        overallTvpi: totals.totalCalled > 0 ? (totals.totalDistributed + totals.totalNav) / totals.totalCalled : null,
        overallDpi: totals.totalCalled > 0 ? totals.totalDistributed / totals.totalCalled : null,
      }));
      const singleCurrency = totalsByCurrency.length === 1 ? totalsByCurrency[0] : null;
      res.json({
        totalFunds: funds.length,
        activeFunds: funds.filter(f => f.status === "Active").length,
        totalCommitted: singleCurrency?.totalCommitted ?? null,
        totalCalled: singleCurrency?.totalCalled ?? null,
        totalDistributed: singleCurrency?.totalDistributed ?? null,
        totalNav: singleCurrency?.totalNav ?? null,
        uncalledCapital: singleCurrency?.uncalledCapital ?? null,
        overallTvpi: singleCurrency?.overallTvpi ?? null,
        overallDpi: singleCurrency?.overallDpi ?? null,
        totalsByCurrency,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/private-equity/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const fund = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.getPrivateEquityFund(param(req, "id"), tx));
      if (!fund) return res.status(404).json({ message: "Fund not found" });
      if (!assertRecordBelongsToTenant(fund, tenantId, res)) return;
      res.json((await overlayHoldingRead(req, tenantId, "private_equity", [fund]))[0]);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/private-equity", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { tenantId: _t, ...data } = req.body;
      const investmentDateError = purchaseDateValidationError(data.investmentDate);
      if (investmentDateError) return res.status(400).json({ message: investmentDateError });
      const metrics = computePEMetrics(data);
      const fund = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.createPrivateEquityFund({ ...data, ...metrics, userId: getUserId(req), tenantId }, tx));
      res.json(fund);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.patch("/api/private-equity/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      // Allowlist: only fund fields may be edited (never ownership fields like
      // id, userId or tenantId).
      const PE_EDITABLE = ["fundName", "fundManager", "strategy", "vintageYear", "committedCapital", "calledCapital", "distributions", "nav", "dpi", "tvpi", "rvpi", "irr", "currency", "status", "investmentDate", "maturityDate", "notes", "entityId"] as const;
      const data: Record<string, any> = {};
      for (const k of PE_EDITABLE) if (k in req.body) data[k] = req.body[k];
      // Shared chevron table edits send `purchaseDate`; this table stores it
      // as `investmentDate`.
      if ("purchaseDate" in req.body) {
        data.investmentDate = req.body.purchaseDate ? String(req.body.purchaseDate) : null;
      }
      const investmentDateError = purchaseDateValidationError(data.investmentDate);
      if (investmentDateError) return res.status(400).json({ message: investmentDateError });
      if ("entityId" in data && data.entityId) {
        const tenantEntities = await storage.getEntities(undefined, tenantId);
        if (!tenantEntities.some((e) => e.id === data.entityId)) {
          return res.status(400).json({ message: "Invalid entity for this workspace" });
        }
      }
      const existing = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.getPrivateEquityFund(param(req, "id"), tx));
      if (!existing || existing.tenantId !== tenantId) return res.status(404).json({ message: "Fund not found" });
      if (!canLegacyDirectHoldingUpdate("private_equity", existing)) {
        return res.status(409).json({ message: "Source-backed holdings cannot be overwritten; create a holding correction", correctionEndpoint: `/api/holding-corrections/private_equity/${existing.id}` });
      }
      const merged = { ...existing, ...data };
      const metrics = computePEMetrics(merged);
      const updated = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.updatePrivateEquityFund(param(req, "id"), { ...data, ...metrics }, tx));
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/private-equity/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const fund = await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.getPrivateEquityFund(id, tx));
      if (!fund) { res.status(404).json({ message: "Fund not found" }); return; }
      if (!assertRecordBelongsToTenant(fund, tenantId, res)) return;
      await withTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.deletePrivateEquityFund(id, tx));
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/private-equity", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const deleted = await storage.deleteAllPrivateEquityFunds(tenantId);
      res.json({ ok: true, deleted });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ─── PE Industry Funds ─────────────────────────────
  app.get("/api/pe-industry-funds", async (_req: Request, res: Response) => {
    try {
      const funds = await storage.getPeIndustryFunds();
      res.json(funds);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ─── Simulation: Search stocks (must be before :id route) ──
  app.get("/api/simulations/search-stock", async (req: Request, res: Response) => {
    try {
      const q = (req.query.q as string || "").trim();
      if (!q || q.length < 2) { res.json([]); return; }

      let results = await searchYahooFinance(q);

      if (results.length === 0) {
        const tickerMap = getCompanyTickerMap();
        const lowerQ = q.toLowerCase();
        const mapMatches = Object.entries(tickerMap)
          .filter(([name]) => name.toLowerCase().includes(lowerQ))
          .slice(0, 5);

        if (mapMatches.length > 0) {
          const mapped = mapMatches.map(([name, ticker]) => ({
            symbol: ticker,
            name: name,
            exchange: isIndianTicker(ticker) ? "NSE" : "",
            market: isIndianTicker(ticker) ? "India" : "",
            type: "EQUITY",
          }));
          res.json(mapped);
          return;
        }

        const variations = [
          q + " Limited",
          q + " Ltd",
          q + " Industries",
          q.replace(/\s+/g, ""),
        ];
        for (const v of variations) {
          results = await searchYahooFinance(v);
          if (results.length > 0) break;
        }
      }

      res.json(results.slice(0, 10).map((r: any) => ({
        symbol: r.ticker,
        name: r.name || r.ticker,
        exchange: r.exchange || "",
        market: r.market || "",
        type: "EQUITY",
      })));
    } catch (err: any) {
      res.json([]);
    }
  });

  // ─── Simulation Portfolios ──────────────────────────────
  app.get("/api/simulations", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const portfolios = await storage.getSimulationPortfolios(undefined, tenantId);
      const summaries = await Promise.all(portfolios.map(async (p) => {
        const holdings = await storage.getSimulationHoldings(p.id);
        const totalInvested = holdings.reduce((sum, h) => sum + h.buyPrice * h.quantity, 0);
        return { ...p, holdingsCount: holdings.length, totalInvested };
      }));
      res.json(summaries);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/simulations/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const portfolio = await storage.getSimulationPortfolio(param(req, "id"));
      if (!portfolio) { res.status(404).json({ message: "Not found" }); return; }
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
      const holdings = await storage.getSimulationHoldings(portfolio.id);

      const tickers = holdings.filter(h => h.ticker).map(h => h.ticker!);
      let liveMetrics: Record<string, any> = {};
      if (tickers.length > 0) {
        const companyNameMap: Record<string, string> = {};
        holdings.forEach(h => { if (h.ticker) companyNameMap[h.ticker] = h.companyName; });
        const screenerMap = getScreenerTickerMap();
        try {
          liveMetrics = await getMultipleStockMetrics(tickers, screenerMap, companyNameMap, null, {});
        } catch (e) {
          console.error("[simulation] Error fetching live metrics:", e);
        }
      }

      let totalInvested = 0;
      let totalCurrentValue = 0;

      const enrichedHoldings = holdings.map(h => {
        const invested = h.buyPrice * h.quantity;
        const metrics = h.ticker ? liveMetrics[h.ticker] : null;
        const livePrice = metrics?.currentPrice ?? null;
        const currentValue = livePrice ? livePrice * h.quantity : invested;
        const gainValue = currentValue - invested;
        const gainPct = invested > 0 ? (gainValue / invested) * 100 : 0;

        totalInvested += invested;
        totalCurrentValue += currentValue;

        return {
          ...h,
          invested,
          livePrice,
          currentValue,
          gainValue,
          gainPct,
          marketCap: metrics?.marketCap ?? null,
          pe: metrics?.trailingPE ?? null,
          dayChange: metrics?.dayChangePercent ?? null,
        };
      });

      const totalGain = totalCurrentValue - totalInvested;
      const totalGainPct = totalInvested > 0 ? (totalGain / totalInvested) * 100 : 0;

      res.json({
        portfolio,
        holdings: enrichedHoldings,
        summary: { totalInvested, totalCurrentValue, totalGain, totalGainPct, holdingsCount: holdings.length },
      });
    } catch (err: any) {
      console.error("[simulation] Error:", err.message);
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/simulations", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { name, theme, description, currency } = req.body;
      if (!name) { res.status(400).json({ message: "Name is required" }); return; }
      const portfolio = await storage.createSimulationPortfolio({ name, theme, description, currency: currency || "INR", userId: getUserId(req), tenantId });
      res.json(portfolio);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.patch("/api/simulations/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const simPortfolio = await storage.getSimulationPortfolio(param(req, "id"));
      if (!simPortfolio) { res.status(404).json({ message: "Not found" }); return; }
      if (!assertRecordBelongsToTenant(simPortfolio, tenantId, res)) return;
      const { name, theme, description, currency } = req.body;
      const updateData: any = {};
      if (name !== undefined) updateData.name = String(name);
      if (theme !== undefined) updateData.theme = theme;
      if (description !== undefined) updateData.description = description;
      if (currency !== undefined) updateData.currency = currency;
      const updated = await storage.updateSimulationPortfolio(param(req, "id"), updateData);
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/simulations/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const simPortfolio = await storage.getSimulationPortfolio(id);
      if (!simPortfolio) { res.status(404).json({ message: "Not found" }); return; }
      if (!assertRecordBelongsToTenant(simPortfolio, tenantId, res)) return;
      await storage.deleteSimulationPortfolio(id);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ─── Simulation Holdings ────────────────────────────────
  app.post("/api/simulations/:id/holdings", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const portfolioId = param(req, "id");
      const { companyName, ticker, exchange, market, currency, quantity, buyPrice, buyDate, notes } = req.body;
      if (!companyName || !quantity || !buyPrice) {
        res.status(400).json({ message: "Company name, quantity, and buy price are required" }); return;
      }
      const parsedQty = parseFloat(quantity);
      const parsedPrice = parseFloat(buyPrice);
      if (isNaN(parsedQty) || parsedQty <= 0) { res.status(400).json({ message: "Invalid quantity" }); return; }
      if (isNaN(parsedPrice) || parsedPrice <= 0) { res.status(400).json({ message: "Invalid buy price" }); return; }

      const portfolio = await storage.getSimulationPortfolio(portfolioId);
      if (!portfolio) { res.status(404).json({ message: "Simulation portfolio not found" }); return; }
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;

      let resolvedTicker = ticker || null;
      let resolvedMarket = market || null;
      let resolvedExchange = exchange || null;

      if (!resolvedTicker && companyName) {
        const tickerMap = getCompanyTickerMap();
        const lowerName = companyName.toLowerCase();
        resolvedTicker = tickerMap[companyName] || null;
        if (!resolvedTicker) {
          for (const [mapName, mapTicker] of Object.entries(tickerMap)) {
            if (mapName.toLowerCase().includes(lowerName) || lowerName.includes(mapName.toLowerCase())) {
              resolvedTicker = mapTicker;
              break;
            }
          }
        }
        if (!resolvedTicker) {
          const searchVariations = [companyName, companyName + " Limited", companyName + " Ltd", companyName.replace(/\s+/g, "")];
          for (const q of searchVariations) {
            try {
              const results = await searchYahooFinance(q);
              if (results.length > 0) {
                resolvedTicker = results[0].ticker;
                resolvedExchange = results[0].exchange || null;
                break;
              }
            } catch (e) { }
          }
        }
      }

      if (resolvedTicker && !resolvedMarket) {
        resolvedMarket = detectMarket(resolvedTicker);
      }

      const holding = await storage.createSimulationHolding({
        simulationPortfolioId: portfolioId,
        companyName,
        ticker: resolvedTicker,
        exchange: resolvedExchange,
        market: resolvedMarket,
        currency: currency || portfolio.currency || "INR",
        quantity: parsedQty,
        buyPrice: parsedPrice,
        buyDate: buyDate || null,
        notes: notes || null,
      });
      res.json(holding);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.patch("/api/simulations/holdings/:holdingId", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const holding = await storage.getSimulationHolding(param(req, "holdingId"));
      if (!holding) { res.status(404).json({ message: "Holding not found" }); return; }
      const parentPortfolio = await storage.getSimulationPortfolio(holding.simulationPortfolioId);
      if (!assertRecordBelongsToTenant(parentPortfolio, tenantId, res)) return;
      const { companyName, ticker, quantity, buyPrice, buyDate, notes } = req.body;
      const updateData: any = {};
      if (companyName !== undefined) updateData.companyName = String(companyName);
      if (ticker !== undefined) updateData.ticker = ticker || null;
      if (quantity !== undefined) {
        const q = parseFloat(quantity);
        if (isNaN(q) || q <= 0) { res.status(400).json({ message: "Invalid quantity" }); return; }
        updateData.quantity = q;
      }
      if (buyPrice !== undefined) {
        const p = parseFloat(buyPrice);
        if (isNaN(p) || p <= 0) { res.status(400).json({ message: "Invalid buy price" }); return; }
        updateData.buyPrice = p;
      }
      if (buyDate !== undefined) updateData.buyDate = buyDate || null;
      if (notes !== undefined) updateData.notes = notes || null;

      if (updateData.companyName && !updateData.ticker) {
        const tickerMap = getCompanyTickerMap();
        updateData.ticker = tickerMap[updateData.companyName] || null;
        if (!updateData.ticker) {
          try {
            const results = await searchYahooFinance(updateData.companyName);
            if (results.length > 0) {
              updateData.ticker = results[0].ticker;
              updateData.exchange = results[0].exchange || null;
            }
          } catch (e) { }
        }
        if (updateData.ticker) {
          updateData.market = detectMarket(updateData.ticker);
        }
      }

      const updated = await storage.updateSimulationHolding(param(req, "holdingId"), updateData);
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/simulations/holdings/:holdingId", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const holdingId = param(req, "holdingId");
      const holding = await storage.getSimulationHolding(holdingId);
      if (!holding) { res.status(404).json({ message: "Holding not found" }); return; }
      const parentPortfolio = await storage.getSimulationPortfolio(holding.simulationPortfolioId);
      if (!assertRecordBelongsToTenant(parentPortfolio, tenantId, res)) return;
      await storage.deleteSimulationHolding(holdingId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ─── MF Decision Engine ─────────────────────────────────
  app.post("/api/mf-decision-engine", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const ENGINE_TIMEOUT = 300000;
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Decision engine timed out after 5 minutes. External APIs (mfapi.in, Groww) may be slow or unreachable. Please try again later.")), ENGINE_TIMEOUT)
    );

    try {
      const result = await Promise.race([
        (async () => {
          const { fundInputs, skippedCount, skippedNames, deduplicatedNames } = await buildMfFundInputs(undefined, tenantId);

          if (fundInputs.length === 0) {
            return { error: true, status: 400, message: "No mutual funds with linked scheme codes found. Please link AMFI schemes to your funds first." };
          }

          // Pre-seed benchmark cache from DB so cold restarts use persisted data
          try {
            const savedBm = await storage.getAppSetting<BenchmarkReturns>("benchmark_nifty500_tri");
            if (savedBm) seedBenchmarkCache(savedBm);
          } catch {}

          console.log(`[mf-decision] Running engine for ${fundInputs.length} funds (${skippedCount} skipped - no scheme)...`);
          const engineResult = await runDecisionEngine(fundInputs);
          console.log(`[mf-decision] Engine complete. ${engineResult.buyFunds.length} BUY, ${engineResult.holdAccumulateFunds.length} HOLD/ACC, ${engineResult.holdWatchFunds.length} HOLD/WATCH, ${engineResult.reduceFunds.length} REDUCE, ${engineResult.sellFunds.length} SELL`);

          // Persist benchmark returns to DB so next cold-start can use them
          try {
            const bm = getCurrentBenchmarkData();
            if (bm && (bm.return1y != null || bm.return3y != null || bm.return5y != null)) {
              await storage.setAppSetting("benchmark_nifty500_tri", bm);
            }
          } catch {}

          // Auto-save current manager to mfManagerHistory DB for portfolio funds, then enrich
          for (const fund of engineResult.funds) {
            if (!fund.companyId) continue;
            try {
              // Save current manager (upsertMfManagerCurrent is a no-op if same manager already tracked)
              if (fund.fundManager) {
                await storage.upsertMfManagerCurrent(fund.companyId, fund.fundManager, fund.managerSince || null, "groww");
              }
              // Now read back the full history (includes the just-saved entry)
              fund.managerHistory = await storage.getMfManagerHistory(fund.companyId);
            } catch {}
          }

          // Persist newly computed metrics back to DB so next run can use as fallback
          for (const fund of engineResult.funds) {
            if (!fund.companyId) continue;
            try {
              const updates: Record<string, any> = { companyId: fund.companyId };
              if (fund.return1y != null) updates.return1y = fund.return1y;
              if (fund.return3y != null) updates.return3y = fund.return3y;
              if (fund.return5y != null) updates.return5y = fund.return5y;
              if (fund.sharpeRatio != null) updates.sharpeRatio = fund.sharpeRatio;
              if (fund.sortinoRatio != null) updates.sortinoRatio = fund.sortinoRatio;
              if (fund.maxDrawdown != null) updates.maxDrawdown = fund.maxDrawdown;
              if (fund.stdDeviation != null) updates.stdDeviation = fund.stdDeviation;
              if (Object.keys(updates).length > 1) {
                await storage.upsertMutualFundData(updates as any);
              }
            } catch {}
          }

          return { ...engineResult, skippedFunds: skippedCount, skippedFundNames: skippedNames, deduplicatedFundNames: deduplicatedNames };
        })(),
        timeoutPromise,
      ]);

      if ((result as any).error) {
        return res.status((result as any).status).json({ message: (result as any).message });
      }
      res.json(result);
    } catch (err: any) {
      console.error("[mf-decision] Error:", err.message);
      res.status(500).json({ message: err.message || "Decision engine failed" });
    }
  });

  // ─── MF Decision Engine — Top 20 Market-Wide ────────────
  app.post("/api/mf-decision-engine/top-market", async (_req: Request, res: Response) => {
    const ENGINE_TIMEOUT = 300000;
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Top market analysis timed out after 5 minutes. External APIs may be slow or unreachable. Please try again later.")), ENGINE_TIMEOUT)
    );

    try {
      const result = await Promise.race([
        (async () => {
          console.log("[mf-decision-top] Fetching top market funds...");
          const topFunds = await fetchMarketTopFunds();

          if (topFunds.length === 0) {
            return { error: true, status: 400, message: "Could not fetch top market funds" };
          }

          const fundInputs: FundInput[] = [];
          let skippedCount = 0;
          const skippedNames: string[] = [];

          for (const tf of topFunds) {
            let schemeCode = tf.schemeCode ? String(tf.schemeCode) : null;

            if (!schemeCode) {
              try {
                const match = await searchAndMatchScheme(tf.name);
                if (match) schemeCode = String(match.schemeCode);
              } catch {}
            }

            if (!schemeCode) {
              skippedCount++;
              skippedNames.push(tf.name);
              console.warn(`[mf-decision-top] Skipping "${tf.name}" - no scheme code`);
              continue;
            }

            const existing = fundInputs.find(f => f.schemeCode === schemeCode);
            if (existing) continue;

            fundInputs.push({
              companyId: "",
              companyName: tf.name,
              schemeCode,
              portfolioName: "Market",
              entityName: tf.fundHouse || null,
              currentValue: null,
              investedValue: null,
              units: null,
              purchaseDate: null,
              fundManager: null,
              managerSince: null,
              cachedReturn1y: null,
              cachedReturn3y: null,
              cachedReturn5y: null,
              cachedSharpe: null,
              cachedSortino: null,
              cachedMaxDD: null,
              cachedStdDev: null,
            });
          }

          if (fundInputs.length === 0) {
            return { error: true, status: 400, message: "No funds could be resolved to AMFI scheme codes" };
          }

          console.log(`[mf-decision-top] Running engine for ${fundInputs.length} top market funds...`);
          const engineResult = await runDecisionEngine(fundInputs);
          const topSorted = engineResult.funds.sort((a, b) => b.compositeScore - a.compositeScore).slice(0, 20);

          console.log(`[mf-decision-top] Complete. Top 20 scored.`);
          return {
            funds: topSorted,
            benchmarkReturns: engineResult.benchmarkReturns,
            marketRegime: engineResult.marketRegime,
            skippedFunds: skippedCount,
            skippedFundNames: skippedNames,
            generatedAt: engineResult.generatedAt,
          };
        })(),
        timeoutPromise,
      ]);

      if ((result as any).error) {
        return res.status((result as any).status).json({ message: (result as any).message });
      }
      res.json(result);
    } catch (err: any) {
      console.error("[mf-decision-top] Error:", err.message);
      res.status(500).json({ message: err.message || "Top market analysis failed" });
    }
  });

  // ─── MF Decision Engine — Fund Holdings ────────────────────
  app.get("/api/mf-decision-engine/holdings/:schemeCode", async (req: Request, res: Response) => {
    try {
      const schemeCode = req.params.schemeCode;
      const fundName = req.query.fundName as string || "";

      const growwDetails = await fetchGrowwFundDetails(fundName, schemeCode);
      if (!growwDetails?.searchId) {
        const isEtf = /\bETF\b/i.test(fundName);
        return res.json({
          error: "not_found",
          message: isEtf
            ? "ETF portfolio data is not available via Groww. ETFs track their underlying index — holdings mirror the index composition."
            : "Could not find fund details"
        });
      }

      let holdings = await fetchMfHoldings(growwDetails.searchId);
      if (!holdings) {
        return res.json({ error: "no_holdings", message: "No holdings data available" });
      }

      if (holdings.holdings.length <= 2 && holdings.holdings.some((h: any) => /\bETF\b/i.test(h.companyName))) {
        const etfHolding = holdings.holdings.find((h: any) => /\bETF\b/i.test(h.companyName));
        if (etfHolding) {
          try {
            const etfName = etfHolding.companyName
              .replace(/\bETF\b/gi, "")
              .replace(/\s*-\s*(Growth|IDCW|Dividend)\s*$/i, "")
              .replace(/\s+/g, " ").trim();
            const etfSchemeSearch = await fetchGrowwFundDetails(etfName + " Index Fund Direct Growth");
            if (etfSchemeSearch?.searchId) {
              const underlyingHoldings = await fetchMfHoldings(etfSchemeSearch.searchId);
              if (underlyingHoldings && underlyingHoldings.holdings.length > 1) {
                holdings = { ...underlyingHoldings, portfolioDate: holdings.portfolioDate || underlyingHoldings.portfolioDate };
              }
            }
          } catch {}
        }
      }

      res.json(holdings);
    } catch (err: any) {
      console.error("[mf-holdings] Error:", err);
      res.status(500).json({ message: "Failed to fetch fund holdings" });
    }
  });

  // ─── MF Portfolio Snapshots ────────────────────────────────
  app.get("/api/mf-snapshots", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const snapshots = await storage.getMfPortfolioSnapshots(undefined, tenantId);
    res.json(snapshots);
  });

  app.get("/api/mf-snapshots/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const snapshot = await storage.getMfPortfolioSnapshot(req.params.id);
    if (!snapshot) return res.status(404).json({ message: "Snapshot not found" });
    if (!assertRecordBelongsToTenant(snapshot, tenantId, res)) return;
    const funds = await storage.getMfSnapshotFunds(req.params.id);
    res.json({ ...snapshot, funds });
  });

  app.post("/api/mf-snapshots", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { name, snapshotDate, notes, funds } = req.body;
      if (!name || !snapshotDate || !funds || !Array.isArray(funds)) {
        return res.status(400).json({ message: "name, snapshotDate, and funds are required" });
      }

      const allCompanies = await storage.getCompanies();
      const resolvedFunds = [];
      for (const f of funds) {
        let schemeCode = f.schemeCode || null;
        let matchedCompany: any = null;
        if (!schemeCode && f.fundName) {
          const nameLower = f.fundName.toLowerCase().trim();
          matchedCompany = allCompanies.find((c: any) => c.name.toLowerCase().trim() === nameLower);
          if (!matchedCompany) {
            matchedCompany = allCompanies.find((c: any) => {
              const cName = c.name.toLowerCase().trim();
              return (nameLower.includes(cName) || cName.includes(nameLower)) && Math.min(nameLower.length, cName.length) > 10;
            });
          }
          if (matchedCompany) {
            const mfData = await storage.getMutualFundData(matchedCompany.id);
            schemeCode = mfData?.schemeCode || null;
          }
          if (!schemeCode) {
            try {
              const match = await searchAndMatchScheme(f.fundName);
              if (match) {
                schemeCode = String(match.schemeCode);
                if (matchedCompany) {
                  await storage.upsertMutualFundData({
                    companyId: matchedCompany.id,
                    schemeCode,
                    fundHouse: null,
                    category: null,
                  });
                }
                console.log(`[mf-snapshot] Auto-resolved scheme for "${f.fundName}": ${schemeCode}`);
              }
            } catch (e) {
              console.warn(`[mf-snapshot] Failed to resolve scheme for "${f.fundName}"`);
            }
          }
        }
        resolvedFunds.push({ ...f, schemeCode });
      }

      const totalValue = resolvedFunds.reduce((s: number, f: any) => s + (f.currentValue || 0), 0);
      const totalInvested = resolvedFunds.reduce((s: number, f: any) => s + (f.investedValue || 0), 0);
      const avgScore = resolvedFunds.length > 0
        ? resolvedFunds.reduce((s: number, f: any) => s + (f.compositeScore || 0), 0) / resolvedFunds.length
        : 0;

      const snapshot = await storage.createMfPortfolioSnapshot({
        name,
        snapshotDate,
        notes: notes || null,
        totalValue,
        totalInvested,
        avgScore: Math.round(avgScore * 100) / 100,
        fundCount: resolvedFunds.length,
        userId: getUserId(req),
        tenantId,
      });

      const fundRecords = resolvedFunds.map((f: any) => ({
        snapshotId: snapshot.id,
        fundName: f.fundName,
        schemeCode: f.schemeCode || null,
        category: f.category || null,
        entityName: f.entityName || null,
        currentValue: f.currentValue ?? null,
        investedValue: f.investedValue ?? null,
        return1y: f.return1y ?? null,
        return3y: f.return3y ?? null,
        return5y: f.return5y ?? null,
        alpha3y: f.alpha3y ?? null,
        alpha5y: f.alpha5y ?? null,
        sortinoRatio: f.sortinoRatio ?? null,
        sharpeRatio: f.sharpeRatio ?? null,
        maxDrawdown: f.maxDrawdown ?? null,
        compositeScore: f.compositeScore ?? null,
        decision: f.decision || null,
        decisionLabel: f.decisionLabel || null,
        decisionReason: f.decisionReason || null,
      }));

      const resolvedCount = resolvedFunds.filter((f: any) => f.schemeCode).length;
      console.log(`[mf-snapshot] Saved ${resolvedFunds.length} funds, ${resolvedCount} with scheme codes`);

      await storage.createMfSnapshotFunds(fundRecords);
      const savedFunds = await storage.getMfSnapshotFunds(snapshot.id);
      res.json({ ...snapshot, funds: savedFunds });
    } catch (err: any) {
      console.error("[mf-snapshots] Error creating snapshot:", err);
      res.status(500).json({ message: err.message || "Failed to create snapshot" });
    }
  });

  app.patch("/api/mf-snapshots/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const existing = await storage.getMfPortfolioSnapshot(req.params.id);
    if (!existing) return res.status(404).json({ message: "Snapshot not found" });
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    const { name, notes } = req.body;
    const updated = await storage.updateMfPortfolioSnapshot(req.params.id, { name, notes });
    if (!updated) return res.status(404).json({ message: "Snapshot not found" });
    res.json(updated);
  });

  app.delete("/api/mf-snapshots/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const existing = await storage.getMfPortfolioSnapshot(req.params.id);
    if (!existing) return res.status(404).json({ message: "Snapshot not found" });
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await storage.deleteMfPortfolioSnapshot(req.params.id);
    res.json({ success: true });
  });

  app.get("/api/mf-snapshots/compare/:id1/:id2", async (req: Request, res: Response) => {
    const [snap1, snap2] = await Promise.all([
      storage.getMfPortfolioSnapshot(req.params.id1),
      storage.getMfPortfolioSnapshot(req.params.id2),
    ]);
    if (!snap1 || !snap2) return res.status(404).json({ message: "One or both snapshots not found" });
    const [funds1, funds2] = await Promise.all([
      storage.getMfSnapshotFunds(req.params.id1),
      storage.getMfSnapshotFunds(req.params.id2),
    ]);
    res.json({
      snapshot1: { ...snap1, funds: funds1 },
      snapshot2: { ...snap2, funds: funds2 },
    });
  });

  // ─── PMS Cash Flows & Independent XIRR ─────────────────
  app.get("/api/portfolios/:id/cash-flows", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const portfolio = await storage.getPortfolio(param(req, "id"));
    if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
    if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    const groupIds = (await storage.getPortfolios(undefined, tenantId))
      .filter((candidate: any) =>
        candidate.type === "PMS"
        && candidate.name.trim().toUpperCase() === portfolio.name.trim().toUpperCase()
        && (candidate.entityId || "") === (portfolio.entityId || "")
        && String(candidate.currency || "INR").toUpperCase() === String(portfolio.currency || "INR").toUpperCase())
      .map((candidate: any) => candidate.id);
    const data = await withTenantDbContext(getUserId(req), tenantId, async (tx) =>
      (await Promise.all(groupIds.map((id: string) => storage.getPmsCashFlows(id, tx))))
        .flat()
        .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date))));
    res.json(data);
  });

  app.post("/api/portfolios/:id/cash-flows", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const portfolioId = param(req, "id");
      const portfolio = await storage.getPortfolio(portfolioId);
      if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return; }
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
      const { tenantId: _t, date, amount, grossAmount, withholdingTax, taxJurisdiction, type, financialYear, description } = req.body;
      if (!date || !type) return res.status(400).json({ message: "date and type are required" });
      const { snapshotDateToIso } = await import("@shared/snapshot-date");
      const normalizedDate = snapshotDateToIso(date);
      if (!normalizedDate) return res.status(400).json({ message: "date must be a valid calendar date" });
      if (normalizedDate > new Date().toISOString().slice(0, 10)) {
        return res.status(400).json({ message: "date cannot be in the future" });
      }
      const { normalizeWithholdingPayment } = await import("./withholding-tax");
      const normalizedPayment = normalizeWithholdingPayment({
        type, amount, grossAmount, withholdingTax, taxJurisdiction,
      });
      if (!normalizedPayment.ok) return res.status(400).json({ message: normalizedPayment.message });
       const validTypes = ["INVESTMENT", "TAX_PAYMENT", "WITHDRAWAL", "DISTRIBUTION", "INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT"];
      if (!validTypes.includes(type)) return res.status(400).json({ message: `type must be one of: ${validTypes.join(", ")}` });
      const flow = await withTenantDbContext(getUserId(req), tenantId, (tx) => storage.createPmsCashFlow({
        portfolioId: portfolio.id,
        date: normalizedDate,
        amount: normalizedPayment.netAmount,
        grossAmount: normalizedPayment.grossAmount,
        withholdingTax: normalizedPayment.withholdingTax,
        taxJurisdiction: normalizedPayment.taxJurisdiction,
        type,
        financialYear: financialYear || null,
        description: description || null,
         tenantId,
         entityId: portfolio.entityId || null,
          fundGroupKey: `${portfolio.name.trim().replace(/\s+/g, " ").toUpperCase()}::${portfolio.entityId || ""}::${String(portfolio.currency || "INR").toUpperCase()}`,
         currency: portfolio.currency || "INR",
          sourceType: "MANUAL",
         actorUserId: getUserId(req),
      }, tx));
      res.json(flow);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // pms_cash_flows has portfolio_id FK — verify parent portfolio belongs to active tenant.
  app.patch("/api/cash-flows/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const EDITABLE = ["date", "amount", "grossAmount", "withholdingTax", "taxJurisdiction", "type", "financialYear", "description"] as const;
    const body: Record<string, any> = {};
    for (const key of EDITABLE) if (key in req.body) body[key] = req.body[key];
    if ("date" in body) {
      const { snapshotDateToIso } = await import("@shared/snapshot-date");
      const normalizedDate = typeof body.date === "string" ? snapshotDateToIso(body.date) : null;
      if (!normalizedDate) return res.status(400).json({ message: "date must be a valid calendar date" });
      if (normalizedDate > new Date().toISOString().slice(0, 10)) {
        return res.status(400).json({ message: "date cannot be in the future" });
      }
      body.date = normalizedDate;
    }
    if ("type" in body) {
      const validTypes = ["INVESTMENT", "TAX_PAYMENT", "WITHDRAWAL", "DISTRIBUTION", "INTEREST", "DIVIDEND", "PRINCIPAL_REPAYMENT"];
      if (!validTypes.includes(body.type)) return res.status(400).json({ message: `type must be one of: ${validTypes.join(", ")}` });
    }
    try {
      const updated = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        const existing = await storage.getPmsCashFlow(id, tx);
        if (!existing) return null;
        const portfolio = await storage.getPortfolioForTenant(existing.portfolioId, tenantId, tx);
        if (!portfolio || portfolio.tenantId !== tenantId) return null;
        const nextType = body.type || existing.type;
        const isIncome = nextType === "INTEREST" || nextType === "DIVIDEND";
        const existingGross = existing.grossAmount
          ?? (Number(existing.amount) + Number(existing.withholdingTax || 0));
        const grossCandidate = isIncome
          ? ("grossAmount" in body ? body.grossAmount : ("amount" in body ? body.amount : existingGross))
          : ("amount" in body ? body.amount : existing.amount);
        const { normalizeWithholdingPayment } = await import("./withholding-tax");
        const normalizedPayment = normalizeWithholdingPayment({
          type: nextType,
          grossAmount: grossCandidate,
          withholdingTax: isIncome
            ? ("withholdingTax" in body ? body.withholdingTax : existing.withholdingTax)
            : 0,
          taxJurisdiction: isIncome
            ? ("taxJurisdiction" in body ? body.taxJurisdiction : existing.taxJurisdiction)
            : null,
        });
        if (!normalizedPayment.ok) throw new Error(normalizedPayment.message);
        return storage.updatePmsCashFlow(id, {
          ...body,
          type: nextType,
          amount: normalizedPayment.netAmount,
          grossAmount: normalizedPayment.grossAmount,
          withholdingTax: normalizedPayment.withholdingTax,
          taxJurisdiction: normalizedPayment.taxJurisdiction,
        }, tx);
      });
      if (!updated) return res.status(404).json({ message: "Not found" });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.delete("/api/cash-flows/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const deleted = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
      const existing = await storage.getPmsCashFlow(id, tx);
      if (!existing) return false;
      const portfolio = await storage.getPortfolio(existing.portfolioId);
      if (!portfolio || portfolio.tenantId !== tenantId) return false;
      await storage.deletePmsCashFlow(id, tx);
      return true;
    });
    if (!deleted) return res.status(404).json({ message: "Not found" });
    res.json({ ok: true });
  });

  app.get("/api/portfolios/:id/real-irr", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const portfolioId = param(req, "id");

      const portfolio = await storage.getPortfolio(portfolioId);
      if (!portfolio) return res.status(404).json({ message: "Portfolio not found" });
      if (!assertRecordBelongsToTenant(portfolio, tenantId, res)) return;

      const groupPortfolios = (await storage.getPortfolios(undefined, tenantId))
        .filter((candidate: any) =>
          candidate.type === "PMS"
          && candidate.name.trim().toUpperCase() === portfolio.name.trim().toUpperCase()
          && (candidate.entityId || "") === (portfolio.entityId || "")
          && String(candidate.currency || "INR").toUpperCase() === String(portfolio.currency || "INR").toUpperCase());
      const groupIds = groupPortfolios.map((candidate: any) => candidate.id);
      const [flows, snapshotsByPortfolio] = await Promise.all([
        withTenantDbContext(getUserId(req), tenantId, async (tx) =>
          (await Promise.all(groupIds.map((id: string) => storage.getPmsCashFlows(id, tx)))).flat()),
        Promise.all(groupIds.map((id: string) => storage.getSnapshotsByPortfolio(id))),
      ]);

      const snaps = snapshotsByPortfolio.flat();
      const orderedSnapshots = [...snaps].sort((a: any, b: any) => {
        const byDate = parseSnapshotDateMs(b.asOfDate) - parseSnapshotDateMs(a.asOfDate);
        if (byDate !== 0) return byDate;
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });
      const COMPLETE_PMS_VALUATION_SOURCES = new Set(["PMS Statement", "Wealth Register Report"]);
      const latestSnapshot = orderedSnapshots.find((snapshot: any) =>
        COMPLETE_PMS_VALUATION_SOURCES.has(snapshot.sourceName)) || null;
      const latestHoldings = latestSnapshot
        ? await storage.getHoldingsBySnapshot(latestSnapshot.id)
        : [];
      const currentValue = Number(
        latestSnapshot?.totalValue
        ?? latestHoldings.reduce((sum: number, holding: any) => sum + Number(holding.currentValue || 0), 0),
      );

      const { calculatePmsXirrComparison, selectReportedPmsXirrPct } =
        await import("./pms-cash-flow-xirr");
      let reportedXirrPct: number | null = null;
      let reportedXirrSource: string | null = null;
      let reportedAsOfDate: string | null = null;
      if (latestSnapshot) {
        const reported = selectReportedPmsXirrPct(latestSnapshot.rSI, latestHoldings);
        reportedXirrPct = reported.valuePct;
        reportedXirrSource = reported.source;
        reportedAsOfDate = reported.valuePct != null ? latestSnapshot.asOfDate || null : null;
      }

      const comparison = calculatePmsXirrComparison({
        flows,
        currentValue,
        terminalDate: latestSnapshot?.asOfDate || null,
        reportedXirrPct,
      });

      res.json({
        ...comparison,
        rateUnit: "fraction",
        calculationStatus: comparison.calculatedXirr == null ? "incomplete" : "ok",
        unavailableReason: comparison.calculatedXirr == null
          ? comparison.invalidFlowCount > 0
            ? "At least one ledger entry has an invalid date, amount, or cash-flow type. Correct every invalid entry before calculating XIRR."
            : "Add the opening investment and every later contribution, withdrawal, distribution, income payment, and repayment. A latest complete statement valuation is also required."
          : null,
        // Backward-compatible aliases for older clients.
        statedIRR: comparison.calculatedXirr,
        realIRR: comparison.calculatedPostTaxXirr,
        currentValue,
        totalWithdrawn: comparison.totalReturned,
        realAbsoluteGain: comparison.postTaxAbsoluteGain,
        flowCount: flows.length,
        asOfDate: latestSnapshot?.asOfDate || null,
        reportedAsOfDate,
        reportedXirrSource,
      });
    } catch (err: any) {
      console.error("[real-irr] Error:", err);
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/reports/withholding-tax", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const requestedFy = typeof req.query.financialYear === "string" ? req.query.financialYear.trim() : "";
      const [portfolios, entities] = await Promise.all([
        storage.getPortfolios(undefined, tenantId),
        storage.getEntities(undefined, tenantId),
      ]);
      const entityNames = new Map(entities.map((entity: any) => [entity.id, entity.name]));
      const alternatives = portfolios.filter((portfolio: any) => portfolio.type === "ALTERNATIVES");
      const portfoliosById = new Map(portfolios.map((portfolio: any) => [portfolio.id, portfolio]));
      const { financialYearOf } = await import("./pms-capital-flows");
      const rows = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        const nested = await Promise.all(alternatives.map(async (portfolio: any) => {
          const flows = await storage.getPmsCashFlows(portfolio.id, tx);
          return flows
            .filter((flow: any) =>
              (flow.type === "INTEREST" || flow.type === "DIVIDEND")
              && Number(flow.withholdingTax || 0) > 0)
            .map((flow: any) => {
              const gross = Number(flow.grossAmount || (flow.amount + Number(flow.withholdingTax || 0)));
              const withheld = Number(flow.withholdingTax || 0);
              const fy = flow.financialYear || financialYearOf(flow.date);
              return {
                id: flow.id,
                financialYear: fy,
                paymentDate: flow.date,
                entityId: portfolio.entityId || null,
                entityName: portfolio.entityId ? entityNames.get(portfolio.entityId) || null : null,
                investmentName: portfolio.name,
                paymentType: flow.type,
                currency: /^[A-Z]{3}$/.test(String(portfolio.currency || "").toUpperCase())
                  ? String(portfolio.currency).toUpperCase()
                  : "INR",
                grossIncome: gross,
                withholdingTax: withheld,
                netCashReceived: Number(flow.amount),
                withholdingRatePct: gross > 0 ? (withheld / gross) * 100 : null,
                taxJurisdiction: flow.taxJurisdiction || "Singapore",
                description: flow.description || null,
              };
            });
        }));
        const allTrades = await storage.getTradeTransactions(tenantId, tx);
        const supersededTradeIds = new Set(allTrades.flatMap((trade: any) => [
          trade.reversalOfTransactionId,
          trade.correctionOfTransactionId,
        ]).filter(Boolean));
        const lrsRows = allTrades
          .filter((trade: any) =>
            !trade.reversalOfTransactionId
            && !supersededTradeIds.has(trade.id)
            && (trade.action === "INTEREST" || trade.action === "DIVIDEND")
            && Number(trade.withholdingTax || 0) > 0
            && (trade.portfolioType === "FOREIGN_STOCKS" || trade.assetType === "foreign_stock"))
          .map((trade: any) => {
            const portfolio: any = trade.portfolioId ? portfoliosById.get(trade.portfolioId) : null;
            const gross = Number(trade.grossAmount || (Number(trade.amount) + Number(trade.withholdingTax || 0)));
            const withheld = Number(trade.withholdingTax || 0);
            const currencySource = portfolio?.currency || trade.currency || "";
            const currency = /^[A-Z]{3}$/.test(String(currencySource).toUpperCase())
              ? String(currencySource).toUpperCase()
              : "SGD";
            return {
              id: `trade:${trade.id}`,
              financialYear: financialYearOf(trade.tradeDate),
              paymentDate: trade.tradeDate,
              entityId: trade.entityId || null,
              entityName: trade.entityName || (trade.entityId ? entityNames.get(trade.entityId) || null : null),
              investmentName: trade.name,
              paymentType: trade.action,
              currency,
              grossIncome: gross,
              withholdingTax: withheld,
              netCashReceived: Number(trade.amount),
              withholdingRatePct: gross > 0 ? (withheld / gross) * 100 : null,
              taxJurisdiction: trade.taxJurisdiction || "Singapore",
              description: trade.notes || null,
            };
          });
        return [...nested.flat(), ...lrsRows]
          .filter((row: any) => !requestedFy || row.financialYear === requestedFy)
          .sort((a: any, b: any) => b.paymentDate.localeCompare(a.paymentDate));
      });

      if (req.query.format === "csv") {
        const csvCell = (value: unknown) => {
          let text = String(value ?? "");
          if (typeof value === "string" && /^[=+\-@]/.test(text)) text = `'${text}`;
          return `"${text.replace(/"/g, '""')}"`;
        };
        const headers = [
          "Financial Year", "Payment Date", "Entity", "Investment", "Payment Type", "Currency",
          "Gross Income", "Withholding Tax", "Net Cash Received", "Withholding Rate %", "Tax Jurisdiction", "Description",
        ];
        const csvRows = rows.map((row: any) => [
          row.financialYear, row.paymentDate, row.entityName, row.investmentName, row.paymentType,
          row.currency, row.grossIncome, row.withholdingTax, row.netCashReceived,
          row.withholdingRatePct?.toFixed(4), row.taxJurisdiction, row.description,
        ].map(csvCell).join(","));
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="withholding-tax${requestedFy ? `-${requestedFy.replace(/[^A-Za-z0-9-]/g, "-")}` : ""}.csv"`);
        res.send([headers.map(csvCell).join(","), ...csvRows].join("\n"));
        return;
      }

      const totalsByCurrency = Array.from(rows.reduce((map: Map<string, any>, row: any) => {
        const totals = map.get(row.currency) || { currency: row.currency, grossIncome: 0, withholdingTax: 0, netCashReceived: 0 };
        totals.grossIncome += row.grossIncome;
        totals.withholdingTax += row.withholdingTax;
        totals.netCashReceived += row.netCashReceived;
        map.set(row.currency, totals);
        return map;
      }, new Map<string, any>()).values());
      res.json({ rows, totalsByCurrency });
    } catch (err: any) {
      console.error("[withholding-tax-report] Error:", err);
      res.status(500).json({ message: err.message || "Failed to build withholding tax statement" });
    }
  });

  // ─── PMS Industry Schemes (League Table) ─────────────────
  app.get("/api/pms-industry-schemes", async (_req: Request, res: Response) => {
    const schemes = await storage.getPmsIndustrySchemes();
    res.json(schemes);
  });

  // pms_industry_schemes is global admin reference data (no tenant_id). System admin only.
  app.post("/api/pms-industry-schemes", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    try {
      const { validatePmsData } = await import("./pms-seed-data");
      const warnings = validatePmsData(req.body);
      const errors = warnings.filter(w => w.severity === "error");
      if (errors.length > 0) {
        return res.status(400).json({
          message: "Data validation failed: mathematically inconsistent metrics detected",
          errors: errors.map(e => `${e.field}: ${e.message}`)
        });
      }
      const scheme = await storage.createPmsIndustryScheme(req.body);
      const softWarnings = warnings.filter(w => w.severity === "warning");
      res.json({ ...scheme, _warnings: softWarnings.length > 0 ? softWarnings.map(w => `${w.field}: ${w.message}`) : undefined });
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // pms_industry_schemes is global admin reference data (no tenant_id, 102 live rows).
  // Phase B: upgraded from session-only to system-admin guard.
  app.patch("/api/pms-industry-schemes/:id", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    try {
      const existing = await storage.getPmsIndustrySchemes();
      const current = existing.find(s => s.id === param(req, "id"));
      if (!current) return res.status(404).json({ message: "Not found" });
      const merged = { ...current, ...req.body };
      const { validatePmsData } = await import("./pms-seed-data");
      const warnings = validatePmsData(merged);
      const errors = warnings.filter(w => w.severity === "error");
      if (errors.length > 0) {
        return res.status(400).json({
          message: "Data validation failed: mathematically inconsistent metrics detected",
          errors: errors.map(e => `${e.field}: ${e.message}`)
        });
      }
      const updated = await storage.updatePmsIndustryScheme(param(req, "id"), req.body);
      if (!updated) return res.status(404).json({ message: "Not found" });
      const softWarnings = warnings.filter(w => w.severity === "warning");
      res.json({ ...updated, _warnings: softWarnings.length > 0 ? softWarnings.map(w => `${w.field}: ${w.message}`) : undefined });
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // Phase B: was misclassified as tenant-scoped (table has no tenant_id).
  // Corrected to system-admin guard for this global reference table.
  app.delete("/api/pms-industry-schemes/:id", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    await storage.deletePmsIndustryScheme(param(req, "id"));
    res.json({ ok: true });
  });

  app.get("/api/market/sector-heatmap", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const sectors = [
        { name: "Banking", ticker: "BANKBEES.NS", index: "BANKNIFTY" },
        { name: "IT", ticker: "ITBEES.NS", index: "NIFTYIT" },
        { name: "Pharma", ticker: "CIPLA.NS", index: "NIFTYPHARMA" },
        { name: "Auto", ticker: "MARUTI.NS", index: "NIFTYAUTO" },
        { name: "FMCG", ticker: "ITC.NS", index: "NIFTYFMCG" },
        { name: "Energy", ticker: "RELIANCE.NS", index: "NIFTYENERGY" },
        { name: "Metals", ticker: "TATASTEEL.NS", index: "NIFTYMETAL" },
        { name: "Realty", ticker: "DLF.NS", index: "NIFTYREALTY" },
        { name: "Infrastructure", ticker: "INFRABEES.NS", index: "INFRABEES" },
        { name: "Financial Services", ticker: "ICICIBANK.NS", index: "FINNIFTY" },
        { name: "Media", ticker: "ZEEL.NS", index: "NIFTYMEDIA" },
        { name: "Telecom", ticker: "BHARTIARTL.NS", index: "NIFTYTEL" },
        { name: "Healthcare", ticker: "SUNPHARMA.NS", index: "NIFTYHEALTHCARE" },
        { name: "Chemicals", ticker: "PIDILITIND.NS", index: "CHEMICALS" },
        { name: "Consumer Durables", ticker: "TITAN.NS", index: "NIFTYCD" },
        { name: "Capital Goods", ticker: "LT.NS", index: "NIFTYCG" },
      ];

      const results = await Promise.allSettled(
        sectors.map(async (sector) => {
          try {
            const result: any = await yahooFinanceRoutes.quote(sector.ticker);
            if (!result) return { ...sector, dayChange: null, weekChange: null, price: null };
            const dayChange = result.regularMarketChangePercent ?? null;
            const price = result.regularMarketPrice ?? null;
            const prevClose = result.regularMarketPreviousClose ?? null;
            const fiftyDayAvg = result.fiftyDayAverage ?? null;
            let weekChange: number | null = null;
            if (result.regularMarketPrice && result.fiftyTwoWeekLow != null) {
              let chart: any = null;
              try {
                chart = await Promise.race([
                  yahooFinanceRoutes.chart(sector.ticker, { period1: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), period2: new Date(), interval: "1d" as any }),
                  new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
                ]);
              } catch {}
              if (chart?.quotes && chart.quotes.length > 0) {
                const firstClose = chart.quotes[0]?.close;
                if (firstClose && price) {
                  weekChange = ((price - firstClose) / firstClose) * 100;
                }
              }
            }
            return { ...sector, dayChange, weekChange, price, prevClose, fiftyDayAvg };
          } catch {
            return { ...sector, dayChange: null, weekChange: null, price: null };
          }
        })
      );

      const sectorData = results.map((r) => r.status === "fulfilled" ? r.value : null).filter(Boolean);

      const holdingsBySector: Record<string, any[]> = {};
      try {
        const snapshots = await storage.getSnapshotsByTenantId(tenantId);
        for (const snap of snapshots) {
          const holdings = await storage.getHoldingsBySnapshot(snap.id);
          for (const h of holdings) {
            const sector = (h as any).sector || (h as any).industry || "Unclassified";
            if (!holdingsBySector[sector]) holdingsBySector[sector] = [];
            holdingsBySector[sector].push({
              companyName: (h as any).companyName,
              ticker: (h as any).ticker,
              currentValue: (h as any).currentValue,
              quantity: (h as any).quantity,
            });
          }
        }
      } catch {}

      res.json({ sectors: sectorData, holdingsBySector });
    } catch (err: any) {
      console.error("[sector-heatmap] Error:", err.message);
      res.status(500).json({ message: "Failed to fetch sector heatmap data" });
    }
  });

  app.get("/api/market/insider-activity", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      const allCompanies = await storage.getCompanies();
      const companyTickerMap = new Map<string, string>();
      for (const c of allCompanies) {
        if (c.ticker) {
          companyTickerMap.set(c.name.trim().toUpperCase(), c.ticker);
          const short = c.name.trim().toUpperCase().replace(/\s+(LTD\.?|LIMITED|PVT\.?|PRIVATE)$/i, "");
          if (short !== c.name.trim().toUpperCase()) companyTickerMap.set(short, c.ticker);
        }
      }
      const tickers: { ticker: string; name: string }[] = [];

      for (const portfolio of allPortfolios.filter(p => ["DIRECT_EQUITY", "PMS", "FOREIGN_STOCKS"].includes(p.type))) {
        const pSnaps = await storage.getSnapshotsByPortfolio(portfolio.id);
        if (pSnaps.length === 0) continue;
        const holdings = await storage.getHoldingsBySnapshot(pSnaps[0].id);
        for (const h of holdings) {
          let ticker = h.ticker || null;
          if (!ticker) {
            const name = (h.companyName || "").trim().toUpperCase();
            ticker = companyTickerMap.get(name) || companyTickerMap.get(name.replace(/\s+(LTD\.?|LIMITED|PVT\.?|PRIVATE)$/i, "")) || null;
          }
          if (ticker && !tickers.find(t => t.ticker === ticker)) {
            tickers.push({ ticker, name: h.companyName });
          }
        }
      }

      const results = [];

      const dbCompanyMarkets: Record<string, string> = {};
      for (const c of allCompanies) {
        if (c.ticker && c.market) dbCompanyMarkets[c.ticker] = c.market;
      }

      const INSIDER_BATCH = 5;
      for (let i = 0; i < Math.min(tickers.length, 20); i += INSIDER_BATCH) {
        const batch = tickers.slice(i, i + INSIDER_BATCH);
        const batchPromises = batch.map(async (stock) => {
          try {
            const market = dbCompanyMarkets[stock.ticker] || (isIndianTicker(stock.ticker) ? "India" : "US");
            const metrics = await getStockMetrics(stock.ticker, undefined, stock.name, market);
            results.push({
              ticker: stock.ticker,
              name: stock.name,
              promoterPct: null,
              institutionalPct: null,
              floatPct: null,
              insiderCount: null,
              institutionCount: null,
              currentPrice: metrics.currentPrice,
              dayChange: null,
            });
          } catch (e) {
            results.push({ ticker: stock.ticker, name: stock.name, promoterPct: null, institutionalPct: null, floatPct: null, insiderCount: null, institutionCount: null, currentPrice: null, dayChange: null });
          }
        });
        await Promise.all(batchPromises);
        if (i + INSIDER_BATCH < Math.min(tickers.length, 20)) {
          await new Promise(r => setTimeout(r, 300));
        }
      }

      res.json(results);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/market/earnings", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const allCompanies = await storage.getCompanies();
      const companyTickerMap = new Map<string, { ticker: string; market: string }>();
      for (const c of allCompanies) {
        if (c.ticker) {
          companyTickerMap.set((c.name || "").trim().toUpperCase(), { ticker: c.ticker, market: c.market || "India" });
          const shortName = (c.name || "").trim().toUpperCase().replace(/\s+(LTD\.?|LIMITED|PVT\.?|PRIVATE)$/i, "");
          if (shortName !== (c.name || "").trim().toUpperCase()) {
            companyTickerMap.set(shortName, { ticker: c.ticker, market: c.market || "India" });
          }
        }
      }

      const portfolioStocks: Array<{ companyName: string; ticker: string; nseSymbol: string; portfolioName: string; market: string }> = [];
      const seenTickers = new Set<string>();

      const userPortfolios = await storage.getPortfolios(undefined, tenantId);
      const allSnapshots: Array<{snap: any; portfolio: any}> = [];
      for (const p of userPortfolios) {
        const pSnaps = await storage.getSnapshotsByPortfolio(p.id);
        if (pSnaps.length > 0) allSnapshots.push({ snap: pSnaps[0], portfolio: p });
      }
      for (const { snap, portfolio } of allSnapshots) {
        const holdings = await storage.getHoldingsBySnapshot(snap.id);
        for (const h of holdings) {
          const companyName = ((h as any).companyName || "").trim();
          if (!companyName) continue;

          let ticker = (h as any).ticker || null;
          let market = "India";

          if (!ticker) {
            const lookup = companyTickerMap.get(companyName.toUpperCase()) ||
                           companyTickerMap.get(companyName.toUpperCase().replace(/\s+(LTD\.?|LIMITED|PVT\.?|PRIVATE)$/i, ""));
            if (lookup) {
              ticker = lookup.ticker;
              market = lookup.market;
            }
          }

          if (!ticker) continue;

          const nseSymbol = ticker.replace(/\.(NS|BO)$/, "");
          if (seenTickers.has(nseSymbol)) continue;
          seenTickers.add(nseSymbol);

          portfolioStocks.push({
            companyName,
            ticker,
            nseSymbol,
            portfolioName: portfolio?.name || "Portfolio",
            market,
          });
        }
      }

      const watchlistStocks: typeof portfolioStocks = [];
      const watchlist = await storage.getWatchlist(undefined, tenantId);
      for (const w of watchlist) {
        if (w.ticker) {
          const nseSymbol = w.ticker.replace(/\.(NS|BO)$/, "");
          if (seenTickers.has(nseSymbol)) continue;
          seenTickers.add(nseSymbol);
          watchlistStocks.push({
            companyName: w.companyName,
            ticker: w.ticker,
            nseSymbol,
            portfolioName: "Watchlist",
            market: "India",
          });
        }
      }

      const allStocks = [...portfolioStocks, ...watchlistStocks];
      console.log(`[earnings] Found ${portfolioStocks.length} portfolio stocks with tickers, ${watchlistStocks.length} watchlist stocks`);

      let nseBoardMeetings: any[] = [];
      try {
        const nseHeaders: Record<string, string> = {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "application/json",
          "Accept-Language": "en-US,en;q=0.9",
          "Referer": "https://www.nseindia.com/companies-listing/corporate-filings-board-meetings",
        };
        const sessionRes = await Promise.race([
          fetch("https://www.nseindia.com", { headers: nseHeaders, redirect: "follow" }),
          new Promise<Response>((_, reject) => setTimeout(() => reject(new Error("NSE session timeout")), 10000)),
        ]);
        const setCookie = sessionRes.headers.get("set-cookie");
        if (setCookie) {
          const cookies = setCookie.split(",").map(c => c.split(";")[0].trim()).join("; ");
          nseHeaders["Cookie"] = cookies;
        }

        const nseResponse = await Promise.race([
          fetch("https://www.nseindia.com/api/corporate-board-meetings?index=equities", {
            headers: nseHeaders,
          }),
          new Promise<Response>((_, reject) => setTimeout(() => reject(new Error("NSE timeout")), 15000)),
        ]);
        if (nseResponse.ok) {
          nseBoardMeetings = await nseResponse.json() as any[];
          console.log(`[earnings] Fetched ${nseBoardMeetings.length} board meetings from NSE`);
        } else {
          console.log(`[earnings] NSE returned status ${nseResponse.status}`);
        }
      } catch (err: any) {
        console.log("[earnings] NSE board meetings fetch failed:", err.message);
      }

      const resultsMap = new Map<string, any>();

      if (nseBoardMeetings.length > 0) {
        const resultsMeetings = nseBoardMeetings.filter((m: any) => {
          const purpose = (m.bm_purpose || "").toLowerCase();
          const desc = (m.bm_desc || "").toLowerCase();
          return purpose.includes("financial result") ||
                 (purpose.includes("board meeting intimation") && (desc.includes("financial result") || desc.includes("unaudited") || desc.includes("audited") || desc.includes("quarterly")));
        });

        const nseSymbolMap = new Map<string, any>();
        for (const meeting of resultsMeetings) {
          const sym = meeting.bm_symbol;
          if (!nseSymbolMap.has(sym)) {
            nseSymbolMap.set(sym, meeting);
          }
        }

        for (const stock of allStocks) {
          const meeting = nseSymbolMap.get(stock.nseSymbol);
          if (meeting) {
            const earningsDate = parseNseDate(meeting.bm_date);
            resultsMap.set(stock.nseSymbol, {
              ticker: stock.ticker,
              companyName: stock.companyName,
              portfolioName: stock.portfolioName,
              source: portfolioStocks.includes(stock) ? "portfolio" : "watchlist",
              earningsDate,
              purpose: meeting.bm_purpose,
              industry: meeting.sm_indusrty || null,
              previousEps: null,
              estimateEps: null,
              revenue: null,
              currency: "INR",
              currentPrice: null,
              dataSource: "NSE",
            });
          }
        }
      }

      const stocksWithoutNseData = allStocks.filter(s => !resultsMap.has(s.nseSymbol));
      if (stocksWithoutNseData.length > 0) {
        const BATCH_SIZE = 15;
        for (let batchIdx = 0; batchIdx < stocksWithoutNseData.length; batchIdx += BATCH_SIZE) {
          const batch = stocksWithoutNseData.slice(batchIdx, batchIdx + BATCH_SIZE);
          const yahooData = await Promise.allSettled(
            batch.map(async (stock) => {
              try {
                let yahooTicker = stock.ticker;
                if (!yahooTicker.includes(".") && stock.market === "India") {
                  yahooTicker = `${yahooTicker}.NS`;
                }
                const result: any = await Promise.race([
                  yahooFinanceRoutes.quoteSummary(yahooTicker, {
                    modules: ["calendarEvents", "earnings", "price"],
                  }),
                  new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
                ]);

                const calEvents = result?.calendarEvents;
                const earnings = result?.earnings;
                const price = result?.price;

                let earningsDate: string | null = null;
                if (calEvents?.earnings?.earningsDate && calEvents.earnings.earningsDate.length > 0) {
                  earningsDate = new Date(calEvents.earnings.earningsDate[0]).toISOString().split("T")[0];
                }

                let previousEps: number | null = null;
                if (earnings?.earningsChart?.quarterly && earnings.earningsChart.quarterly.length > 0) {
                  const lastQ = earnings.earningsChart.quarterly[earnings.earningsChart.quarterly.length - 1];
                  previousEps = lastQ?.actual?.raw ?? lastQ?.actual ?? null;
                }

                let estimateEps: number | null = null;
                if (calEvents?.earnings?.earningsAverage != null) {
                  estimateEps = calEvents.earnings.earningsAverage;
                }

                return {
                  key: stock.nseSymbol,
                  data: {
                    ticker: stock.ticker,
                    companyName: stock.companyName,
                    portfolioName: stock.portfolioName,
                    source: portfolioStocks.includes(stock) ? "portfolio" : "watchlist",
                    earningsDate,
                    previousEps,
                    estimateEps,
                    revenue: null,
                    currency: price?.currency || "INR",
                    currentPrice: price?.regularMarketPrice?.raw ?? price?.regularMarketPrice ?? null,
                    dataSource: earningsDate ? "Yahoo Finance" : null,
                  },
                };
              } catch {
                return {
                  key: stock.nseSymbol,
                  data: {
                    ticker: stock.ticker,
                    companyName: stock.companyName,
                    portfolioName: stock.portfolioName,
                    source: portfolioStocks.includes(stock) ? "portfolio" : "watchlist",
                    earningsDate: null,
                    previousEps: null,
                    estimateEps: null,
                    revenue: null,
                    currency: null,
                    currentPrice: null,
                    dataSource: null,
                  },
                };
              }
            })
          );

          for (const r of yahooData) {
            if (r.status === "fulfilled" && r.value) {
              resultsMap.set(r.value.key, r.value.data);
            }
          }
        }
      }

      for (const stock of allStocks) {
        if (!resultsMap.has(stock.nseSymbol)) {
          resultsMap.set(stock.nseSymbol, {
            ticker: stock.ticker,
            companyName: stock.companyName,
            portfolioName: stock.portfolioName,
            source: portfolioStocks.includes(stock) ? "portfolio" : "watchlist",
            earningsDate: null,
            previousEps: null,
            estimateEps: null,
            revenue: null,
            currency: null,
            currentPrice: null,
            dataSource: null,
          });
        }
      }

      const results = Array.from(resultsMap.values());
      const withDates = results.filter(r => r.earningsDate);
      const nseCount = results.filter(r => r.dataSource === "NSE").length;
      const yahooCount = results.filter(r => r.dataSource === "Yahoo Finance").length;
      console.log(`[earnings] Results: ${results.length} portfolio stocks tracked, ${withDates.length} with dates (${nseCount} NSE, ${yahooCount} Yahoo)`);

      res.json({ earnings: results, totalTracked: allStocks.length, totalWithTickers: allStocks.length });
    } catch (err: any) {
      console.error("[earnings] Error:", err.message);
      res.status(500).json({ message: "Failed to fetch earnings data" });
    }
  });

  // Phase 7C: goals routes wrapped in withTenantDbContext.
  // Same pattern as rebalance_targets (Phase 7B). The helper verifies active
  // membership and sets app.active_tenant_id / app.current_user_id via SET LOCAL
  // so DB-layer isolation is ready for FORCE ROW LEVEL SECURITY (Phase 7H).
  // For POST/PUT/DELETE: createAuditEvent runs inside the same callback so the
  // goal write and audit record are atomic within a single transaction.

  app.get("/api/goals", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const data = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getGoals(undefined, tenantId);
    });
    res.json(data);
  });

  app.post("/api/goals", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const created = await withTenantDbContext(userId, tenantId, async () => {
      const goal = await storage.createGoal({ ...body, userId, tenantId });
      await storage.createAuditEvent({ entityType: "goal", entityId: goal.id, action: "created", details: `Goal "${goal.name}" created with target ₹${goal.targetAmount}`, userId, tenantId });
      return goal;
    });
    res.json(created);
  });

  app.put("/api/goals/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getGoal(id);
    if (!existing) { res.status(404).json({ message: "Goal not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const updated = await withTenantDbContext(userId, tenantId, async () => {
      const goal = await storage.updateGoal(id, body);
      if (goal) await storage.createAuditEvent({ entityType: "goal", entityId: goal.id, action: "updated", details: `Goal "${goal.name}" updated`, userId, tenantId });
      return goal;
    });
    if (!updated) { res.status(404).json({ message: "Goal not found" }); return; }
    res.json(updated);
  });

  app.delete("/api/goals/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getGoal(id);
    if (!existing) { res.status(404).json({ message: "Goal not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await withTenantDbContext(userId, tenantId, async () => {
      await storage.deleteGoal(id);
      await storage.createAuditEvent({ entityType: "goal", entityId: id, action: "deleted", details: "Goal deleted", userId, tenantId });
    });
    res.json({ success: true });
  });

  // ─── Stress Test Scenarios ──────────────────────────
  // Server-side payload schema: tenantId/userId are set server-side, never trusted from client.
  // NOTE: drizzle-zod v0.7 caps `real` columns at 8_388_607 (the float32 mantissa
  // limit), which wrongly rejects large portfolio snapshot amounts (₹ crore values).
  // Override the numeric fields with plain numbers so full portfolio values validate.
  const stressScenarioBodySchema = insertStressScenarioSchema
    .omit({ tenantId: true, userId: true, lastComputedAt: true })
    .partial({ description: true, sectorDrawdowns: true, mcapDrawdowns: true, classDrawdowns: true, recoveryMonths: true, lastCurrentValue: true, lastStressedValue: true, lastImpact: true, lastImpactPct: true })
    .extend({
      equityDrawdown: sifZ.number(),
      lastCurrentValue: sifZ.number().nullish(),
      lastStressedValue: sifZ.number().nullish(),
      lastImpact: sifZ.number().nullish(),
      lastImpactPct: sifZ.number().nullish(),
      lastComputedAt: sifZ.coerce.date().nullish(),
    });

  app.get("/api/stress-scenarios", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const data = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getStressScenarios(undefined, tenantId);
    });
    res.json(data);
  });

  app.post("/api/stress-scenarios", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const parsed = stressScenarioBodySchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: "Invalid scenario", errors: parsed.error.flatten() }); return; }
    const body = parsed.data;
    const created = await withTenantDbContext(userId, tenantId, async () => {
      const scenario = await storage.createStressScenario({ ...body, userId, tenantId });
      await storage.createAuditEvent({ entityType: "stress_scenario", entityId: scenario.id, action: "created", details: `Stress scenario "${scenario.name}" created (equity drawdown ${scenario.equityDrawdown}%)`, userId, tenantId });
      return scenario;
    });
    res.json(created);
  });

  app.put("/api/stress-scenarios/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getStressScenario(id);
    if (!existing) { res.status(404).json({ message: "Scenario not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    const parsed = stressScenarioBodySchema.partial().safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ message: "Invalid scenario", errors: parsed.error.flatten() }); return; }
    const body = parsed.data;
    const updated = await withTenantDbContext(userId, tenantId, async () => {
      const scenario = await storage.updateStressScenario(id, body);
      if (scenario) await storage.createAuditEvent({ entityType: "stress_scenario", entityId: scenario.id, action: "updated", details: `Stress scenario "${scenario.name}" updated`, userId, tenantId });
      return scenario;
    });
    if (!updated) { res.status(404).json({ message: "Scenario not found" }); return; }
    res.json(updated);
  });

  app.delete("/api/stress-scenarios/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getStressScenario(id);
    if (!existing) { res.status(404).json({ message: "Scenario not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await withTenantDbContext(userId, tenantId, async () => {
      await storage.deleteStressScenario(id);
      await storage.createAuditEvent({ entityType: "stress_scenario", entityId: id, action: "deleted", details: "Stress scenario deleted", userId, tenantId });
    });
    res.json({ success: true });
  });

  // ─── Rebalance Targets ──────────────────────────────
  // Phase 7B: all four routes wrapped in withTenantDbContext.
  // The helper verifies active membership, then opens a transaction and sets
  // app.active_tenant_id / app.current_user_id via SET LOCAL so that future
  // RLS policy enforcement (FORCE ROW LEVEL SECURITY, Phase 7H) will work
  // without any further route changes.
  // Note: Because the app DB user is the table owner, RLS policies do not
  // filter queries made through the global `db` instance until FORCE ROW LEVEL
  // SECURITY is added. Application-layer guards (resolveActiveTenantId +
  // assertRecordBelongsToTenant) remain the active enforcement layer now.

  app.get("/api/rebalance-targets", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const data = await withTenantDbContext(userId, tenantId, async () => {
      return storage.getRebalanceTargets(undefined, tenantId);
    });
    res.json(data);
  });

  app.post("/api/rebalance-targets", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const created = await withTenantDbContext(userId, tenantId, async () => {
      return storage.createRebalanceTarget({ ...req.body, userId, tenantId });
    });
    res.json(created);
  });

  app.put("/api/rebalance-targets/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getRebalanceTarget(id);
    if (!existing) { res.status(404).json({ message: "Target not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const updated = await withTenantDbContext(userId, tenantId, async () => {
      return storage.updateRebalanceTarget(id, body);
    });
    if (!updated) { res.status(404).json({ message: "Target not found" }); return; }
    res.json(updated);
  });

  app.delete("/api/rebalance-targets/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const userId = getUserId(req);
    const existing = await storage.getRebalanceTarget(id);
    if (!existing) { res.status(404).json({ message: "Target not found" }); return; }
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await withTenantDbContext(userId, tenantId, async () => {
      await storage.deleteRebalanceTarget(id);
    });
    res.json({ success: true });
  });

  // ─── Audit Events ──────────────────────────────────
  app.get("/api/audit-events", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const limit = parseInt(req.query.limit as string) || 100;
    const data = await storage.getAuditEvents(limit, undefined, tenantId);
    res.json(data);
  });

  app.post("/api/audit-events", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const { tenantId: _t, tenant_id: _t2, ...body } = req.body;
    const userId = getUserId(req);
    const created = await storage.createAuditEvent({ ...body, userId, tenantId });
    res.json(created);
  });

  // Bulk creation of global PMS reference schemes — system admin only.
  app.post("/api/pms-industry-schemes/bulk", async (req: Request, res: Response) => {
    if (!await checkSystemAdmin(req, res)) return;
    try {
      const { schemes } = req.body;
      if (!Array.isArray(schemes)) return res.status(400).json({ message: "schemes must be an array" });
      const { validatePmsData } = await import("./pms-seed-data");
      const rejected: { scheme: string; errors: string[] }[] = [];
      const validSchemes: any[] = [];
      for (const s of schemes) {
        const warnings = validatePmsData(s);
        const errors = warnings.filter(w => w.severity === "error");
        if (errors.length > 0) {
          rejected.push({ scheme: `${s.strategyName} (${s.managerName})`, errors: errors.map(e => `${e.field}: ${e.message}`) });
        } else {
          validSchemes.push(s);
        }
      }
      const result = validSchemes.length > 0 ? await storage.bulkUpsertPmsIndustrySchemes(validSchemes) : [];
      res.json({ count: result.length, schemes: result, rejected: rejected.length > 0 ? rejected : undefined });
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.get("/api/analytics/correlation", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      const equityPortfolios = allPortfolios.filter(p => ["DIRECT_EQUITY", "PMS", "FOREIGN_STOCKS"].includes(p.type));
      const allSnapshots = await storage.getSnapshotsByTenantId(tenantId);

      const holdingsMap = new Map<string, { ticker: string; value: number; name: string }>();

      for (const portfolio of equityPortfolios) {
        const pSnaps = allSnapshots.filter(s => s.portfolioId === portfolio.id).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        if (pSnaps.length === 0) continue;
        const holdings = await storage.getHoldingsBySnapshot(pSnaps[0].id);
        for (const h of holdings) {
          if (!h.ticker || !h.currentValue) continue;
          const key = h.ticker;
          const existing = holdingsMap.get(key);
          if (existing) {
            existing.value += h.currentValue;
          } else {
            holdingsMap.set(key, { ticker: h.ticker, value: h.currentValue, name: h.companyName });
          }
        }
      }

      const topHoldings = Array.from(holdingsMap.values())
        .sort((a, b) => b.value - a.value)
        .slice(0, 12);

      if (topHoldings.length < 2) {
        res.json({ stocks: [], matrix: [] });
        return;
      }

      const yahooFinance = yahooFinanceRoutes;
      const priceData: Map<string, number[]> = new Map();
      const endDate = new Date();
      const startDate = new Date();
      startDate.setMonth(startDate.getMonth() - 6);

      for (const stock of topHoldings) {
        try {
          const chart = await yahooFinance.chart(stock.ticker, {
            period1: startDate,
            period2: endDate,
            interval: "1d" as any,
          });
          const closes = chart.quotes.map((q: any) => q.close).filter(Boolean) as number[];
          if (closes.length > 20) {
            priceData.set(stock.ticker, closes);
          }
        } catch (e) {
        }
      }

      const validStocks = topHoldings.filter(s => priceData.has(s.ticker));
      const n = validStocks.length;
      const matrix: number[][] = Array.from({ length: n }, () => Array(n).fill(0));

      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          if (i === j) { matrix[i][j] = 1; continue; }
          if (j < i) { matrix[i][j] = matrix[j][i]; continue; }
          const prices1 = priceData.get(validStocks[i].ticker)!;
          const prices2 = priceData.get(validStocks[j].ticker)!;
          const minLen = Math.min(prices1.length, prices2.length);
          const returns1 = [];
          const returns2 = [];
          for (let k = 1; k < minLen; k++) {
            returns1.push((prices1[k] - prices1[k-1]) / prices1[k-1]);
            returns2.push((prices2[k] - prices2[k-1]) / prices2[k-1]);
          }
          const mean1 = returns1.reduce((a, b) => a + b, 0) / returns1.length;
          const mean2 = returns2.reduce((a, b) => a + b, 0) / returns2.length;
          let cov = 0, std1 = 0, std2 = 0;
          for (let k = 0; k < returns1.length; k++) {
            const d1 = returns1[k] - mean1;
            const d2 = returns2[k] - mean2;
            cov += d1 * d2;
            std1 += d1 * d1;
            std2 += d2 * d2;
          }
          matrix[i][j] = (std1 > 0 && std2 > 0) ? cov / Math.sqrt(std1 * std2) : 0;
          matrix[j][i] = matrix[i][j];
        }
      }

      res.json({
        stocks: validStocks.map(s => ({ ticker: s.ticker, name: s.name, value: s.value })),
        matrix
      });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ─── AI Insights ─────────────
  app.get("/api/ai-insights", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const type = req.query.type as string | undefined;
      const insights = type
        ? await storage.getAiInsightsByType(type, tenantId)
        : await storage.getAiInsights(tenantId);
      res.json(insights);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/ai-insights/generate", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const validTypes = ["portfolio_health", "decision_review", "opportunities", "risk_analysis", "custom"];
      const { type, question } = req.body;
      if (!type || !validTypes.includes(type)) {
        return res.status(400).json({ message: `type must be one of: ${validTypes.join(", ")}` });
      }
      if (type === "custom" && (!question || typeof question !== "string" || !question.trim())) {
        return res.status(400).json({ message: "question is required for custom type" });
      }

      const { generateInsight, getInsightTitle } = await import("./ai-insights");
      const stream = await generateInsight({ type, question }, tenantId, getUserId(req));

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      let fullContent = "";

      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content || "";
        if (delta) {
          fullContent += delta;
          res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
        }
      }

      const title = getInsightTitle(type, question);
      const saved = await storage.createAiInsight({
        type,
        title,
        content: fullContent,
        context: { question: question || null },
        userId: getUserId(req),
        tenantId,
      });

      res.write(`data: ${JSON.stringify({ done: true, insightId: saved.id })}\n\n`);
      res.end();
    } catch (error: any) {
      console.error("[ai-insights] Error:", error.message);
      if (!res.headersSent) {
        res.status(500).json({ message: error.message });
      } else {
        res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
        res.end();
      }
    }
  });

  app.delete("/api/ai-insights/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const insight = await storage.getAiInsight(param(req, "id"));
      if (!assertRecordBelongsToTenant(insight, tenantId, res)) return;
      await storage.deleteAiInsight(param(req, "id"));
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ─── FX Rates ─────────────
  app.get("/api/fx-rates", async (req: Request, res: Response) => {
    try {
      const currencies = ((req.query.currencies as string) || "").split(",").filter(Boolean);
      const rates: Record<string, number> = { INR: 1 };
      for (const cur of currencies) {
        if (cur !== "INR" && !rates[cur]) {
          rates[cur] = await getClosingExchangeRate(cur, "INR");
        }
      }
      res.json(rates);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ─── PMS Churn (Quarterly Realized Gains) ─────────────
  app.get("/api/pms-churn", async (req: Request, res: Response) => {
    const fy = (req.query.fy as string) || "FY2025-26";
    const data = await storage.getPmsChurnByFy(fy);
    res.json(data);
  });

  app.post("/api/pms-churn", async (req: Request, res: Response) => {
    try {
      const created = await storage.createPmsChurn(req.body);
      res.json(created);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  });

  // pms_churn has portfolio_id FK — verify parent portfolio belongs to active tenant.
  app.patch("/api/pms-churn/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const existing = await storage.getPmsChurn(id);
    if (!existing) { res.status(404).json({ message: "Not found" }); return; }
    const portfolio = await storage.getPortfolio(existing.portfolioId);
    if (!portfolio || !assertRecordBelongsToTenant(portfolio, tenantId, res)) return;
    const { tenantId: _t, tenant_id: _t2, portfolioId: _p, ...body } = req.body;
    try {
      const updated = await storage.updatePmsChurn(id, body);
      if (!updated) return res.status(404).json({ message: "Not found" });
      res.json(updated);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  });

  app.delete("/api/pms-churn/:id", async (req: Request, res: Response) => {
    await storage.deletePmsChurn(param(req, "id"));
    res.json({ ok: true });
  });

  // ─── Debt Funds Import ──────────────────────────────────
  app.post("/api/debt-funds/import-excel", upload.array("file", 1), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ message: "No file uploaded" });
        return;
      }
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const file = files[0];
      let excelBuffer = file.buffer;
      const isPdf = file.originalname?.toLowerCase().endsWith(".pdf") || file.mimetype === "application/pdf";

      if (isPdf) {
        try {
          // Buffer was already decrypted by unlockReqPdfs — parse without a password.
          const pdfResult = await convertPdfToExcelBuffer(file.buffer);
          excelBuffer = pdfResult.excelBuffer;
        } catch (pdfErr: any) {
          res.status(400).json({ message: pdfErr.message || "Failed to extract data from PDF", code: pdfErr.code });
          return;
        }
      }

      const result = parseExcelBuffer(excelBuffer);
      if (result.holdings.length === 0) {
        res.status(400).json({ message: result.errors.join(", ") || "No holdings found in the uploaded file" });
        return;
      }

      const DEBT_KEYWORDS = /liquid|ultra short|short duration|low duration|money market|medium duration|medium term|long duration|long term|dynamic bond|corporate bond|corp bond|credit risk|banking.*psu|gilt|floater|overnight|debt|fixed income|income fund|constant maturity|short term|bond fund|nhai|fvrs|coupon|maturity date|bank.*\d+%|plc.*\d+%|\d+%.*\d{4}|export import bank|eln|fixed coupon|vcc|sovereign|treasury/i;

      const debtFunds = result.holdings
        .filter((h: any) => {
          const name = (h.companyName || h.rawHoldingText || "").toLowerCase();
          return DEBT_KEYWORDS.test(name);
        })
        .map((h: any) => ({
          fundName: h.companyName || h.rawHoldingText || "Unknown Fund",
          investedAmount: h.purchaseValue || 0,
          currentValue: h.currentValue || 0,
          units: h.quantity || 0,
          nav: h.marketPrice || null,
          entityName: h.entityName || "",
          accountId: h.accountId || "",
        }));

      if (debtFunds.length === 0) {
        const allFunds = result.holdings.map((h: any) => ({
          fundName: h.companyName || h.rawHoldingText || "Unknown Fund",
          investedAmount: h.purchaseValue || 0,
          currentValue: h.currentValue || 0,
          units: h.quantity || 0,
          nav: h.marketPrice || null,
          entityName: h.entityName || "",
          accountId: h.accountId || "",
        }));
        res.json({
          funds: allFunds,
          totalFunds: allFunds.length,
          errors: [...result.errors, "No debt-specific funds detected. Showing all holdings — please review and remove non-debt funds before importing."],
          asOfDate: result.asOfDate,
        });
        return;
      }

      res.json({
        funds: debtFunds,
        totalFunds: debtFunds.length,
        errors: result.errors,
        asOfDate: result.asOfDate,
      });
    } catch (err: any) {
      console.error("[debt-funds-import-excel] Error:", err);
      res.status(500).json({ message: err.message || "Failed to parse file" });
    }
  });

  app.post("/api/debt-funds/import-screenshot", upload.array("file", 10), async (req: Request, res: Response) => {
    try {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ message: "No files uploaded" });
        return;
      }
      const imageFiles = files.filter(f =>
        f.mimetype?.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(f.originalname || "")
      );
      if (imageFiles.length === 0) {
        res.status(400).json({ message: "No image files found. Please upload screenshots." });
        return;
      }

      const { openai } = await import("./replit_integrations/image/client");
      const DEBT_FUND_PROMPT = `You are a financial data extraction expert. Analyze this screenshot of debt/fixed-income mutual fund holdings and extract all fund data into structured JSON.

Extract EVERY debt/fixed-income fund holding visible in the image. For each fund, extract:
- fundName: Full scheme name (e.g., "ICICI Prudential Liquid Fund Direct Plan Growth")
- investedAmount: Total cost/investment value (number, no commas/symbols)
- currentValue: Current market value (number)
- units: Number of units held (can be decimal)
- nav: Current NAV per unit (number)
- entityName: Account holder name if visible
- accountId: Folio/account number if visible
- isDebtFund: true if this is a debt/fixed-income fund, false if it's an equity fund

RULES:
1. Extract ALL rows — every single fund must be captured
2. Numbers should be plain numbers without commas or currency symbols
3. If a field is not visible, use null
4. Debt fund indicators: Liquid, Ultra Short Duration, Short Duration, Low Duration, Corporate Bond, Gilt, Banking & PSU, Credit Risk, Dynamic Bond, Money Market, Overnight, Floater, Medium Duration, Medium to Long Duration, Long Duration, Fixed Income, Debt, Constant Maturity
5. Equity fund indicators: Flexi Cap, Large Cap, Mid Cap, Small Cap, Multi Cap, ELSS, Equity, Index Fund (equity-based), Thematic, Sectoral, Value, Contra, Focused, Dividend Yield
6. Mark isDebtFund = true for debt funds and false for equity funds

Respond with ONLY valid JSON:
{
  "funds": [
    {
      "fundName": "string",
      "investedAmount": number or null,
      "currentValue": number or null,
      "units": number or null,
      "nav": number or null,
      "entityName": "string or empty",
      "accountId": "string or empty",
      "isDebtFund": boolean
    }
  ],
  "asOfDate": "string or null"
}`;

      const allFunds: any[] = [];
      const errors: string[] = [];
      let asOfDate: string | null = null;

      for (const img of imageFiles) {
        try {
          const base64Image = img.buffer.toString("base64");
          const mediaType = img.mimetype?.startsWith("image/") ? img.mimetype : "image/png";
          const response = await openai.chat.completions.create({
            model: "gpt-5",
            messages: [{
              role: "user",
              content: [
                { type: "text", text: DEBT_FUND_PROMPT },
                { type: "image_url", image_url: { url: `data:${mediaType};base64,${base64Image}`, detail: "high" } },
              ],
            }],
            max_completion_tokens: 4096,
          });

          const responseText = response.choices[0]?.message?.content || "";
          const jsonMatch = responseText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            if (parsed.funds?.length > 0) {
              allFunds.push(...parsed.funds);
            }
            if (parsed.asOfDate && !asOfDate) asOfDate = parsed.asOfDate;
          }
        } catch (imgErr: any) {
          errors.push(`Failed to parse image: ${imgErr.message}`);
        }
      }

      if (allFunds.length === 0) {
        res.status(400).json({ message: errors.join(", ") || "No debt funds found in screenshots" });
        return;
      }

      const debtOnly = allFunds.filter((f: any) => f.isDebtFund !== false);
      const DEBT_KW = /liquid|ultra short|short duration|low duration|money market|medium duration|medium term|long duration|long term|dynamic bond|corporate bond|corp bond|credit risk|banking.*psu|gilt|floater|overnight|debt|fixed income|income fund|constant maturity|short term|bond fund|nhai|fvrs|coupon|maturity date|bank.*\d+%|plc.*\d+%|\d+%.*\d{4}|export import bank|eln|fixed coupon|vcc|sovereign|treasury/i;
      const filteredFunds = debtOnly.length > 0 ? debtOnly : allFunds.filter((f: any) => DEBT_KW.test(f.fundName || ""));
      const finalFunds = filteredFunds.length > 0 ? filteredFunds : allFunds;
      if (finalFunds === allFunds && allFunds.length > 0) {
        errors.push("Could not identify debt-specific funds. Showing all holdings — please review and remove non-debt funds before importing.");
      }

      res.json({
        funds: finalFunds,
        totalFunds: finalFunds.length,
        errors,
        asOfDate,
      });
    } catch (err: any) {
      console.error("[debt-funds-import-screenshot] Error:", err);
      res.status(500).json({ message: err.message || "Failed to parse screenshots" });
    }
  });

  app.post("/api/debt-funds/import-confirm", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { funds } = req.body;
      if (!funds || !Array.isArray(funds) || funds.length === 0) {
        res.status(400).json({ message: "No funds provided" });
        return;
      }
      for (const fund of funds) {
        const dateError = purchaseDateValidationError(fund?.purchaseDate);
        if (dateError) return res.status(400).json({ message: dateError });
        if (fund?.entityId && !await tenantEntity(String(fund.entityId), tenantId)) {
          return res.status(400).json({ message: "Invalid entity owner" });
        }
      }

      const created: any[] = [];
      for (const f of funds) {
        try {
          const fund = await storage.createDebtFund({
            fundName: f.fundName || "Unknown Fund",
            investedAmount: f.investedAmount ? parseFloat(String(f.investedAmount)) : 0,
            currentValue: f.currentValue ? parseFloat(String(f.currentValue)) : 0,
            units: f.units ? parseFloat(String(f.units)) : null,
            nav: f.nav ? parseFloat(String(f.nav)) : null,
            schemeCode: f.schemeCode || null,
            category: f.category || null,
            subCategory: f.subCategory || null,
            fundHouse: f.fundHouse || null,
            fundManager: f.fundManager || null,
            benchmark: f.benchmark || null,
            purchaseDate: f.purchaseDate || null,
            ytm: null, modifiedDuration: null, averageMaturity: null, macaulayDuration: null,
            aum: null, expenseRatio: null, exitLoad: null, growwRating: null,
            creditQualityAAA: null, creditQualityAA: null, creditQualityA: null,
            creditQualityBBB: null, creditQualityBelowBBB: null, creditQualitySovereign: null, creditQualityCash: null,
            riskLevel: null, notes: null,
            return1m: null, return3m: null, return6m: null, return1y: null, return3y: null, return5y: null,
            entityId: f.entityId || null,
            userId: getUserId(req), tenantId,
          });
          created.push(fund);
        } catch (e: any) {
          console.error(`[debt-funds-import-confirm] Error creating ${f.fundName}:`, e.message);
        }
      }

      res.json({ created: created.length, total: funds.length, fundIds: created.map((f: any) => f.id) });
    } catch (err: any) {
      console.error("[debt-funds-import-confirm] Error:", err);
      res.status(500).json({ message: err.message || "Failed to import funds" });
    }
  });

  // ─── Insurance Policies ───────────────────────────────────
  app.get("/api/insurance-policies", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const policies = await storage.getInsurancePolicies(undefined, tenantId);
    const withDocumentMetadata = await withBankCashTenantDbContext(getUserId(req), tenantId, async (tx) =>
      Promise.all(policies.map(async (policy) => {
        const document = await storage.getInsurancePolicyDocument(policy.id, tenantId, tx);
        return {
          ...policy,
          documentMetadata: document ? {
            id: document.id, fileName: document.fileName, mimeType: document.mimeType,
            fileSize: document.fileSize, createdAt: document.createdAt, updatedAt: document.updatedAt,
          } : null,
        };
      })),
    );
    res.json(withDocumentMetadata);
  });

  app.get("/api/insurance-policies/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const policy = await storage.getInsurancePolicy(param(req, "id"), tenantId);
    if (!policy) return res.status(404).json({ message: "Not found" });
    res.json(policy);
  });

  app.post("/api/insurance-policies", receiveInsuranceDocument, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      if (!req.file) return res.status(400).json({ message: "Policy document is required" });
      let parsedBody: Record<string, unknown>;
      try {
        parsedBody = JSON.parse(String(req.body?.policy || "{}"));
      } catch {
        return res.status(400).json({ message: "Policy details must be valid JSON" });
      }
      const { tenantId: _t, archivedAt: _a, renewedFromPolicyId: _r, ...body } = parsedBody;
      const validationError = insurancePolicyCreateValidationError(body);
      if (validationError) return res.status(400).json({ message: validationError });
      if (body.entityId && !await tenantEntity(String(body.entityId), tenantId)) {
        return res.status(400).json({ message: "Entity is not in the active tenant" });
      }
      const mimeType = detectedInsuranceDocumentMime(req.file.buffer);
      if (!mimeType) return res.status(400).json({ message: "Only valid PDF, JPEG, PNG, or WebP documents are accepted" });
      const fileName = path.basename(req.file.originalname || "policy-document").replace(/[\r\n"]/g, "_").slice(0, 255);
      const policy = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        const created = await storage.createInsurancePolicy({ ...body, userId: getUserId(req), tenantId } as any, tx);
        const document = await storage.upsertInsurancePolicyDocument(
          created.id,
          tenantId,
          { fileName, mimeType, fileData: req.file!.buffer },
          tx,
        );
        return {
          ...created,
          documentMetadata: {
            id: document.id,
            fileName: document.fileName,
            mimeType: document.mimeType,
            fileSize: document.fileSize,
            createdAt: document.createdAt,
            updatedAt: document.updatedAt,
          },
        };
      });
      res.status(201).json(policy);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.post("/api/insurance-policies/:id/renew", receiveInsuranceDocument, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const oldPolicyId = param(req, "id");
      const oldPolicy = await storage.getInsurancePolicy(oldPolicyId, tenantId);
      if (!oldPolicy) return res.status(404).json({ message: "Policy not found" });
      if (oldPolicy.archivedAt) return res.status(409).json({ message: "Archived policies cannot be renewed again" });
      if (!req.file) return res.status(400).json({ message: "New policy document is required" });
      let parsedBody: Record<string, unknown>;
      try {
        parsedBody = JSON.parse(String(req.body?.policy || "{}"));
      } catch {
        return res.status(400).json({ message: "Policy details must be valid JSON" });
      }
      const { tenantId: _t, archivedAt: _a, renewedFromPolicyId: _r, ...body } = parsedBody;
      const validationError = insurancePolicyCreateValidationError(body);
      if (validationError) return res.status(400).json({ message: validationError });
      if (body.entityId && !await tenantEntity(String(body.entityId), tenantId)) {
        return res.status(400).json({ message: "Entity is not in the active tenant" });
      }
      const mimeType = detectedInsuranceDocumentMime(req.file.buffer);
      if (!mimeType) return res.status(400).json({ message: "Only valid PDF, JPEG, PNG, or WebP documents are accepted" });
      const fileName = path.basename(req.file.originalname || "policy-document").replace(/[\r\n"]/g, "_").slice(0, 255);
      const renewed = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        const archived = await storage.archiveInsurancePolicyForRenewal(oldPolicyId, tenantId, tx);
        if (!archived) throw Object.assign(new Error("This policy has already been renewed"), { status: 409 });
        const created = await storage.createInsurancePolicy({
          ...body,
          renewedFromPolicyId: oldPolicyId,
          archivedAt: null,
          userId: getUserId(req),
          tenantId,
        } as any, tx);
        const document = await storage.upsertInsurancePolicyDocument(
          created.id,
          tenantId,
          { fileName, mimeType, fileData: req.file!.buffer },
          tx,
        );
        return {
          ...created,
          documentMetadata: {
            id: document.id, fileName: document.fileName, mimeType: document.mimeType,
            fileSize: document.fileSize, createdAt: document.createdAt, updatedAt: document.updatedAt,
          },
        };
      });
      res.status(201).json(renewed);
    } catch (err: any) {
      res.status(err.status || 400).json({ message: err.message });
    }
  });

  app.put("/api/insurance-policies/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const existing = await storage.getInsurancePolicy(id, tenantId);
      if (!existing) return res.status(404).json({ message: "Not found" });
      if (existing.archivedAt) return res.status(409).json({ message: "Archived policies are read-only" });
      const { tenantId: _t, archivedAt: _a, renewedFromPolicyId: _r, ...body } = req.body;
      const validationError = insurancePolicyValidationError({ ...existing, ...body });
      if (validationError) return res.status(400).json({ message: validationError });
      if (body.entityId && !await tenantEntity(String(body.entityId), tenantId)) {
        return res.status(400).json({ message: "Entity is not in the active tenant" });
      }
      const policy = await storage.updateInsurancePolicy(id, tenantId, body);
      if (!policy) return res.status(404).json({ message: "Not found" });
      res.json(policy);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // Partial update used by the shared chevron table's inline purchase-date
  // editing. `purchaseDate` maps to the policy's startDate (policy start).
  app.patch("/api/insurance-policies/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const existing = await storage.getInsurancePolicy(id, tenantId);
      if (!existing) return res.status(404).json({ message: "Not found" });
      if (existing.archivedAt) return res.status(409).json({ message: "Archived policies are read-only" });
      const { tenantId: _t, archivedAt: _a, renewedFromPolicyId: _r, ...body } = req.body;
      if ("purchaseDate" in body) {
        body.startDate = body.purchaseDate ? String(body.purchaseDate) : null;
        delete body.purchaseDate;
      }
      const validationError = insurancePolicyValidationError({ ...existing, ...body });
      if (validationError) return res.status(400).json({ message: validationError });
      if (body.entityId && !await tenantEntity(String(body.entityId), tenantId)) {
        return res.status(400).json({ message: "Entity is not in the active tenant" });
      }
      const policy = await storage.updateInsurancePolicy(id, tenantId, body);
      if (!policy) return res.status(404).json({ message: "Not found" });
      res.json(policy);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.delete("/api/insurance-policies/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const existing = await storage.getInsurancePolicy(id, tenantId);
    if (!existing) return res.status(404).json({ message: "Not found" });
    if (existing.archivedAt) return res.status(409).json({ message: "Archived policies cannot be deleted" });
    const deleted = await storage.deleteInsurancePolicy(id, tenantId);
    if (!deleted) return res.status(409).json({ message: "Archived policies cannot be deleted" });
    res.json({ success: true });
  });

  const saveInsurancePolicyDocument = async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const policyId = param(req, "id");
      const policy = await storage.getInsurancePolicy(policyId, tenantId);
      if (!policy) return res.status(404).json({ message: "Not found" });
      if (policy.archivedAt) return res.status(409).json({ message: "Archived policy documents are read-only" });
      const file = req.file;
      if (!file) return res.status(400).json({ message: "A document file is required" });
      if (!file.buffer.length || file.size > INSURANCE_DOCUMENT_MAX_BYTES) {
        return res.status(400).json({ message: `Document must be between 1 byte and ${INSURANCE_DOCUMENT_MAX_BYTES} bytes` });
      }
      const mimeType = detectedInsuranceDocumentMime(file.buffer);
      if (!mimeType) return res.status(400).json({ message: "Only valid PDF, JPEG, PNG, or WebP documents are accepted" });
      const fileName = path.basename(file.originalname || "policy-document").replace(/[\r\n"]/g, "_").slice(0, 255);
      const document = await withBankCashTenantDbContext(getUserId(req), tenantId, (tx) =>
        storage.upsertInsurancePolicyDocument(policyId, tenantId, { fileName, mimeType, fileData: file.buffer }, tx),
      );
      res.status(201).json({ id: document.id, policyId: document.policyId, fileName: document.fileName, mimeType: document.mimeType, fileSize: document.fileSize, createdAt: document.createdAt, updatedAt: document.updatedAt });
    } catch (err: any) {
      res.status(400).json({ message: err.message || "Document upload failed" });
    }
  };
  app.post("/api/insurance-policies/:id/document", receiveInsuranceDocument, saveInsurancePolicyDocument);
  app.put("/api/insurance-policies/:id/document", receiveInsuranceDocument, saveInsurancePolicyDocument);

  app.get("/api/insurance-policies/:id/document/metadata", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const policyId = param(req, "id");
    const policy = await storage.getInsurancePolicy(policyId, tenantId);
    if (!policy) return res.status(404).json({ message: "Not found" });
    const document = await withBankCashTenantDbContext(getUserId(req), tenantId, (tx) =>
      storage.getInsurancePolicyDocument(policyId, tenantId, tx),
    );
    if (!document) return res.status(404).json({ message: "No document for this policy" });
    res.json({ id: document.id, policyId: document.policyId, fileName: document.fileName, mimeType: document.mimeType, fileSize: document.fileSize, createdAt: document.createdAt, updatedAt: document.updatedAt });
  });

  const sendInsurancePolicyDocument = async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const policyId = param(req, "id");
    if (!await storage.getInsurancePolicy(policyId, tenantId)) return res.status(404).json({ message: "Not found" });
    const document = await withBankCashTenantDbContext(getUserId(req), tenantId, (tx) =>
      storage.getInsurancePolicyDocument(policyId, tenantId, tx),
    );
    if (!document) return res.status(404).json({ message: "No document for this policy" });
    const disposition = req.query.download === "true" || req.query.inline === "0" ? "attachment" : "inline";
    res.setHeader("Content-Type", document.mimeType);
    res.setHeader("Content-Length", String(document.fileSize));
    res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(document.fileName)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(document.fileData);
  };
  app.get("/api/insurance-policies/:id/document", sendInsurancePolicyDocument);
  app.get("/api/insurance-policies/:id/document/download", sendInsurancePolicyDocument);

  app.delete("/api/insurance-policies/:id/document", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const policyId = param(req, "id");
    const policy = await storage.getInsurancePolicy(policyId, tenantId);
    if (!policy) return res.status(404).json({ message: "Not found" });
    if (policy.archivedAt) return res.status(409).json({ message: "Archived policy documents cannot be deleted" });
    const deleted = await withBankCashTenantDbContext(getUserId(req), tenantId, (tx) =>
      storage.deleteInsurancePolicyDocument(policyId, tenantId, tx),
    );
    if (!deleted) return res.status(404).json({ message: "No document for this policy" });
    res.json({ success: true });
  });

  app.delete("/api/insurance-policies", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const deleted = await storage.deleteAllInsurancePolicies(tenantId);
      res.json({ success: true, deleted });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ─── Real Estate Properties ───────────────────────────────

  // Match an ownership string (e.g. "Ashok Hiremath" from a Wealth Register
  // import) to an existing entity by name. Match-only — never auto-creates,
  // since ownership can also hold non-name values like "100%".
  async function matchOwnershipToEntity(ownership: string | null | undefined, tenantId: string): Promise<string | null> {
    const name = (ownership || "").trim().toLowerCase();
    if (!name || !/[a-z]/.test(name)) return null;
    const ents = await storage.getEntities(undefined, tenantId);
    return ents.find((e) => e.name.trim().toLowerCase() === name)?.id ?? null;
  }

  app.get("/api/real-estate", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const properties = await storage.getRealEstateProperties(undefined, tenantId);
    // Self-heal: older imports stored the owner only as free-text `ownership`.
    // Link them to the matching entity so they're tagged and flow to the right
    // family branch. Runs once per untagged row; no-ops afterwards.
    for (const p of properties) {
      if (!p.entityId && p.ownership) {
        const entityId = await matchOwnershipToEntity(p.ownership, tenantId);
        if (entityId) {
          await storage.updateRealEstateProperty(p.id, { entityId });
          (p as any).entityId = entityId;
        }
      }
    }
    res.json(await overlayHoldingRead(req, tenantId, "real_estate", properties));
  });

  app.get("/api/real-estate/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const property = await storage.getRealEstateProperty(param(req, "id"));
    if (!property) return res.status(404).json({ message: "Not found" });
    if (!assertRecordBelongsToTenant(property, tenantId, res)) return;
    res.json((await overlayHoldingRead(req, tenantId, "real_estate", [property]))[0]);
  });

  app.post("/api/real-estate", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const parsed = realEstateBodySchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid property", errors: parsed.error.flatten() });
      const dateError = purchaseDateValidationError(parsed.data.purchaseDate);
      if (dateError) return res.status(400).json({ message: dateError });
      // Source is server-authoritative: this is the manual-entry route. Import
      // routes retain their original import source and therefore use overlays.
      const property = await storage.createRealEstateProperty({ ...parsed.data, source: "manual", userId: getUserId(req), tenantId });
      res.json(property);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.put("/api/real-estate/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const existing = await storage.getRealEstateProperty(id);
      if (!existing) return res.status(404).json({ message: "Not found" });
      if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
      if (!canLegacyDirectHoldingUpdate("real_estate", existing)) {
        return res.status(409).json({ message: "Source-backed holdings cannot be overwritten; create a holding correction", correctionEndpoint: `/api/holding-corrections/real_estate/${id}` });
      }
      const parsed = realEstateBodySchema.partial().safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid property", errors: parsed.error.flatten() });
      const dateError = purchaseDateValidationError(parsed.data.purchaseDate);
      if (dateError) return res.status(400).json({ message: dateError });
      const property = await storage.updateRealEstateProperty(id, parsed.data);
      if (!property) return res.status(404).json({ message: "Not found" });
      res.json(property);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.delete("/api/real-estate/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const existing = await storage.getRealEstateProperty(id);
    if (!existing) return res.status(404).json({ message: "Not found" });
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await storage.deleteRealEstateProperty(id);
    res.json({ success: true });
  });

  const getTenantProperty = async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return null;
    const property = await storage.getRealEstateProperty(param(req, "id"));
    if (!property || !assertRecordBelongsToTenant(property, tenantId, res)) {
      if (!res.headersSent) res.status(404).json({ message: "Property not found" });
      return null;
    }
    return { tenantId, property };
  };

  app.get("/api/real-estate/:id/vault", async (req: Request, res: Response) => {
    const context = await getTenantProperty(req, res); if (!context) return;
    const result = await withBankCashTenantDbContext(getUserId(req), context.tenantId, async (tx) => {
      const [sellers, documents] = await Promise.all([
        storage.getRealEstateSellers(context.property.id, context.tenantId, tx),
        storage.getRealEstateDocuments(context.property.id, context.tenantId, tx),
      ]);
      return {
        sellers,
        documents: documents.map(({ fileData: _fileData, ...document }) => document),
      };
    });
    res.json(result);
  });

  app.post("/api/real-estate/:id/sellers", async (req: Request, res: Response) => {
    const context = await getTenantProperty(req, res); if (!context) return;
    if (!await checkTenantRole(req, res, context.tenantId, "analyst")) return;
    const parsed = realEstateSellerBodySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid seller details", errors: parsed.error.flatten() });
    const dateError = purchaseDateValidationError(parsed.data.acquisitionDate);
    if (dateError) return res.status(400).json({ message: dateError.replace("Purchase date", "Acquisition date") });
    const seller = await withBankCashTenantDbContext(getUserId(req), context.tenantId, (tx) =>
      storage.createRealEstateSeller({ ...parsed.data, propertyId: context.property.id, tenantId: context.tenantId }, tx),
    );
    res.status(201).json(seller);
  });

  app.put("/api/real-estate/:id/sellers/:sellerId", async (req: Request, res: Response) => {
    const context = await getTenantProperty(req, res); if (!context) return;
    if (!await checkTenantRole(req, res, context.tenantId, "analyst")) return;
    const parsed = realEstateSellerBodySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid seller details", errors: parsed.error.flatten() });
    const dateError = purchaseDateValidationError(parsed.data.acquisitionDate);
    if (dateError) return res.status(400).json({ message: dateError.replace("Purchase date", "Acquisition date") });
    const seller = await withBankCashTenantDbContext(getUserId(req), context.tenantId, (tx) =>
      storage.updateRealEstateSeller(param(req, "sellerId"), context.property.id, context.tenantId, parsed.data, tx),
    );
    if (!seller) return res.status(404).json({ message: "Seller not found" });
    res.json(seller);
  });

  app.delete("/api/real-estate/:id/sellers/:sellerId", async (req: Request, res: Response) => {
    const context = await getTenantProperty(req, res); if (!context) return;
    if (!await checkTenantRole(req, res, context.tenantId, "analyst")) return;
    try {
      const deleted = await withBankCashTenantDbContext(getUserId(req), context.tenantId, (tx) =>
        storage.deleteRealEstateSeller(param(req, "sellerId"), context.property.id, context.tenantId, tx),
      );
      if (!deleted) return res.status(404).json({ message: "Seller not found" });
      res.json({ success: true });
    } catch (err: any) {
      if (err?.code === "23503") return res.status(409).json({ message: "This seller has linked documents. Reassign or delete those documents first." });
      throw err;
    }
  });

  const parseRealEstateDocumentMetadata = (body: any) => realEstateDocumentMetadataSchema.safeParse({
    category: body.category,
    sellerId: body.sellerId || null,
    title: body.title || null,
    documentDate: body.documentDate || null,
    notes: body.notes || null,
  });

  app.post("/api/real-estate/:id/documents", receiveRealEstateDocument, async (req: Request, res: Response) => {
    const context = await getTenantProperty(req, res); if (!context) return;
    if (!await checkTenantRole(req, res, context.tenantId, "analyst")) return;
    const file = req.file;
    if (!file?.buffer.length) return res.status(400).json({ message: "A document file is required" });
    const parsed = parseRealEstateDocumentMetadata(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid document details", errors: parsed.error.flatten() });
    const dateError = purchaseDateValidationError(parsed.data.documentDate);
    if (dateError) return res.status(400).json({ message: dateError.replace("Purchase date", "Document date") });
    const mimeType = detectedRealEstateDocumentMime(file.buffer, file.originalname || "");
    if (!mimeType) return res.status(400).json({ message: "Only valid PDF, JPEG, PNG, or WebP documents are accepted" });
    const fileName = path.basename(file.originalname || "property-document").replace(/[\r\n"]/g, "_").slice(0, 255);
    const document = await withBankCashTenantDbContext(getUserId(req), context.tenantId, async (tx) => {
      if (parsed.data.sellerId && !await storage.getRealEstateSeller(parsed.data.sellerId, context.property.id, context.tenantId, tx)) {
        throw new Error("Seller is not linked to this property");
      }
      return storage.createRealEstateDocument({
        ...parsed.data, propertyId: context.property.id, tenantId: context.tenantId,
        fileName, mimeType, fileSize: file.buffer.length, fileData: file.buffer,
      }, tx);
    });
    const { fileData: _fileData, ...metadata } = document;
    res.status(201).json(metadata);
  });

  app.put("/api/real-estate/:id/documents/:documentId", receiveRealEstateDocument, async (req: Request, res: Response) => {
    const context = await getTenantProperty(req, res); if (!context) return;
    if (!await checkTenantRole(req, res, context.tenantId, "analyst")) return;
    const parsed = parseRealEstateDocumentMetadata(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid document details", errors: parsed.error.flatten() });
    const dateError = purchaseDateValidationError(parsed.data.documentDate);
    if (dateError) return res.status(400).json({ message: dateError.replace("Purchase date", "Document date") });
    const file = req.file;
    const fileFields: Record<string, any> = {};
    if (file) {
      const mimeType = detectedRealEstateDocumentMime(file.buffer, file.originalname || "");
      if (!mimeType) return res.status(400).json({ message: "Only valid PDF, JPEG, PNG, or WebP documents are accepted" });
      fileFields.fileName = path.basename(file.originalname || "property-document").replace(/[\r\n"]/g, "_").slice(0, 255);
      fileFields.mimeType = mimeType;
      fileFields.fileSize = file.buffer.length;
      fileFields.fileData = file.buffer;
    }
    const document = await withBankCashTenantDbContext(getUserId(req), context.tenantId, async (tx) => {
      if (parsed.data.sellerId && !await storage.getRealEstateSeller(parsed.data.sellerId, context.property.id, context.tenantId, tx)) {
        throw new Error("Seller is not linked to this property");
      }
      return storage.updateRealEstateDocument(param(req, "documentId"), context.property.id, context.tenantId, { ...parsed.data, ...fileFields }, tx);
    });
    if (!document) return res.status(404).json({ message: "Document not found" });
    const { fileData: _fileData, ...metadata } = document;
    res.json(metadata);
  });

  const sendRealEstateDocument = async (req: Request, res: Response) => {
    const context = await getTenantProperty(req, res); if (!context) return;
    const document = await withBankCashTenantDbContext(getUserId(req), context.tenantId, (tx) =>
      storage.getRealEstateDocument(param(req, "documentId"), context.property.id, context.tenantId, tx),
    );
    if (!document) return res.status(404).json({ message: "Document not found" });
    const disposition = req.query.download === "true" ? "attachment" : "inline";
    res.setHeader("Content-Type", document.mimeType);
    res.setHeader("Content-Length", String(document.fileSize));
    res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(document.fileName)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.send(document.fileData);
  };
  app.get("/api/real-estate/:id/documents/:documentId", sendRealEstateDocument);

  app.delete("/api/real-estate/:id/documents/:documentId", async (req: Request, res: Response) => {
    const context = await getTenantProperty(req, res); if (!context) return;
    if (!await checkTenantRole(req, res, context.tenantId, "analyst")) return;
    const deleted = await withBankCashTenantDbContext(getUserId(req), context.tenantId, (tx) =>
      storage.deleteRealEstateDocument(param(req, "documentId"), context.property.id, context.tenantId, tx),
    );
    if (!deleted) return res.status(404).json({ message: "Document not found" });
    res.json({ success: true });
  });

  // Bulk-import already-parsed rows (called after the user confirms a preview).
  app.post("/api/real-estate/import", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const rows: any[] = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rows.length === 0) return res.status(400).json({ message: "No rows to import" });
      for (const row of rows) {
        const dateError = purchaseDateValidationError(row?.purchaseDate);
        if (dateError) return res.status(400).json({ message: dateError });
      }
      const created: any[] = [];
      for (const r of rows) {
        const parsed = realEstateBodySchema.safeParse({ ...r, propertyName: String(r?.propertyName || "").trim() });
        if (!parsed.success || !parsed.data.propertyName) continue;
        const entityId = parsed.data.entityId || await matchOwnershipToEntity(parsed.data.ownership, tenantId);
        created.push(await storage.createRealEstateProperty({ ...parsed.data, entityId, source: parsed.data.source || "Import", userId, tenantId }));
      }
      res.json({ imported: created.length, properties: created });
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // Parse an uploaded PDF / Excel / CSV into candidate property rows (no persistence).
  app.post("/api/real-estate/parse", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const file = req.file;
      if (!file) return res.status(400).json({ message: "No file uploaded" });
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const rows = await parseRealEstateFile(file.buffer, file.originalname || "", file.mimetype || "");
      res.json({ rows });
    } catch (err: any) {
      res.status(400).json({ message: err.message || "Could not parse file" });
    }
  });

  // ─── Equity buckets: Promoter Investments & IIFL ───────
  registerEquityBucketRoutes(app, "/api/promoter-investments", "PROMOTER");
  registerEquityBucketRoutes(app, "/api/iifl-investments", "IIFL");
  registerBankCashRoutes(app);
  registerEquityBucketRoutes(app, "/api/short-term-funds", "STF");

  // ─── IIFL Statement Parse + Confirm ─────────────────────
  app.post("/api/iifl-investments/statement/parse", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const file = req.file;
      if (!file) { res.status(400).json({ message: "No file uploaded" }); return; }
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const { parseIiflStatement } = await import("./screenshot-parser");
      const result = await parseIiflStatement(file.buffer, file.mimetype || "", file.originalname || "");
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to parse statement" });
    }
  });

  app.post("/api/iifl-investments/statement", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = (req.user as any)?.id || "";
      const rows: any[] = Array.isArray(req.body?.holdings) ? req.body.holdings : [];
      if (rows.length === 0) { res.status(400).json({ message: "No holdings to save" }); return; }
      const created: any[] = [];
      for (const r of rows) {
        const name = typeof r?.name === "string" ? r.name.trim() : "";
        if (!name) continue;
        const toNum = (v: any) => { const n = parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : null; };
        created.push(await storage.createEquityLineHolding({
          name,
          bucket: "IIFL",
          entityName: r.entityName || null,
          quantity: toNum(r.quantity),
          avgCost: toNum(r.avgCost),
          marketPrice: toNum(r.marketPrice),
          purchaseValue: toNum(r.purchaseValue),
          currentValue: toNum(r.currentValue),
          irrPct: toNum(r.irrPct),
          purchaseDate: (typeof r.asOfDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.asOfDate)) ? r.asOfDate : null,
          source: "IIFL Statement",
          notes: null,
          userId,
          tenantId,
        }));
      }
      res.json({ imported: created.length, holdings: created });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to save statement" });
    }
  });

  // ─── Fixed Income Holdings ─────────────────────────────
  app.get("/api/fixed-income", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const holdings = await storage.getFixedIncomeHoldings(undefined, tenantId);
    res.json(await overlayHoldingRead(req, tenantId, "fixed_income", holdings));
  });

  app.get("/api/fixed-income/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const holding = await storage.getFixedIncomeHolding(param(req, "id"));
    if (!holding) return res.status(404).json({ message: "Not found" });
    if (!assertRecordBelongsToTenant(holding, tenantId, res)) return;
    res.json((await overlayHoldingRead(req, tenantId, "fixed_income", [holding]))[0]);
  });

  app.post("/api/fixed-income", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { insertFixedIncomeHoldingSchema } = await import("@shared/schema");
      const { tenantId: _t, ...body } = req.body;
      const dateError = purchaseDateValidationError(body.purchaseDate);
      if (dateError) return res.status(400).json({ message: dateError });
      const parsed = insertFixedIncomeHoldingSchema.parse({ ...body, userId: getUserId(req) });
      const holding = await storage.createFixedIncomeHolding({ ...parsed, tenantId });
      res.json(holding);
    } catch (err: any) {
      res.status(400).json({ message: err.message || "Invalid data" });
    }
  });

  const FI_INSTRUMENT_TYPES = ["CORPORATE_BOND", "GOVT_SECURITY", "SGB", "NCD", "ZERO_COUPON", "MONEY_MARKET", "SECURITISED", "PREFERENCE_SHARE", "TAX_FREE_BOND", "OTHER"];
  const inferFixedIncomeType = (name: string): string => {
    const n = (name || "").toLowerCase();
    if (/\bsgb\b|sovereign gold/.test(n)) return "SGB";
    if (/\bncd\b|non.?convertible/.test(n)) return "NCD";
    if (/g-?sec|gilt|govt|government sec|treasury|t-?bill|\bsdl\b|state development|\bgoi\b|\bgs\s*\d/.test(n)) return "GOVT_SECURITY";
    if (/zero coupon|\bzcb\b/.test(n)) return "ZERO_COUPON";
    if (/tax.?free/.test(n)) return "TAX_FREE_BOND";
    if (/pref.*share|preference/.test(n)) return "PREFERENCE_SHARE";
    if (/money market|commercial paper|\bcp\b|\bcd\b/.test(n)) return "MONEY_MARKET";
    if (/securiti[sz]ed|\bptc\b|pass.?through/.test(n)) return "SECURITISED";
    if (/bond|debenture|\d+(?:\.\d+)?\s*%/.test(n)) return "CORPORATE_BOND";
    return "OTHER";
  };
  const extractCouponRate = (name: string): string | null => {
    const m = (name || "").match(/(\d+(?:\.\d+)?)\s*%/);
    return m ? `${m[1]}%` : null;
  };
  const FI_KEYWORDS = /bond|debenture|\bncd\b|\bsgb\b|sovereign gold|g-?sec|gilt|govt|government sec|treasury|t-?bill|\bsdl\b|state development|zero coupon|\bzcb\b|tax.?free|preference|money market|commercial paper|coupon|maturity|\d+(?:\.\d+)?\s*%|\bgoi\b|securiti[sz]ed|\bptc\b/i;

  app.post("/api/fixed-income/import-excel", upload.array("file", 1), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) { res.status(400).json({ message: "No file uploaded" }); return; }
      if (!await unlockReqPdfs(req, res, tenantId)) return;
      const file = files[0];
      let excelBuffer = file.buffer;
      const isPdf = file.originalname?.toLowerCase().endsWith(".pdf") || file.mimetype === "application/pdf";
      if (isPdf) {
        try {
          // Buffer was already decrypted by unlockReqPdfs — parse without a password.
          const pdfResult = await convertPdfToExcelBuffer(file.buffer);
          excelBuffer = pdfResult.excelBuffer;
        } catch (pdfErr: any) {
          res.status(400).json({ message: pdfErr.message || "Failed to extract data from PDF", code: pdfErr.code });
          return;
        }
      }

      const result = parseExcelBuffer(excelBuffer);
      if (result.holdings.length === 0) {
        res.status(400).json({ message: result.errors.join(", ") || "No holdings found in the uploaded file" });
        return;
      }

      const toItem = (h: any) => {
        const name = h.companyName || h.rawHoldingText || "Unknown Instrument";
        return {
          instrumentName: name,
          isin: null,
          instrumentType: inferFixedIncomeType(name),
          quantity: h.quantity || 0,
          faceValuePerUnit: null,
          purchasePrice: h.marketPrice || null,
          currentValue: h.currentValue || h.purchaseValue || 0,
          couponRate: extractCouponRate(name),
          maturityDate: null,
          issuer: null,
          creditRating: null,
          interestFrequency: null,
          entityName: h.entityName || "",
          accountId: h.accountId || "",
        };
      };

      const errors = [...result.errors];
      let items = result.holdings
        .filter((h: any) => FI_KEYWORDS.test((h.companyName || h.rawHoldingText || "").toLowerCase()))
        .map(toItem);
      if (items.length === 0) {
        items = result.holdings.map(toItem);
        errors.push("No fixed-income-specific instruments detected. Showing all holdings — please review and remove non-fixed-income rows before importing.");
      }

      res.json({ holdings: items, total: items.length, errors, asOfDate: result.asOfDate });
    } catch (err: any) {
      console.error("[fixed-income-import-excel] Error:", err);
      res.status(500).json({ message: err.message || "Failed to parse file" });
    }
  });

  app.post("/api/fixed-income/import-screenshot", upload.array("file", 10), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) { res.status(400).json({ message: "No files uploaded" }); return; }
      const imageFiles = files.filter(f => f.mimetype?.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(f.originalname || ""));
      if (imageFiles.length === 0) { res.status(400).json({ message: "No image files found. Please upload screenshots." }); return; }

      const { openai } = await import("./replit_integrations/image/client");
      const FI_PROMPT = `You are a financial data extraction expert. Analyze this screenshot of a fixed-income portfolio (bonds, debentures, government securities, SGBs, NCDs, money-market instruments, etc.) and extract every instrument into structured JSON.

For each instrument extract:
- instrumentName: Full name (e.g., "7.26% GOI 2033", "HDFC Ltd NCD 8.5% 2027")
- instrumentType: One of CORPORATE_BOND, GOVT_SECURITY, SGB, NCD, ZERO_COUPON, MONEY_MARKET, SECURITISED, PREFERENCE_SHARE, TAX_FREE_BOND, OTHER
- isin: ISIN code if visible (e.g., "INE001A07QW1"), else null
- quantity: Number of units/bonds held (number)
- faceValuePerUnit: Face/par value per unit (number) or null
- purchasePrice: Purchase price per unit (number) or null
- currentValue: Current total market value (number)
- couponRate: Coupon/interest rate as a string like "8.5%" or null
- maturityDate: Maturity date as string (YYYY-MM-DD if possible) or null
- issuer: Issuer name or null
- creditRating: Credit rating (e.g., "AAA", "AA+") or null
- interestFrequency: e.g., "Annual", "Semi-Annual", "Quarterly" or null

RULES:
1. Extract ALL rows — every instrument must be captured.
2. Numbers must be plain numbers without commas or currency symbols.
3. If a field is not visible, use null.
4. Infer instrumentType from the name when a type column is absent.

Respond with ONLY valid JSON:
{
  "holdings": [
    { "instrumentName": "string", "instrumentType": "string", "isin": "string or null", "quantity": number or null, "faceValuePerUnit": number or null, "purchasePrice": number or null, "currentValue": number or null, "couponRate": "string or null", "maturityDate": "string or null", "issuer": "string or null", "creditRating": "string or null", "interestFrequency": "string or null" }
  ],
  "asOfDate": "string or null"
}`;

      const items: any[] = [];
      const errors: string[] = [];
      let asOfDate: string | null = null;

      for (const img of imageFiles) {
        try {
          const base64Image = img.buffer.toString("base64");
          const mediaType = img.mimetype?.startsWith("image/") ? img.mimetype : "image/png";
          const response = await openai.chat.completions.create({
            model: "gpt-5",
            messages: [{ role: "user", content: [
              { type: "text", text: FI_PROMPT },
              { type: "image_url", image_url: { url: `data:${mediaType};base64,${base64Image}`, detail: "high" } },
            ] }],
            max_completion_tokens: 4096,
          });
          const responseText = response.choices[0]?.message?.content || "";
          const jsonMatch = responseText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            if (parsed.holdings?.length > 0) items.push(...parsed.holdings);
            if (parsed.asOfDate && !asOfDate) asOfDate = parsed.asOfDate;
          }
        } catch (imgErr: any) {
          errors.push(`Failed to parse image: ${imgErr.message}`);
        }
      }

      if (items.length === 0) { res.status(400).json({ message: errors.join(", ") || "No fixed-income instruments found in screenshots" }); return; }

      const normalized = items.map((it: any) => {
        const name = it.instrumentName || "Unknown Instrument";
        const type = FI_INSTRUMENT_TYPES.includes(it.instrumentType) ? it.instrumentType : inferFixedIncomeType(name);
        return {
          instrumentName: name,
          isin: it.isin || null,
          instrumentType: type,
          quantity: it.quantity ?? 0,
          faceValuePerUnit: it.faceValuePerUnit ?? null,
          purchasePrice: it.purchasePrice ?? null,
          currentValue: it.currentValue ?? 0,
          couponRate: it.couponRate || extractCouponRate(name),
          maturityDate: it.maturityDate || null,
          issuer: it.issuer || null,
          creditRating: it.creditRating || null,
          interestFrequency: it.interestFrequency || null,
        };
      });

      res.json({ holdings: normalized, total: normalized.length, errors, asOfDate });
    } catch (err: any) {
      console.error("[fixed-income-import-screenshot] Error:", err);
      res.status(500).json({ message: err.message || "Failed to parse screenshots" });
    }
  });

  app.post("/api/fixed-income/import-confirm", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { holdings } = req.body;
      if (!holdings || !Array.isArray(holdings) || holdings.length === 0) {
        res.status(400).json({ message: "No holdings provided" });
        return;
      }
      const num = (v: any): number | null => {
        if (v === null || v === undefined || v === "") return null;
        if (typeof v === "number") return isFinite(v) ? v : null;
        const cleaned = String(v).replace(/[₹$,\s]/g, "").replace(/[^0-9.\-]/g, "");
        if (cleaned === "" || cleaned === "-" || cleaned === ".") return null;
        const n = parseFloat(cleaned);
        return isFinite(n) ? n : null;
      };
      const created: any[] = [];
      for (const h of holdings) {
        try {
          const holding = await storage.createFixedIncomeHolding({
            instrumentName: h.instrumentName || "Unknown Instrument",
            isin: h.isin || null,
            instrumentType: FI_INSTRUMENT_TYPES.includes(h.instrumentType) ? h.instrumentType : inferFixedIncomeType(h.instrumentName || ""),
            quantity: num(h.quantity) ?? 0,
            faceValuePerUnit: num(h.faceValuePerUnit),
            purchasePrice: num(h.purchasePrice),
            currentValue: num(h.currentValue) ?? 0,
            couponRate: h.couponRate || null,
            maturityDate: h.maturityDate || null,
            issuer: h.issuer || null,
            creditRating: h.creditRating || null,
            interestFrequency: h.interestFrequency || null,
            notes: null,
            userId: getUserId(req),
            tenantId,
          });
          created.push(holding);
        } catch (e: any) {
          console.error(`[fixed-income-import-confirm] Error creating ${h.instrumentName}:`, e.message);
        }
      }
      res.json({ created: created.length, total: holdings.length });
    } catch (err: any) {
      console.error("[fixed-income-import-confirm] Error:", err);
      res.status(500).json({ message: err.message || "Failed to import holdings" });
    }
  });

  app.put("/api/fixed-income/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const existing = await storage.getFixedIncomeHolding(id);
      if (!existing) return res.status(404).json({ message: "Not found" });
      if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
      if (!canLegacyDirectHoldingUpdate("fixed_income", existing)) {
        return res.status(409).json({ message: "Source-backed holdings cannot be overwritten; create a holding correction", correctionEndpoint: `/api/holding-corrections/fixed_income/${id}` });
      }
      const { tenantId: _t, ...body } = req.body;
      const dateError = purchaseDateValidationError(body.purchaseDate);
      if (dateError) return res.status(400).json({ message: dateError });
      const updated = await storage.updateFixedIncomeHolding(id, body);
      if (!updated) return res.status(404).json({ message: "Not found" });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ message: err.message || "Invalid data" });
    }
  });

  app.patch("/api/fixed-income/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const existing = await storage.getFixedIncomeHolding(id);
      if (!existing) return res.status(404).json({ message: "Not found" });
      if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
      if (!canLegacyDirectHoldingUpdate("fixed_income", existing)) {
        return res.status(409).json({ message: "Source-backed holdings cannot be overwritten; create a holding correction", correctionEndpoint: `/api/holding-corrections/fixed_income/${id}` });
      }
      const update: Record<string, any> = {};
      if ("purchaseDate" in req.body) {
        const pd = req.body.purchaseDate;
        if (pd != null && typeof pd !== "string") return res.status(400).json({ message: "purchaseDate must be a string or null" });
        const trimmed = typeof pd === "string" ? pd.trim() : null;
        if (trimmed && trimmed.length > 40) return res.status(400).json({ message: "purchaseDate too long" });
        const dateError = purchaseDateValidationError(trimmed);
        if (dateError) return res.status(400).json({ message: dateError });
        update.purchaseDate = trimmed || null;
      }
      // Row-edit dialog fields (shared chevron table "⋮ → Edit entry").
      if ("instrumentName" in req.body) {
        const nm = typeof req.body.instrumentName === "string" ? req.body.instrumentName.trim() : "";
        if (!nm) return res.status(400).json({ message: "name cannot be empty" });
        if (nm.length > 200) return res.status(400).json({ message: "name too long" });
        update.instrumentName = nm;
      }
      for (const numKey of ["quantity", "purchasePrice", "currentValue"] as const) {
        if (numKey in req.body) {
          const v = req.body[numKey];
          if (v == null || v === "") { update[numKey] = null; continue; }
          const n = Number(v);
          if (!isFinite(n)) return res.status(400).json({ message: `${numKey} must be a number` });
          update[numKey] = n;
        }
      }
      const updated = await storage.updateFixedIncomeHolding(id, update);
      if (!updated) return res.status(404).json({ message: "Not found" });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ message: err.message || "Invalid data" });
    }
  });

  app.delete("/api/fixed-income/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const existing = await storage.getFixedIncomeHolding(id);
    if (!existing) return res.status(404).json({ message: "Not found" });
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await storage.deleteFixedIncomeHolding(id);
    res.json({ ok: true });
  });

  app.delete("/api/fixed-income", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const deleted = await storage.deleteAllFixedIncomeHoldings(tenantId);
      res.json({ ok: true, deleted });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/fixed-income/enrich", async (req: Request, res: Response) => {
    try {
      const userId = getUserId(req);
      const holdings = await storage.getFixedIncomeHoldings(userId);
      let updated = 0;

      function extractFiFields(rawName: string) {
        let instrumentName = rawName;
        let maturityDate: string | null = null;
        let faceValuePerUnit: number | null = null;

        const dateMatch = instrumentName.match(/\b(\d{2}[-\/]\w{3,}[-\/]\d{4})\b/);
        if (dateMatch) {
          maturityDate = dateMatch[1];
          instrumentName = instrumentName.replace(dateMatch[0], " ");
        }

        const withoutDate = instrumentName.replace(/Not\s+Available/gi, " ");
        const numMatches = withoutDate.match(/[\d,]+(?:\.\d+)?/g);
        if (numMatches && numMatches.length >= 2) {
          const nums = numMatches.map((n: string) => parseFloat(n.replace(/,/g, "")));
          const sortedDesc = [...nums].sort((a, b) => b - a);
          const largest = sortedDesc[0];
          const candidates = nums.filter(n => n > 0 && n !== largest && n < largest * 0.5);
          if (candidates.length > 0) {
            const fv = candidates.reduce((best, n) => {
              const roundness = [100, 1000, 5000, 10000, 100000].includes(n) ? 2 : 1;
              return roundness > (([100, 1000, 5000, 10000, 100000].includes(best) ? 2 : 1)) ? n : best;
            }, candidates[0]);
            faceValuePerUnit = fv;
          }
        }

        const cleaned = instrumentName
          .replace(/\bNot\s+Available\b/gi, "")
          .replace(/\b[\d,]+(?:\.\d+)?\b/g, "")
          .replace(/\s{2,}/g, " ")
          .trim();

        return {
          instrumentName: cleaned || rawName,
          maturityDate,
          faceValuePerUnit,
        };
      }

      for (const h of holdings) {
        const rawName = h.instrumentName || "";
        const hasEmbeddedData = /\b\d{2}[-\/]\w{3,}[-\/]\d{4}\b/.test(rawName) || /\b[\d,]{4,}\b/.test(rawName);
        if (!hasEmbeddedData) continue;

        const extracted = extractFiFields(rawName);
        const updates: Record<string, any> = {};

        if (extracted.instrumentName && extracted.instrumentName !== rawName) {
          updates.instrumentName = extracted.instrumentName;
        }
        if (!h.maturityDate && extracted.maturityDate) {
          updates.maturityDate = extracted.maturityDate;
        }
        if (!h.faceValuePerUnit && extracted.faceValuePerUnit) {
          updates.faceValuePerUnit = extracted.faceValuePerUnit;
        }

        if (Object.keys(updates).length > 0) {
          await storage.updateFixedIncomeHolding(h.id, updates);
          updated++;
          console.log(`[fi-enrich] Updated ${rawName}: ${JSON.stringify(updates)}`);
        }
      }

      res.json({ updated });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ─── Debt Funds ─────────────────────────────────────────
  app.get("/api/debt-funds", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const funds = await storage.getDebtFunds(undefined, tenantId);
    res.json(await overlayHoldingRead(req, tenantId, "debt_fund", funds));
  });

  app.get("/api/debt-funds/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const fund = await storage.getDebtFund(param(req, "id"));
    if (!fund) return res.status(404).json({ message: "Not found" });
    if (!assertRecordBelongsToTenant(fund, tenantId, res)) return;
    res.json((await overlayHoldingRead(req, tenantId, "debt_fund", [fund]))[0]);
  });

  app.post("/api/debt-funds", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { insertDebtFundSchema } = await import("@shared/schema");
      const { tenantId: _t, ...body } = req.body;
      const dateError = purchaseDateValidationError(body.purchaseDate);
      if (dateError) return res.status(400).json({ message: dateError });
      if (body.entityId && !await tenantEntity(String(body.entityId), tenantId)) {
        return res.status(400).json({ message: "Invalid entity owner" });
      }
      const parsed = insertDebtFundSchema.parse(body);
      const created = await storage.createDebtFund({ ...parsed, userId: getUserId(req), tenantId });
      res.json(created);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  });

  app.patch("/api/debt-funds/:id", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const existing = await storage.getDebtFund(id);
      if (!existing) return res.status(404).json({ message: "Not found" });
      if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
      if (!canLegacyDirectHoldingUpdate("debt_fund", existing)) {
        return res.status(409).json({ message: "Source-backed holdings cannot be overwritten; create a holding correction", correctionEndpoint: `/api/holding-corrections/debt_fund/${id}` });
      }
      const { insertDebtFundSchema } = await import("@shared/schema");
      const { tenantId: _t, ...body } = req.body;
      const dateError = purchaseDateValidationError(body.purchaseDate);
      if (dateError) return res.status(400).json({ message: dateError });
      if (body.entityId && !await tenantEntity(String(body.entityId), tenantId)) {
        return res.status(400).json({ message: "Invalid entity owner" });
      }
      const parsed = insertDebtFundSchema.partial().parse(body);
      const updated = await storage.updateDebtFund(id, parsed);
      if (!updated) return res.status(404).json({ message: "Not found" });
      res.json(updated);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  });

  app.delete("/api/debt-funds/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const id = param(req, "id");
    const existing = await storage.getDebtFund(id);
    if (!existing) return res.status(404).json({ message: "Not found" });
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await storage.deleteDebtFund(id);
    res.json({ ok: true });
  });

  // Redeem (sell) some or all units of a debt/liquid fund. Debt funds live in
  // the standalone debt_funds table (no snapshots/holdings), so the regular
  // Record Buy/Sell flow can't touch them. This updates the fund row and writes
  // a permanent trade_transactions ledger row in ONE tenant-context transaction.
  app.post("/api/debt-funds/:id/redeem", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const id = param(req, "id");
      const { units, amount, nav, tradeDate, full } = req.body || {};

      const todayIsoIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      let effDate = todayIsoIst;
      if (tradeDate != null && tradeDate !== "") {
        if (typeof tradeDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) {
          res.status(400).json({ message: "tradeDate must be in YYYY-MM-DD format" }); return;
        }
        const [y, m, d] = tradeDate.split("-").map(Number);
        const parsed = new Date(Date.UTC(y, m - 1, d));
        if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== d) {
          res.status(400).json({ message: "tradeDate is not a valid calendar date" }); return;
        }
        if (tradeDate > todayIsoIst) { res.status(400).json({ message: "tradeDate cannot be in the future" }); return; }
        effDate = tradeDate;
      }

      const num = (v: any): number | null => {
        if (v == null || v === "") return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };
      const unitsIn = num(units);
      const amountIn = num(amount);
      const navIn = num(nav);
      // Exactly one redemption mode: full (no units/amount), units-based, or amount-based.
      if (full && (unitsIn != null || amountIn != null)) {
        res.status(400).json({ message: "full=true cannot be combined with units or amount" }); return;
      }
      if (!full && unitsIn == null && amountIn == null) {
        res.status(400).json({ message: "Provide units or amount to redeem, or full=true" }); return;
      }
      if (!full && unitsIn != null && amountIn != null) {
        res.status(400).json({ message: "Provide either units or amount, not both" }); return;
      }
      if ((unitsIn != null && unitsIn <= 0) || (amountIn != null && amountIn <= 0) || (navIn != null && navIn <= 0)) {
        res.status(400).json({ message: "units, amount and nav must be positive numbers" }); return;
      }

      const result = await withTenantDbContext(getUserId(req), tenantId, async (tx) => {
        // Lock the fund row for the duration of the transaction so two
        // concurrent redemptions can't both read the same position and
        // oversell it (second request waits, then sees the reduced row).
        const { debtFunds: debtFundsTable } = await import("@shared/schema");
        const { eq: eqOp } = await import("drizzle-orm");
        const [fund] = await (tx as any).select().from(debtFundsTable).where(eqOp(debtFundsTable.id, id)).for("update");
        if (!fund) { res.status(404).json({ message: "Fund not found" }); return null; }
        if (!assertRecordBelongsToTenant(fund, tenantId, res)) return null;

        const fundUnits = fund.units != null && fund.units > 0 ? fund.units : null;
        const effNav = navIn ?? fund.nav ?? (fundUnits && fund.currentValue ? fund.currentValue / fundUnits : null);

        // One authoritative mode (already validated as mutually exclusive):
        //  - full:   redeem the whole position; proceeds = units×NAV or currentValue
        //  - units:  proceeds derived from units × NAV (NAV required)
        //  - amount: proceeds = amount; fraction derived from amount ÷ current value
        let redeemUnits: number | null = null;
        let proceeds: number | null = null;
        let fraction: number;
        if (full) {
          redeemUnits = fundUnits;
          proceeds = redeemUnits != null && effNav ? redeemUnits * effNav : fund.currentValue;
          fraction = 1;
        } else if (unitsIn != null) {
          if (fundUnits == null) { res.status(400).json({ message: "This fund has no units on record — redeem by amount instead" }); return null; }
          if (!effNav) { res.status(400).json({ message: "Provide a NAV to redeem by units" }); return null; }
          if (unitsIn > fundUnits * 1.000001) {
            res.status(400).json({ message: `Cannot redeem more than held (${fundUnits} units)` }); return null;
          }
          redeemUnits = Math.min(unitsIn, fundUnits);
          proceeds = redeemUnits * effNav;
          fraction = redeemUnits / fundUnits;
        } else {
          // amount-based
          if (!(fund.currentValue > 0)) { res.status(400).json({ message: "Fund has no current value to redeem against" }); return null; }
          if (amountIn! > fund.currentValue * 1.000001) {
            res.status(400).json({ message: `Cannot redeem more than held (₹${fund.currentValue})` }); return null;
          }
          proceeds = Math.min(amountIn!, fund.currentValue);
          fraction = proceeds / fund.currentValue;
          redeemUnits = fundUnits != null ? fundUnits * fraction : null;
        }
        fraction = Math.min(fraction, 1);

        const costOfRedeemed = fund.investedAmount * fraction;
        const avgCostPerUnit = fundUnits ? fund.investedAmount / fundUnits : null;
        const realizedGain = proceeds - costOfRedeemed;

        let entityName: string | null = null;
        if (fund.entityId) {
          const tenantEntities = await storage.getEntities(undefined, tenantId);
          entityName = tenantEntities.find(e => e.id === fund.entityId)?.name || null;
        }

        const fullyRedeemed = fraction >= 0.999999;
        if (fullyRedeemed) {
          await storage.deleteDebtFund(fund.id, tx);
        } else {
          await storage.updateDebtFund(fund.id, {
            units: fundUnits != null && redeemUnits != null ? fundUnits - redeemUnits : fund.units,
            investedAmount: fund.investedAmount - costOfRedeemed,
            currentValue: Math.max(fund.currentValue - proceeds, 0),
            ...(navIn != null ? { nav: navIn } : {}),
          }, tx);
        }

        await storage.createTradeTransaction({
          tenantId,
          portfolioId: null,
          portfolioName: "Debt Funds",
          portfolioType: "DEBT_FUND",
          entityId: fund.entityId || null,
          entityName,
          action: "SELL",
          name: fund.fundName,
          ticker: null,
          assetType: "debt_fund",
          quantity: redeemUnits ?? fraction,
          price: effNav,
          amount: proceeds,
          avgCostAtSale: avgCostPerUnit,
          realizedGain,
          currency: "INR",
          tradeDate: effDate,
        }, tx);

        return { fullyRedeemed, proceeds, realizedGain };
      });
      if (!result) return;
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to record redemption" });
    }
  });

  app.delete("/api/debt-funds", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const deleted = await storage.deleteAllDebtFunds(tenantId);
      res.json({ ok: true, deleted });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/debt-funds/:id/populate", async (req: Request, res: Response) => {
    try {
      const fund = await storage.getDebtFund(param(req, "id"));
      if (!fund) return res.status(404).json({ message: "Not found" });

      const { fetchGrowwFundDetails } = await import("./mf-data");
      const details = await fetchGrowwFundDetails(fund.fundName, fund.schemeCode || undefined);

      const updateData: any = {};
      if (details) {
        if (details.fundHouse) updateData.fundHouse = details.fundHouse;
        if (details.fundManager) updateData.fundManager = details.fundManager;
        if (details.category) updateData.category = details.category;
        if (details.subCategory) updateData.subCategory = details.subCategory;
        if (details.benchmark) updateData.benchmark = details.benchmark;
        if (details.aum) updateData.aum = details.aum;
        if (details.expenseRatio) updateData.expenseRatio = details.expenseRatio;
        if (details.exitLoad) updateData.exitLoad = details.exitLoad;
        if (details.growwRating) updateData.growwRating = details.growwRating;
        if (details.schemeCode && !/^INF/i.test(details.schemeCode)) updateData.schemeCode = details.schemeCode;
        if (details.ytm) updateData.ytm = details.ytm;
        if (details.modifiedDuration) updateData.modifiedDuration = details.modifiedDuration;
        if (details.averageMaturity) updateData.averageMaturity = details.averageMaturity;
      }

      // Fetch debt-specific data (credit quality) from Groww holdings endpoint
      if (details?.searchId) {
        try {
          const { growwFetch } = await import("./mf-data");
          const { fetchMfHoldings } = await import("./mf-data");
          const holdingsResult = await fetchMfHoldings(details.searchId);
          if (holdingsResult && holdingsResult.holdings?.length > 0) {
            let aaa = 0, aa = 0, a = 0, bbb = 0, belowBbb = 0, sovereign = 0, cash = 0;
            for (const h of holdingsResult.holdings) {
              const instrument = (h.instrument || "").toUpperCase();
              const pct = h.corpusPct || 0;
              if (instrument.includes("SOV") || instrument.includes("SOVEREIGN") || instrument.includes("G-SEC") || instrument.includes("GSEC") || instrument.includes("GOI")) {
                sovereign += pct;
              } else if (instrument.includes("AAA") || instrument === "DEBENTURES" || instrument === "NCD") {
                aaa += pct;
              } else if (instrument.includes("AA")) {
                aa += pct;
              } else if (instrument.includes("CASH") || instrument.includes("CBLO") || instrument.includes("TREPS") || instrument.includes("NET") || instrument.includes("REVERSE REPO")) {
                cash += pct;
              } else if (instrument.includes("CP") || instrument.includes("CD") || instrument.includes("BILL") || instrument.includes("TREASURY") || instrument.includes("T-BILL")) {
                aaa += pct;
              }
            }
            if (aaa > 0) updateData.creditQualityAAA = Math.round(aaa * 100) / 100;
            if (aa > 0) updateData.creditQualityAA = Math.round(aa * 100) / 100;
            if (a > 0) updateData.creditQualityA = Math.round(a * 100) / 100;
            if (bbb > 0) updateData.creditQualityBBB = Math.round(bbb * 100) / 100;
            if (belowBbb > 0) updateData.creditQualityBelowBBB = Math.round(belowBbb * 100) / 100;
            if (sovereign > 0) updateData.creditQualitySovereign = Math.round(sovereign * 100) / 100;
            if (cash > 0) updateData.creditQualityCash = Math.round(cash * 100) / 100;
          }
        } catch (e) {
          console.log("[debt-funds-populate] Could not fetch holdings data:", (e as any).message);
        }
      }

      {
        // Resolve a numeric AMFI scheme code — reject ISINs (INF...) which mfapi.in doesn't support
        const isIsin = (s: string | null | undefined) => s ? /^INF/i.test(s) : false;
        let resolvedCode: string | null =
          (!isIsin(details?.schemeCode) ? details?.schemeCode : null) ||
          (!isIsin(fund.schemeCode) ? fund.schemeCode : null) || null;

        if (!resolvedCode) {
          // Try name-based AMFI search as fallback (handles CAS-imported funds with ISIN scheme codes)
          try {
            const { searchAndMatchScheme } = await import("./mf-data");
            const match = await searchAndMatchScheme(fund.fundName);
            if (match) {
              resolvedCode = String(match.schemeCode);
              updateData.schemeCode = resolvedCode;
              console.log(`[debt-funds-populate] Resolved AMFI code for "${fund.fundName}" via name search: ${resolvedCode}`);
            }
          } catch (e) {
            console.warn(`[debt-funds-populate] Name search failed for "${fund.fundName}":`, (e as any).message);
          }
        } else if (isIsin(fund.schemeCode) && !isIsin(details?.schemeCode) && details?.schemeCode) {
          // Groww resolved a numeric code — save it to replace the stored ISIN
          updateData.schemeCode = resolvedCode;
        }

        // Final safeguard: resolved numeric code always wins over any ISIN that may have ended up in updateData
        if (resolvedCode && !isIsin(resolvedCode) && isIsin(updateData.schemeCode)) {
          updateData.schemeCode = resolvedCode;
        }

        const code = resolvedCode;
        if (code) try {
          const navRes = await fetch(`https://api.mfapi.in/mf/${code}`);
          if (navRes.ok) {
            const navData = await navRes.json();
            if (navData?.data?.length > 0) {
              const latestNav = parseFloat(navData.data[0].nav);
              updateData.nav = latestNav;

              const navMap = new Map<string, number>();
              for (const entry of navData.data) {
                navMap.set(entry.date, parseFloat(entry.nav));
              }

              const findNavNearDate = (daysAgo: number): number | null => {
                const target = new Date();
                target.setDate(target.getDate() - daysAgo);
                for (let offset = 0; offset <= 7; offset++) {
                  const d = new Date(target);
                  d.setDate(d.getDate() - offset);
                  const key = `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
                  const nav = navMap.get(key);
                  if (nav) return nav;
                }
                return null;
              };

              const calcSimpleReturn = (daysAgo: number): number | null => {
                const oldNav = findNavNearDate(daysAgo);
                if (!oldNav) return null;
                return Math.round(((latestNav - oldNav) / oldNav) * 10000) / 100;
              };

              updateData.return1m = calcSimpleReturn(30);
              updateData.return3m = calcSimpleReturn(90);
              updateData.return6m = calcSimpleReturn(180);
              updateData.return1y = calcSimpleReturn(365);

              const nav3y = findNavNearDate(365 * 3);
              if (nav3y) updateData.return3y = Math.round((Math.pow(latestNav / nav3y, 1 / 3) - 1) * 10000) / 100;

              const nav5y = findNavNearDate(365 * 5);
              if (nav5y) updateData.return5y = Math.round((Math.pow(latestNav / nav5y, 1 / 5) - 1) * 10000) / 100;
            }
          }
        } catch {}
      }

      if (Object.keys(updateData).length > 0) {
        const updated = await storage.updateDebtFund(fund.id, updateData);
        res.json(updated);
      } else {
        res.json(fund);
      }
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/debt-funds/:id/borrowers", async (req: Request, res: Response) => {
    try {
      const fund = await storage.getDebtFund(param(req, "id"));
      if (!fund) return res.status(404).json({ message: "Not found" });

      const { fetchGrowwFundDetails, fetchMfHoldings } = await import("./mf-data");

      const details = await fetchGrowwFundDetails(fund.fundName, fund.schemeCode || undefined);
      if (!details?.searchId) {
        return res.json({ holdings: [], portfolioDate: null, fundName: fund.fundName, fundId: fund.id });
      }

      const holdingsResult = await fetchMfHoldings(details.searchId);
      if (!holdingsResult) {
        return res.json({ holdings: [], portfolioDate: null, fundName: fund.fundName, fundId: fund.id });
      }

      function parseCreditRating(instrument: string): { rating: string; ratingGroup: string } {
        const inst = instrument.toUpperCase();
        if (inst.includes("SOV") || inst.includes("G-SEC") || inst.includes("GSEC") ||
            inst.includes("GOI") || inst.includes("GOVERNMENT") || inst.includes("T-BILL") ||
            inst.includes("TBILL") || inst.includes("TREASURY") || inst.includes("SDL") ||
            inst.includes(" FRB") || inst.includes("GILT") || inst.includes("STATE DEV")) {
          return { rating: "Sovereign", ratingGroup: "Sovereign" };
        }
        if (inst.includes("AAA")) return { rating: "AAA", ratingGroup: "AAA" };
        if (inst.includes("AA+")) return { rating: "AA+", ratingGroup: "AA" };
        if (inst.includes("AA-")) return { rating: "AA-", ratingGroup: "AA" };
        if (inst.includes("AA")) return { rating: "AA", ratingGroup: "AA" };
        if (inst.includes("A1+") || inst.includes("A1 PLUS")) return { rating: "A1+", ratingGroup: "AAA" };
        if (inst.includes("A1")) return { rating: "A1", ratingGroup: "AA" };
        if (inst.includes("A+")) return { rating: "A+", ratingGroup: "A" };
        if (inst.includes("A-")) return { rating: "A-", ratingGroup: "A" };
        if (inst.includes("BBB")) {
          const r = inst.includes("BBB+") ? "BBB+" : inst.includes("BBB-") ? "BBB-" : "BBB";
          return { rating: r, ratingGroup: "BBB" };
        }
        if (inst.includes("TREPS") || inst.includes("CBLO") || inst.includes("REVERSE REPO") ||
            inst.includes("NET RECV") || inst.includes("CASH") || inst.includes("MARGIN")) {
          return { rating: "Cash/Equiv", ratingGroup: "Cash" };
        }
        if (inst.includes("COMMERCIAL PAPER") || /\bCP\b/.test(inst)) {
          return { rating: "A1+", ratingGroup: "AAA" };
        }
        if (inst.includes("CERTIFICATE OF DEPOSIT") || /\bCD\b/.test(inst)) {
          return { rating: "A1+", ratingGroup: "AAA" };
        }
        if (inst.includes("NCD") || inst.includes("NON CONVERTIBLE") || inst.includes("DEBENTURE")) {
          return { rating: "NCD", ratingGroup: "AAA" };
        }
        return { rating: instrument, ratingGroup: "Unrated" };
      }

      const enrichedHoldings = holdingsResult.holdings.map((h) => {
        const { rating, ratingGroup } = parseCreditRating(h.instrument);
        return { ...h, rating, ratingGroup };
      });

      return res.json({
        holdings: enrichedHoldings,
        portfolioDate: holdingsResult.portfolioDate,
        fundName: fund.fundName,
        fundId: fund.id,
      });
    } catch (err: any) {
      console.error("[debt-funds-borrowers]", err);
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/debt-funds-search", async (req: Request, res: Response) => {
    const q = (req.query.q as string) || "";
    if (!q.trim()) { res.json([]); return; }
    try {
      const { searchMutualFunds } = await import("./mf-data");
      const results = await searchMutualFunds(q);
      res.json(results);
    } catch (error: any) {
      res.json([]);
    }
  });

  // ─── MF Performance Trackers ──────────────────────────────
  app.get("/api/mf-performance-trackers", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const trackers = await storage.getMfPerformanceTrackers(undefined, tenantId);
    const enriched = await Promise.all(trackers.map(async (t) => {
      const checkpoints = await storage.getMfPerformanceCheckpoints(t.id);
      const snapshot = await storage.getMfPortfolioSnapshot(t.baselineSnapshotId);
      return { ...t, checkpointCount: checkpoints.length, latestCheckpoint: checkpoints[0] || null, baselineSnapshot: snapshot || null };
    }));
    res.json(enriched);
  });

  app.get("/api/mf-performance-trackers/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const tracker = await storage.getMfPerformanceTracker(req.params.id);
    if (!tracker) return res.status(404).json({ message: "Tracker not found" });
    if (!assertRecordBelongsToTenant(tracker, tenantId, res)) return;
    const checkpoints = await storage.getMfPerformanceCheckpoints(tracker.id);
    const snapshot = await storage.getMfPortfolioSnapshot(tracker.baselineSnapshotId);
    const baselineFunds = await storage.getMfSnapshotFunds(tracker.baselineSnapshotId);
    res.json({ ...tracker, checkpoints, baselineSnapshot: snapshot, baselineFunds });
  });

  app.post("/api/mf-performance-trackers", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { name, baselineSnapshotId, notes } = req.body;
      if (!name || !baselineSnapshotId) return res.status(400).json({ message: "name and baselineSnapshotId are required" });
      const snapshot = await storage.getMfPortfolioSnapshot(baselineSnapshotId);
      if (!snapshot) return res.status(404).json({ message: "Baseline snapshot not found" });
      const tracker = await storage.createMfPerformanceTracker({
        name,
        baselineSnapshotId,
        baselineDate: snapshot.snapshotDate,
        notes: notes || null,
        status: "active",
        userId: getUserId(req),
        tenantId,
      });
      res.json(tracker);
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to create tracker" });
    }
  });

  app.delete("/api/mf-performance-trackers/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const existing = await storage.getMfPerformanceTracker(req.params.id);
    if (!existing) return res.status(404).json({ message: "Tracker not found" });
    if (!assertRecordBelongsToTenant(existing, tenantId, res)) return;
    await storage.deleteMfPerformanceTracker(req.params.id);
    res.json({ success: true });
  });

  app.get("/api/mf-performance-trackers/:id/checkpoints", async (req: Request, res: Response) => {
    const checkpoints = await storage.getMfPerformanceCheckpoints(req.params.id);
    res.json(checkpoints);
  });

  app.delete("/api/mf-performance-checkpoints/:id", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const checkpoint = await storage.getMfPerformanceCheckpoint(req.params.id);
    if (!checkpoint) { res.status(404).json({ message: "Checkpoint not found" }); return; }
    const tracker = await storage.getMfPerformanceTracker(checkpoint.trackerId);
    if (!tracker) { res.status(404).json({ message: "Parent tracker not found" }); return; }
    if (!assertRecordBelongsToTenant(tracker, tenantId, res)) return;
    await storage.deleteMfPerformanceCheckpoint(req.params.id);
    res.json({ success: true });
  });

  app.post("/api/mf-performance-trackers/:id/run-checkpoint", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const tracker = await storage.getMfPerformanceTracker(req.params.id);
      if (!tracker) return res.status(404).json({ message: "Tracker not found" });
      if (!assertRecordBelongsToTenant(tracker, tenantId, res)) return;

      const baselineFunds = await storage.getMfSnapshotFunds(tracker.baselineSnapshotId);
      const baselineSnapshot = await storage.getMfPortfolioSnapshot(tracker.baselineSnapshotId);
      if (!baselineSnapshot || baselineFunds.length === 0) return res.status(400).json({ message: "No baseline data" });

      const { fetchNavHistory } = await import("./mf-data");

      const baselineFundsLive: any[] = [];
      for (const fund of baselineFunds) {
        if (!fund.schemeCode) {
          baselineFundsLive.push({ ...fund, entityName: fund.entityName || null, liveValue: fund.currentValue, liveNav: null });
          continue;
        }
        const navData = await fetchNavHistory(fund.schemeCode);
        if (!navData || !navData.data || navData.data.length === 0) {
          baselineFundsLive.push({ ...fund, entityName: fund.entityName || null, liveValue: fund.currentValue, liveNav: null });
          continue;
        }
        const latestNav = parseFloat(navData.data[0].nav);
        const snapshotDate = baselineSnapshot.snapshotDate;
        let snapshotNav: number | null = null;
        for (const entry of navData.data) {
          const entryDate = entry.date;
          if (entryDate === snapshotDate) {
            snapshotNav = parseFloat(entry.nav);
            break;
          }
        }
        if (!snapshotNav) {
          const sd = new Date(snapshotDate);
          let closest: any = null;
          let closestDiff = Infinity;
          for (const entry of navData.data) {
            const parts = entry.date.split("-");
            let d: Date;
            if (parts.length === 3 && parts[1].length <= 2) {
              d = new Date(`${parts[2]}-${parts[1]}-${parts[0]}`);
            } else {
              d = new Date(entry.date);
            }
            const diff = Math.abs(d.getTime() - sd.getTime());
            if (diff < closestDiff) {
              closestDiff = diff;
              closest = entry;
            }
          }
          if (closest) snapshotNav = parseFloat(closest.nav);
        }

        if (snapshotNav && snapshotNav > 0 && fund.currentValue) {
          const units = fund.currentValue / snapshotNav;
          const liveValue = units * latestNav;
          baselineFundsLive.push({
            fundName: fund.fundName,
            schemeCode: fund.schemeCode,
            category: fund.category,
            entityName: fund.entityName || null,
            originalValue: fund.currentValue,
            investedValue: fund.investedValue,
            liveValue: Math.round(liveValue * 100) / 100,
            liveNav: latestNav,
            snapshotNav,
            units: Math.round(units * 1000) / 1000,
            returnPct: Math.round(((liveValue - fund.currentValue) / fund.currentValue) * 10000) / 100,
          });
        } else {
          baselineFundsLive.push({
            fundName: fund.fundName,
            schemeCode: fund.schemeCode,
            category: fund.category,
            entityName: fund.entityName || null,
            originalValue: fund.currentValue,
            investedValue: fund.investedValue,
            liveValue: fund.currentValue,
            liveNav: latestNav,
            snapshotNav: null,
            units: null,
            returnPct: 0,
          });
        }
      }

      const allPortfolios = await storage.getPortfolios(undefined, tenantId);
      const mfPortfolios = allPortfolios.filter((p: any) => p.type === "MUTUAL_FUND");
      const allEntities = await storage.getEntities(undefined, tenantId);
      const entityMap: Record<string, string> = {};
      allEntities.forEach((e: any) => { entityMap[e.id] = e.name; });
      const allCompanies = await storage.getCompanies();

      const currentHoldings: any[] = [];
      for (const portfolio of mfPortfolios) {
        const snaps = await storage.getSnapshotsByPortfolio(portfolio.id);
        const latest = snaps[0];
        if (!latest) continue;
        const holdings = await storage.getHoldingsBySnapshot(latest.id);
        const entityName = portfolio.entityId ? entityMap[portfolio.entityId] || null : null;
        for (const h of holdings) {
          let schemeCode: string | null = null;
          const nameLower = h.companyName.toLowerCase().trim();
          const company = allCompanies.find((c: any) => c.name.toLowerCase().trim() === nameLower);
          if (company) {
            const mfData = await storage.getMutualFundData(company.id);
            schemeCode = mfData?.schemeCode || null;
          }
          currentHoldings.push({
            fundName: h.companyName,
            schemeCode,
            entityName,
            currentValue: h.currentValue ?? 0,
            investedValue: h.purchaseValue ?? 0,
          });
        }
      }
      console.log(`[perf-tracker] Built ${currentHoldings.length} current holdings (no dedup, per-entity)`);

      const { fundInputs } = await buildMfFundInputs(undefined, tenantId);
      let engineResult: any = null;
      if (fundInputs.length > 0) {
        try {
          engineResult = await runDecisionEngine(fundInputs);
        } catch (err) {
          console.error("[perf-tracker] Decision engine failed:", err);
        }
      }
      const engineLookup = new Map<string, any>();
      if (engineResult?.funds) {
        for (const f of engineResult.funds) {
          if (f.schemeCode) engineLookup.set(String(f.schemeCode), f);
        }
      }

      const baselineTotalValue = baselineFundsLive.reduce((s: number, f: any) => s + (f.liveValue || 0), 0);
      const baselineTotalInvested = baselineFundsLive.reduce((s: number, f: any) => s + (f.investedValue || 0), 0);
      const baselineOriginalTotal = baselineFundsLive.reduce((s: number, f: any) => s + (f.originalValue || 0), 0);
      const baselineReturnPct = baselineOriginalTotal > 0 ? Math.round(((baselineTotalValue - baselineOriginalTotal) / baselineOriginalTotal) * 10000) / 100 : 0;

      const currentTotalValue = currentHoldings.reduce((s, f) => s + (f.currentValue || 0), 0);
      const currentTotalInvested = currentHoldings.reduce((s, f) => s + (f.investedValue || 0), 0);

      const snapshotDate = baselineSnapshot.snapshotDate;
      const currentReturnPct = currentTotalValue > 0 && baselineOriginalTotal > 0
        ? Math.round(((currentTotalValue - baselineOriginalTotal) / baselineOriginalTotal) * 10000) / 100
        : 0;

      console.log(`[perf-tracker] Baseline: original=${baselineOriginalTotal}, live=${baselineTotalValue}, return=${baselineReturnPct}%`);
      console.log(`[perf-tracker] Current: total=${currentTotalValue}, return=${currentReturnPct}%`);

      const baselineDateMs = new Date(snapshotDate).getTime();
      const nowMs = Date.now();
      const yearsElapsed = Math.max((nowMs - baselineDateMs) / (365.25 * 24 * 60 * 60 * 1000), 0.01);

      let baselineIrr: number | null = null;
      if (baselineOriginalTotal > 0 && baselineTotalValue > 0) {
        const simpleReturn = ((baselineTotalValue - baselineOriginalTotal) / baselineOriginalTotal) * 100;
        baselineIrr = yearsElapsed >= 1
          ? Math.round((Math.pow(baselineTotalValue / baselineOriginalTotal, 1 / yearsElapsed) - 1) * 10000) / 100
          : Math.round(simpleReturn * 100) / 100;
      }

      let currentIrr: number | null = null;
      if (baselineOriginalTotal > 0 && currentTotalValue > 0) {
        const simpleReturn = ((currentTotalValue - baselineOriginalTotal) / baselineOriginalTotal) * 100;
        currentIrr = yearsElapsed >= 1
          ? Math.round((Math.pow(currentTotalValue / baselineOriginalTotal, 1 / yearsElapsed) - 1) * 10000) / 100
          : Math.round(simpleReturn * 100) / 100;
      }

      const baselineFreshMetrics = baselineFunds.map((f: any) => {
        const engineFund = f.schemeCode ? engineLookup.get(String(f.schemeCode)) : null;
        return {
          sortinoRatio: engineFund?.sortinoRatio ?? f.sortinoRatio ?? null,
          sharpeRatio: engineFund?.sharpeRatio ?? f.sharpeRatio ?? null,
          maxDrawdown: engineFund?.maxDrawdown ?? f.maxDrawdown ?? null,
          compositeScore: engineFund?.compositeScore ?? f.compositeScore ?? null,
        };
      });

      const freshSortinos = baselineFreshMetrics.filter(m => m.sortinoRatio != null);
      const avgBaseSortino = freshSortinos.length > 0 ? freshSortinos.reduce((s, m) => s + m.sortinoRatio, 0) / freshSortinos.length : null;
      const freshSharpes = baselineFreshMetrics.filter(m => m.sharpeRatio != null);
      const avgBaseSharpe = freshSharpes.length > 0 ? freshSharpes.reduce((s, m) => s + m.sharpeRatio, 0) / freshSharpes.length : null;
      const freshDDs = baselineFreshMetrics.filter(m => m.maxDrawdown != null);
      const avgBaseDD = freshDDs.length > 0 ? freshDDs.reduce((s, m) => s + m.maxDrawdown, 0) / freshDDs.length : null;
      const freshScores = baselineFreshMetrics.filter(m => m.compositeScore != null);
      const avgBaseScore = freshScores.length > 0 ? freshScores.reduce((s, m) => s + m.compositeScore, 0) / freshScores.length : null;

      const currentFundsScored = currentHoldings.map((h: any) => {
        const engineFund = h.schemeCode ? engineLookup.get(String(h.schemeCode)) : null;
        return {
          ...h,
          compositeScore: engineFund?.compositeScore ?? null,
          decision: engineFund?.decision ?? null,
          return1y: engineFund?.return1y ?? null,
          return3y: engineFund?.return3y ?? null,
          return5y: engineFund?.return5y ?? null,
          sortinoRatio: engineFund?.sortinoRatio ?? null,
          sharpeRatio: engineFund?.sharpeRatio ?? null,
          maxDrawdown: engineFund?.maxDrawdown ?? null,
        };
      });

      const currentScoredFunds = currentFundsScored.filter(f => f.compositeScore != null);
      const avgCurrentScore = currentScoredFunds.length > 0 ? currentScoredFunds.reduce((s, f) => s + f.compositeScore, 0) / currentScoredFunds.length : null;
      const currentSortinos = currentFundsScored.filter(f => f.sortinoRatio != null);
      const avgCurrentSortino = currentSortinos.length > 0 ? currentSortinos.reduce((s, f) => s + f.sortinoRatio, 0) / currentSortinos.length : null;
      const currentSharpes = currentFundsScored.filter(f => f.sharpeRatio != null);
      const avgCurrentSharpe = currentSharpes.length > 0 ? currentSharpes.reduce((s, f) => s + f.sharpeRatio, 0) / currentSharpes.length : null;

      const baselineFundsLiveEnriched = baselineFundsLive.map((f: any) => {
        const engineFund = f.schemeCode ? engineLookup.get(String(f.schemeCode)) : null;
        return engineFund ? {
          ...f,
          compositeScore: engineFund.compositeScore ?? f.compositeScore ?? null,
          sortinoRatio: engineFund.sortinoRatio ?? f.sortinoRatio ?? null,
          sharpeRatio: engineFund.sharpeRatio ?? f.sharpeRatio ?? null,
          maxDrawdown: engineFund.maxDrawdown ?? f.maxDrawdown ?? null,
          decision: engineFund.decision ?? f.decision ?? null,
          decisionLabel: engineFund.decisionLabel ?? f.decisionLabel ?? null,
        } : { ...f };
      });

      const checkpoint = await storage.createMfPerformanceCheckpoint({
        trackerId: tracker.id,
        checkpointDate: new Date().toISOString().split("T")[0],
        baselineTotalValue: Math.round(baselineTotalValue * 100) / 100,
        currentTotalValue: Math.round(currentTotalValue * 100) / 100,
        baselineTotalInvested: Math.round(baselineTotalInvested * 100) / 100,
        currentTotalInvested: Math.round(currentTotalInvested * 100) / 100,
        baselineReturnPct,
        currentReturnPct,
        baselineAvgScore: avgBaseScore ? Math.round(avgBaseScore * 100) / 100 : baselineSnapshot.avgScore,
        currentAvgScore: avgCurrentScore ? Math.round(avgCurrentScore * 100) / 100 : null,
        baselineAvgSortino: avgBaseSortino != null ? Math.round(avgBaseSortino * 100) / 100 : null,
        currentAvgSortino: avgCurrentSortino != null ? Math.round(avgCurrentSortino * 100) / 100 : null,
        baselineAvgSharpe: avgBaseSharpe != null ? Math.round(avgBaseSharpe * 100) / 100 : null,
        currentAvgSharpe: avgCurrentSharpe != null ? Math.round(avgCurrentSharpe * 100) / 100 : null,
        baselineMaxDrawdown: avgBaseDD != null ? Math.round(avgBaseDD * 100) / 100 : null,
        currentMaxDrawdown: null,
        baselineIrr: baselineIrr,
        currentIrr: currentIrr,
        baselineFundCount: baselineFunds.length,
        currentFundCount: currentHoldings.length,
        baselineFundsJson: JSON.stringify(baselineFundsLiveEnriched),
        currentFundsJson: JSON.stringify(currentFundsScored),
      });

      await storage.updateMfPerformanceTracker(tracker.id, { lastCheckpointAt: new Date() } as any);

      res.json(checkpoint);
    } catch (err: any) {
      console.error("[perf-tracker] Checkpoint error:", err);
      res.status(500).json({ message: err.message || "Failed to run checkpoint" });
    }
  });

  // ─── CAS Import ────────────────────────────────────
  app.delete("/api/cas/imports", async (req: Request, res: Response) => {
    try {
      const userId = getUserId(req);
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const allPortfolios = await storage.getPortfolios(userId);
      const casPortfolios = allPortfolios.filter(p => {
        if (p.description && p.description.includes("Imported from NSDL/CDSL CAS")) return true;
        if (p.description && p.description.includes("Mutual funds imported from CAS")) return true;
        if (p.name && p.name.startsWith("CAS Import")) return true;
        const snapCheck = p.name && /^Direct Equity\s*-\s*(HDFC|ICICI|KOTAK|AXIS|SBI|YES|INDUSIND|IDBI|CANARA|UNION|FEDERAL|BANDHAN|PUNJAB)/i.test(p.name);
        return !!snapCheck;
      });

      console.log(`[cas-clear] Found ${casPortfolios.length} CAS portfolios to delete: ${casPortfolios.map(p => p.name).join(", ")}`);

      let deletedCount = 0;
      for (const p of casPortfolios) {
        await storage.deletePortfolio(p.id);
        deletedCount++;
      }

      const allDebtFunds = await storage.getDebtFunds(userId);
      const casDebtFunds = allDebtFunds.filter(df => df.notes && df.notes.includes("Imported from CAS"));
      let debtDeleted = 0;
      for (const df of casDebtFunds) {
        await storage.deleteDebtFund(df.id);
        debtDeleted++;
      }
      console.log(`[cas-clear] Deleted ${debtDeleted} CAS debt funds`);

      const allInsurance = await storage.getInsurancePolicies(undefined, tenantId);
      const casInsurance = allInsurance.filter(ip => ip.notes && ip.notes.includes("Imported from CAS"));
      let insDeleted = 0;
      for (const ip of casInsurance) {
        if (await storage.deleteInsurancePolicy(ip.id, tenantId)) insDeleted++;
      }
      console.log(`[cas-clear] Deleted ${insDeleted} CAS insurance policies`);

      const allFixedIncome = await storage.getFixedIncomeHoldings(userId);
      const casFixedIncome = allFixedIncome.filter(fi => fi.notes && fi.notes.includes("Imported from CAS"));
      let fiDeleted = 0;
      for (const fi of casFixedIncome) {
        await storage.deleteFixedIncomeHolding(fi.id);
        fiDeleted++;
      }
      console.log(`[cas-clear] Deleted ${fiDeleted} CAS fixed income holdings`);

      res.json({ deleted: deletedCount, debtFundsDeleted: debtDeleted, insuranceDeleted: insDeleted, fixedIncomeDeleted: fiDeleted, portfolioIds: casPortfolios.map(p => p.id) });
    } catch (err: any) {
      console.error("[cas-clear] Error:", err);
      res.status(500).json({ message: err.message || "Failed to clear CAS imports" });
    }
  });

  app.post("/api/cas/parse", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const file = req.file;
      if (!file) {
        res.status(400).json({ message: "No file uploaded" });
        return;
      }
      if (!file.buffer.subarray(0, 1024).includes(Buffer.from("%PDF-"))) {
        res.status(400).json({ message: "MF Central source must be a valid PDF file" });
        return;
      }

      // Decrypt in place — tries the provided password, then stored entity PANs.
      if (!await unlockReqPdfs(req, res, tenantId)) return;

      const { parseNsdlCas } = await import("./cas-parser");
      // Buffer is already decrypted by unlockReqPdfs — no password needed.
      const result = await parseNsdlCas(file.buffer, "");

      console.log(`[cas-parse] Parsed: ${result.dpAccounts.length} DP accounts, ${result.mutualFunds.folios.length} MF folios, ${result.fixedIncomeHoldings.length} fixed income, errors: ${result.errors.length}`);
      if (result.mutualFunds.folios.length > 0) {
        console.log(`[cas-parse] MF total: ₹${result.mutualFunds.totalValue.toLocaleString()}`);
      }
      if (result.fixedIncomeHoldings.length > 0) {
        const fiTotal = result.fixedIncomeHoldings.reduce((s, h) => s + h.currentValue, 0);
        console.log(`[cas-parse] Fixed income total: ₹${fiTotal.toLocaleString()}`);
      }

      // ── Reconciliation session extension ────────────────────────────────
      // Cache the parse result server-side (30 min, bound to user+tenant+file).
      // Compute entity match from CAS PAN/holderName vs tenant entities.
      let reconciliationSessionId: string | null = null;
      let entityMatch: any = null;
      try {
        const userId = getUserId(req);
        const fileHash = computeFileHash(file.buffer);
        reconciliationSessionId = cacheCasSession(
          tenantId,
          userId,
          result,
          fileHash,
          file.originalname || "mf-central-cas.pdf",
          "application/pdf",
          file.buffer,
        );
        entityMatch = await computeEntityMatchForCas(result, tenantId);
      } catch (e: any) {
        console.warn("[cas-parse] Reconciliation session cache failed:", e?.message);
      }

      res.json({ ...result, reconciliationSessionId, entityMatch });
    } catch (err: any) {
      if (err.code === "PASSWORD_REQUIRED") {
        res.status(400).json({ message: err.message, code: "PASSWORD_REQUIRED" });
        return;
      }
      console.error("[cas-parse] Error:", err);
      res.status(500).json({ message: err.message || "Failed to parse CAS PDF" });
    }
  });

  app.post("/api/cas/import", async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const userId = getUserId(req);
      const {
        dpAccounts,
        mutualFunds,
        asOfDate,
        entityName,
        importMutualFunds,
        importInsurance,
        importFixedIncome,
        reconciliationSessionId,
      } = req.body;

      const hasDpAccounts = dpAccounts && Array.isArray(dpAccounts) && dpAccounts.length > 0;
      const hasMfImport = importMutualFunds && Array.isArray(importMutualFunds) && importMutualFunds.length > 0;
      const hasInsuranceImport = importInsurance && Array.isArray(importInsurance) && importInsurance.length > 0;
      const hasFixedIncomeImport = importFixedIncome && Array.isArray(importFixedIncome) && importFixedIncome.length > 0;

      if (!hasDpAccounts && !hasMfImport && !hasInsuranceImport && !hasFixedIncomeImport) {
        console.log(`[cas-import] No accounts, mutual funds, fixed income, or insurance selected`);
        res.status(400).json({ message: "No accounts, mutual funds, fixed income, or insurance selected for import" });
        return;
      }

      const validClassifications = ["DIRECT", "PMS", "AIF", "UNKNOWN"];
      let custodyEvidenceHash: string | null = null;
      let dpAccountsForImport: any[] = [];
      if (hasDpAccounts) {
        const session = typeof reconciliationSessionId === "string"
          ? getCasSession(reconciliationSessionId)
          : null;
        if (!session || session.tenantId !== tenantId || session.userId !== userId) {
          res.status(400).json({
            message: "The custody import preview is missing, expired, or belongs to another workspace",
          });
          return;
        }
        const evidenceKey = (account: any) => [
          String(account.depository ?? "").trim().toUpperCase(),
          String(account.dpId ?? "").trim().toUpperCase(),
          String(account.clientId ?? "").replace(/\D/g, ""),
        ].join(":");
        const sourceByAccount = new Map(
          session.result.dpAccounts.map(account => [evidenceKey(account), account]),
        );
        const selectedKeys = new Set<string>();
        for (const selected of dpAccounts) {
          const key = evidenceKey(selected);
          const source = sourceByAccount.get(key);
          if (!source || selectedKeys.has(key)) {
            res.status(400).json({
              message: "A selected custody account does not match the server-parsed CAS evidence",
            });
            return;
          }
          selectedKeys.add(key);
          dpAccountsForImport.push({
            ...source,
            classification: validClassifications.includes(selected.classification)
              ? selected.classification
              : source.classification,
            portfolioName: selected.portfolioName,
            portfolioId: selected.portfolioId,
          });
        }
        custodyEvidenceHash = session.fileHash;
      }
      console.log(`[cas-import] Starting import: ${dpAccountsForImport.length} DP accounts, ${(importMutualFunds || []).length} MFs, ${(importFixedIncome || []).length} FI, ${(importInsurance || []).length} insurance, asOfDate=${asOfDate}`);
      const results: any[] = [];

      for (const dp of dpAccountsForImport) {
        if (!dp.holdings || !Array.isArray(dp.holdings) || dp.holdings.length === 0) continue;
        if (!dp.dpId || typeof dp.dpId !== "string") continue;
        if (dp.classification && !validClassifications.includes(dp.classification)) {
          dp.classification = "DIRECT";
        }
        dp.holdings = dp.holdings.filter((h: any) =>
          h.companyName && typeof h.companyName === "string" &&
          typeof h.quantity === "number" && h.quantity >= 0 &&
          typeof h.currentValue === "number"
        );

        const portfolioName = dp.portfolioName || `${dp.dpName} (${dp.dpId})`;
        const portfolioType = dp.classification === "PMS" ? "PMS" : "DIRECT_EQUITY";
        const canonicalDpId = String(dp.dpId ?? "").trim().toUpperCase();
        const canonicalClientId = String(dp.clientId ?? "").replace(/\D/g, "");
        const canonicalDepository = String(dp.depository ?? "").trim().toUpperCase();
        const hasCanonicalCustodyIdentity =
          (
            (canonicalDepository === "NSDL" && /^IN[0-9]{6}$/.test(canonicalDpId))
            || (canonicalDepository === "CDSL" && /^[0-9]{8}$/.test(canonicalDpId))
          )
          && /^[0-9]{8}$/.test(canonicalClientId)
          ;

        let portfolio = null;
        if (dp.portfolioId) {
          const candidate = await storage.getPortfolio(dp.portfolioId);
          if (candidate && (candidate.tenantId === null || candidate.tenantId === tenantId)) {
            portfolio = candidate;
          }
        }

        if (!portfolio) {
          portfolio = await storage.createPortfolio({
            name: portfolioName,
            type: portfolioType,
            parentId: null,
            manager: dp.dpName || null,
            description: `Imported from NSDL/CDSL CAS - ${dp.depository} DP: ${dp.dpId}`,
            market: "India",
            currency: "INR",
            entityId: null,
            userId,
            tenantId,
             ...(hasCanonicalCustodyIdentity ? {
               custodySource: "NSDL_CDSL_CAS",
               custodyDepository: canonicalDepository,
               custodyDpId: canonicalDpId,
               custodyClientId: canonicalClientId,
               custodyEvidenceHash,
             } : {}),
          });
        }

        if (portfolio && hasCanonicalCustodyIdentity) {
          const existingCustodyIdentity = [
            portfolio.custodyDepository,
            portfolio.custodyDpId,
            portfolio.custodyClientId,
          ].filter(Boolean).join(":");
          const incomingCustodyIdentity = `${canonicalDepository}:${canonicalDpId}:${canonicalClientId}`;
          if (existingCustodyIdentity && existingCustodyIdentity !== incomingCustodyIdentity) {
            res.status(409).json({
              message: "The selected portfolio belongs to a different custody account",
            });
            return;
          }
          if (
            portfolio.custodySource !== "NSDL_CDSL_CAS"
            || portfolio.custodyEvidenceHash !== custodyEvidenceHash
          ) {
            const markedPortfolio = await storage.updatePortfolio(portfolio.id, {
              custodySource: "NSDL_CDSL_CAS",
              custodyDepository: canonicalDepository,
              custodyDpId: canonicalDpId,
              custodyClientId: canonicalClientId,
              custodyEvidenceHash,
            });
            if (!markedPortfolio) throw new Error("Failed to record custody account identity");
            portfolio = markedPortfolio;
          }
        }

        const { snapshot, createdHoldings } = await withTenantDbContext(userId, tenantId, async (tx) => {
          await acquirePortfolioWriteLock(tx, tenantId, portfolio.id);
          // Carry forward user-entered purchase dates from the previous
          // snapshot so re-imports don't erase them. Tenant-null legacy
          // portfolios never source carry-forward data.
          const prevDateMap = portfolio.tenantId === tenantId
            ? await buildPriorPurchaseDateMap(portfolio.id)
            : emptyPriorCarry();

          const snapshot = await storage.createSnapshot({
            asOfDate: asOfDate || new Date().toISOString().split("T")[0],
            sourceName: `CAS Import - ${dp.dpName}`,
            totalValue: dp.totalValue || dp.holdings.reduce((s: number, h: any) => s + (h.currentValue || 0), 0),
            portfolioId: portfolio.id,
          }, tx);

          const createdHoldings: any[] = [];
          for (const h of dp.holdings) {
            createdHoldings.push(await storage.createHolding({
              snapshotId: snapshot.id,
              entityId: null,
              companyName: h.companyName,
              ticker: h.ticker || null,
              exchange: null,
              market: "India",
              currency: "INR",
              accountId: `${dp.dpId}:${dp.clientId}`,
              quantity: h.quantity,
              lotSize: null,
              avgCost: null,
              allocationPct: null,
              purchaseValue: null,
              marketPrice: h.marketPrice,
              currentValue: h.currentValue,
              gainValue: null,
              gainPct: null,
              needsReview: false,
              rawHoldingText: `ISIN: ${h.isin}`,
              rawRowJson: { isin: h.isin, faceValue: h.faceValue },
              purchaseDate: lookupPriorPurchaseDate(prevDateMap, h.isin, h.companyName),
            }, tx));
          }
          return { snapshot, createdHoldings };
        });

        for (const h of dp.holdings) {
          if (h.ticker && h.companyName) {
            const existing = await storage.searchCompanies(h.companyName);
            const exact = existing.find((c: any) => c.name.toLowerCase() === h.companyName.toLowerCase());
            if (exact && !exact.ticker) {
              await storage.updateCompany(exact.id, { ticker: h.ticker, market: "India", exchange: "NSE" });
            } else if (!exact) {
              await storage.createCompany({ name: h.companyName, ticker: h.ticker, exchange: "NSE", market: "India", currency: "INR" });
            }
          }
        }

        results.push({
          portfolioId: portfolio.id,
          portfolioName: portfolio.name,
          snapshotId: snapshot.id,
          holdingsCount: createdHoldings.length,
          totalValue: dp.totalValue,
        });
      }

      if (hasMfImport) {
        const DEBT_KW = /liquid|ultra short|short duration|low duration|money market|medium duration|medium term|long duration|long term|dynamic bond|corporate bond|corp bond|credit risk|banking.*psu|gilt|floater|overnight|debt|fixed income|income fund|constant maturity|short term|bond fund|sovereign|treasury|arbitrage/i;
        const EQUITY_KW = /equity|mid\s*cap|large\s*cap|small\s*cap|flexi|multi\s*cap|index|nifty|sensex|bluechip|focused|contra|value\s+fund|dividend|growth\s+plan|elss|tax\s+sav/i;

        function isDebtFund(mf: any): boolean {
          if (mf.isDebtFund === true) return true;
          if (mf.isDebtFund === false) return false;
          const name = mf.schemeName || "";
          const matchesDebt = DEBT_KW.test(name);
          const matchesEquity = EQUITY_KW.test(name);
          if (matchesDebt && matchesEquity) return false;
          return matchesDebt;
        }

        const equityMfs = importMutualFunds.filter((mf: any) => !isDebtFund(mf));
        const debtMfs = importMutualFunds.filter((mf: any) => isDebtFund(mf));

        console.log(`[cas-import] MF split: ${equityMfs.length} equity, ${debtMfs.length} debt`);

        if (equityMfs.length > 0) {
          const mfPortfolioName = "CAS Import - Mutual Funds";
          const allPortfolios = await storage.getPortfolios(undefined, tenantId);
          let mfPortfolio = allPortfolios.find(p => p.name === mfPortfolioName && (p.type === "MUTUAL_FUND" || p.type === "EQUITY_MF"));

          if (!mfPortfolio) {
            mfPortfolio = await storage.createPortfolio({
              name: mfPortfolioName,
              type: "MUTUAL_FUND",
              parentId: null,
              manager: null,
              description: "Equity mutual funds imported from CAS statement",
              market: "India",
              currency: "INR",
              entityId: null,
              userId,
              tenantId,
            });
          }

          // Carry forward user-entered purchase dates from the previous snapshot
          // so re-imports don't erase them (match by ISIN, else scheme name).
          const mfPrevDateMap = await buildPriorPurchaseDateMap(mfPortfolio.id);

          const mfSnapshot = await storage.createSnapshot({
            asOfDate: asOfDate || new Date().toISOString().split("T")[0],
            sourceName: "CAS Import - Equity MF",
            totalValue: equityMfs.reduce((s: number, mf: any) => s + (mf.currentValue || 0), 0),
            portfolioId: mfPortfolio.id,
          });

          const mfHoldings = equityMfs.map((mf: any) => ({
            snapshotId: mfSnapshot.id,
            entityId: null,
            companyName: mf.schemeName || mf.companyName,
            ticker: null,
            exchange: null,
            market: "India",
            currency: "INR",
            accountId: mf.folioNo || lookupPriorFolio(mfPrevDateMap, mf.isin, mf.schemeName || mf.companyName) || null,
            quantity: mf.units || 0,
            lotSize: null,
            avgCost: mf.avgCost || null,
            allocationPct: null,
            purchaseValue: mf.totalCost || null,
            marketPrice: mf.currentNav || null,
            currentValue: mf.currentValue || 0,
            gainValue: mf.unrealisedGain || null,
            gainPct: null,
            needsReview: false,
            rawHoldingText: `ISIN: ${mf.isin}${mf.folioNo ? `, Folio: ${mf.folioNo}` : ""}`,
            rawRowJson: { isin: mf.isin, folioNo: mf.folioNo },
            purchaseDate: lookupPriorPurchaseDate(mfPrevDateMap, mf.isin, mf.schemeName || mf.companyName),
          }));

          const created = await storage.createHoldings(mfHoldings);
          results.push({
            portfolioId: mfPortfolio.id,
            portfolioName: mfPortfolio.name,
            snapshotId: mfSnapshot.id,
            holdingsCount: created.length,
            totalValue: equityMfs.reduce((s: number, mf: any) => s + (mf.currentValue || 0), 0),
            isMutualFund: true,
          });
        }

        if (debtMfs.length > 0) {
          let debtCreated = 0;
          const existingDebtFunds = await storage.getDebtFunds(undefined, tenantId);
          for (const mf of debtMfs) {
            try {
              const existingByIsin = existingDebtFunds.find(df => df.schemeCode && mf.isin && df.schemeCode === mf.isin);
              if (existingByIsin) {
                console.log(`[cas-import] Skipping duplicate debt fund: ${mf.schemeName} (${mf.isin})`);
                continue;
              }
              await storage.createDebtFund({
                fundName: mf.schemeName || mf.companyName || "Unknown Fund",
                investedAmount: mf.totalCost || mf.currentValue || 0,
                currentValue: mf.currentValue || 0,
                units: mf.units || null,
                nav: mf.currentNav || null,
                schemeCode: mf.isin || null,
                category: "Debt",
                subCategory: null,
                fundHouse: null,
                fundManager: null,
                benchmark: null,
                purchaseDate: null,
                ytm: null, modifiedDuration: null, averageMaturity: null, macaulayDuration: null,
                aum: null, expenseRatio: null, exitLoad: null, growwRating: null,
                creditQualityAAA: null, creditQualityAA: null, creditQualityA: null,
                creditQualityBBB: null, creditQualityBelowBBB: null, creditQualitySovereign: null, creditQualityCash: null,
                riskLevel: null, notes: `Imported from CAS. Folio: ${mf.folioNo || "N/A"}`,
                return1m: null, return3m: null, return6m: null, return1y: null, return3y: null, return5y: null,
                userId,
                tenantId,
              });
              debtCreated++;
            } catch (e: any) {
              console.error(`[cas-import] Error creating debt fund ${mf.schemeName}:`, e.message);
            }
          }
          results.push({
            portfolioName: "Debt Funds",
            holdingsCount: debtCreated,
            totalValue: debtMfs.reduce((s: number, mf: any) => s + (mf.currentValue || 0), 0),
            isDebtFund: true,
          });
        }
      }

      if (hasFixedIncomeImport) {
        let fiCreated = 0;
        const existingFi = await storage.getFixedIncomeHoldings(undefined, tenantId);
        for (const fi of importFixedIncome) {
          try {
            const existingByIsin = existingFi.find(e => e.isin && fi.isin && e.isin === fi.isin);
            const existingByName = !fi.isin ? existingFi.find(e => !e.isin && e.instrumentName === fi.companyName) : null;
            if (existingByIsin || existingByName) {
              console.log(`[cas-import] Skipping duplicate fixed income: ${fi.companyName} (${fi.isin || 'no-isin'})`);
              continue;
            }
            let fiInstrumentName = fi.companyName || "Unknown Instrument";
            let fiMaturityDate = fi.maturityDate || null;
            let fiFaceValuePerUnit = fi.faceValuePerUnit || null;

            const fiDateMatch = fiInstrumentName.match(/\b(\d{2}[-\/]\w{3,}[-\/]\d{4})\b/);
            if (fiDateMatch) {
              if (!fiMaturityDate) fiMaturityDate = fiDateMatch[1];
              fiInstrumentName = fiInstrumentName.replace(fiDateMatch[0], " ");
            }

            if (!fiFaceValuePerUnit) {
              const fiNums = fiInstrumentName.replace(/Not\s+Available/gi, " ").match(/[\d,]+(?:\.\d+)?/g);
              if (fiNums && fiNums.length >= 2) {
                const parsed = fiNums.map((n: string) => parseFloat(n.replace(/,/g, "")));
                const maxVal = Math.max(...parsed);
                const faceCandidate = parsed.find(n => n > 0 && n !== maxVal && n < maxVal * 0.5 && n >= 10);
                if (faceCandidate) fiFaceValuePerUnit = faceCandidate;
              }
            }

            fiInstrumentName = fiInstrumentName
              .replace(/\bNot\s+Available\b/gi, "")
              .replace(/\b[\d,]+(?:\.\d+)?\b/g, "")
              .replace(/\s{2,}/g, " ")
              .trim() || fi.companyName || "Unknown Instrument";

            await storage.createFixedIncomeHolding({
              instrumentName: fiInstrumentName,
              isin: fi.isin || null,
              instrumentType: fi.instrumentType || "CORPORATE_BOND",
              quantity: fi.quantity || 0,
              faceValuePerUnit: fiFaceValuePerUnit,
              purchasePrice: null,
              currentValue: fi.currentValue || 0,
              couponRate: fi.couponRate || null,
              maturityDate: fiMaturityDate,
              issuer: null,
              creditRating: null,
              interestFrequency: null,
              notes: `Imported from CAS`,
              userId,
              tenantId,
            });
            fiCreated++;
          } catch (e: any) {
            console.error(`[cas-import] Error creating fixed income ${fi.companyName}:`, e.message);
          }
        }
        const fiTotalValue = importFixedIncome.reduce((s: number, fi: any) => s + (fi.currentValue || 0), 0);
        results.push({
          portfolioName: "Fixed Income",
          holdingsCount: fiCreated,
          totalValue: fiTotalValue,
          isFixedIncome: true,
        });
        console.log(`[cas-import] Fixed income: ${fiCreated} holdings, total ₹${fiTotalValue.toLocaleString()}`);
      }

      if (hasInsuranceImport) {
        let insCreated = 0;
        const existingIns = await storage.getInsurancePolicies(undefined, tenantId);
        for (const ins of importInsurance) {
          try {
            const existingByPolicy = existingIns.find(e =>
              (e.policyNumber && ins.policyNumber && e.policyNumber === ins.policyNumber) ||
              (e.policyName && ins.policyName && e.policyName === ins.policyName && e.insurer === ins.insurer)
            );
            if (existingByPolicy) {
              console.log(`[cas-import] Skipping duplicate insurance: ${ins.policyName} (${ins.policyNumber})`);
              continue;
            }
            await storage.createInsurancePolicy({
              policyNumber: ins.policyNumber || "Unknown",
              policyName: ins.policyName || ins.insurer || "Insurance Policy",
              insurer: ins.insurer || null,
              policyType: ins.policyType || "ULIP",
              planName: ins.planName || null,
              premiumAmount: ins.premiumAmount || null,
              sumAssured: ins.sumAssured || null,
              currentValue: ins.currentValue || 0,
              maturityDate: ins.maturityDate || null,
              startDate: null,
              premiumFrequency: null,
              status: "Active",
              nominee: null,
              units: ins.units || null,
              nav: ins.nav || null,
              fundValue: ins.currentValue || null,
              notes: "Imported from CAS statement",
              source: "CAS Import",
              userId,
              tenantId,
            });
            insCreated++;
          } catch (e: any) {
            console.error(`[cas-import] Error creating insurance policy ${ins.policyNumber}:`, e.message);
          }
        }
        results.push({
          portfolioName: "Insurance Policies",
          holdingsCount: insCreated,
          totalValue: importInsurance.reduce((s: number, ins: any) => s + (ins.currentValue || 0), 0),
          isInsurance: true,
        });
      }

      seedCompaniesFromHoldings().catch(() => {});

      // Run garbled-name fix immediately after import so AI features see clean names
      import("./seed-entities").then(m => m.fixGarbledEquityHoldingNames()).catch(() => {});

      console.log(`[cas-import] Success: ${results.length} categories imported`, results.map(r => `${r.portfolioName}: ${r.holdingsCount} holdings`).join(", "));
      res.json({ imported: results, totalAccounts: results.length });
    } catch (err: any) {
      console.error("[cas-import] Error:", err);
      res.status(500).json({ message: err.message || "Failed to import CAS data" });
    }
  });

  // ─── Forecast company search (Screener.in autocomplete) ────────────────────
  app.get("/api/forecast/search", async (req, res) => {
    try {
      const q = (req.query.q as string || "").trim();
      if (!q || q.length < 2) return res.json([]);
      const { searchScreenerAll } = await import("./financial-data");
      // Run Screener (Indian) and Yahoo Finance (all markets) in parallel
      const [screenerResults, yahooResults] = await Promise.allSettled([
        searchScreenerAll(q),
        searchYahooFinance(q),
      ]);
      const indian: any[] = screenerResults.status === 'fulfilled' ? screenerResults.value : [];
      // Exclude Indian tickers from Yahoo results (already covered by Screener)
      const foreign: any[] = yahooResults.status === 'fulfilled'
        ? (yahooResults.value as any[])
            .filter((r: any) => !/\.(NS|BO|NSE|BSE)$/i.test(r.ticker || ''))
            .slice(0, 8)
            .map((r: any) => ({
              slug: r.ticker.toUpperCase(),
              name: r.name,
              exchange: r.market || r.exchange || '',
              currency: r.currency || '',
              market: r.market || '',
              isForeign: true,
            }))
        : [];
      res.json([...indian, ...foreign]);
    } catch (err: any) {
      res.json([]);
    }
  });

  // ─── Stock Forecast ─────────────────────────────────────────────────────────

  // Detect if a ticker uses a known non-Indian exchange suffix
  function isNonIndianExchangeTicker(t: string): boolean {
    return /\.(KS|KQ|HK|SS|SZ|T|AX|L|PA|F|DE|MI|MC|BR|STO|ST|HE|CO|OL|SW|SW|BE|MX|IS|TA|JK|KL|BK|TW|TWO|SA|TO|V|SI|SG|AS|VX|VI|WA|NZ|AT|PR|LS|IL|TLV|BA|CL|SN|LM)$/i.test(t);
  }

  // Select long-run EPS CAGR constant based on the detected market
  function getForecastLongRunCAGR(t: string, currency?: string | null): number {
    if (/\.(KS|KQ|SS|SZ|HK|TW|TWO|JK|KL|BK)$/i.test(t)) return ASIA_LONG_RUN_EPS_CAGR;
    if (isNonIndianExchangeTicker(t)) return US_LONG_RUN_EPS_CAGR;
    if (currency && currency !== 'INR') return US_LONG_RUN_EPS_CAGR;
    return INDIA_LONG_RUN_EPS_CAGR;
  }

  // Get Yahoo peer median PE for a foreign stock (avoids the .NS suffix hack in getYahooPeers)
  async function getYahooPeerMedianPE(ticker: string): Promise<number | null> {
    try {
      const result: any = await yahooFinanceRoutes.recommendationsBySymbol(ticker).catch(() => null);
      const symbols: string[] = (result?.recommendedSymbols || [])
        .filter((r: any) => r.symbol).map((r: any) => r.symbol).slice(0, 8);
      if (!symbols.length) return null;
      const pes: number[] = [];
      await Promise.allSettled(symbols.map(async (sym: string) => {
        try {
          const q: any = await yahooFinanceRoutes.quoteSummary(sym, { modules: ['summaryDetail'] });
          const pe = q?.summaryDetail?.trailingPE;
          if (typeof pe === 'number' && pe > 3 && pe < 200) pes.push(pe);
        } catch {}
      }));
      if (!pes.length) return null;
      const s = pes.sort((a, b) => a - b);
      const m = Math.floor(s.length / 2);
      const median = s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
      console.log(`[forecast] Yahoo peer PEs for ${ticker} (${pes.length}): median=${median.toFixed(1)}`);
      return median;
    } catch {
      return null;
    }
  }

  // Best-effort analyst forecast lookup; tries each candidate Yahoo ticker in order.
  async function fetchAnalystForecastForCandidates(candidates: string[]): Promise<any> {
    try {
      const { getAnalystForecast } = await import("./financial-data");
      for (const c of candidates) {
        if (!c) continue;
        const a = await getAnalystForecast(c);
        if (a && (a.targetMean != null || (a.numberOfAnalysts ?? 0) > 0)) return a;
      }
    } catch (e: any) {
      console.log(`[forecast] Analyst lookup failed: ${e?.message}`);
    }
    return null;
  }

  // ── Advanced forecast response builder ────────────────────────────────────
  // Attaches the multi-method engine (driver model, valuation triangulation,
  // Monte Carlo, quality overlay, backtest) and — for non-financials — replaces
  // the visible projections with the driver-based model. BANK/NBFC keep the
  // legacy projections because the client renders its own sector model for them.
  // Keep in lockstep with client classifyFinancialSector (BANK + NBFC keyword sets) so the
  // server only attaches `advanced` when the client renders the equity (non-financial) UI.
  const FORECAST_FIN_KEYWORDS = [
    "bank", "small finance bank", "banking",
    "finance", "financial services", "nbfc", "housing finance",
    "capital", "credit", "microfinance", "investment and finance",
    "lending", "fincorp", "finserv", "insurance",
  ];
  const marketFromCurrency = (cur?: string | null): Market => {
    const c = (cur || "INR").toUpperCase();
    if (c === "INR") return "IN";
    if (c === "USD") return "US";
    return "ASIA";
  };
  const buildForecastResponse = async (
    forecast: StockForecast,
    historicals: ScreenerHistoricals,
    peerMedianPE: number | null,
    analystForecast: AnalystForecast,
    resolvedTicker: string | null,
  ) => {
    const fallback = { ...forecast, marketCap: historicals.marketCap ?? null, resolvedTicker, analystForecast };
    try {
      if (forecast.status !== "ok") return fallback;
      const market = marketFromCurrency(forecast.currency);
      // Forensic (Beneish/cash-conversion) and shareholding data are Screener-based → India only.
      const [forensic, shareholding] = await Promise.all([
        market === "IN" ? fetchForensicData(historicals.ticker).catch(() => null) : Promise.resolve(null),
        market === "IN" ? getScreenerShareholding(historicals.ticker).catch(() => null) : Promise.resolve(null),
      ]);
      const adv = computeAdvancedForecast(historicals, forecast, {
        peerMedianPE,
        market,
        forensic,
        analystTargetMean: analystForecast?.targetMean ?? null,
      });
      if (!adv) return { ...fallback, shareholding };
      const isFinancial = FORECAST_FIN_KEYWORDS.some(k => (forecast.companyName || "").toLowerCase().includes(k));
      return {
        ...forecast,
        marketCap: historicals.marketCap ?? null,
        projections: isFinancial ? forecast.projections : adv.projections,
        assumptions: isFinancial ? forecast.assumptions : { ...forecast.assumptions, ...adv.assumptionPatch },
        advanced: isFinancial ? undefined : adv.detail,
        shareholding,
        resolvedTicker,
        analystForecast,
      };
    } catch (e: any) {
      console.error(`[forecast] advanced engine failed: ${e?.message}`);
      return fallback;
    }
  };

  // Concall (conference/investor call) routes.
  // NOTE: the specific paths below MUST be registered before "/api/concalls/:ticker",
  // otherwise Express matches e.g. GET /api/concalls/pdf against :ticker (ticker="pdf").

  // Auto summary: fetch Screener.in's own concall summary (behind Screener login).
  // Screener's ready-made summary is the automatic source (Screener already generated
  // it). Returns 422 (with a code) when it's unavailable so the client can offer the
  // upload fallback.
  app.post("/api/concalls/summary", requireAuth, async (req, res) => {
    try {
      const { summaryUrl, company, date } = req.body || {};
      const url = String(summaryUrl || "");
      if (!isScreenerSummaryUrl(url)) return res.status(400).json({ error: "Summary URL not allowed" });
      const result = await fetchScreenerConcallSummary(url);
      return res.json(result);
    } catch (err: any) {
      const code = err?.code;
      const status =
        code === "SCREENER_NO_COOKIE" || code === "SCREENER_GATED" || code === "SCREENER_EMPTY" ? 422 :
        code === "SCREENER_FETCH_FAILED" ? 502 : 500;
      console.error("[concalls] summary error:", err?.message);
      return res.status(status).json({ error: err?.message || "Failed to fetch summary", code });
    }
  });

  // Fallback summary: user uploads the transcript PDF (used when Screener has no
  // ready-made summary) and Claude summarizes the extracted text.
  app.post("/api/concalls/summary/upload", requireAuth, upload.single("file"), async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) return res.status(400).json({ error: "No file uploaded" });
      const { company, date } = req.body || {};
      const result = await summarizeUploadedTranscript(file.buffer, {
        company: company ? String(company) : undefined,
        date: date ? String(date) : undefined,
      });
      return res.json(result);
    } catch (err: any) {
      const code = err?.code;
      const status = code === "NO_TEXT" || code === "NOT_PDF" ? 422 : 502;
      console.error("[concalls] upload summary error:", err?.message);
      return res.status(status).json({ error: err?.message || "Failed to generate summary", code });
    }
  });

  // PDF proxy: BSE serves transcript/PPT PDFs with X-Frame-Options: SAMEORIGIN,
  // so they can't be embedded in an in-app viewer directly. We fetch them
  // server-side (SSRF-safe, host-allowlisted) and stream them back from our own
  // origin so the client can render them in a clean in-app viewer.
  app.get("/api/concalls/pdf", requireAuth, async (req, res) => {
    try {
      const url = typeof req.query.url === "string" ? req.query.url : "";
      if (!url) return res.status(400).json({ error: "Missing url" });
      const buf = await fetchExchangePdf(url);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "inline");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.end(buf);
    } catch (err: any) {
      const code = err?.code;
      const status =
        code === "URL_NOT_ALLOWED" || code === "REDIRECT_NOT_ALLOWED" ? 400 :
        code === "TOO_LARGE" ? 413 : 502;
      console.error("[concalls] pdf proxy error:", code || err?.message);
      return res.status(status).json({ error: err?.message || "Failed to fetch PDF", code });
    }
  });

  // Concall transcripts/presentations list from Screener.in (Indian stocks only).
  // Public/global reference data — readable by all logged-in users.
  app.get("/api/concalls/:ticker", requireAuth, async (req, res) => {
    try {
      const { ticker } = req.params;
      if (!ticker || ticker.length < 1) return res.status(400).json({ error: "Invalid ticker" });

      const upperTicker = ticker.trim().toUpperCase();
      // Concalls only exist for Indian (Screener) companies. Skip known foreign tickers.
      if (isNonIndianExchangeTicker(upperTicker)) return res.json({ concalls: [] });

      const raw = upperTicker.replace(/\.(NS|BO|BSE|NSE)$/i, "").trim();
      const looksLikeName = /\s/.test(raw) || raw.length > 20;

      let screenerTicker = raw;
      if (looksLikeName) {
        const resolved = await searchScreenerSlug(raw).catch(() => null);
        if (resolved) screenerTicker = resolved;
      }

      let concalls = await getScreenerConcalls(screenerTicker);
      // If nothing found and we haven't already resolved a slug, try a name/ticker search.
      if (concalls.length === 0 && !looksLikeName) {
        const resolved = await searchScreenerSlug(raw).catch(() => null);
        if (resolved && resolved !== screenerTicker) {
          screenerTicker = resolved;
          concalls = await getScreenerConcalls(screenerTicker);
        }
      }

      return res.json({ ticker: screenerTicker, concalls });
    } catch (err: any) {
      console.error("[concalls] error:", err?.message);
      return res.status(500).json({ error: "Failed to fetch concalls" });
    }
  });

  // AI Analyst Forecast: combine the user's qualitative research with historic
  // financials via Claude, and persist the analysis per ticker.
  // Accepts JSON (notes + optional exchange-hosted transcript URL) or multipart
  // with a user-uploaded transcript PDF under "transcriptFile" (multer no-ops on
  // non-multipart requests, so the JSON path is unchanged).
  app.post("/api/forecast/:ticker/ai-analysis", requireAuth, upload.single("transcriptFile"), async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const ticker = String(req.params.ticker || "").trim().toUpperCase();
      if (!ticker) return res.status(400).json({ error: "Invalid ticker" });
      const uploadedFile = (req as any).file as Express.Multer.File | undefined;
      const parsed = parseAiAnalysisRequest(req.body, !!uploadedFile);
      if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
      const { notes, transcriptUrl, transcriptDate } = parsed;
      const companyName = typeof req.body?.companyName === "string" ? req.body.companyName : null;
      // In multipart requests, context arrives as a JSON string.
      let context: AiForecastContext = {};
      if (req.body?.context && typeof req.body.context === "object") context = req.body.context;
      else if (typeof req.body?.context === "string") {
        try { context = JSON.parse(req.body.context); } catch { /* ignore malformed */ }
      }

      // Optional transcript: either an uploaded PDF or an exchange-hosted PDF
      // (URL is allowlist-validated). Uploaded file wins if both are present.
      let transcript: { date?: string | null; text: string } | null = null;
      if (uploadedFile) {
        if (!uploadedFile.buffer?.subarray(0, 5).toString("latin1").startsWith("%PDF")) {
          return res.status(422).json({ error: "That file isn't a PDF. Please upload the transcript PDF." });
        }
        const text = (await extractPdfText(uploadedFile.buffer).catch(() => "")).trim();
        if (!text) {
          return res.status(422).json({ error: "Transcript PDF contains no extractable text (likely a scanned document). Paste the key takeaways into the notes instead." });
        }
        transcript = { date: transcriptDate, text };
      } else if (transcriptUrl) {
        const loaded = await loadTranscript(transcriptUrl, transcriptDate);
        if (!loaded.ok) return res.status(loaded.status).json({ error: loaded.error });
        transcript = loaded.transcript;
      }

      // Server-side forensic (Beneish M-Score, cash conversion, red flags) for
      // Indian tickers so the AI can reality-check reported numbers. Best-effort.
      let forensic: ForensicSummary | null = null;
      let forensicSnapshot: any = null;
      if (!isNonIndianExchangeTicker(ticker)) {
        const rep = await fetchForensicData(ticker.replace(/\.(NS|BO|BSE|NSE)$/i, "")).catch(() => null);
        if (rep && rep.status === "ok") {
          const last = <T,>(a: (T | null)[] | undefined): T | null => (a && a.length ? a[a.length - 1] : null);
          forensic = {
            beneishScore: rep.beneish.score,
            beneishVerdict: rep.beneish.verdict,
            cfoToPatLatest: last(rep.metrics.cashConversionRatio),
            accrualRatioLatest: last(rep.metrics.accrualRatio),
            debtorDays: (rep.metrics.receivablesDays ?? []).slice(-5),
            debtToEquityLatest: last(rep.metrics.debtToEquity),
            fcfYield: rep.metrics.fcfYield,
            redFlags: rep.redFlags.map((r) => ({ flag: r.flag, severity: r.severity, detail: r.detail })),
          };
          // Inject real balance-sheet history (cash, investments, borrowings)
          // so the AI can verify claims like "huge cash reserves" with figures.
          // Forensic years include a trailing TTM column with null BS values — drop it.
          const bsYearsAll = rep.years ?? [];
          const annualIdx = bsYearsAll
            .map((y, i) => ({ y, i }))
            .filter(({ y }) => !String(y).toLowerCase().includes("ttm"))
            .map(({ i }) => i)
            .slice(-6); // last 6 annual years
          const pick = (arr: (number | null)[] | undefined) => annualIdx.map((i) => arr?.[i] ?? null);
          const bsCash = pick(rep.balanceSheet.cash);
          const bsInv = pick(rep.balanceSheet.investments);
          const bsBorr = pick(rep.balanceSheet.borrowings);
          if (bsCash.some((v) => v != null) || bsBorr.some((v) => v != null)) {
            context.balanceSheet = {
              years: annualIdx.map((i) => bsYearsAll[i]),
              cash: bsCash,
              investments: bsInv,
              borrowings: bsBorr,
              netCash: annualIdx.map((_, j) =>
                bsCash[j] == null && bsInv[j] == null && bsBorr[j] == null
                  ? null
                  : (bsCash[j] ?? 0) + (bsInv[j] ?? 0) - (bsBorr[j] ?? 0),
              ),
              unit: "₹ Cr",
            };
          }
          forensicSnapshot = {
            beneishScore: rep.beneish.score,
            beneishVerdict: rep.beneish.verdict,
            cfoToPat: forensic.cfoToPatLatest,
            accrualRatio: forensic.accrualRatioLatest,
            debtToEquity: forensic.debtToEquityLatest,
            fcfYield: rep.metrics.fcfYield,
            redFlags: forensic.redFlags,
          };
        }
      }

      const aiResult = await generateAiForecast({ ticker, companyName, userNotes: notes || "(none — transcript only)", context, forensic, transcript });
      const result = { ...aiResult, forensicSnapshot, transcriptDate: transcript ? (transcriptDate ?? "attached") : null };
      const saved = await storage.createAiForecast({
        userId: getUserId(req), tenantId, ticker, companyName,
        userInput: notes || `[Concall transcript${transcriptDate ? ` ${transcriptDate}` : ""} attached]`, resultJson: result as any,
      });
      return res.json({ id: saved.id, createdAt: saved.createdAt, result });
    } catch (err: any) {
      const status = err?.code === "AI_BAD_JSON" ? 502 : 500;
      console.error("[ai-forecast] error:", err?.message);
      return res.status(status).json({ error: err?.message || "Failed to generate AI forecast" });
    }
  });

  app.get("/api/forecast/:ticker/ai-analysis", requireAuth, async (req: Request, res: Response) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const ticker = String(req.params.ticker || "").trim().toUpperCase();
      if (!ticker) return res.status(400).json({ error: "Invalid ticker" });
      const rows = await storage.getAiForecastsByTicker(tenantId, ticker, 10);
      return res.json(rows.map((r) => ({ id: r.id, createdAt: r.createdAt, userInput: r.userInput, result: r.resultJson, companyName: r.companyName })));
    } catch (err: any) {
      console.error("[ai-forecast] list error:", err?.message);
      return res.status(500).json({ error: "Failed to load AI forecasts" });
    }
  });

  app.get("/api/forecast/:ticker", async (req, res) => {
    try {
      const { ticker } = req.params;
      if (!ticker || ticker.length < 1) return res.status(400).json({ error: "Invalid ticker" });

      const upperTicker = ticker.trim().toUpperCase();
      const isIndian = /\.(NS|BO|NSE|BSE)$/i.test(upperTicker);
      const isDefinitelyForeign = isNonIndianExchangeTicker(upperTicker);
      // Strip only Indian suffixes; preserve foreign exchange suffixes
      const raw = upperTicker.replace(/\.(NS|BO|BSE|NSE)$/i, "").trim();
      const looksLikeName = /\s/.test(raw) || raw.length > 20;

      // ── Path A: Known non-Indian exchange suffix (e.g. AAPL, 005930.KS, 0700.HK) ──
      if (isDefinitelyForeign) {
        console.log(`[forecast] Foreign ticker detected: ${upperTicker} — using Yahoo Finance data`);
        const [historicals, peerMedianPE] = await Promise.all([
          getYahooHistoricals(upperTicker),
          getYahooPeerMedianPE(upperTicker),
        ]);
        const longRun = getForecastLongRunCAGR(upperTicker, historicals.currency);
        const forecast = computeStockForecast(historicals, peerMedianPE, longRun);
        console.log(`[forecast] Yahoo result for ${upperTicker}: status=${forecast.status}, company=${forecast.companyName}, currency=${forecast.currency}`);
        const analystForecast = await fetchAnalystForecastForCandidates([upperTicker, historicals.ticker]);
        return res.json(await buildForecastResponse(forecast, historicals, peerMedianPE ?? null, analystForecast, historicals.ticker));
      }

      // ── Path B: US bare ticker (no suffix, looks like US stock: all alpha, ≤5 chars) ──
      // For these, try Yahoo Finance FIRST — Screener may have a random Indian company with the same slug
      const looksLikeUSTicker = !looksLikeName && /^[A-Z]{1,5}$/.test(raw) && !isIndian;

      // ── Path B.5: Looks like a foreign COMPANY NAME (alpha-only, >5 chars, no Indian suffix) ──
      // E.g. "PALANTIR", "TESLA", "NVIDIA". Search Yahoo Finance, prefer a non-Indian equity match,
      // then route to the Yahoo foreign path. Indian-listed matches fall through to Screener resolution.
      if (!isIndian && !looksLikeName && /^[A-Z]+$/.test(raw) && raw.length > 5) {
        console.log(`[forecast] Bare alpha name "${raw}" (>5 chars) — checking Screener (India) + Yahoo (foreign) in parallel`);
        try {
          const [yahooSettled, screenerSettled] = await Promise.allSettled([
            searchYahooFinance(raw),
            searchScreenerSlug(raw),
          ]);
          const results = yahooSettled.status === 'fulfilled' ? (yahooSettled.value as any[]) : [];
          const screenerHit = screenerSettled.status === 'fulfilled' ? screenerSettled.value : null;
          // If ANY result is an Indian listing, the user almost certainly means the Indian stock
          // (e.g. HDFCBANK → HDFCBANK.NS, not HDB ADR). Fall through to Screener resolution.
          // ALSO defer to Screener whenever Screener itself returns an Indian match — Yahoo's
          // short-query search misses many Indian listings (e.g. "AETHER" → AETHERIND.NS), and
          // we must not lock onto a foreign micro-cap with a similar name (2QZ.F).
          const hasIndianMatch = !!screenerHit || results.some((r: any) =>
            r.ticker && /\.(NS|BO|BSE|NSE)$/i.test(r.ticker)
          );
          const foreignMatch = hasIndianMatch ? null : results.find((r: any) =>
            r.ticker && !/\.(NS|BO|BSE|NSE)$/i.test(r.ticker) && (r.quoteType === 'EQUITY' || !r.quoteType)
          );
          if (hasIndianMatch) {
            console.log(`[forecast] "${raw}" matched Indian listing (screener=${screenerHit || 'no'}) — using Screener path`);
          }
          if (foreignMatch) {
            const yTicker = String(foreignMatch.ticker).toUpperCase();
            console.log(`[forecast] Yahoo name match: "${raw}" → ${yTicker}`);
            const [historicals, peerMedianPE] = await Promise.all([
              getYahooHistoricals(yTicker),
              getYahooPeerMedianPE(yTicker),
            ]);
            if (historicals.companyName) {
              const longRun = getForecastLongRunCAGR(yTicker, historicals.currency);
              const forecast = computeStockForecast(historicals, peerMedianPE, longRun);
              console.log(`[forecast] Yahoo name-resolved result for ${yTicker}: status=${forecast.status}, company=${forecast.companyName}`);
              const analystForecast = await fetchAnalystForecastForCandidates([yTicker, historicals.ticker]);
              return res.json(await buildForecastResponse(forecast, historicals, peerMedianPE ?? null, analystForecast, historicals.ticker));
            }
            console.log(`[forecast] Yahoo name match ${yTicker} returned no historicals — falling through`);
          } else {
            console.log(`[forecast] No foreign Yahoo match for "${raw}" — falling through to Screener`);
          }
        } catch (e: any) {
          console.log(`[forecast] Yahoo name search failed for "${raw}": ${e?.message}`);
        }
      }

      if (looksLikeUSTicker) {
        console.log(`[forecast] Bare US-style ticker "${upperTicker}" — checking Screener (India) + Yahoo (foreign) in parallel`);
        // Slug collisions exist: e.g. "ARIS" is the Screener slug for Arisinfra Solutions (India)
        // AND the bare Yahoo ticker for Aris Mining (US). For an India-first desk, defer to a
        // genuine Indian company whenever Screener has real data for the exact slug.
        const [yahooHist, yahooPeerPE, screenerCheck] = await Promise.all([
          getYahooHistoricals(upperTicker),
          getYahooPeerMedianPE(upperTicker),
          getScreenerHistoricals(raw).catch(() => null),
        ]);
        const hasIndianMatch = !!(screenerCheck && screenerCheck.companyName &&
          (screenerCheck.eps?.length || screenerCheck.netProfit?.length));
        if (hasIndianMatch) {
          console.log(`[forecast] "${raw}" has a genuine Indian Screener company (${screenerCheck!.companyName}) — using Screener path`);
        } else if (yahooHist.companyName && yahooHist.currency && yahooHist.currency !== 'INR') {
          const longRun = getForecastLongRunCAGR(upperTicker, yahooHist.currency);
          const forecast = computeStockForecast(yahooHist, yahooPeerPE, longRun);
          console.log(`[forecast] Yahoo first result for ${upperTicker}: status=${forecast.status}, company=${forecast.companyName}, currency=${forecast.currency}`);
          const analystForecast = await fetchAnalystForecastForCandidates([upperTicker, yahooHist.ticker]);
          return res.json(await buildForecastResponse(forecast, yahooHist, yahooPeerPE ?? null, analystForecast, yahooHist.ticker));
        } else {
          console.log(`[forecast] Yahoo first miss for "${upperTicker}" (no company or INR currency) — falling back to Screener`);
        }
      }

      // Resolve ticker: Screener search → Yahoo Finance fallback (Indian)
      const resolveSlug = async (query: string): Promise<string | null> => {
        const screenerSlug = await searchScreenerSlug(query);
        if (screenerSlug) {
          console.log(`[forecast] Screener search: "${query}" → ${screenerSlug}`);
          return screenerSlug;
        }
        try {
          const results = await searchYahooFinance(query);
          const indian = (results as any[]).find((r: any) => /\.(NS|BO)$/i.test(r.ticker));
          if (indian) {
            const slug = indian.ticker.replace(/\.(NS|BO|BSE|NSE)$/i, "").toUpperCase();
            console.log(`[forecast] Yahoo Finance Indian fallback: "${query}" → ${slug}`);
            return slug;
          }
        } catch {}
        return null;
      };

      let screenerTicker = raw.toUpperCase();

      if (looksLikeName) {
        const resolved = await resolveSlug(raw);
        if (resolved) screenerTicker = resolved;
        else console.log(`[forecast] Could not resolve name "${raw}" — trying as-is`);
      }

      console.log(`[forecast] Fetching Screener data for: ${screenerTicker}`);
      let [historicals, peers] = await Promise.all([
        getScreenerHistoricals(screenerTicker),
        getScreenerPeers(screenerTicker).catch(() => []),
      ]);

      const computePeerMedian = (peerList: any[]): number | null => {
        const pes = (peerList as any[]).map((p: any) => p.pe).filter((pe: any) => typeof pe === 'number' && pe > 3 && pe < 200);
        if (!pes.length) return null;
        const s = [...pes].sort((a, b) => a - b);
        const m = Math.floor(s.length / 2);
        return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
      };

      let peerMedianPE = computePeerMedian(peers);
      if (peerMedianPE != null) console.log(`[forecast] Peer median PE=${peerMedianPE.toFixed(1)}`);

      let forecast = computeStockForecast(historicals, peerMedianPE, INDIA_LONG_RUN_EPS_CAGR);
      console.log(`[forecast] Result for ${screenerTicker}: status=${forecast.status}, company=${forecast.companyName}, years=${historicals.years.length}`);

      // Stale data fallback: if Screener data ends >2 years ago, try Yahoo Finance .NS
      const screenerLastFYNum = historicals.years.length > 0
        ? (parseInt(historicals.years[historicals.years.length - 1].replace(/[^0-9]/g, '').slice(-4)) || 0)
        : 0;
      const nowYear = new Date().getFullYear();
      if (screenerLastFYNum > 0 && screenerLastFYNum < nowYear - 2) {
        console.log(`[forecast] Screener data stale (last FY: ${screenerLastFYNum}) for ${screenerTicker} — trying Yahoo Finance .NS fallback`);
        try {
          const yahooTicker = `${screenerTicker}.NS`;
          const [yahooHist, yahooPeerPE] = await Promise.all([
            getYahooHistoricals(yahooTicker),
            getYahooPeerMedianPE(yahooTicker),
          ]);
          const yahooLastFYNum = yahooHist.years.length > 0
            ? (parseInt(yahooHist.years[yahooHist.years.length - 1].replace(/[^0-9]/g, '').slice(-4)) || 0)
            : 0;
          if (yahooLastFYNum > screenerLastFYNum) {
            console.log(`[forecast] Yahoo Finance has fresher data (last FY: ${yahooLastFYNum}) — upgrading to Yahoo data`);
            historicals = {
              ...yahooHist,
              currentPrice: historicals.currentPrice ?? yahooHist.currentPrice,
              currentPE: historicals.currentPE ?? yahooHist.currentPE,
              ticker: historicals.ticker,
              companyName: historicals.companyName ?? yahooHist.companyName,
            };
            peerMedianPE = yahooPeerPE ?? peerMedianPE;
            forecast = computeStockForecast(historicals, peerMedianPE, INDIA_LONG_RUN_EPS_CAGR);
            console.log(`[forecast] Yahoo fallback result: status=${forecast.status}, years=${historicals.years.length}, lastFY=${yahooLastFYNum}`);
          }
        } catch (yahooFallbackErr: any) {
          console.log(`[forecast] Yahoo Finance .NS fallback failed: ${yahooFallbackErr.message}`);
        }
      }

      // If no company found, try resolution fallbacks
      if (!historicals.companyName) {
        console.log(`[forecast] Company not found for "${screenerTicker}", escalating resolution…`);
        let resolved: string | null = null;

        if (looksLikeName) {
          try {
            const results = await searchYahooFinance(raw);
            const indian = (results as any[]).find((r: any) => /\.(NS|BO)$/i.test(r.ticker));
            if (indian) {
              resolved = indian.ticker.replace(/\.(NS|BO|BSE|NSE)$/i, "").toUpperCase();
              console.log(`[forecast] Yahoo Finance Indian fallback for name: "${raw}" → ${resolved}`);
            }
          } catch {}
        } else {
          resolved = await resolveSlug(screenerTicker);
        }

        if (resolved && resolved !== screenerTicker) {
          const [retryHist, retryPeers] = await Promise.all([
            getScreenerHistoricals(resolved),
            getScreenerPeers(resolved).catch(() => []),
          ]);
          const retryPeerMedianPE = computePeerMedian(retryPeers);
          historicals = retryHist;
          forecast = computeStockForecast(historicals, retryPeerMedianPE, INDIA_LONG_RUN_EPS_CAGR);
          console.log(`[forecast] Screener retry for ${resolved}: status=${forecast.status}, company=${forecast.companyName}`);
        }
      }

      // ── Analyst consensus (best-effort) — Indian Screener path: try `.NS` then `.BO` ──
      const slug = (historicals.ticker || screenerTicker).replace(/\.(NS|BO|BSE|NSE)$/i, "");
      const analystForecast = await fetchAnalystForecastForCandidates([`${slug}.NS`, `${slug}.BO`]);

      res.json(await buildForecastResponse(forecast, historicals, peerMedianPE ?? null, analystForecast, historicals.ticker));
    } catch (err: any) {
      console.error(`[forecast] Error:`, err);
      res.status(500).json({ error: err.message || "Forecast failed" });
    }
  });

  // ── Forensic Accounting ─────────────────────────────────────────────────
  app.get("/api/forensic/:ticker", async (req, res) => {
    try {
      const { ticker } = req.params;
      if (!ticker || ticker.length < 1) return res.status(400).json({ error: "Invalid ticker" });
      console.log(`[forensic] Request for: ${ticker}`);
      const report = await fetchForensicData(ticker);
      if (report.status === 'error') return res.status(404).json(report);
      res.json(report);
    } catch (err: any) {
      console.error(`[forensic] Error:`, err);
      res.status(500).json({ error: err.message || "Forensic analysis failed" });
    }
  });

  // ─── Portfolio Bridge — in-memory compare from two holdings arrays ───────
  app.post("/api/bridge/compare", async (req: Request, res: Response) => {
    try {
      const { holdingsA, holdingsB, dateA, dateB, labelA, labelB } = req.body;
      if (!Array.isArray(holdingsA) || !Array.isArray(holdingsB)) {
        return res.status(400).json({ message: "holdingsA and holdingsB must be arrays" });
      }

      const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim();
      const mapA = new Map<string, any>();
      for (const h of holdingsA) mapA.set(normalize(h.companyName || h.name || ""), h);
      const mapB = new Map<string, any>();
      for (const h of holdingsB) mapB.set(normalize(h.companyName || h.name || ""), h);

      const items: any[] = [];
      let totalPurchases = 0, totalExits = 0, totalValuationChanges = 0;
      const openingValue = holdingsA.reduce((s: number, h: any) => s + (h.currentValue ?? 0), 0);
      const closingValue = holdingsB.reduce((s: number, h: any) => s + (h.currentValue ?? 0), 0);

      const allKeys = new Set([...mapA.keys(), ...mapB.keys()]);
      for (const key of allKeys) {
        if (!key) continue;
        const hA = mapA.get(key);
        const hB = mapB.get(key);
        const valA = hA?.currentValue ?? 0;
        const valB = hB?.currentValue ?? 0;
        const qtyA = hA?.quantity ?? 0;
        const qtyB = hB?.quantity ?? 0;
        const delta = valB - valA;

        let type: string;
        if (!hA) { type = "new_purchase"; totalPurchases += valB; }
        else if (!hB) { type = "exit"; totalExits += valA; }
        else if (qtyB > qtyA * 1.01) { type = "added"; totalValuationChanges += delta; }
        else if (qtyB < qtyA * 0.99) { type = "reduced"; totalValuationChanges += delta; }
        else { type = delta >= 0 ? "valuation_up" : "valuation_down"; totalValuationChanges += delta; }

        items.push({
          name: hB?.companyName ?? hA?.companyName ?? key,
          ticker: hB?.ticker ?? hA?.ticker,
          type, valueA: valA, valueB: valB, delta, qtyA, qtyB,
          gainPct: hB?.gainPct,
        });
      }
      items.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

      res.json({
        snapshotA: { asOfDate: dateA || "Date A", portfolioName: labelA || "Snapshot A", totalValue: openingValue },
        snapshotB: { asOfDate: dateB || "Date B", portfolioName: labelB || "Snapshot B", totalValue: closingValue },
        openingValue, closingValue, netChange: closingValue - openingValue,
        summary: { newPurchases: totalPurchases, exits: totalExits, valuationChanges: totalValuationChanges },
        items,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Compare failed" });
    }
  });

  // ─── Portfolio Bridge Analysis ───────────────────────────────────────────
  app.get("/api/bridge", async (req: Request, res: Response) => {
    const { snapshotA, snapshotB } = req.query as { snapshotA?: string; snapshotB?: string };
    if (!snapshotA || !snapshotB) return res.status(400).json({ message: "snapshotA and snapshotB are required" });

    const [snapA, snapB] = await Promise.all([
      storage.getSnapshot(snapshotA),
      storage.getSnapshot(snapshotB),
    ]);
    if (!snapA) return res.status(404).json({ message: "Snapshot A not found" });
    if (!snapB) return res.status(404).json({ message: "Snapshot B not found" });

    const [holdingsA, holdingsB, portA, portB] = await Promise.all([
      storage.getHoldingsBySnapshot(snapshotA),
      storage.getHoldingsBySnapshot(snapshotB),
      snapA.portfolioId ? storage.getPortfolio(snapA.portfolioId) : Promise.resolve(undefined),
      snapB.portfolioId ? storage.getPortfolio(snapB.portfolioId) : Promise.resolve(undefined),
    ]);

    const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, " ").replace(/\s+/g, " ").trim();

    const mapA = new Map<string, typeof holdingsA[0]>();
    for (const h of holdingsA) mapA.set(normalize(h.companyName), h);
    const mapB = new Map<string, typeof holdingsB[0]>();
    for (const h of holdingsB) mapB.set(normalize(h.companyName), h);

    const items: any[] = [];
    let totalPurchases = 0, totalExits = 0, totalValuationChanges = 0;

    const openingValue = holdingsA.reduce((s, h) => s + (h.currentValue ?? 0), 0);
    const closingValue = holdingsB.reduce((s, h) => s + (h.currentValue ?? 0), 0);

    const allKeys = new Set([...mapA.keys(), ...mapB.keys()]);
    for (const key of allKeys) {
      const hA = mapA.get(key);
      const hB = mapB.get(key);
      const valA = hA?.currentValue ?? 0;
      const valB = hB?.currentValue ?? 0;
      const qtyA = hA?.quantity ?? 0;
      const qtyB = hB?.quantity ?? 0;
      const delta = valB - valA;

      let type: string;
      if (!hA) {
        type = "new_purchase";
        totalPurchases += valB;
      } else if (!hB) {
        type = "exit";
        totalExits += valA;
      } else if (qtyB > qtyA * 1.01) {
        type = "added";
        totalValuationChanges += delta;
      } else if (qtyB < qtyA * 0.99) {
        type = "reduced";
        totalValuationChanges += delta;
      } else {
        type = delta >= 0 ? "valuation_up" : "valuation_down";
        totalValuationChanges += delta;
      }

      items.push({
        name: hB?.companyName ?? hA?.companyName,
        ticker: hB?.ticker ?? hA?.ticker,
        type,
        valueA: valA,
        valueB: valB,
        delta,
        qtyA,
        qtyB,
        purchaseValue: hB?.purchaseValue ?? hA?.purchaseValue,
        gainPct: hB?.gainPct,
      });
    }

    items.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    res.json({
      snapshotA: { id: snapA.id, asOfDate: snapA.asOfDate, totalValue: openingValue, portfolioName: portA?.name ?? "Portfolio A" },
      snapshotB: { id: snapB.id, asOfDate: snapB.asOfDate, totalValue: closingValue, portfolioName: portB?.name ?? "Portfolio B" },
      openingValue,
      closingValue,
      netChange: closingValue - openingValue,
      summary: { newPurchases: totalPurchases, exits: totalExits, valuationChanges: totalValuationChanges },
      items,
    });
  });

  // ─── Stock search for manual portfolio ────────────────────────────────
  app.get("/api/stock-search", async (req: Request, res: Response) => {
    const q = (req.query.q as string || "").trim();
    if (!q) { res.json([]); return; }
    try {
      const { searchScreenerAll } = await import("./financial-data");
      const [screenerRaw, yahooResults] = await Promise.allSettled([
        searchScreenerAll(q),
        searchYahooFinance(q),
      ]);

      const combined: Array<{ name: string; ticker: string; exchange: string; market: string; currency: string }> = [];
      const seen = new Set<string>();

      // Screener.in results — Indian stocks by name (slug becomes NSE ticker)
      if (screenerRaw.status === "fulfilled") {
        for (const s of screenerRaw.value) {
          const ticker = `${s.slug}.NS`;
          if (!seen.has(ticker)) {
            seen.add(ticker);
            combined.push({ name: s.name, ticker, exchange: "NSE", market: "NSE", currency: "INR" });
          }
        }
      }

      // Yahoo Finance results — international + any Indian not already in list
      if (yahooResults.status === "fulfilled") {
        for (const y of yahooResults.value) {
          if (!seen.has(y.ticker)) {
            seen.add(y.ticker);
            combined.push(y);
          }
        }
      }

      res.json(combined.slice(0, 15));
    } catch (err: any) {
      console.error("[stock-search]", err.message);
      res.json([]);
    }
  });

  // ─── Manual Portfolios ─────────────────────────────────────────────────
  const getAuthorizedManualPortfolio = async (req: Request, res: Response, write = false) => {
    const tenantId = await resolveActiveTenantId(req, res);
    if (!tenantId) return null;
    if (write && !await checkTenantRole(req, res, tenantId, "analyst")) return null;
    const portfolio = await storage.getManualPortfolio(param(req, "id"));
    if (!portfolio) { res.status(404).json({ message: "Portfolio not found" }); return null; }
    if (!portfolio.tenantId || portfolio.tenantId !== tenantId) {
      res.status(404).json({ message: "Portfolio not found" });
      return null;
    }
    return { tenantId, portfolio };
  };
  app.get("/api/manual-portfolios", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const data = await storage.getManualPortfolios(undefined, tenantId);
    res.json(data);
  });

  app.post("/api/manual-portfolios", async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const { name, description, currency } = req.body;
    if (!name) { res.status(400).json({ message: "Name is required" }); return; }
    const portfolio = await storage.createManualPortfolio({ userId, name, description, currency: currency || "INR", tenantId });
    res.json(portfolio);
  });

  app.delete("/api/manual-portfolios/:id", async (req: Request, res: Response) => {
    const authorized = await getAuthorizedManualPortfolio(req, res, true);
    if (!authorized) return;
    await storage.deleteManualPortfolio(authorized.portfolio.id);
    res.json({ message: "Deleted" });
  });

  // ─── Manual Transactions ───────────────────────────────────────────────
  app.get("/api/manual-portfolios/:id/transactions", async (req: Request, res: Response) => {
    const authorized = await getAuthorizedManualPortfolio(req, res);
    if (!authorized) return;
    const txs = await storage.getManualTransactions(authorized.portfolio.id);
    res.json(txs);
  });

  app.post("/api/manual-portfolios/:id/transactions", async (req: Request, res: Response) => {
    const portfolioId = param(req, "id");
    const authorized = await getAuthorizedManualPortfolio(req, res, true);
    if (!authorized) return;
    const { portfolio } = authorized;
    const isBatch = Array.isArray(req.body?.transactions);
    const rows: any[] = isBatch ? req.body.transactions : [req.body || {}];
    const rowError = (index: number, message: string) =>
      res.status(400).json({ message: `transactions[${index}]: ${message}`, row: index });
    if (isBatch && rows.length === 0) { rowError(0, "at least one transaction is required"); return; }

    const normalized: Array<any> = [];
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        rowError(index, "transaction must be an object"); return;
      }
      const { assetType, transactionType, date, ticker, name, quantity, pricePerUnit, brokerage,
        currency, notes, exchange, schemeCode } = row;
      if (!transactionType || !date || !name || quantity == null || pricePerUnit == null) {
        rowError(index, "transactionType, date, name, quantity, pricePerUnit are required"); return;
      }
      const assetTypeCurrent = assetType || "equity";
      const validTypes = assetTypeCurrent === "equity"
        ? ["buy", "sell"]
        : assetTypeCurrent === "mutual_fund"
          ? ["buy", "sell", "redeem", "switch_in", "switch_out"]
          : [];
      if (!validTypes.includes(transactionType)) {
        rowError(index, `Invalid transaction type '${transactionType}' for ${assetTypeCurrent}. Allowed: ${validTypes.join(", ") || "none"}`);
        return;
      }
      const qty = Number(quantity);
      const price = Number(pricePerUnit);
      const brok = brokerage == null || brokerage === "" ? 0 : Number(brokerage);
      if (!Number.isFinite(qty) || qty <= 0) { rowError(index, "quantity must be a positive number"); return; }
      if (!Number.isFinite(price) || price < 0) { rowError(index, "pricePerUnit must be a non-negative number"); return; }
      if (!Number.isFinite(brok) || brok < 0) { rowError(index, "brokerage must be a non-negative number"); return; }
      const pairId = row.switchPairId ?? row.pairId ?? row.pairedTransactionId;
      const pairNote = pairId == null || pairId === "" ? "" : `Switch pair: ${String(pairId)}`;
      const combinedNotes = [typeof notes === "string" ? notes.trim() : "", pairNote].filter(Boolean).join("\n") || null;
      normalized.push({
        index, assetTypeCurrent, transactionType, date, ticker, name: String(name).trim(),
        qty, price, brok, currency, notes: combinedNotes, exchange, schemeCode,
        pairId: pairId == null || pairId === "" ? null : String(pairId),
      });
    }

    class RowValidationError extends Error {
      constructor(readonly row: number, message: string) { super(message); }
    }
    const switchPairs = new Map<string, typeof normalized>();
    for (const row of normalized) {
      if (row.transactionType !== "switch_in" && row.transactionType !== "switch_out") continue;
      if (!row.pairId) { rowError(row.index, "switch_in and switch_out require switchPairId"); return; }
      const pair = switchPairs.get(row.pairId) || [];
      pair.push(row);
      switchPairs.set(row.pairId, pair);
    }
    for (const [pairId, pair] of Array.from(switchPairs.entries())) {
      const outgoing = pair.filter(row => row.transactionType === "switch_out");
      const incoming = pair.filter(row => row.transactionType === "switch_in");
      if (pair.length !== 2 || outgoing.length !== 1 || incoming.length !== 1) {
        rowError(pair[0].index, `switch pair '${pairId}' must contain exactly one switch_out and one switch_in`); return;
      }
      const [out, incomingRow] = [outgoing[0], incoming[0]];
      if (out.assetTypeCurrent !== "mutual_fund" || incomingRow.assetTypeCurrent !== "mutual_fund" || out.date !== incomingRow.date) {
        rowError(incomingRow.index, `switch pair '${pairId}' must be mutual funds with the same date`); return;
      }
      if (incomingRow.price <= 0) {
        rowError(incomingRow.index, `switch pair '${pairId}' requires a positive destination NAV`); return;
      }
      const sourceAmount = out.qty * out.price - out.brok;
      const destinationAmount = sourceAmount - incomingRow.brok;
      if (destinationAmount <= 0) { rowError(incomingRow.index, `switch pair '${pairId}' has no value available for the destination`); return; }
      incomingRow.qty = destinationAmount / incomingRow.price;
      if (!Number.isFinite(incomingRow.qty) || incomingRow.qty <= 0) {
        rowError(incomingRow.index, `switch pair '${pairId}' requires a positive destination NAV`); return;
      }
    }
    try {
      const created = await db.transaction(async (dbTx) => {
        await dbTx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"manual-portfolio:" + portfolioId}))`);
        const existingTxs = await storage.getManualTransactions(portfolioId, dbTx);
        const running = [...existingTxs];
        const results = [];
        for (const row of normalized) {
          const key = row.assetTypeCurrent === "mutual_fund"
            ? (row.schemeCode || row.name)
            : (row.ticker || row.name);
          const matching = running.filter(t =>
            t.assetType === row.assetTypeCurrent &&
            (row.assetTypeCurrent === "mutual_fund" ? (t.schemeCode || t.name) : (t.ticker || t.name)) === key);
          let held = 0;
          for (const t of matching) {
            if (t.transactionType === "buy" || t.transactionType === "switch_in") held += t.quantity;
            if (t.transactionType === "sell" || t.transactionType === "redeem" || t.transactionType === "switch_out") held -= t.quantity;
          }
          const isDisposal = row.transactionType === "sell" || row.transactionType === "redeem" || row.transactionType === "switch_out";
          if (isDisposal && row.qty > held + 1e-6) {
            const verb = row.transactionType === "sell" ? "sell" : row.transactionType === "redeem" ? "redeem" : "switch out";
            throw new RowValidationError(row.index, `Cannot ${verb} ${row.qty} ${row.assetTypeCurrent === "equity" ? "shares" : "units"} — only ${held.toFixed(4)} held`);
          }
          const isInflow = row.transactionType === "buy" || row.transactionType === "switch_in";
          const inserted = await storage.createManualTransaction({
            portfolioId,
            assetType: row.assetTypeCurrent,
            transactionType: row.transactionType,
            date: row.date,
            ticker: row.ticker || null,
            name: row.name,
            quantity: row.qty,
            pricePerUnit: row.price,
            amount: isInflow ? row.qty * row.price + row.brok : row.qty * row.price - row.brok,
            brokerage: row.brok,
            currency: row.currency || portfolio.currency || "INR",
            notes: row.notes,
            exchange: row.exchange || null,
            schemeCode: row.schemeCode || null,
          }, dbTx);
          running.push(inserted);
          results.push(inserted);
        }
        return results;
      });
      res.json(isBatch ? { transactions: created } : created[0]);
    } catch (error) {
      if (error instanceof RowValidationError) {
        rowError(error.row, error.message);
        return;
      }
      throw error;
    }
  });

  app.delete("/api/manual-portfolios/:id/transactions/:txId", async (req: Request, res: Response) => {
    const authorized = await getAuthorizedManualPortfolio(req, res, true);
    if (!authorized) return;
    const portfolioId = authorized.portfolio.id;
    const tx = await storage.getManualTransaction(param(req, "txId"));
    if (!tx) { res.status(404).json({ message: "Transaction not found" }); return; }
    if (tx.portfolioId !== portfolioId) { res.status(403).json({ message: "Transaction does not belong to this portfolio" }); return; }
    await storage.deleteManualTransaction(tx.id);
    res.json({ message: "Deleted" });
  });

  app.delete("/api/manual-portfolios/:id/positions/:key", async (req: Request, res: Response) => {
    const authorized = await getAuthorizedManualPortfolio(req, res, true);
    if (!authorized) return;
    const portfolioId = authorized.portfolio.id;
    const positionKey = decodeURIComponent(param(req, "key"));
    await storage.deleteManualTransactionsByPosition(portfolioId, positionKey);
    res.json({ message: "Position deleted" });
  });

  // ─── Manual Portfolio Equity Summary (with live prices & XIRR) ─────────
  app.get("/api/manual-portfolios/:id/equity-summary", async (req: Request, res: Response) => {
    const authorized = await getAuthorizedManualPortfolio(req, res);
    if (!authorized) return;
    const portfolio = authorized.portfolio;

    const allTxs = await storage.getManualTransactions(portfolio.id);
    const equityTxs = allTxs.filter(t => t.assetType === "equity");

    const grouped: Record<string, typeof equityTxs> = {};
    for (const tx of equityTxs) {
      const key = tx.ticker || tx.name;
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(tx);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const holdingSummaries: any[] = [];
    let totalInvested = 0;
    let totalCurrentValue = 0;
    let totalRealizedPnl = 0;
    let totalUnrealizedPnl = 0;
    const portfolioCashflows: { date: Date; amount: number }[] = [];

    await Promise.all(Object.entries(grouped).map(async ([key, txs]) => {
      const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date));

      let netQty = 0;
      let costBasis = 0;
      let realizedPnl = 0;
      let totalBuyCost = 0;
      const cashflows: { date: Date; amount: number }[] = [];

      for (const tx of sorted) {
        const txDate = new Date(tx.date);
        if (tx.transactionType === "buy") {
          const cost = tx.quantity * tx.pricePerUnit + (tx.brokerage ?? 0);
          costBasis += cost;
          totalBuyCost += cost;
          netQty += tx.quantity;
          cashflows.push({ date: txDate, amount: -cost });
        } else if (tx.transactionType === "sell") {
          const avgBeforeSell = netQty > 0 ? costBasis / netQty : 0;
          const costOfSoldShares = tx.quantity * avgBeforeSell;
          const proceeds = tx.quantity * tx.pricePerUnit - (tx.brokerage ?? 0);
          realizedPnl += proceeds - costOfSoldShares;
          costBasis -= costOfSoldShares;
          netQty -= tx.quantity;
          cashflows.push({ date: txDate, amount: proceeds });
        }
      }

      netQty = Math.max(0, Math.round(netQty * 1e8) / 1e8);
      costBasis = Math.max(0, costBasis);
      const isClosed = netQty < 1e-6;
      const avgCost = netQty > 0 ? costBasis / netQty : 0;
      const investedValue = costBasis; // remaining cost basis (open positions only)

      let currentPrice: number | undefined;
      let currentValue: number | undefined;
      let unrealizedPnl = 0;
      let pnlPct: number | undefined;
      let xirr: number | null = null;

      if (!isClosed && sorted[0].ticker) {
        try {
          const ticker = sorted[0].ticker;
          const quote = await yahooFinanceRoutes.quote(ticker, { fields: ["regularMarketPrice"] } as any);
          currentPrice = quote?.regularMarketPrice ?? undefined;
        } catch { /* live price unavailable */ }

        if (currentPrice != null) {
          currentValue = netQty * currentPrice;
          unrealizedPnl = currentValue - investedValue;
          pnlPct = investedValue > 0 ? unrealizedPnl / investedValue : 0;
          totalCurrentValue += currentValue;
        }
        totalInvested += investedValue;
      }

      const totalPnl = realizedPnl + unrealizedPnl;
      totalRealizedPnl += realizedPnl;
      totalUnrealizedPnl += unrealizedPnl;

      // Build per-holding XIRR cashflows
      const holdingCfsForXirr = [...cashflows];
      if (!isClosed && currentValue != null) {
        holdingCfsForXirr.push({ date: today, amount: currentValue });
      }
      const { calculateXIRR } = await import("./xirr");
      xirr = calculateXIRR(holdingCfsForXirr);

      holdingCfsForXirr.forEach(cf => portfolioCashflows.push({ date: cf.date, amount: cf.amount }));

      holdingSummaries.push({
        ticker: key,
        name: sorted[0].name,
        exchange: sorted[0].exchange,
        netQty: Math.round(netQty * 1e6) / 1e6,
        avgCost: Math.round(avgCost * 100) / 100,
        investedValue: Math.round(investedValue * 100) / 100,
        totalBuyCost: Math.round(totalBuyCost * 100) / 100,
        isClosed,
        realizedPnl: Math.round(realizedPnl * 100) / 100,
        unrealizedPnl: Math.round(unrealizedPnl * 100) / 100,
        totalPnl: Math.round(totalPnl * 100) / 100,
        currentPrice: currentPrice != null ? Math.round(currentPrice * 100) / 100 : undefined,
        currentValue: currentValue != null ? Math.round(currentValue * 100) / 100 : undefined,
        pnl: unrealizedPnl !== 0 ? Math.round(unrealizedPnl * 100) / 100 : undefined,
        pnlPct,
        xirr,
        transactions: sorted,
      });
    }));

    // Open positions first (by invested value desc), then closed (by realized P&L desc)
    holdingSummaries.sort((a, b) => {
      if (a.isClosed !== b.isClosed) return a.isClosed ? 1 : -1;
      return (b.investedValue ?? 0) - (a.investedValue ?? 0);
    });

    const pnl = totalCurrentValue - totalInvested;
    const pnlPct = totalInvested > 0 ? pnl / totalInvested : 0;

    let portfolioXirr: number | null = null;
    if (portfolioCashflows.length >= 2) {
      const deduped = portfolioCashflows.reduce((acc, cf) => {
        const key = cf.date.toISOString();
        const existing = acc.find(a => a.date.toISOString() === key);
        if (existing) existing.amount += cf.amount;
        else acc.push({ ...cf });
        return acc;
      }, [] as { date: Date; amount: number }[]);
      deduped.sort((a, b) => a.date.getTime() - b.date.getTime());
      const { calculateXIRR } = await import("./xirr");
      portfolioXirr = calculateXIRR(deduped);
    }

    res.json({
      totalInvested: Math.round(totalInvested * 100) / 100,
      currentValue: Math.round(totalCurrentValue * 100) / 100,
      pnl: Math.round(pnl * 100) / 100,
      pnlPct,
      xirr: portfolioXirr,
      totalRealizedPnl: Math.round(totalRealizedPnl * 100) / 100,
      totalUnrealizedPnl: Math.round(totalUnrealizedPnl * 100) / 100,
      totalPnl: Math.round((totalRealizedPnl + totalUnrealizedPnl) * 100) / 100,
      holdings: holdingSummaries,
    });
  });

  // ─── Historical price lookup ───────────────────────────────────────────
  app.get("/api/historical-price", async (req: Request, res: Response) => {
    const { ticker, date } = req.query as { ticker?: string; date?: string };
    if (!ticker || !date) { res.status(400).json({ message: "ticker and date required" }); return; }
    try {
      const from = new Date(date as string);
      const to = new Date(date as string);
      to.setDate(to.getDate() + 5);
      const result = await yahooFinanceRoutes.chart(ticker as string, {
        period1: from,
        period2: to,
        interval: "1d" as any,
      });
      const quotes = result?.quotes ?? [];
      if (quotes.length === 0) { res.json({ price: null }); return; }
      const q = quotes[0];
      const price = q.close ?? q.adjclose ?? null;
      res.json({ price, date: q.date });
    } catch (e: any) {
      console.error("[historical-price]", e.message);
      res.json({ price: null });
    }
  });

  // ─── MF fund search for manual portfolio ────────────────────────────────
  app.get("/api/mf-search", async (req: Request, res: Response) => {
    const { q } = req.query as { q?: string };
    if (!q || q.trim().length < 2) { res.json([]); return; }
    const all = await searchMutualFunds(q.trim());
    const directGrowth = all.filter(r =>
      /direct/i.test(r.schemeName) && /growth/i.test(r.schemeName)
    );
    const toReturn = directGrowth.length >= 5 ? directGrowth : all;
    res.json(toReturn.slice(0, 15).map(r => ({
      schemeCode: String(r.schemeCode),
      schemeName: r.schemeName,
      fundHouse: r.fundHouse || null,
    })));
  });

  // ─── NAV on a specific date (binary search on cached NAV history) ──────
  app.get("/api/mf-nav-on-date", async (req: Request, res: Response) => {
    const { schemeCode, date } = req.query as { schemeCode?: string; date?: string };
    if (!schemeCode || !date) { res.status(400).json({ message: "schemeCode and date required" }); return; }
    try {
      const data = await fetchNavHistory(schemeCode);
      if (!data?.data?.length) { res.json({ nav: null, date: null }); return; }

      // mfapi returns dates in DD-MM-YYYY descending order; normalise to timestamps
      // for binary search (ascending index = ascending time after reversal)
      const parseNavDateMs = (d: string): number => {
        const parts = d.split("-");
        if (parts.length === 3 && parts[2].length === 4) {
          return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0])).getTime();
        }
        return new Date(d).getTime();
      };

      const targetMs = new Date(date).getTime();
      const entries = data.data; // descending: entries[0] is the most recent date

      // Binary search for the last entry whose date <= targetDate.
      // Since array is descending we search for the first index whose parsed ms <= targetMs.
      let lo = 0, hi = entries.length - 1, found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const midMs = parseNavDateMs(entries[mid].date);
        if (midMs <= targetMs) {
          found = mid;
          hi = mid - 1; // try to find an earlier index (closer in time, still ≤ target)
        } else {
          lo = mid + 1;
        }
      }

      if (found === -1) { res.json({ nav: null, date: null }); return; }

      // Sanity: reject if the found date is more than 7 days before target
      const foundMs = parseNavDateMs(entries[found].date);
      if (targetMs - foundMs > 7 * 24 * 60 * 60 * 1000) {
        res.json({ nav: null, date: null }); return;
      }

      res.json({
        nav: parseFloat(entries[found].nav),
        date: entries[found].date,
        schemeCode,
        schemeName: data.meta?.scheme_name,
        fundHouse: data.meta?.fund_house,
      });
    } catch (e: any) {
      console.error("[mf-nav-on-date]", e.message);
      res.json({ nav: null, date: null });
    }
  });

  // ─── Manual Portfolio MF Summary (with live NAVs & XIRR) ───────────────
  app.get("/api/manual-portfolios/:id/mf-summary", async (req: Request, res: Response) => {
    const authorized = await getAuthorizedManualPortfolio(req, res);
    if (!authorized) return;
    const portfolio = authorized.portfolio;

    const allTxs = await storage.getManualTransactions(portfolio.id);
    const mfTxs = allTxs.filter(t => t.assetType === "mutual_fund");

    const grouped: Record<string, typeof mfTxs> = {};
    for (const tx of mfTxs) {
      const key = tx.schemeCode || tx.name;
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(tx);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const holdingSummaries: any[] = [];
    let totalInvested = 0;
    let totalCurrentValue = 0;
    const portfolioCashflows: { date: Date; amount: number }[] = [];

    await Promise.all(Object.entries(grouped).map(async ([key, txs]) => {
      const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date));
      const schemeCode = sorted[0].schemeCode || null;

      let netUnits = 0;
      let investedAmount = 0;
      const cashflows: { date: Date; amount: number }[] = [];

      for (const tx of sorted) {
        const txDate = new Date(tx.date);
        if (tx.transactionType === "buy" || tx.transactionType === "switch_in") {
          const amt = tx.amount ?? tx.quantity * tx.pricePerUnit;
          netUnits += tx.quantity;
          investedAmount += amt;
          cashflows.push({ date: txDate, amount: -amt });
        } else if (tx.transactionType === "redeem" || tx.transactionType === "sell" || tx.transactionType === "switch_out") {
          const avgCostPerUnit = netUnits > 0 ? investedAmount / netUnits : 0;
          investedAmount -= tx.quantity * avgCostPerUnit;
          netUnits -= tx.quantity;
          const proceeds = tx.amount ?? tx.quantity * tx.pricePerUnit;
          cashflows.push({ date: txDate, amount: proceeds });
        }
      }

      netUnits = Math.max(0, Math.round(netUnits * 1e8) / 1e8);
      investedAmount = Math.max(0, investedAmount);
      const avgNav = netUnits > 0 ? investedAmount / netUnits : (sorted[sorted.length - 1]?.pricePerUnit ?? 0);

      let currentNav: number | undefined;
      let fundHouse: string | null = null;
      let schemeName: string | null = null;
      if (schemeCode) {
        try {
          const navData = await fetchNavHistory(schemeCode);
          if (navData?.data?.length) {
            currentNav = parseFloat(navData.data[0].nav);
            fundHouse = navData.meta?.fund_house ?? null;
            schemeName = navData.meta?.scheme_name ?? null;
          }
        } catch { /* live NAV unavailable */ }
      }

      let currentValue: number | undefined;
      let pnl: number | undefined;
      let pnlPct: number | undefined;
      if (netUnits > 0 && currentNav != null) {
        currentValue = netUnits * currentNav;
        pnl = currentValue - investedAmount;
        pnlPct = investedAmount > 0 ? pnl / investedAmount : 0;
        totalCurrentValue += currentValue;
      }
      totalInvested += investedAmount;

      const holdingCfs = [...cashflows];
      if (netUnits > 0 && currentValue != null) {
        holdingCfs.push({ date: today, amount: currentValue });
      }
      const { calculateXIRR } = await import("./xirr");
      const xirr = calculateXIRR(holdingCfs);
      holdingCfs.forEach(cf => portfolioCashflows.push({ date: cf.date, amount: cf.amount }));

      holdingSummaries.push({
        schemeCode: key,
        name: schemeName || sorted[0].name,
        fundHouse,
        netUnits: Math.round(netUnits * 1e6) / 1e6,
        avgNav: Math.round(avgNav * 10000) / 10000,
        investedValue: Math.round(investedAmount * 100) / 100,
        currentNav: currentNav != null ? Math.round(currentNav * 100) / 100 : undefined,
        currentValue: currentValue != null ? Math.round(currentValue * 100) / 100 : undefined,
        pnl: pnl != null ? Math.round(pnl * 100) / 100 : undefined,
        pnlPct,
        xirr,
        transactions: sorted,
      });
    }));

    holdingSummaries.sort((a, b) => (b.investedValue ?? 0) - (a.investedValue ?? 0));
    const pnl = totalCurrentValue - totalInvested;
    const pnlPct = totalInvested > 0 ? pnl / totalInvested : 0;

    let mfXirr: number | null = null;
    if (portfolioCashflows.length >= 2) {
      const { calculateXIRR } = await import("./xirr");
      mfXirr = calculateXIRR(portfolioCashflows);
    }

    res.json({
      totalInvested: Math.round(totalInvested * 100) / 100,
      currentValue: Math.round(totalCurrentValue * 100) / 100,
      pnl: Math.round(pnl * 100) / 100,
      pnlPct,
      xirr: mfXirr,
      holdings: holdingSummaries,
    });
  });

  // ─── Manual Portfolio Total Summary (equity + MF combined XIRR) ─────────
  app.get("/api/manual-portfolios/:id/total-summary", async (req: Request, res: Response) => {
    const authorized = await getAuthorizedManualPortfolio(req, res);
    if (!authorized) return;
    const portfolio = authorized.portfolio;

    const allTxs = await storage.getManualTransactions(portfolio.id);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // ── Equity ──
    const equityTxs = allTxs.filter(t => t.assetType === "equity");
    const equityGrouped: Record<string, typeof equityTxs> = {};
    for (const tx of equityTxs) {
      const k = tx.ticker || tx.name;
      if (!equityGrouped[k]) equityGrouped[k] = [];
      equityGrouped[k].push(tx);
    }
    let equityInvested = 0;
    let equityCurrentValue = 0;
    const equityCfs: { date: Date; amount: number }[] = [];

    await Promise.all(Object.entries(equityGrouped).map(async ([, txs]) => {
      const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date));
      let netQty = 0; let costBasis = 0;
      const cfs: { date: Date; amount: number }[] = [];
      for (const tx of sorted) {
        const d = new Date(tx.date);
        if (tx.transactionType === "buy") {
          const cost = tx.quantity * tx.pricePerUnit + (tx.brokerage ?? 0);
          costBasis += cost; netQty += tx.quantity;
          cfs.push({ date: d, amount: -cost });
        } else if (tx.transactionType === "sell") {
          const avg = netQty > 0 ? costBasis / netQty : 0;
          costBasis -= tx.quantity * avg; netQty -= tx.quantity;
          cfs.push({ date: d, amount: tx.quantity * tx.pricePerUnit - (tx.brokerage ?? 0) });
        }
      }
      netQty = Math.max(0, netQty);
      costBasis = Math.max(0, costBasis);
      equityInvested += costBasis;
      if (netQty > 0 && sorted[0].ticker) {
        try {
          const q = await yahooFinanceRoutes.quote(sorted[0].ticker, { fields: ["regularMarketPrice"] } as any);
          const p = q?.regularMarketPrice;
          if (p != null) {
            const cv = netQty * p;
            equityCurrentValue += cv;
            cfs.push({ date: today, amount: cv });
          }
        } catch { /* skip */ }
      }
      cfs.forEach(cf => equityCfs.push(cf));
    }));

    // ── Mutual Funds ──
    const mfTxs = allTxs.filter(t => t.assetType === "mutual_fund");
    const mfGrouped: Record<string, typeof mfTxs> = {};
    for (const tx of mfTxs) {
      const k = tx.schemeCode || tx.name;
      if (!mfGrouped[k]) mfGrouped[k] = [];
      mfGrouped[k].push(tx);
    }
    let mfInvested = 0;
    let mfCurrentValue = 0;
    const mfCfs: { date: Date; amount: number }[] = [];

    await Promise.all(Object.entries(mfGrouped).map(async ([, txs]) => {
      const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date));
      const schemeCode = sorted[0].schemeCode;
      let netUnits = 0; let investedAmt = 0;
      const cfs: { date: Date; amount: number }[] = [];
      for (const tx of sorted) {
        const d = new Date(tx.date);
        if (tx.transactionType === "buy" || tx.transactionType === "switch_in") {
          const amt = tx.amount ?? tx.quantity * tx.pricePerUnit;
          netUnits += tx.quantity; investedAmt += amt;
          cfs.push({ date: d, amount: -amt });
        } else if (tx.transactionType === "redeem" || tx.transactionType === "sell" || tx.transactionType === "switch_out") {
          const avg = netUnits > 0 ? investedAmt / netUnits : 0;
          investedAmt -= tx.quantity * avg; netUnits -= tx.quantity;
          cfs.push({ date: d, amount: tx.amount ?? tx.quantity * tx.pricePerUnit });
        }
      }
      netUnits = Math.max(0, netUnits);
      investedAmt = Math.max(0, investedAmt);
      mfInvested += investedAmt;
      if (netUnits > 0 && schemeCode) {
        try {
          const navData = await fetchNavHistory(schemeCode);
          if (navData?.data?.length) {
            const nav = parseFloat(navData.data[0].nav);
            const cv = netUnits * nav;
            mfCurrentValue += cv;
            cfs.push({ date: today, amount: cv });
          }
        } catch { /* skip */ }
      }
      cfs.forEach(cf => mfCfs.push(cf));
    }));

    const { calculateXIRR } = await import("./xirr");
    const equityXirr = equityCfs.length >= 2 ? calculateXIRR(equityCfs) : null;
    const mfXirr = mfCfs.length >= 2 ? calculateXIRR(mfCfs) : null;

    const allCfs = [...equityCfs, ...mfCfs];
    let totalXirr: number | null = null;
    if (allCfs.length >= 2) {
      const deduped = allCfs.reduce((acc, cf) => {
        const k = cf.date.toISOString();
        const existing = acc.find(a => a.date.toISOString() === k);
        if (existing) existing.amount += cf.amount;
        else acc.push({ ...cf });
        return acc;
      }, [] as { date: Date; amount: number }[]);
      deduped.sort((a, b) => a.date.getTime() - b.date.getTime());
      totalXirr = calculateXIRR(deduped);
    }

    const totalInvested = equityInvested + mfInvested;
    const totalCurrentValue = equityCurrentValue + mfCurrentValue;
    const totalPnl = totalCurrentValue - totalInvested;

    res.json({
      totalInvested: Math.round(totalInvested * 100) / 100,
      currentValue: Math.round(totalCurrentValue * 100) / 100,
      pnl: Math.round(totalPnl * 100) / 100,
      pnlPct: totalInvested > 0 ? totalPnl / totalInvested : 0,
      xirr: totalXirr,
      equity: {
        totalInvested: Math.round(equityInvested * 100) / 100,
        currentValue: Math.round(equityCurrentValue * 100) / 100,
        pnl: Math.round((equityCurrentValue - equityInvested) * 100) / 100,
        pnlPct: equityInvested > 0 ? (equityCurrentValue - equityInvested) / equityInvested : 0,
        xirr: equityXirr,
      },
      mf: {
        totalInvested: Math.round(mfInvested * 100) / 100,
        currentValue: Math.round(mfCurrentValue * 100) / 100,
        pnl: Math.round((mfCurrentValue - mfInvested) * 100) / 100,
        pnlPct: mfInvested > 0 ? (mfCurrentValue - mfInvested) / mfInvested : 0,
        xirr: mfXirr,
      },
    });
  });

  // ─── SIF (Specialised Investment Fund) — Global Reference Data ──────────
  // Phase 2: global/public reference data only. NO tenant_id, NO new RLS.
  // GET routes: open to all logged-in users (auth enforced by app-level gate).
  // Write routes: guarded by requireSystemAdmin (returns 401 if unauth, 403 if not admin).

  app.get("/api/sif", async (_req: Request, res: Response) => {
    try {
      const rows = await storage.getSifMasterList();
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/sif/:id", async (req: Request, res: Response) => {
    try {
      const row = await storage.getSifMaster(req.params.id);
      if (!row) { res.status(404).json({ message: "Not found" }); return; }
      res.json(row);
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/sif/:id/nav-history", async (req: Request, res: Response) => {
    try {
      const from = typeof req.query.from === "string" ? req.query.from : undefined;
      const to = typeof req.query.to === "string" ? req.query.to : undefined;
      res.json(await storage.getSifNavHistory(req.params.id, from, to));
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/sif/:id/holdings-disclosure", async (req: Request, res: Response) => {
    try {
      if (req.query.dates === "1") {
        const dates = await storage.getSifHoldingsDisclosureDates(req.params.id);
        res.json({ dates });
        return;
      }
      const asOf = typeof req.query.asOf === "string" ? req.query.asOf : undefined;
      res.json(await storage.getSifHoldingsDisclosure(req.params.id, asOf));
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/sif/:id/disclosure-events", async (req: Request, res: Response) => {
    try {
      res.json(await storage.getSifDisclosureEvents(req.params.id));
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/sif/:id/manager-history", async (req: Request, res: Response) => {
    try {
      res.json(await storage.getSifManagerHistory(req.params.id));
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  // ─── SIF admin writes (system-admin only) ─────────────────────────────────
  app.post("/api/sif/admin/master", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      const data = insertSifMasterSchema.parse(req.body);
      const row = await storage.createSifMaster(data);
      res.status(201).json(row);
    } catch (e: any) {
      res.status(400).json({ message: e.message, errors: e.errors });
    }
  });

  app.patch("/api/sif/admin/master/:id", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      const data = insertSifMasterSchema.partial().parse(req.body);
      const row = await storage.updateSifMaster(req.params.id, data);
      if (!row) { res.status(404).json({ message: "Not found" }); return; }
      res.json(row);
    } catch (e: any) {
      res.status(400).json({ message: e.message, errors: e.errors });
    }
  });

  app.delete("/api/sif/admin/master/:id", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      await storage.deleteSifMaster(req.params.id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/sif/admin/master/bulk", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      const rows = sifZ.array(insertSifMasterSchema).parse(req.body);
      const out = await storage.bulkUpsertSifMaster(rows);
      res.json({ count: out.length, rows: out });
    } catch (e: any) {
      res.status(400).json({ message: e.message, errors: e.errors });
    }
  });

  app.post("/api/sif/admin/:id/nav-history", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      const payload = sifZ.array(
        insertSifNavHistorySchema.omit({ sifId: true }).extend({ asOfDate: sifZ.string(), nav: sifZ.number() }),
      ).parse(req.body);
      const sifId = String(req.params.id);
      const rows = await storage.appendSifNavHistory(
        payload.map((p) => ({ ...p, sifId })),
      );
      res.json({ count: rows.length, rows });
    } catch (e: any) {
      res.status(400).json({ message: e.message, errors: e.errors });
    }
  });

  app.post("/api/sif/admin/:id/holdings-disclosure", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      const body = sifZ.object({
        asOfDate: sifZ.string(),
        replace: sifZ.boolean().optional().default(true),
        rows: sifZ.array(
          insertSifHoldingsDisclosureSchema
            .omit({ sifId: true, asOfDate: true })
            .extend({ instrumentName: sifZ.string().min(1) }),
        ),
      }).parse(req.body);
      const sifId = String(req.params.id);
      const fullRows = body.rows.map((r) => ({
        ...r,
        sifId,
        asOfDate: body.asOfDate,
      }));
      const out = body.replace
        ? await storage.replaceSifHoldingsDisclosure(sifId, body.asOfDate, fullRows)
        : await storage.appendSifHoldingsDisclosure(fullRows);
      res.json({ count: out.length, rows: out });
    } catch (e: any) {
      res.status(400).json({ message: e.message, errors: e.errors });
    }
  });

  app.post("/api/sif/admin/:id/disclosure-event", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      const payload = insertSifDisclosureEventSchema
        .omit({ sifId: true })
        .extend({ eventDate: sifZ.string(), summary: sifZ.string().min(1) })
        .parse(req.body);
      const row = await storage.createSifDisclosureEvent({ ...payload, sifId: String(req.params.id) });
      res.status(201).json(row);
    } catch (e: any) {
      res.status(400).json({ message: e.message, errors: e.errors });
    }
  });

  app.post("/api/sif/admin/:id/manager-history", requireSystemAdmin, async (req: Request, res: Response) => {
    try {
      const payload = insertSifManagerHistorySchema
        .omit({ sifId: true })
        .extend({ managerName: sifZ.string().min(1) })
        .parse(req.body);
      const row = await storage.appendSifManagerHistory({ ...payload, sifId: String(req.params.id) });
      res.status(201).json(row);
    } catch (e: any) {
      res.status(400).json({ message: e.message, errors: e.errors });
    }
  });

  // Factsheet ingestion (preview only — admin must review before posting).
  // Accepts a screenshot/image of the factsheet, runs the existing
  // GPT-4o vision parser, and returns its output as a starting point.
  // No DB writes happen here; the admin commits via the other admin routes.
  app.post("/api/sif/admin/ingest-factsheet", requireSystemAdmin, upload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) { res.status(400).json({ message: "No file uploaded" }); return; }
      const mime = req.file.mimetype || "image/png";
      if (!mime.startsWith("image/")) {
        res.status(400).json({ message: "Phase 2 ingest accepts image screenshots only (PNG/JPEG). For PDFs, screenshot each relevant page." });
        return;
      }
      const { parseScreenshot } = await import("./screenshot-parser");
      const parsed = await parseScreenshot(req.file.body ?? req.file.buffer, mime);
      res.json({ preview: parsed, note: "Phase 2 returns parsed JSON only. No data was written. Admin must commit fields via the SIF admin routes." });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  // ─── Stock price history (for Forecast page chart) ──────────────────────
  // Tries the ticker as-is, then `.NS`, then `.BO` so it works for both foreign and Indian names.
  const stockPriceCache = new Map<string, { ts: number; data: any }>();
  const STOCK_PRICE_TTL = 10 * 60 * 1000;

  app.get("/api/stock-prices/:ticker", async (req: Request, res: Response) => {
    const ticker = (req.params.ticker || "").trim().toUpperCase();
    const range = ((req.query.range as string) || "5y").toLowerCase();
    if (!ticker) { res.status(400).json({ error: "ticker required" }); return; }

    const cacheKey = `${ticker}|${range}|${String(req.query.currency || "").toUpperCase()}`;
    const cached = stockPriceCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < STOCK_PRICE_TTL) { res.json(cached.data); return; }
    // Bounded LRU-ish: prune oldest entries when map grows too large
    if (stockPriceCache.size > 500) {
      const oldest = [...stockPriceCache.entries()].sort((a, b) => a[1].ts - b[1].ts).slice(0, 100);
      for (const [k] of oldest) stockPriceCache.delete(k);
    }

    const yearsBack: Record<string, number> = { "1y": 1, "2y": 2, "5y": 5, "10y": 10, "max": 20 };
    const years = yearsBack[range] ?? 5;
    const period1 = new Date(Date.now() - years * 365.25 * 24 * 60 * 60 * 1000);
    const interval: any = years >= 10 ? "1mo" : years >= 5 ? "1wk" : "1d";

    // Currency/market hint from caller — when known to be Indian, try .NS/.BO FIRST so
    // ambiguous bare tickers (e.g. INFY which has both NYSE ADR and NSE listings) resolve
    // to the correct exchange and currency.
    const hint = String(req.query.currency || req.query.market || "").toUpperCase();
    const preferIndian = hint === "INR" || hint === "INDIA" || hint === "NSE" || hint === "BSE";

    const candidates: string[] = [];
    if (/\./.test(ticker)) {
      candidates.push(ticker);
    } else if (preferIndian) {
      candidates.push(`${ticker}.NS`, `${ticker}.BO`, ticker);
    } else {
      candidates.push(ticker, `${ticker}.NS`, `${ticker}.BO`);
    }

    for (const t of candidates) {
      try {
        const result: any = await yahooFinanceRoutes.chart(t, {
          period1, period2: new Date(), interval,
        });
        const quotes: any[] = (result?.quotes || []).filter((q: any) => q.close != null);
        if (quotes.length > 5) {
          // London-listed pence stocks (GBp/GBX) — convert to GBP so chart shows £ not pence
          let rawCcy: string = result?.meta?.currency || "USD";
          const isGbpPence = /^GBP?[xX]$|^GBp$/.test(rawCcy);
          const div = isGbpPence ? 100 : 1;
          const currency = isGbpPence ? "GBP" : rawCcy;
          const prices = quotes.map((q: any) => ({
            date: (q.date instanceof Date ? q.date : new Date(q.date)).toISOString().slice(0, 10),
            close: q.close / div,
          }));
          const payload = { ticker: t, currency, range, prices };
          stockPriceCache.set(cacheKey, { ts: Date.now(), data: payload });
          res.json(payload);
          return;
        }
      } catch (e: any) {
        console.log(`[stock-prices] ${t} failed: ${e?.message}`);
      }
    }
    res.status(404).json({ error: "No price history found", tried: candidates });
  });

  // ─── Opportunity Screener ──────────────────────────────────────────────
  const screenerMod = await import("./screener");

  app.get("/api/screener/opportunities", requireAuth, async (req: Request, res: Response) => {
    try {
      const filters: any = {};
      if (req.query.country) filters.country = String(req.query.country);
      if (req.query.sector) filters.sector = String(req.query.sector);
      if (req.query.bucket) filters.bucket = String(req.query.bucket);
      const numOrUndef = (v: any) => { const n = Number(v); return isFinite(n) ? n : undefined; };
      const mA = numOrUndef(req.query.minAnalysts);
      const mE = numOrUndef(req.query.minEpsGrowth);
      const mP = numOrUndef(req.query.maxPeg);
      if (mA !== undefined) filters.minAnalysts = mA;
      if (mE !== undefined) filters.minEpsGrowth = mE;
      if (mP !== undefined) filters.maxPeg = mP;
      if (req.query.sortBy) filters.sortBy = String(req.query.sortBy);
      if (req.query.sortDir) filters.sortDir = String(req.query.sortDir) === "asc" ? "asc" : "desc";
      const rows = await screenerMod.getOpportunities(filters);
      res.json(rows);
    } catch (e: any) {
      console.error("[screener/opportunities]", e.message);
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/screener/status", requireAuth, async (_req: Request, res: Response) => {
    try {
      const progress = screenerMod.getScanProgress();
      const lastFullRefreshAt = await screenerMod.getLastFullRefreshAt();
      res.json({ ...progress, lastFullRefreshAt });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/screener/seed", requireSystemAdmin, async (_req: Request, res: Response) => {
    try {
      const result = await screenerMod.seedScreenerUniverse();
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/screener/refresh", requireSystemAdmin, async (_req: Request, res: Response) => {
    const progress = screenerMod.getScanProgress();
    if (progress.running) {
      res.json({ message: "Scan already in progress", ...progress });
      return;
    }
    // Auto-seed on first run if empty, then fire background scan
    (async () => {
      try {
        await screenerMod.seedScreenerUniverse();
        await screenerMod.runFullScan();
        screenerMod.invalidateOpportunityCache();
      } catch (e: any) {
        console.error("[screener/refresh] background failed:", e.message);
      }
    })();
    res.json({ message: "Scan started", started: true });
  });

  app.get("/api/screener/news", requireAuth, async (req: Request, res: Response) => {
    try {
      const ticker = String(req.query.ticker || "").trim();
      const name = String(req.query.name || "").trim() || ticker;
      const sector = req.query.sector ? String(req.query.sector) : null;
      const market = req.query.market ? String(req.query.market) : (ticker.toUpperCase().endsWith(".NS") || ticker.toUpperCase().endsWith(".BO") ? "India" : "US");
      if (!ticker && !name) {
        res.status(400).json({ error: "ticker or name required" });
        return;
      }
      const news = await getCompanyNews(name, ticker || null, sector, 8, market);
      res.json(news);
    } catch (e: any) {
      console.error("[screener/news]", e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // ─── Screener Pins (per-user, tenant-scoped shortlist) ─────────────────
  app.get("/api/screener/pins", requireAuth, async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const userId = getUserId(req);
    const pins = await storage.getScreenerPins(tenantId, userId);
    res.json(pins);
  });

  app.post("/api/screener/pins", requireAuth, async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const ticker = String(req.body?.ticker || "").trim();
    if (!ticker) { res.status(400).json({ error: "ticker required" }); return; }
    const pin = await storage.upsertScreenerPin({
      tenantId,
      userId,
      ticker,
      name: req.body?.name ?? null,
      exchange: req.body?.exchange ?? null,
      country: req.body?.country ?? null,
      sector: req.body?.sector ?? null,
      currency: req.body?.currency ?? null,
    });
    res.json(pin);
  });

  app.delete("/api/screener/pins/:ticker", requireAuth, async (req: Request, res: Response) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const userId = getUserId(req);
    const ticker = decodeURIComponent(param(req, "ticker"));
    await storage.removeScreenerPin(tenantId, userId, ticker);
    res.json({ ok: true });
  });

  app.post("/api/screener/recompute-scores", requireSystemAdmin, async (_req: Request, res: Response) => {
    try {
      const result = await screenerMod.recomputeScores();
      screenerMod.invalidateOpportunityCache();
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ─── Superinvestor Tracker ───────────────────────────────────────────────
  const siMod = await import("./superinvestor-data");

  app.get("/api/superinvestors/famous", requireAuth, async (_req, res) => {
    res.json(siMod.FAMOUS_INDIAN_INVESTORS);
  });

  app.get("/api/superinvestors/list", requireAuth, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    try { res.json(await siMod.listInvestors(tenantId)); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/superinvestors/portfolio", requireAuth, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const name = String(req.query.name || "").trim();
    if (!name) { res.status(400).json({ error: "name required" }); return; }
    const date = req.query.date ? String(req.query.date) : undefined;
    try { res.json(await siMod.getPortfolio(tenantId, name, date)); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/superinvestors/movement", requireAuth, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const name = String(req.query.name || "").trim();
    if (!name) { res.status(400).json({ error: "name required" }); return; }
    try { res.json(await siMod.getMovement(tenantId, name)); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.get("/api/superinvestors/overlap", requireAuth, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    const namesRaw = String(req.query.names || "").trim();
    const names = namesRaw.split("|").map((n) => n.trim()).filter(Boolean);
    if (names.length < 2) { res.status(400).json({ error: "at least 2 names required (separate with |)" }); return; }
    try { res.json(await siMod.getOverlap(tenantId, names)); }
    catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/superinvestors/upload", requireAuth, upload.single("file"), async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const investorName = String(req.body?.investorName || "").trim();
    const asOfDate = String(req.body?.asOfDate || "").trim();
    if (!investorName) { res.status(400).json({ error: "investorName required" }); return; }
    if (!req.file) { res.status(400).json({ error: "CSV file required (form field 'file')" }); return; }
    try {
      const text = req.file.buffer.toString("utf-8");
      // Trendlyne CSVs are date-keyed and produce multiple snapshots from one file;
      // asOfDate is only used as a fallback when the CSV has no date columns.
      const parsed = siMod.parseTrendlyneCsv(text, asOfDate || new Date().toISOString().slice(0, 10));
      if (parsed.length === 0) { res.status(400).json({ error: "No valid holdings rows found. Check CSV column headers." }); return; }
      const result = await siMod.replaceSnapshot({
        tenantId, uploadedBy: getUserId(req), investorName, rows: parsed,
      });
      res.json({ ok: true, inserted: result.inserted, dates: result.dates, investorName });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/superinvestors/snapshot", requireAuth, async (req, res) => {
    const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
    if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
    const name = String(req.query.name || "").trim();
    const date = String(req.query.date || "").trim();
    if (!name || !date) { res.status(400).json({ error: "name and date required" }); return; }
    try {
      const deleted = await siMod.deleteSnapshot(tenantId, name, date);
      res.json({ ok: true, deleted });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ─── Version / build-stamp endpoint ─────────────────────────────────────
  app.get("/api/version", (_req, res) => {
    res.json({ buildTime: SERVER_BUILD_TIME });
  });

  // ─── Family Groups ────────────────────────────────────────────────────────
  app.get("/api/family-groups", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      const groups = await storage.getFamilyGroups(tenantId);
      const members = await storage.getFamilyGroupMembers(tenantId);
      res.json({ groups, members });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/family-groups", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { name, color, displayOrder, isConsolidated } = req.body;
      if (!name) { res.status(400).json({ error: "name required" }); return; }
      const group = await storage.upsertFamilyGroup({
        tenantId,
        name,
        color: color ?? "#6366f1",
        displayOrder: displayOrder ?? 0,
        isConsolidated: isConsolidated ?? false,
      });
      res.json(group);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ─── Family Groups Summary (must precede /:id to avoid param capture) ────────
  app.get("/api/family-groups/summary", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;

      const [groups, members, allPortfoliosRaw, allEntities, rawDfs, rawFiItems, rawPrivInv, rawPeFs,
              rawPromoterHoldings, rawIiflHoldings, bankCashRows, rawStfHoldings, rawRealEstate, insurancePolicies] = await Promise.all([
        storage.getFamilyGroups(tenantId),
        storage.getFamilyGroupMembers(tenantId),
        storage.getPortfolios(undefined, tenantId),
        storage.getEntities(undefined, tenantId),
        storage.getDebtFunds(undefined, tenantId),
        storage.getFixedIncomeHoldings(undefined, tenantId),
        storage.getPrivateInvestments(undefined, tenantId),
        storage.getPrivateEquityFunds(undefined, tenantId),
        storage.getEquityLineHoldings("PROMOTER", undefined, tenantId),
        storage.getEquityLineHoldings("IIFL", undefined, tenantId),
        withBankCashTenantDbContext(getUserId(req), tenantId,
          (tx) => bankAccountSummaries(tenantId, true, tx)),
        storage.getEquityLineHoldings("STF", undefined, tenantId),
        storage.getRealEstateProperties(undefined, tenantId),
        storage.getInsurancePolicies(undefined, tenantId),
      ]);
      const allPortfolios = allPortfoliosRaw.filter(isCanonicalPortfolio);
      const [dfs, fiItems, privInv, peFs, promoterHoldings, iiflHoldings,
        stfHoldings, realEstate] = await Promise.all([
        overlayHoldingRead(req, tenantId, "debt_fund", rawDfs),
        overlayHoldingRead(req, tenantId, "fixed_income", rawFiItems),
        overlayHoldingRead(req, tenantId, "private_investment", rawPrivInv),
        overlayHoldingRead(req, tenantId, "private_equity", rawPeFs),
        overlayHoldingRead(req, tenantId, "equity_line", rawPromoterHoldings),
        overlayHoldingRead(req, tenantId, "equity_line", rawIiflHoldings),
        overlayHoldingRead(req, tenantId, "equity_line", rawStfHoldings),
        overlayHoldingRead(req, tenantId, "real_estate", rawRealEstate),
      ]);
      // Family Summary uses the same canonical latest-account projection as the
      // Bank & Cash page. Converted legacy CASH rows are already excluded by
      // bankAccountSummaries; genuinely unconverted rows remain visible there
      // and here until reviewed.
      const bankCashCurrencies: string[] = Array.from(new Set<string>(
        bankCashRows
          .map((row: any) => String(row.currency || "INR").trim().toUpperCase())
          .filter((currency: string) => currency !== "INR"),
      ));
      const bankCashRates = new Map<string, number>();
      await Promise.all(bankCashCurrencies.map(async (currency) => {
        const rate = await getExchangeRate(currency, "INR");
        // getExchangeRate returns 1 only as the final fallback for an unknown
        // pair. Treat that as unavailable rather than relabelling native money.
        if (Number.isFinite(rate) && rate > 0 && rate !== 1) bankCashRates.set(currency, rate);
      }));
      const {
        rows: cashHoldings,
        excludedCurrencies: excludedBankCashCurrencies,
      } = convertBankCashRowsToInr(bankCashRows, bankCashRates);
      const familyCurrencies = [
        ...allPortfolios, ...privInv, ...peFs, ...insurancePolicies, ...dfs,
        ...realEstate, ...fiItems, ...promoterHoldings, ...iiflHoldings, ...stfHoldings,
      ].map((row: any) => row.currency || "INR");
      const familyFx = await resolveCanonicalInrRates(familyCurrencies, async (currency) =>
        getClosingExchangeRate(currency, "INR"));
      const familyCanonicalRows = buildCanonicalRowSlices({
        privateInvestments: privInv,
        privateEquity: peFs,
        insurance: insurancePolicies,
        debtFunds: dfs,
        realEstate,
        fixedIncome: fiItems,
        promoter: promoterHoldings,
        iifl: iiflHoldings,
        bankCash: cashHoldings.map((row: any) => ({ ...row, currency: "INR" })),
        shortTermFunds: stfHoldings,
      }, familyFx.rates);
      const familyCanonicalValue = new Map(
        familyCanonicalRows.slices.map((slice) => [`${slice.sourceType}:${slice.sourceId}`, slice.valueInr]),
      );
      const rowValue = (type: string, row: any) =>
        familyCanonicalValue.get(`${type}:${row.id}`) || 0;
      if (familyCanonicalRows.excludedCurrencies.length) {
        console.warn(`[family-summary] Excluded current-value rows with unavailable INR rates: ${familyCanonicalRows.excludedCurrencies.join(", ")}`);
      }

      // entityId → entity name lookup
      const entityNameMap = new Map<string, string>();
      for (const e of allEntities) entityNameMap.set(e.id, e.name);

      // entityName (lower) → groupId
      const memberMap = new Map<string, string>();
      for (const m of members) memberMap.set(m.entityName.toLowerCase().trim(), m.groupId);

      type AssetEntry = { type: string; label: string; value: number };
      type PortfolioRow = {
        id: string; name: string; type: string; typeLabel: string;
        currentValue: number; investedValue: number; gain: number; gainPct: number;
        snapshotDate: string | null; entityName: string | null;
        irr: number | null;
        valuationSource?: PortfolioValuationSource;
        priceDate?: string | null;
        valuationStale?: boolean;
      };
      // Weighted-average IRR helper — skips items with null/zero value, null irr, or
      // outlier IRR (> ±300%) which arise from short-hold annualisation artifacts.
      const IRR_SANITY_CAP = 300;
      const weightedIrr = (items: Array<{ irr?: number | null; value?: number | null }>): number | null => {
        let wSum = 0, wTotal = 0;
        for (const it of items) {
          if (it.irr != null && it.value && Math.abs(it.irr) <= IRR_SANITY_CAP) {
            wSum += it.irr * it.value;
            wTotal += it.value;
          }
        }
        if (wTotal === 0) return null;
        const avg = wSum / wTotal;
        return Math.abs(avg) <= IRR_SANITY_CAP ? avg : null;
      };
      // rSI from snapshots is only reliable as a percentage-return for certain portfolio types.
      // PRIVATE_INVESTMENT snapshots may store MOIC-derived figures; PRIVATE_EQUITY similarly unreliable.
      // Also cap any value outside ±500% as clearly erroneous.
      const SNAPSHOT_IRR_TYPES = new Set(["DIRECT_EQUITY", "MUTUAL_FUND", "PMS", "FOREIGN_STOCKS", "MANUAL_PORTFOLIO", "ALTERNATIVES"]);
      const safeSnapshotIrr = (type: string, rSI: number | null | undefined): number | null => {
        if (!SNAPSHOT_IRR_TYPES.has(type)) return null;
        if (rSI == null) return null;
        if (Math.abs(rSI) > 500) return null; // sanity cap — clearly not a percentage return
        return rSI;
      };
      const groupData = new Map<string, { invested: number; current: number; assets: AssetEntry[]; portfolios: PortfolioRow[] }>();
      const nonConsolidatedGroups = groups.filter((g) => !g.isConsolidated);
      for (const g of nonConsolidatedGroups) {
        groupData.set(g.id, { invested: 0, current: 0, assets: [], portfolios: [] });
      }

      // Primary (non-Supriya/Varun) group used as fallback for untagged holdings
      const primaryGroup = nonConsolidatedGroups.find((g) => !g.isConsolidated && groupData.has(g.id) &&
        !["supriya", "varun"].some((k) => g.name.toLowerCase().includes(k))) ??
        nonConsolidatedGroups[0];
      const primaryGroupId = primaryGroup?.id ?? "";

      // Only listed-equity portfolios receive market quote overlays. Ownership
      // allocation is independent: every snapshot-backed portfolio can carry
      // holding-level entity tags and must respect them.
      const LIVE_HOLDING_TYPES = new Set(["DIRECT_EQUITY", "FOREIGN_STOCKS"]);

      const TYPE_LABEL: Record<string, string> = {
        DIRECT_EQUITY: "Direct Equity", MUTUAL_FUND: "Equity MF", PMS: "PMS",
        FOREIGN_STOCKS: "LRS / Foreign", PRIVATE_INVESTMENT: "Private Investments",
        PRIVATE_EQUITY: "Private Equity", BANK_CASH: "Bank & Cash",
        DEBT_FUND: "Debt Funds", FIXED_INCOME: "Fixed Income", INSURANCE: "Insurance",
        REAL_ESTATE: "Real Estate", SHORT_TERM_FUNDS: "Short Term Funds",
        PROMOTER: "Promoter", IIFL: "IIFL", MANUAL_PORTFOLIO: "My Portfolio",
        ALTERNATIVES: "Alternatives",
      };

      // Dedup key: prevent double-counting when the same data is imported under multiple
      // portfolio records (e.g. two user accounts in one tenant, same Excel upload).
      // Key: groupId + type + name — portfolios with identical name+type in the same group
      // are treated as duplicates; only the first encountered (latest snapshot) is counted.
      const seenPortfolioKey = new Set<string>();

      // Collect portfolios that couldn't be matched to any family group — these
      // represent the gap between the Dashboard total and Family Summary total.
      const unassignedPortfolios: Array<{
        id: string;
        name: string;
        type: string;
        typeLabel: string;
        currentValue: number;
        snapshotDate: string | null;
        entityName: string | null;
        valuationSource?: PortfolioValuationSource;
        priceDate?: string | null;
        valuationStale?: boolean;
        note?: string;
      }> = [];

      // Live AMFI NAV overlay for MF portfolios — same repricing as the
      // Mutual Funds page and Dashboard so family totals stay in sync.
      const mfOverlay = allPortfolios.some((p) => p.type === "MUTUAL_FUND")
        ? await buildMfLiveNavOverlay()
        : null;

      // Build one corrected, current projection for *every* snapshot-backed
      // portfolio before pricing or bucketing. This is deliberately the same
      // selection/dedup/DBS path as Dashboard; never select one portfolio at a
      // time (which made duplicate winner depend on storage iteration order).
      const familySecurityResolver = await loadSecurityQuoteResolver();
      const familySnapshotEntries = await loadDashboardSnapshotEntries(allPortfolios.map((p) => p.id));
      const allFamilyHoldings = Array.from(familySnapshotEntries.values()).flatMap((entries) =>
        entries.flatMap((entry) => entry.holdings));
      const correctedFamilyHoldings = await overlayHoldingRead(req, tenantId, "equity_holding", allFamilyHoldings);
      for (const [portfolioId, entries] of familySnapshotEntries) {
        familySnapshotEntries.set(portfolioId, applyCanonicalHoldingCorrections(entries, correctedFamilyHoldings));
      }
      const familyPortfolioGroups = new Map<string, any[]>();
      for (const p of allPortfolios) {
        const entityPart = p.type === "MUTUAL_FUND" ? "" : (p.entityId || "");
        const key = `${p.type}::${(p.name || "").trim().toUpperCase()}::${entityPart}`;
        if (!familyPortfolioGroups.has(key)) familyPortfolioGroups.set(key, []);
        familyPortfolioGroups.get(key)!.push(p);
      }
      const familySelectedEntriesRaw: { portfolio: any; latest: any; holdings: any[]; partial?: boolean }[] = [];
      for (const portfoliosInScope of familyPortfolioGroups.values()) {
        const representative = portfoliosInScope[0];
        const snapshotOwners = new Map<string, any>();
        const entries: { latest: any; holdings: any[] }[] = [];
        for (const p of portfoliosInScope) {
          const sourceEntries = materializePortfolioHoldingOwners(
            familySnapshotEntries.get(p.id) ?? [],
            p.entityId,
          );
          for (const entry of sourceEntries) {
            snapshotOwners.set(entry.latest.id, p);
            entries.push(entry);
          }
        }
        const selected = selectCanonicalSnapshot(representative, entries, null, false);
        if (!selected) continue;
        const sourcePortfolio = snapshotOwners.get(selected.latest.id) ?? representative;
        familySelectedEntriesRaw.push({
          portfolio: sourcePortfolio,
          ...selected,
        });
      }
      const canonicalFamilySelections = projectCanonicalPortfolios(familySelectedEntriesRaw);
      const familyLiveSymbolSet = new Set<string>();
      for (const selected of canonicalFamilySelections) {
        const p = selected.portfolio;
        const hlds = selected.holdings;
        for (const h of hlds) {
          if (!isLiveQuoteEligibleHolding(h, p.type)) continue;
          const sym = resolveDatabaseFirstQuoteSymbol(h, familySecurityResolver, p.market);
          if (sym) familyLiveSymbolSet.add(sym);
        }
      }
      const familyQuoteMap = familyLiveSymbolSet.size > 0
        ? await getLiveQuotes(Array.from(familyLiveSymbolSet))
        : {};

      for (const selectedEntry of canonicalFamilySelections) {
        const { portfolio: p, latest } = selectedEntry;
        const selectedHoldingEntry = selectedEntry;
        const selectedHoldings = selectedEntry.holdings;
        const isPartialSelection = !!selectedEntry.partial;
        let value = canonicalSnapshotBaseValue(selectedEntry);
        const portfolioCurrency = String(p.currency || "INR").trim().toUpperCase();
        const portfolioFxRate = familyFx.rates.get(portfolioCurrency);
        if (portfolioFxRate == null) {
          console.warn(`[family-summary] Excluded portfolio ${p.id} with unavailable ${portfolioCurrency}/INR rate`);
          continue;
        }
        let valuationSource: PortfolioValuationSource | undefined;
        let priceDate: string | null = null;
        let valuationStale = false;
        // Snapshot base + persisted NAV delta; unmatched holdings keep statement values.
        let mfHoldings: any[] | null = null;
        if (p.type === "MUTUAL_FUND" && mfOverlay) {
          mfHoldings = selectedHoldings;
          const navResult = computeMfLiveDelta(mfOverlay, mfHoldings, {
            mutateHoldings: true,
            portfolioCurrency: p.currency,
          });
          // For a merged/partial selection the base must be the retained
          // holdings only; otherwise a different owner's snapshot residual
          // leaks into this family's current value.
          value += navResult.delta;
          valuationSource = classifyValuationSource(navResult.pricedLive, navResult.eligibleHoldings);
          if (valuationSource && valuationSource !== "statement") {
            priceDate = navResult.latestNavDate;
            valuationStale = isAmfiNavDateStale(navResult.latestNavDate);
          }
        }
        // For live-priced types, don't skip on zero snapshot total — holdings
        // may have quantity > 0 and the live overlay will compute a positive
        // value from them (matching Dashboard behavior). Non-live-priced types
        // with a zero snapshot have nothing to contribute, so skip them.
        if (!value && !LIVE_HOLDING_TYPES.has(p.type)) continue;

        let targetGroupId: string | null = p.familyGroupId ?? null;
        if (!targetGroupId && p.entityId) {
          const entityName = entityNameMap.get(p.entityId)?.toLowerCase().trim() ?? "";
          if (entityName) targetGroupId = memberMap.get(entityName) ?? null;
        }
        const hlds = selectedHoldingEntry?.holdings ?? [];
        if (LIVE_HOLDING_TYPES.has(p.type)) {
          // ── Apply persisted quote overlay (same logic as Dashboard) ──
          // Unresolvable or currency-mismatched holdings keep statement values.
          if (hlds.length > 0) {
            let eligibleHoldings = 0;
            let pricedHoldings = 0;
            const cachedDates: string[] = [];
            for (const h of hlds) {
              if (!isLiveQuoteEligibleHolding(h, p.type)) continue;
              eligibleHoldings++;
              const sym = resolveDatabaseFirstQuoteSymbol(h, familySecurityResolver, p.market);
              const livePrice = sym ? usableQuotePrice(familyQuoteMap[sym], p.currency) : undefined;
              if (livePrice && livePrice > 0) {
                h.currentValue = Math.round(livePrice * h.quantity * 100) / 100;
                pricedHoldings++;
                const cached = sym ? liveQuoteCache.get(sym) : undefined;
                if (cached) cachedDates.push(new Date(cached.ts).toISOString());
              }
            }
            valuationSource = classifyValuationSource(pricedHoldings, eligibleHoldings);
            if (valuationSource && valuationSource !== "statement") {
              priceDate = lastCompletedQuoteDate || latestValuationDate(cachedDates);
              valuationStale = isValuationDateStale(priceDate);
            }
            // Update value to the live-priced holdings sum so the residual
            // calculation below reflects the repriced portfolio total.
            const liveSum = hlds.reduce((s, h) => s + (h.currentValue ?? 0), 0);
            if (liveSum > 0) value = liveSum;
          }
        }
        // Family buckets are always INR. Convert the authoritative total and
        // every owner slice once, after native-currency NAV/quote repricing.
        value *= portfolioFxRate;
        for (const h of hlds) {
          h.currentValue = (h.currentValue ?? 0) * portfolioFxRate;
          h.purchaseValue = (h.purchaseValue ?? 0) * portfolioFxRate;
        }
        // Any snapshot-backed portfolio can contain holdings owned by several
        // family members. Allocate those rows by owner; only the residual uses
        // the portfolio/group fallback.
        const anyTagged = hlds.some((h) => h.entityId);
        if (hlds.length > 0 && (anyTagged || !targetGroupId)) {
          const fallbackGid = (targetGroupId && groupData.has(targetGroupId)) ? targetGroupId : primaryGroupId;
          const entityPartSlice = p.type === "MUTUAL_FUND" ? "" : (p.entityId || "");
          const crossKey = `${fallbackGid}:${p.type}:${p.name.trim().toLowerCase()}:${entityPartSlice}`;
          if (seenPortfolioKey.has(crossKey)) continue;
          seenPortfolioKey.add(crossKey);

          const byGroup = new Map<string, { value: number; cost: number; holdings: typeof hlds }>();
          for (const h of hlds) {
            const eName = h.entityId ? (entityNameMap.get(h.entityId)?.toLowerCase().trim() ?? "") : "";
            const mapped = eName ? memberMap.get(eName) : null;
            const gId = (mapped && groupData.has(mapped)) ? mapped : fallbackGid;
            if (!gId) continue;
            if (!byGroup.has(gId)) byGroup.set(gId, { value: 0, cost: 0, holdings: [] });
            const bucket = byGroup.get(gId)!;
            bucket.value += h.currentValue ?? 0;
            bucket.cost += h.purchaseValue ?? 0;
            bucket.holdings.push(h);
          }
          const holdingsSum = hlds.reduce((s, h) => s + (h.currentValue ?? 0), 0);
          const residual = value - holdingsSum;
          if (Math.abs(residual) > 1 && fallbackGid && groupData.has(fallbackGid)) {
            if (!byGroup.has(fallbackGid)) byGroup.set(fallbackGid, { value: 0, cost: 0, holdings: [] });
            byGroup.get(fallbackGid)!.value += residual;
          }
          for (const [gId, chunk] of byGroup) {
            if (!chunk.value) continue;
            const gd = groupData.get(gId);
            if (!gd) continue;
            const sliceKey = familyPortfolioSliceKey(gId, p);
            if (seenPortfolioKey.has(sliceKey)) continue;
            seenPortfolioKey.add(sliceKey);

            gd.current += chunk.value;
            const label = canonicalPortfolioClass(p);
            const assetType = p.type === "ALTERNATIVES"
              ? `ALTERNATIVES::${String(p.category || "").trim() || "Uncategorized"}`
              : p.type;
            const existing = gd.assets.find((a) => a.type === assetType);
            if (existing) existing.value += chunk.value;
            else gd.assets.push({ type: assetType, label, value: chunk.value });

            let portfolioIrr: number | null = weightedIrr(
              chunk.holdings.map((h) => ({ irr: h.irr, value: h.currentValue })),
            );
            if (portfolioIrr == null && chunk.cost > 0 && chunk.value > 0) {
              const ret = ((chunk.value - chunk.cost) / chunk.cost) * 100;
              portfolioIrr = Math.abs(ret) <= IRR_SANITY_CAP ? ret : null;
            }
            const sliceEntityName = chunk.holdings[0]?.entityId
              ? (entityNameMap.get(chunk.holdings[0].entityId) ?? null) : null;
            gd.portfolios.push({
              id: p.id, name: p.name, type: p.type, typeLabel: label,
              currentValue: chunk.value, investedValue: chunk.cost, gain: chunk.value - chunk.cost,
              gainPct: chunk.cost > 0 ? ((chunk.value - chunk.cost) / chunk.cost) * 100 : 0,
              snapshotDate: latest.asOfDate ?? null,
              entityName: sliceEntityName,
              irr: portfolioIrr,
              valuationSource,
              priceDate,
              valuationStale,
            });
          }
          continue;
        }

        if (!targetGroupId) {
          unassignedPortfolios.push({
            id: p.id, name: p.name, type: p.type, typeLabel: canonicalPortfolioClass(p),
            currentValue: value, snapshotDate: latest.asOfDate ?? null,
            entityName: p.entityId ? (entityNameMap.get(p.entityId) ?? null) : null,
            valuationSource, priceDate, valuationStale,
          });
          // Keep the diagnostic row, but do not exclude its value from the
          // consolidated current-value aggregate. The primary group owns the
          // residual/unassigned bucket, matching row-level family bucketing.
          targetGroupId = primaryGroupId || null;
          if (!targetGroupId) continue;
        }

        let gd = groupData.get(targetGroupId);
        if (!gd) {
          // targetGroupId resolved to a group not in groupData (e.g. the consolidated
          // group, which is excluded from the per-group breakdown). Treat as unassigned
          // so it appears in the diagnostic banner and the gap is surfaced.
          const resolvedGroupName = groups.find((g) => g.id === targetGroupId)?.name ?? null;
          unassignedPortfolios.push({
            id: p.id, name: p.name, type: p.type, typeLabel: canonicalPortfolioClass(p),
            currentValue: value, snapshotDate: latest.asOfDate ?? null,
            entityName: p.entityId ? (entityNameMap.get(p.entityId) ?? null) : null,
            note: resolvedGroupName ? `linked to "${resolvedGroupName}" (consolidated — not a member group)` : `linked to unknown group ${targetGroupId}`,
            valuationSource, priceDate, valuationStale,
          });
          targetGroupId = primaryGroupId || null;
          if (!targetGroupId) continue;
          gd = groupData.get(targetGroupId);
          if (!gd) continue;
        }

        // Skip exact duplicates: same group + type + name + entity.
        // Include entityId for non-MF types so the same fund held by multiple family
        // members in the same group is counted separately (matches Dashboard logic).
        const entityPart = p.type === "MUTUAL_FUND" ? "" : (p.entityId || "");
        const dedupKey = `${targetGroupId}:${p.type}:${p.name.trim().toLowerCase()}:${entityPart}`;
        if (seenPortfolioKey.has(dedupKey)) continue;
        seenPortfolioKey.add(dedupKey);

        gd.current += value;
        // Alternatives are broken down by subcategory (portfolios.category) so
        // the Family Summary mirrors the Wealth Register report structure.
        // Portfolios without a category fall under "Alternatives (uncategorized)".
        let assetType = p.type;
        let label = canonicalPortfolioClass(p);
        if (p.type === "ALTERNATIVES") {
          const cat = ((p as any).category || "").trim();
          assetType = `ALTERNATIVES::${cat || "Uncategorized"}`;
          label = cat ? `Alternatives — ${cat}` : "Alternatives (uncategorized)";
        }
        const existing = gd.assets.find((a) => a.type === assetType);
        if (existing) existing.value += value;
        else gd.assets.push({ type: assetType, label, value });

        // IRR: cascade through the most reliable annualized metrics first.
        // 1. rSI from snapshot (stated IRR/CAGR since inception on statement)
        let portfolioIrr: number | null = safeSnapshotIrr(p.type, latest.rSI);
        // 2. r1y / r3y from snapshot — explicitly annualized period returns.
        //    Prefer these over a holdings aggregate for MF/DE/PMS where statements
        //    may not carry rSI but do carry period returns.
        if (portfolioIrr == null && SNAPSHOT_IRR_TYPES.has(p.type)) {
          const r1y = (latest as any).r1y as number | null | undefined;
          const r3y = (latest as any).r3y as number | null | undefined;
          if (r1y != null && Math.abs(r1y) <= 500) portfolioIrr = r1y;
          else if (r3y != null && Math.abs(r3y) <= 500) portfolioIrr = r3y;
        }
        // 3. Per-holding IRR (Wealth Register imports) then aggregate.
        //    For MUTUAL_FUND: skip the non-annualized aggregate total-return fallback —
        //    it gives multi-year cumulative P&L which looks like a massively inflated
        //    annual return (e.g. 42% total over 3 yrs != 42% p.a.).
        if (portfolioIrr == null && SNAPSHOT_IRR_TYPES.has(p.type)) {
          const hlds = mfHoldings ?? selectedHoldings;
          const holdingIrr = weightedIrr(hlds.map((h) => ({ irr: h.irr, value: h.currentValue })));
          if (holdingIrr != null) {
            portfolioIrr = holdingIrr;
          } else if (p.type !== "MUTUAL_FUND") {
            // For non-MF types (DE, LRS, PMS, etc.) the aggregate simple return is still
            // informative since holdings are typically single-purchase positions.
            const sumCost = hlds.reduce((s, h) => s + (h.purchaseValue ?? 0), 0);
            const sumCurr = hlds.reduce((s, h) => s + (h.currentValue ?? 0), 0);
            if (sumCost > 0 && sumCurr > 0) {
              const ret = ((sumCurr - sumCost) / sumCost) * 100;
              portfolioIrr = Math.abs(ret) <= IRR_SANITY_CAP ? ret : null;
            }
          }
          // For MUTUAL_FUND: try ISIN → AMFI scheme code → mutual_fund_data.return1y.
          // CAS-imported holdings store the ISIN in rawRowJson.isin.  The AMFI NAV map
          // (already cached at startup) provides ISIN→schemeCode lookup.  We then query
          // mutual_fund_data (populated whenever a user looks up a fund in MF Research)
          // for per-scheme 1-year returns and value-weight them.
          if (portfolioIrr == null && p.type === "MUTUAL_FUND" && hlds.length > 0) {
            try {
              const navMap = await fetchAmfiCurrentNavs();
              const isinToCode = new Map<string, string>();
              for (const [code, entry] of navMap) {
                if (entry.isinGrowth && entry.isinGrowth !== "-") isinToCode.set(entry.isinGrowth, code);
                if (entry.isinDiv && entry.isinDiv !== "-") isinToCode.set(entry.isinDiv, code);
              }
              const schemeCodes = hlds
                .map((h) => { const isin = (h.rawRowJson as any)?.isin; return isin ? isinToCode.get(isin) ?? null : null; })
                .filter((c): c is string => !!c);
              if (schemeCodes.length > 0) {
                const mfRows = await storage.getMutualFundDataBySchemeCodes(schemeCodes);
                const byCode = new Map(mfRows.map((r) => [r.schemeCode!, r]));
                const weighted = hlds.map((h) => {
                  const isin = (h.rawRowJson as any)?.isin;
                  const code = isin ? isinToCode.get(isin) ?? null : null;
                  const row = code ? byCode.get(code) ?? null : null;
                  return { irr: row?.return1y ?? null, value: h.currentValue };
                });
                portfolioIrr = weightedIrr(weighted);
              }
            } catch { /* ignore — returns null if lookup fails */ }
          }
        }

        gd.portfolios.push({
          id: p.id, name: p.name, type: p.type, typeLabel: label,
          currentValue: value, investedValue: 0, gain: 0, gainPct: 0,
          snapshotDate: latest.asOfDate ?? null,
          entityName: p.entityId ? (entityNameMap.get(p.entityId) ?? null) : null,
          irr: portfolioIrr,
          valuationSource,
          priceDate,
          valuationStale,
        });
      }

      // Helper: resolve target group for an item that has an entityId.
      // Falls back when the entity maps to a stale/deleted or consolidated
      // group id so that value is never silently dropped from family totals.
      const resolveGroupForEntity = makeResolveGroupForEntity(entityNameMap, memberMap, groupData);

      // Private investments: group by entity → group membership, fallback to Ashok
      const ashokGroup = nonConsolidatedGroups.find((g) => g.name.toLowerCase().includes("ashok")) ?? nonConsolidatedGroups[0];
      const ashokFallbackId = ashokGroup?.id ?? "";

      // Bucket private investments per group
      const piByGroup = new Map<string, number>();
      for (const pi of privInv) {
        const val = rowValue("PRIVATE_INVESTMENT", pi);
        if (!val) continue;
        const gid = resolveGroupForEntity(pi.entityId, ashokFallbackId);
        if (!gid) continue;
        piByGroup.set(gid, (piByGroup.get(gid) ?? 0) + val);
      }
      for (const [gid, total] of piByGroup) {
        const gd = groupData.get(gid);
        if (!gd) continue;
        gd.current += total;
        const ex = gd.assets.find((a) => a.type === "PRIVATE_INVESTMENT");
        if (ex) ex.value += total; else gd.assets.push({ type: "PRIVATE_INVESTMENT", label: "Private Investments", value: total });
        const piIrr = weightedIrr(privInv.filter((pi) => resolveGroupForEntity(pi.entityId, ashokFallbackId) === gid).map((pi) => ({ irr: pi.irr, value: rowValue("PRIVATE_INVESTMENT", pi) })));
        gd.portfolios.push({ id: `synthetic-priv-inv-${gid}`, name: "Private Investments", type: "PRIVATE_INVESTMENT", typeLabel: "Private Investments", currentValue: total, investedValue: 0, gain: 0, gainPct: 0, snapshotDate: null, entityName: null, irr: piIrr });
      }

      // Bucket PE funds per group (by entityId of the fund LP)
      const peByGroup = new Map<string, number>();
      for (const pef of peFs) {
        const val = rowValue("PRIVATE_EQUITY", pef);
        if (!val) continue;
        const gid = resolveGroupForEntity(pef.entityId, ashokFallbackId);
        if (!gid) continue;
        peByGroup.set(gid, (peByGroup.get(gid) ?? 0) + val);
      }
      for (const [gid, total] of peByGroup) {
        const gd = groupData.get(gid);
        if (!gd) continue;
        gd.current += total;
        const ex = gd.assets.find((a) => a.type === "PRIVATE_EQUITY");
        if (ex) ex.value += total; else gd.assets.push({ type: "PRIVATE_EQUITY", label: "Private Equity", value: total });
        const peIrr = weightedIrr(peFs.filter((pef) => resolveGroupForEntity(pef.entityId, ashokFallbackId) === gid).map((pef) => ({ irr: pef.irr, value: rowValue("PRIVATE_EQUITY", pef) })));
        gd.portfolios.push({ id: `synthetic-pe-${gid}`, name: "Private Equity Funds", type: "PRIVATE_EQUITY", typeLabel: "Private Equity", currentValue: total, investedValue: 0, gain: 0, gainPct: 0, snapshotDate: null, entityName: null, irr: peIrr });
      }

      // Debt funds, insurance, fixed income, promoter/IIFL/cash/STF, real estate:
      // distribute per-record by entity tag (entityId FK, or entityName for equity
      // line buckets); untagged rows fall back to the Ashok/primary group.
      if (ashokGroup) {
        // Group rows by target family group and emit one synthetic portfolio per group.
        const distribute = <T,>(
          rows: T[],
          getGid: (row: T) => string,
          getValue: (row: T) => number,
          assetType: string,
          label: string,
          syntheticName: string,
          irrOf: (rows: T[]) => number | null,
        ) => {
          const { byGroup, droppedValue } = bucketRowsByGroup(rows, getGid, getValue, groupData);
          // Invariant: with the fallback-aware resolvers every non-zero row lands
          // in an existing group. A non-zero droppedValue means a regression is
          // silently dropping value from the family totals — surface it loudly.
          if (droppedValue > 0) {
            console.error(`[family-summary] INVARIANT VIOLATION: ${assetType} bucketing dropped ₹${droppedValue} (rows resolved to group ids missing from groupData)`);
          }
          for (const [gid, groupRows] of byGroup) {
            const gd = groupData.get(gid);
            if (!gd) continue;
            const total = groupRows.reduce((s, r) => s + getValue(r), 0);
            if (!total) continue;
            gd.current += total;
            const ex = gd.assets.find((a) => a.type === assetType);
            if (ex) ex.value += total; else gd.assets.push({ type: assetType, label, value: total });
            gd.portfolios.push({ id: `synthetic-${assetType.toLowerCase()}-${gid}`, name: syntheticName, type: assetType, typeLabel: label, currentValue: total, investedValue: 0, gain: 0, gainPct: 0, snapshotDate: null, entityName: null, irr: irrOf(groupRows) });
          }
        };
        // entityName (free-text, equity_line_holdings) → groupId with fallback.
        // Only honors mapped ids that exist in groupData — stale member rows
        // pointing at deleted groups would otherwise silently drop value.
        const resolveGroupForName = makeResolveGroupForName(memberMap, groupData, ashokFallbackId);

        // Debt funds — entityId FK
        distribute(dfs, (d) => resolveGroupForEntity(d.entityId, ashokFallbackId), (d) => rowValue("DEBT_FUND", d),
          "DEBT_FUND_DIRECT", "Debt Funds", "Debt Funds",
          (rows) => weightedIrr(rows.map((d) => {
            // 1. YTM — forward-looking annualized yield (best metric)
            if (d.ytm != null) return { irr: d.ytm, value: d.currentValue };
            // 2. Annualized CAGR from purchaseDate (mirrors computeAnnualizedIRR in DebtFunds.tsx)
            if (d.purchaseDate && d.investedAmount && d.investedAmount > 0 && d.currentValue > 0) {
              const t0 = new Date(d.purchaseDate).getTime();
              if (!isNaN(t0)) {
                const years = (Date.now() - t0) / (365.25 * 24 * 3600 * 1000);
                if (years > 0.01) {
                  const cagr = (Math.pow(d.currentValue / d.investedAmount, 1 / years) - 1) * 100;
                  return { irr: cagr, value: d.currentValue };
                }
              }
            }
            // 3. 1-year trailing return (Groww-sourced, annualized)
            if (d.return1y != null) return { irr: d.return1y, value: d.currentValue };
            return { irr: null, value: d.currentValue };
          })));

        // Fixed income — entityId FK
        distribute(fiItems, (f: any) => resolveGroupForEntity(f.entityId, ashokFallbackId), (f: any) => rowValue("FIXED_INCOME", f),
          "FIXED_INCOME_DIRECT", "Fixed Income", "Fixed Income",
          (rows) => weightedIrr(rows.map((f: any) => {
            const cv = f.currentValue ?? 0;
            // 1. couponRate (stored as text like "8.5" or "8.5%")
            const raw = f.couponRate;
            if (raw != null) {
              const parsed = parseFloat(String(raw).replace("%", "").trim());
              if (!isNaN(parsed) && parsed > 0) return { irr: parsed, value: cv };
            }
            // 2. Simple return from total purchasePrice vs currentValue
            if (f.purchasePrice && f.purchasePrice > 0 && cv > 0) {
              return { irr: ((cv - f.purchasePrice) / f.purchasePrice) * 100, value: cv };
            }
            // 3. Simple return from face value (faceValuePerUnit × quantity) vs currentValue
            if (f.faceValuePerUnit && f.faceValuePerUnit > 0 && f.quantity && f.quantity > 0 && cv > 0) {
              const faceTotal = f.faceValuePerUnit * f.quantity;
              if (faceTotal > 0) return { irr: ((cv - faceTotal) / faceTotal) * 100, value: cv };
            }
            return { irr: null, value: cv };
          })));

        // Promoter / IIFL / STF are equity-line rows. Bank Cash comes from the
        // canonical account register with entityId, with name fallback only for
        // genuinely unconverted legacy rows.
        const lineIrr = (rows: any[]) => weightedIrr(rows.map((h) => {
          const currentValue = h.currentValue ?? 0;
          if (h.irrPct != null) return { irr: h.irrPct, value: currentValue };
          const purchaseValue = h.purchaseValue ?? 0;
          if (purchaseValue <= 0 || currentValue <= 0) return { irr: null, value: currentValue };
          if (h.purchaseDate) {
            const purchasedAt = new Date(h.purchaseDate).getTime();
            if (Number.isFinite(purchasedAt)) {
              const years = (Date.now() - purchasedAt) / (365.25 * 24 * 60 * 60 * 1000);
              if (years >= 0.1) {
                const annualized = (Math.pow(currentValue / purchaseValue, 1 / years) - 1) * 100;
                return { irr: Math.abs(annualized) <= IRR_SANITY_CAP ? annualized : null, value: currentValue };
              }
            }
          }
          const simpleReturn = ((currentValue - purchaseValue) / purchaseValue) * 100;
          return { irr: Math.abs(simpleReturn) <= IRR_SANITY_CAP ? simpleReturn : null, value: currentValue };
        }));
        distribute(promoterHoldings, (h: any) => resolveGroupForName(h.entityName), (h: any) => rowValue("PROMOTER", h),
          "PROMOTER", "Promoter Investments", "Promoter Investments", lineIrr);
        distribute(iiflHoldings, (h: any) => resolveGroupForName(h.entityName), (h: any) => rowValue("IIFL", h),
          "IIFL", "IIFL", "IIFL", lineIrr);
        distribute(cashHoldings, (h: any) => h.entityId
          ? resolveGroupForEntity(h.entityId, ashokFallbackId)
          : resolveGroupForName(h.entityName), (h: any) => rowValue("CASH", h),
          "BANK_CASH", "Bank Cash", "Bank Cash", () => 0);
        distribute(stfHoldings, (h: any) => resolveGroupForName(h.entityName), (h: any) => rowValue("STF", h),
          "SHORT_TERM_FUNDS", "Short Term Funds", "Short Term Funds", lineIrr);

        distribute(
          insurancePolicies.filter((policy) => familyCanonicalValue.has(`INSURANCE_INVESTMENT:${policy.id}`)),
          (policy) => resolveGroupForEntity(policy.entityId, ashokFallbackId),
          (policy) => rowValue("INSURANCE_INVESTMENT", policy),
          "INSURANCE_INVESTMENT",
          "Insurance Investments",
          "Insurance Investments",
          () => 0,
        );

        // Real estate — entityId FK
        distribute(realEstate, (p: any) => resolveGroupForEntity(p.entityId, ashokFallbackId), (p: any) => rowValue("REAL_ESTATE", p),
          "REAL_ESTATE", "Real Estate", "Real Estate",
          (rows) => weightedIrr(rows.map((prop: any) => {
            const cost = prop.purchasePrice;
            const curr = prop.currentValue;
            if (!cost || cost <= 0 || !curr || curr <= 0) return { irr: null, value: curr ?? 0 };
            let cagr: number;
            if (prop.purchaseDate) {
              const years = (Date.now() - new Date(prop.purchaseDate).getTime()) / (365.25 * 24 * 60 * 60 * 1000);
              cagr = years >= 0.1 ? (Math.pow(curr / cost, 1 / years) - 1) * 100
                                  : ((curr - cost) / cost) * 100;
            } else {
              cagr = ((curr - cost) / cost) * 100;
            }
            return { irr: Math.abs(cagr) <= IRR_SANITY_CAP ? cagr : null, value: curr };
          })));
      }

      const result = nonConsolidatedGroups.map((g) => {
        const gd = groupData.get(g.id) ?? { invested: 0, current: 0, assets: [] as AssetEntry[], portfolios: [] as PortfolioRow[] };
        const gain = gd.current - gd.invested;
        const gainPct = gd.invested > 0 ? (gain / gd.invested) * 100 : 0;
        return { ...g, totalInvested: gd.invested, totalCurrent: gd.current, gain, gainPct, assets: gd.assets.sort((a, b) => b.value - a.value), portfolios: gd.portfolios.sort((a, b) => b.currentValue - a.currentValue) };
      });

      const consolidatedAssetMap = new Map<string, AssetEntry>();
      for (const r of result) for (const a of r.assets) { const ex = consolidatedAssetMap.get(a.type); if (ex) ex.value += a.value; else consolidatedAssetMap.set(a.type, { ...a }); }
      const consolidatedAssets = Array.from(consolidatedAssetMap.values()).sort((a, b) => b.value - a.value);

      const consolidated = groups.find((g) => g.isConsolidated);
      const consolidatedTotal = result.reduce((s, r) => s + r.totalCurrent, 0);
      const consolidatedInvested = result.reduce((s, r) => s + r.totalInvested, 0);
      const marketPricedRows = [
        ...result.flatMap((group) => group.portfolios),
        ...unassignedPortfolios,
      ].filter((portfolio) => portfolio.valuationSource);
      res.json({
        groups: result,
        consolidated: consolidated ? { ...consolidated, totalInvested: consolidatedInvested, totalCurrent: consolidatedTotal, gain: consolidatedTotal - consolidatedInvested, gainPct: consolidatedInvested > 0 ? ((consolidatedTotal - consolidatedInvested) / consolidatedInvested) * 100 : 0, assets: consolidatedAssets, portfolios: [] } : null,
        unassigned: unassignedPortfolios,
        priceFreshness: {
          eligiblePortfolios: marketPricedRows.length,
          cachedPortfolios: marketPricedRows.filter((p) => p.valuationSource === "cached").length,
          mixedPortfolios: marketPricedRows.filter((p) => p.valuationSource === "mixed").length,
          statementPortfolios: marketPricedRows.filter((p) => p.valuationSource === "statement").length,
          staleCachedPortfolios: marketPricedRows.filter((p) => p.valuationStale && p.valuationSource !== "statement").length,
          latestMarketPriceAt: latestValuationDate(marketPricedRows.map((p) => p.priceDate)),
          refreshPending: false,
        },
        bankCashCurrencyWarning: excludedBankCashCurrencies.length
          ? `Bank balances in ${excludedBankCashCurrencies.join(", ")} were excluded because no INR conversion rate was available.`
          : null,
      });
    } catch (e: any) { console.error("[family-summary]", e); res.status(500).json({ error: e.message }); }
  });

  app.patch("/api/family-groups/:id", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { name, color, displayOrder } = req.body;
      const updated = await storage.updateFamilyGroup(req.params.id, tenantId, { name, color, displayOrder });
      if (!updated) { res.status(404).json({ error: "not found" }); return; }
      res.json(updated);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/family-groups/:id", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      // Protect core seed groups and any consolidated group from deletion
      const group = await storage.getFamilyGroups(tenantId).then((gs) => gs.find((g) => g.id === req.params.id));
      if (!group) { res.status(404).json({ error: "not found" }); return; }
      const PROTECTED_NAMES = ["ashok hiremath family", "supriya hiremath", "varun hiremath", "hiremath family consolidated"];
      if (group.isConsolidated || PROTECTED_NAMES.includes(group.name.toLowerCase())) {
        res.status(403).json({ error: "Core family groups cannot be deleted." }); return;
      }
      await storage.deleteFamilyGroup(req.params.id, tenantId);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.post("/api/family-groups/:id/members", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { entityName } = req.body;
      if (!entityName) { res.status(400).json({ error: "entityName required" }); return; }
      const groups = await storage.getFamilyGroups(tenantId);
      if (!groups.find((g) => g.id === req.params.id)) { res.status(404).json({ error: "group not found" }); return; }
      await storage.addFamilyGroupMember(req.params.id, tenantId, entityName);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/family-groups/:id/members/:entityName", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const entityName = decodeURIComponent(req.params.entityName);
      await storage.removeFamilyGroupMember(req.params.id, tenantId, entityName);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // PATCH /api/portfolios/:id/family-group — override which family group a portfolio belongs to
  app.patch("/api/portfolios/:id/family-group", requireAuth, async (req, res) => {
    try {
      const tenantId = await resolveActiveTenantId(req, res); if (!tenantId) return;
      if (!await checkTenantRole(req, res, tenantId, "analyst")) return;
      const { familyGroupId } = req.body; // null to clear
      await storage.setPortfolioFamilyGroup(req.params.id, tenantId, familyGroupId ?? null);
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });

  // ── MF Reconciliation routes (task #94) ──────────────────────────────────
  registerMfReconciliationRoutes(app, requireAuth, getUserId);
  registerResearchReportRoutes(app);

  // Prices and market classifications refresh once per Indian business day at
  // 4:15 PM IST. Normal page requests only consume the persisted result.
  if (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "development") {
    startEndOfDayScheduler(async () => {
      await loadPersistedLiveQuotes();
      const now = new Date();
      if (!shouldRunEndOfDayRefresh(now, lastMarketRefreshDate)) return;
      const lockClient = await pool.connect();
      let lockHeld = false;
      let lockClientFailure: Error | null = null;
      // A checked-out pg client is temporarily no longer protected by the
      // pool-level error listener. The database may recycle that connection
      // while this scheduler is doing slower network work; consume the client
      // error so it cannot become an unhandled EventEmitter exception.
      const onLockClientError = (error: Error) => {
        lockClientFailure = error;
        console.error("[eod-market-data] Advisory-lock database connection was recycled:", error.message);
      };
      lockClient.on("error", onLockClientError);
      try {
        const lockResult = await lockClient.query(
          "SELECT pg_try_advisory_lock(hashtext($1)) AS acquired",
          [LIVE_QUOTE_DB_CACHE_KEY],
        );
        lockHeld = lockResult.rows[0]?.acquired === true;
        if (!lockHeld) return;

        // Re-read the durable state after acquiring the global lock. Another
        // application instance may have completed today's run moments ago.
        const persisted = await storage.getSystemCache(LIVE_QUOTE_DB_CACHE_KEY);
        if (persisted) {
          try {
            const parsed = JSON.parse(persisted.value) as PersistedDailyQuotes;
            lastMarketRefreshDate = parsed.resolverVersion === LIVE_QUOTE_RESOLVER_VERSION
              ? parsed.attemptedMarketDate || parsed.marketDate || null
              : null;
            lastCompletedQuoteDate = parsed.completedMarketDate || parsed.marketDate || null;
            lastCompletedNavDate = parsed.navCompletedMarketDate || null;
          } catch { /* malformed cache is replaced by this run */ }
        }
        const lockedNow = new Date();
        if (!shouldRunEndOfDayRefresh(lockedNow, lastMarketRefreshDate)) return;

        const marketDate = getMarketClock(lockedNow).dateKey;
        console.log(`[eod-market-data] Starting closing refresh for ${marketDate}`);
        // Claim today's one allowed attempt before any network call. A process
        // crash or provider outage therefore cannot create a retry storm.
        await saveClosingQuoteSnapshot(marketDate, false, false);

        const discovery = await discoverAndPersistUnresolvedIndianSecurities().catch((err: any) => {
          console.error("[security-discovery] Automatic identity resolution failed:", err?.message || err);
          return { attempted: 0, resolved: 0 };
        });
        if (discovery.attempted) {
          console.log(`[security-discovery] resolved ${discovery.resolved}/${discovery.attempted} unresolved names`);
        }
        const quoteResult = await refreshClosingQuoteSnapshot().catch((err: any) => {
          console.error("[eod-market-data] Quote refresh failed:", err?.message || err);
          return { ok: false as const, fetched: 0, expected: 0, equityUpdates: [] };
        });
        const quotesComplete = quoteResult.ok && (
          quoteResult.expected === 0 || quoteResult.fetched === quoteResult.expected
        );
        // Commit fetched prices before slower NAV/classification work so a
        // restart cannot lose them after today's attempt was claimed.
        await saveClosingQuoteSnapshot(marketDate, quotesComplete, false);

        await Promise.all(quoteResult.equityUpdates.map(async (update) => {
          await storage.updateEquityLineHolding(update.id, {
            marketPrice: update.marketPrice,
            currentValue: update.currentValue,
          }).catch((err: any) => {
            console.error(`[eod-market-data] Equity bucket update failed for ${update.id}:`, err?.message || err);
          });
        }));

        let navCompleted = false;
        const navCount = await fetchAmfiCurrentNavs({ forceRefresh: true }).then((navs) => {
          navCompleted = navs.size > 0;
          return navs.size;
        }).catch((err: any) => {
            console.error("[eod-market-data] AMFI refresh failed:", err?.message || err);
            return 0;
          });

        const allPortfolios = await storage.getPortfolios();
        const tenantIds = Array.from(new Set(
          allPortfolios.map((portfolio: any) => portfolio.tenantId).filter(Boolean),
        )) as string[];
        for (const tenantId of tenantIds) {
          try {
            const data = await runClassificationFetch(tenantId);
            classificationCacheByTenant.set(tenantId, { data, timestamp: Date.now() });
            await storage.setSystemCache(
              `${CLASSIFICATION_DB_CACHE_KEY}:${tenantId}`,
              JSON.stringify(data),
            );
          } catch (err: any) {
            console.error(`[eod-market-data] Classification refresh failed for tenant ${tenantId}:`, err?.message || err);
          }
        }

        // attemptedMarketDate is durable even when a provider is unavailable:
        // one closing attempt per business day, then statement/older values.
        await saveClosingQuoteSnapshot(marketDate, quotesComplete, navCompleted);
        console.log(
          `[eod-market-data] Closing refresh complete: ${quoteResult.fetched}/${quoteResult.expected} quotes, ${navCount} NAVs, ${tenantIds.length} tenant classifications`,
        );
      } finally {
        let releaseFailure = lockClientFailure;
        if (lockHeld && !lockClientFailure) {
          try {
            await lockClient.query(
              "SELECT pg_advisory_unlock(hashtext($1))",
              [LIVE_QUOTE_DB_CACHE_KEY],
            );
          } catch (error) {
            releaseFailure = error instanceof Error ? error : new Error(String(error));
          }
        }
        lockClient.removeListener("error", onLockClientError);
        lockClient.release(releaseFailure || lockClientFailure || undefined);
      }
    });
  }

  return httpServer;
}
