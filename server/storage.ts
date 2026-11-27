import { db } from "./db";
import { activeStockTransactionPredicate } from "./direct-stock-removal";
// Union of the global pool and a drizzle transaction handle. Methods that
// accept an optional tx can participate in withTenantDbContext transactions.
export type DbClient = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];
import { eq, desc, and, or, ilike, sql, isNull, inArray, getTableColumns } from "drizzle-orm";
import { reviewedInvestecSnapshot, reviewedInvestecHolding } from "./reviewed-investec-nav";
import { reviewedTriveniSnapshot } from "./reviewed-triveni-continuity";
import { reviewedVarunPurchaseCost } from "./reviewed-varun-purchase-cost";
import { reviewedGmrHolding, projectReviewedGmrHistory } from "./reviewed-gmr-history";
import { projectReviewedPatelHistory, projectReviewedSiemensHistory, projectReviewedSouthIndianBankHistory, projectReviewedZeeHistory, projectReviewedIolHistory } from "./reviewed-patel-history";
import { projectReviewedAstecIsins } from "./reviewed-astec-isin-swap";
import { projectReviewedAstecNiftySale } from "./reviewed-astec-nifty-sale";
import { projectReviewedAstecBhartiHistory } from "./reviewed-astec-bharti-history";
import { projectReviewedAstecEnteroHistory } from "./reviewed-astec-entero-history";
import { projectReviewedAshokEnteroHistory } from "./reviewed-ashok-entero-history";
import {
  users, type User, type InsertUser,
  passwordResetTokens, type PasswordResetToken,
  groups, groupMembers, type Group, type GroupMember, type InsertGroup, type InsertGroupMember,
  entities, entityAliases, type Entity, type EntityAlias, type InsertEntity, type InsertEntityAlias,
  portfolios, type Portfolio, type InsertPortfolio,
  snapshots, type Snapshot, type InsertSnapshot,
  equityHoldings, type EquityHolding, type InsertEquityHolding,
  companies, type Company, type InsertCompany,
  notes, type Note, type InsertNote,
  peers, type Peer, type InsertPeer,
  catalysts, type Catalyst, type InsertCatalyst,
  triggers, type Trigger, type InsertTrigger,
  decisions, type Decision, type InsertDecision,
  watchlist, type WatchlistItem, type InsertWatchlistItem,
  screenerPins, type ScreenerPin, type InsertScreenerPin,
  themes, type Theme, type InsertTheme,
  themeCompanies, type ThemeCompany, type InsertThemeCompany,
  themeSources, type ThemeSource, type InsertThemeSource,
  mutualFundData, type MutualFundData, type InsertMutualFundData,
  privateInvestments, type PrivateInvestment, type InsertPrivateInvestment,
  privateEquityFunds, type PrivateEquityFund, type InsertPrivateEquityFund,
  simulationPortfolios, type SimulationPortfolio, type InsertSimulationPortfolio,
  simulationHoldings, type SimulationHolding, type InsertSimulationHolding,
  mfPortfolioSnapshots, type MfPortfolioSnapshot, type InsertMfPortfolioSnapshot,
  mfSnapshotFunds, type MfSnapshotFund, type InsertMfSnapshotFund,
  mfPerformanceTrackers, type MfPerformanceTracker, type InsertMfPerformanceTracker,
  mfPerformanceCheckpoints, type MfPerformanceCheckpoint, type InsertMfPerformanceCheckpoint,
  pmsCashFlows, type PmsCashFlow, type InsertPmsCashFlow,
  manualAssetCashFlows,
  pmsIndustrySchemes, type PmsIndustryScheme, type InsertPmsIndustryScheme,
  pmsSchemeOverrides, type PmsSchemeOverride, type InsertPmsSchemeOverride,
  peIndustryFunds, type PeIndustryFund, type InsertPeIndustryFund,
  goals, type Goal, type InsertGoal,
  stressScenarios, type StressScenario, type InsertStressScenario,
  rebalanceTargets, type RebalanceTarget, type InsertRebalanceTarget,
  auditEvents, type AuditEvent, type InsertAuditEvent,
  pmsChurn, type PmsChurn, type InsertPmsChurn,
  aiInsights, type AiInsight, type InsertAiInsight,
  debtFunds, type DebtFund, type InsertDebtFund,
  insurancePolicies, insurancePolicyDocuments, type InsurancePolicy, type InsertInsurancePolicy, type InsurancePolicyDocument,
  aiForecasts, type AiForecast, type InsertAiForecast,
  realEstateProperties, realEstateSellers, realEstateDocuments,
  type RealEstateProperty, type InsertRealEstateProperty, type RealEstateSeller, type InsertRealEstateSeller, type RealEstateDocument,
  equityLineHoldings, type EquityLineHolding, type InsertEquityLineHolding,
  fixedIncomeHoldings, type FixedIncomeHolding, type InsertFixedIncomeHolding,
  researchedEquities,
  mfManagerHistory, type MfManagerHistory, type InsertMfManagerHistory,
  appSettings,
  manualPortfolios, type ManualPortfolio, type InsertManualPortfolio,
  manualTransactions, type ManualTransaction, type InsertManualTransaction,
  tradeTransactions, type TradeTransaction, type InsertTradeTransaction,
  systemCache,
  tenants, type Tenant, type InsertTenant,
  profiles, type Profile, type InsertProfile,
  tenantMembers, type TenantMember, type InsertTenantMember,
  tenantInvitations, type TenantInvitation, type InsertTenantInvitation,
  tenantSettings, type TenantSettings, type InsertTenantSettings,
  auditLogs, type AuditLog, type InsertAuditLog,
  sifMaster, type SifMaster, type InsertSifMaster,
  sifNavHistory, type SifNavHistory, type InsertSifNavHistory,
  sifHoldingsDisclosure, type SifHoldingsDisclosure, type InsertSifHoldingsDisclosure,
  sifDisclosureEvent, type SifDisclosureEvent, type InsertSifDisclosureEvent,
  sifManagerHistory, type SifManagerHistory, type InsertSifManagerHistory,
  statementAttachments,
  familyGroups, type FamilyGroup, type InsertFamilyGroup,
  familyGroupMembers, type FamilyGroupMember, type InsertFamilyGroupMember,
} from "@shared/schema";
import { assertStockLedgerMutation, assertStoredStockHoldingWrite, assertStockContainerRemoval } from "./stock-history-locks";
import { invitRecords } from "@shared/schema";
import { invitTradeCashFlows } from "./invit-performance";

type UserIdFilter = string | string[];

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  listAllUsers(): Promise<User[]>;
  updateUserPassword(id: string, hashedPassword: string): Promise<void>;
  updateUserEmail(id: string, email: string | null): Promise<void>;
  createPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<PasswordResetToken>;
  getValidPasswordResetToken(tokenHash: string): Promise<PasswordResetToken | undefined>;
  markPasswordResetTokenUsed(id: string): Promise<void>;
  deleteUser(id: string): Promise<void>;

  createGroup(name: string, createdBy: string): Promise<Group>;
  getGroups(userId: string): Promise<(Group & { memberCount: number; role: string })[]>;
  getGroup(id: string): Promise<Group | undefined>;
  getGroupMembers(groupId: string): Promise<(GroupMember & { username: string })[]>;
  addGroupMember(groupId: string, userId: string, role?: string): Promise<GroupMember>;
  removeGroupMember(groupId: string, userId: string): Promise<void>;
  deleteGroup(id: string): Promise<void>;
  getVisibleUserIds(userId: string): Promise<string[]>;

  getAppSetting<T = unknown>(key: string): Promise<T | null>;
  setAppSetting<T = unknown>(key: string, value: T): Promise<void>;

  getEntities(userId?: UserIdFilter, tenantId?: string, tx?: DbClient): Promise<Entity[]>;
  deduplicateEntities(): Promise<number>;
  backfillEntityTenantIds(): Promise<number>;
  createEntity(entity: InsertEntity, tx?: DbClient): Promise<Entity>;
  updateEntitySecureFields(id: string, fields: { panNumber?: string | null; dateOfBirth?: string | null }): Promise<Entity | undefined>;
  getEntityAliases(tx?: DbClient): Promise<EntityAlias[]>;
  createEntityAlias(alias: InsertEntityAlias): Promise<EntityAlias>;
  deleteEntityAlias(id: string): Promise<void>;
  getPortfolios(userId?: UserIdFilter, tenantId?: string, tx?: DbClient): Promise<Portfolio[]>;
  getPortfolio(id: string): Promise<Portfolio | undefined>;
  getPortfolioForTenant(id: string, tenantId: string, tx?: DbClient): Promise<Portfolio | undefined>;
  getPortfoliosByType(type: string, userId?: UserIdFilter): Promise<Portfolio[]>;
  createPortfolio(portfolio: InsertPortfolio, tx?: DbClient): Promise<Portfolio>;
  updatePortfolio(id: string, data: Partial<InsertPortfolio>, tx?: DbClient): Promise<Portfolio | undefined>;
  deletePortfolio(id: string): Promise<void>;
  getSnapshots(): Promise<Snapshot[]>;
  getSnapshotsByUserIds(userIds: string[]): Promise<Snapshot[]>;
  getSnapshotsByTenantId(tenantId: string, tx?: DbClient): Promise<Snapshot[]>;
  getSnapshotsByPortfolio(portfolioId: string, tx?: DbClient): Promise<Snapshot[]>;
  getSnapshot(id: string): Promise<Snapshot | undefined>;
  createSnapshot(snapshot: InsertSnapshot, tx?: DbClient): Promise<Snapshot>;
  updateSnapshotReturns(id: string, returns: { r1m?: number | null; r3m?: number | null; r1y?: number | null; r3y?: number | null; r5y?: number | null; rSI?: number | null }): Promise<void>;
  deleteSnapshot(id: string): Promise<void>;
  saveStatementAttachment(snapshotId: string, fileName: string, mimeType: string, fileData: Buffer, tx?: DbClient): Promise<void>;
  getStatementAttachment(snapshotId: string): Promise<{ fileName: string; mimeType: string; fileData: Buffer } | null>;
  hasStatementAttachment(snapshotId: string): Promise<boolean>;
  getHolding(id: string): Promise<EquityHolding | undefined>;
  getHoldingsBySnapshot(snapshotId: string, tx?: DbClient): Promise<EquityHolding[]>;
  getHoldingsByCompanyName(companyName: string): Promise<EquityHolding[]>;
  createHolding(holding: InsertEquityHolding, tx?: DbClient): Promise<EquityHolding>;
  createHoldings(holdings: InsertEquityHolding[], tx?: DbClient): Promise<EquityHolding[]>;
  updateHolding(id: string, data: Partial<InsertEquityHolding>, tx?: DbClient): Promise<EquityHolding | undefined>;
  deleteHolding(id: string, tx?: DbClient): Promise<void>;
  updateSnapshotTotalValue(id: string, totalValue: number, tx?: DbClient): Promise<void>;
  getCompanies(): Promise<Company[]>;
  getCompany(id: string): Promise<Company | undefined>;
  searchCompanies(query: string): Promise<Company[]>;
  createCompany(company: InsertCompany): Promise<Company>;
  updateCompany(id: string, data: Partial<InsertCompany>): Promise<Company | undefined>;
  getNotesByCompany(companyId: string, tenantId?: string): Promise<Note | undefined>;
  upsertNote(note: InsertNote): Promise<Note>;
  getPeersByCompany(companyId: string): Promise<Peer[]>;
  getPeer(id: string): Promise<Peer | undefined>;
  createPeer(peer: InsertPeer): Promise<Peer>;
  updatePeer(id: string, data: Partial<InsertPeer>): Promise<Peer | undefined>;
  deletePeer(id: string): Promise<void>;
  getCatalystsByCompany(companyId: string, tenantId: string): Promise<Catalyst[]>;
  getCatalyst(id: string): Promise<Catalyst | undefined>;
  createCatalyst(catalyst: InsertCatalyst): Promise<Catalyst>;
  updateCatalyst(id: string, data: Partial<InsertCatalyst>): Promise<Catalyst | undefined>;
  deleteCatalyst(id: string): Promise<void>;
  getTriggersByCompany(companyId: string, tenantId: string): Promise<Trigger[]>;
  getTrigger(id: string): Promise<Trigger | undefined>;
  createTrigger(trigger: InsertTrigger): Promise<Trigger>;
  updateTrigger(id: string, data: Partial<InsertTrigger>): Promise<Trigger | undefined>;
  deleteTrigger(id: string): Promise<void>;
  getDecisions(userId?: UserIdFilter, tenantId?: string): Promise<Decision[]>;
  getDecision(id: string): Promise<Decision | undefined>;
  getDecisionsByCompany(companyId: string, tenantId: string): Promise<Decision[]>;
  createDecision(decision: InsertDecision): Promise<Decision>;
  updateDecision(id: string, data: Partial<InsertDecision>): Promise<Decision | undefined>;
  getWatchlist(userId?: UserIdFilter, tenantId?: string): Promise<WatchlistItem[]>;
  getWatchlistItem(id: string): Promise<WatchlistItem | undefined>;
  addToWatchlist(item: InsertWatchlistItem): Promise<WatchlistItem>;
  updateWatchlistItem(id: string, data: Partial<InsertWatchlistItem>): Promise<WatchlistItem | undefined>;
  removeFromWatchlist(id: string): Promise<void>;
  getScreenerPins(tenantId: string, userId: string): Promise<ScreenerPin[]>;
  upsertScreenerPin(pin: InsertScreenerPin): Promise<ScreenerPin>;
  removeScreenerPin(tenantId: string, userId: string, ticker: string): Promise<void>;
  getThemes(userId?: UserIdFilter, tenantId?: string): Promise<Theme[]>;
  getTheme(id: string): Promise<Theme | undefined>;
  createTheme(theme: InsertTheme): Promise<Theme>;
  updateTheme(id: string, data: Partial<InsertTheme>): Promise<Theme | undefined>;
  getThemeCompanies(themeId: string): Promise<ThemeCompany[]>;
  createThemeCompany(tc: InsertThemeCompany): Promise<ThemeCompany>;
  getThemeSources(themeId: string): Promise<ThemeSource[]>;
  createThemeSource(ts: InsertThemeSource): Promise<ThemeSource>;
  getMutualFundData(companyId: string): Promise<MutualFundData | undefined>;
  getMutualFundDataBySchemeCodes(codes: string[]): Promise<Pick<MutualFundData, "schemeCode" | "return1y" | "return3y">[]>;
  getAllMutualFundData(): Promise<MutualFundData[]>;
  getMutualFundSchemeNames(): Promise<{ name: string; schemeCode: string | null }[]>;
  upsertMutualFundData(data: InsertMutualFundData): Promise<MutualFundData>;
  getResearchedEquityIds(userId?: UserIdFilter, tenantId?: string): Promise<string[]>;
  addResearchedEquity(companyId: string, userId?: string, tenantId?: string): Promise<void>;
  removeResearchedEquity(companyId: string, userId?: string, tenantId?: string): Promise<void>;
  getMfManagerHistory(companyId: string): Promise<MfManagerHistory[]>;
  upsertMfManagerCurrent(companyId: string, managerName: string, startDate: string | null, source: string): Promise<void>;
  addMfManagerHistoryEntry(data: InsertMfManagerHistory): Promise<MfManagerHistory>;
  deleteMfManagerHistoryEntry(id: string): Promise<void>;
  getPrivateInvestments(userId?: UserIdFilter, tenantId?: string): Promise<PrivateInvestment[]>;
  getPrivateInvestment(id: string, tx?: DbClient): Promise<PrivateInvestment | undefined>;
  getPrivateInvestmentsByEntity(entityId: string): Promise<PrivateInvestment[]>;
  createPrivateInvestment(data: InsertPrivateInvestment): Promise<PrivateInvestment>;
  updatePrivateInvestment(id: string, data: Partial<InsertPrivateInvestment>): Promise<PrivateInvestment | undefined>;
  deletePrivateInvestment(id: string, tx?: DbClient): Promise<void>;
  deleteAllPrivateInvestments(tenantId: string, tx?: DbClient): Promise<number>;
  getPrivateEquityFunds(userId?: UserIdFilter, tenantId?: string, tx?: DbClient): Promise<PrivateEquityFund[]>;
  getPrivateEquityFund(id: string, tx?: DbClient): Promise<PrivateEquityFund | undefined>;
  getPrivateEquityFundsByEntity(entityId: string): Promise<PrivateEquityFund[]>;
  createPrivateEquityFund(data: InsertPrivateEquityFund, tx?: DbClient): Promise<PrivateEquityFund>;
  updatePrivateEquityFund(id: string, data: Partial<InsertPrivateEquityFund>, tx?: DbClient): Promise<PrivateEquityFund | undefined>;
  deletePrivateEquityFund(id: string, tenantId: string, tx?: DbClient): Promise<void>;
  deleteAllPrivateEquityFunds(tenantId: string): Promise<number>;
  getSimulationPortfolios(userId?: UserIdFilter, tenantId?: string): Promise<SimulationPortfolio[]>;
  getSimulationPortfolio(id: string): Promise<SimulationPortfolio | undefined>;
  createSimulationPortfolio(data: InsertSimulationPortfolio): Promise<SimulationPortfolio>;
  updateSimulationPortfolio(id: string, data: Partial<InsertSimulationPortfolio>): Promise<SimulationPortfolio | undefined>;
  deleteSimulationPortfolio(id: string): Promise<void>;
  getSimulationHoldings(portfolioId: string): Promise<SimulationHolding[]>;
  getSimulationHolding(id: string): Promise<SimulationHolding | undefined>;
  createSimulationHolding(data: InsertSimulationHolding): Promise<SimulationHolding>;
  updateSimulationHolding(id: string, data: Partial<InsertSimulationHolding>): Promise<SimulationHolding | undefined>;
  deleteSimulationHolding(id: string): Promise<void>;
  getMfPortfolioSnapshots(userId?: UserIdFilter, tenantId?: string): Promise<MfPortfolioSnapshot[]>;
  getMfPortfolioSnapshot(id: string): Promise<MfPortfolioSnapshot | undefined>;
  createMfPortfolioSnapshot(data: InsertMfPortfolioSnapshot): Promise<MfPortfolioSnapshot>;
  updateMfPortfolioSnapshot(id: string, data: Partial<InsertMfPortfolioSnapshot>): Promise<MfPortfolioSnapshot | undefined>;
  deleteMfPortfolioSnapshot(id: string): Promise<void>;
  getMfSnapshotFunds(snapshotId: string): Promise<MfSnapshotFund[]>;
  createMfSnapshotFunds(funds: InsertMfSnapshotFund[]): Promise<MfSnapshotFund[]>;
  getPmsCashFlows(portfolioId: string, tx?: DbClient): Promise<PmsCashFlow[]>;
  getPmsCashFlow(id: string): Promise<PmsCashFlow | undefined>;
  createPmsCashFlow(data: InsertPmsCashFlow, tx?: DbClient): Promise<PmsCashFlow>;
  getPmsCashFlow(id: string, tx?: DbClient): Promise<PmsCashFlow | undefined>;
  updatePmsCashFlow(id: string, data: Partial<InsertPmsCashFlow>, tx?: DbClient): Promise<PmsCashFlow | undefined>;
  deletePmsCashFlow(id: string, tx?: DbClient): Promise<void>;
  getPmsIndustrySchemes(): Promise<PmsIndustryScheme[]>;
  createPmsIndustryScheme(data: InsertPmsIndustryScheme): Promise<PmsIndustryScheme>;
  updatePmsIndustryScheme(id: string, data: Partial<InsertPmsIndustryScheme>): Promise<PmsIndustryScheme | undefined>;
  deletePmsIndustryScheme(id: string): Promise<void>;
  bulkUpsertPmsIndustrySchemes(schemes: InsertPmsIndustryScheme[]): Promise<PmsIndustryScheme[]>;
  getPmsSchemeOverrides(tenantId: string): Promise<PmsSchemeOverride[]>;
  upsertPmsSchemeOverride(data: InsertPmsSchemeOverride): Promise<PmsSchemeOverride>;
  deletePmsSchemeOverride(tenantId: string, portfolioId: string): Promise<void>;
  getPeIndustryFunds(): Promise<PeIndustryFund[]>;
  bulkUpsertPeIndustryFunds(funds: InsertPeIndustryFund[]): Promise<PeIndustryFund[]>;
  getGoals(userId?: UserIdFilter, tenantId?: string): Promise<Goal[]>;
  getGoal(id: string): Promise<Goal | undefined>;
  createGoal(data: InsertGoal): Promise<Goal>;
  updateGoal(id: string, data: Partial<InsertGoal>): Promise<Goal | undefined>;
  deleteGoal(id: string): Promise<void>;
  getStressScenarios(userId?: UserIdFilter, tenantId?: string): Promise<StressScenario[]>;
  getStressScenario(id: string): Promise<StressScenario | undefined>;
  createStressScenario(data: InsertStressScenario): Promise<StressScenario>;
  updateStressScenario(id: string, data: Partial<InsertStressScenario>): Promise<StressScenario | undefined>;
  deleteStressScenario(id: string): Promise<void>;
  getRebalanceTargets(userId?: UserIdFilter, tenantId?: string): Promise<RebalanceTarget[]>;
  getRebalanceTarget(id: string): Promise<RebalanceTarget | undefined>;
  createRebalanceTarget(data: InsertRebalanceTarget): Promise<RebalanceTarget>;
  updateRebalanceTarget(id: string, data: Partial<InsertRebalanceTarget>): Promise<RebalanceTarget | undefined>;
  deleteRebalanceTarget(id: string): Promise<void>;
  getAuditEvents(limit?: number, userId?: UserIdFilter, tenantId?: string): Promise<AuditEvent[]>;
  createAuditEvent(data: InsertAuditEvent): Promise<AuditEvent>;
  getDebtFunds(userId?: UserIdFilter, tenantId?: string): Promise<DebtFund[]>;
  getDebtFund(id: string, tx?: DbClient): Promise<DebtFund | undefined>;
  createDebtFund(data: InsertDebtFund): Promise<DebtFund>;
  updateDebtFund(id: string, data: Partial<InsertDebtFund>, tx?: DbClient): Promise<DebtFund | undefined>;
  deleteDebtFund(id: string, tx?: DbClient): Promise<void>;
  deleteAllDebtFunds(tenantId: string): Promise<number>;
  getMfPerformanceTrackers(userId?: UserIdFilter, tenantId?: string): Promise<MfPerformanceTracker[]>;
  getMfPerformanceTracker(id: string): Promise<MfPerformanceTracker | undefined>;
  createMfPerformanceTracker(data: InsertMfPerformanceTracker): Promise<MfPerformanceTracker>;
  updateMfPerformanceTracker(id: string, data: Partial<InsertMfPerformanceTracker>): Promise<MfPerformanceTracker | undefined>;
  deleteMfPerformanceTracker(id: string): Promise<void>;
  getMfPerformanceCheckpoints(trackerId: string): Promise<MfPerformanceCheckpoint[]>;
  getMfPerformanceCheckpoint(id: string): Promise<MfPerformanceCheckpoint | undefined>;
  createMfPerformanceCheckpoint(data: InsertMfPerformanceCheckpoint): Promise<MfPerformanceCheckpoint>;
  deleteMfPerformanceCheckpoint(id: string): Promise<void>;
  getPmsChurnByFy(fiscalYear: string): Promise<PmsChurn[]>;
  getPmsChurn(id: string): Promise<PmsChurn | undefined>;
  createPmsChurn(data: InsertPmsChurn): Promise<PmsChurn>;
  updatePmsChurn(id: string, data: Partial<InsertPmsChurn>): Promise<PmsChurn | undefined>;
  deletePmsChurn(id: string): Promise<void>;
  getFixedIncomeHoldings(userId?: UserIdFilter, tenantId?: string): Promise<FixedIncomeHolding[]>;
  getFixedIncomeHolding(id: string): Promise<FixedIncomeHolding | undefined>;
  createFixedIncomeHolding(data: InsertFixedIncomeHolding): Promise<FixedIncomeHolding>;
  updateFixedIncomeHolding(id: string, data: Partial<InsertFixedIncomeHolding>): Promise<FixedIncomeHolding | undefined>;
  deleteFixedIncomeHolding(id: string): Promise<void>;
  deleteAllFixedIncomeHoldings(tenantId: string): Promise<number>;
  getInsurancePolicies(userId?: UserIdFilter, tenantId?: string): Promise<InsurancePolicy[]>;
  getInsurancePolicy(id: string, tenantId: string): Promise<InsurancePolicy | undefined>;
  createInsurancePolicy(data: InsertInsurancePolicy, client?: DbClient): Promise<InsurancePolicy>;
  createAiForecast(data: InsertAiForecast): Promise<AiForecast>;
  getAiForecastsByTicker(tenantId: string, ticker: string, limit?: number): Promise<AiForecast[]>;
  updateInsurancePolicy(id: string, tenantId: string, data: Partial<InsertInsurancePolicy>, client?: DbClient): Promise<InsurancePolicy | undefined>;
  archiveInsurancePolicyForRenewal(id: string, tenantId: string, client?: DbClient): Promise<InsurancePolicy | undefined>;
  deleteInsurancePolicy(id: string, tenantId: string): Promise<boolean>;
  deleteAllInsurancePolicies(tenantId: string): Promise<number>;
  upsertInsurancePolicyDocument(policyId: string, tenantId: string, file: { fileName: string; mimeType: string; fileData: Buffer }, client?: DbClient): Promise<InsurancePolicyDocument>;
  getInsurancePolicyDocument(policyId: string, tenantId: string, client?: DbClient): Promise<InsurancePolicyDocument | undefined>;
  deleteInsurancePolicyDocument(policyId: string, tenantId: string, client?: DbClient): Promise<boolean>;
  getRealEstateProperties(userId?: UserIdFilter, tenantId?: string): Promise<RealEstateProperty[]>;
  getRealEstateProperty(id: string): Promise<RealEstateProperty | undefined>;
  createRealEstateProperty(data: InsertRealEstateProperty): Promise<RealEstateProperty>;
  updateRealEstateProperty(id: string, data: Partial<InsertRealEstateProperty>): Promise<RealEstateProperty | undefined>;
  deleteRealEstateProperty(id: string): Promise<void>;
  getRealEstateSellers(propertyId: string, tenantId: string, client?: DbClient): Promise<RealEstateSeller[]>;
  getRealEstateSeller(id: string, propertyId: string, tenantId: string, client?: DbClient): Promise<RealEstateSeller | undefined>;
  createRealEstateSeller(data: InsertRealEstateSeller, client?: DbClient): Promise<RealEstateSeller>;
  updateRealEstateSeller(id: string, propertyId: string, tenantId: string, data: Partial<InsertRealEstateSeller>, client?: DbClient): Promise<RealEstateSeller | undefined>;
  deleteRealEstateSeller(id: string, propertyId: string, tenantId: string, client?: DbClient): Promise<boolean>;
  getRealEstateDocuments(propertyId: string, tenantId: string, client?: DbClient): Promise<RealEstateDocument[]>;
  getRealEstateDocument(id: string, propertyId: string, tenantId: string, client?: DbClient): Promise<RealEstateDocument | undefined>;
  createRealEstateDocument(data: Omit<typeof realEstateDocuments.$inferInsert, "id" | "createdAt" | "updatedAt">, client?: DbClient): Promise<RealEstateDocument>;
  updateRealEstateDocument(id: string, propertyId: string, tenantId: string, data: Partial<typeof realEstateDocuments.$inferInsert>, client?: DbClient): Promise<RealEstateDocument | undefined>;
  deleteRealEstateDocument(id: string, propertyId: string, tenantId: string, client?: DbClient): Promise<boolean>;

  getEquityLineHoldings(bucket: string, userId?: UserIdFilter, tenantId?: string, tx?: DbClient): Promise<EquityLineHolding[]>;
  getEquityLineHolding(id: string, tx?: DbClient): Promise<EquityLineHolding | undefined>;
  createEquityLineHolding(data: InsertEquityLineHolding, tx?: DbClient): Promise<EquityLineHolding>;
  updateEquityLineHolding(id: string, data: Partial<InsertEquityLineHolding>, tx?: DbClient): Promise<EquityLineHolding | undefined>;
  deleteEquityLineHolding(id: string, tx?: DbClient): Promise<void>;
  deleteAllEquityLineHoldings(bucket: string, tenantId: string): Promise<number>;
  getAiInsights(tenantId?: string, limit?: number): Promise<AiInsight[]>;
  getAiInsightsByType(type: string, tenantId?: string): Promise<AiInsight[]>;
  getAiInsight(id: string): Promise<AiInsight | undefined>;
  createAiInsight(data: InsertAiInsight): Promise<AiInsight>;
  deleteAiInsight(id: string): Promise<void>;
  getManualPortfolios(userId?: string, tenantId?: string): Promise<ManualPortfolio[]>;
  getManualPortfolio(id: string): Promise<ManualPortfolio | undefined>;
  createManualPortfolio(data: InsertManualPortfolio): Promise<ManualPortfolio>;
  deleteManualPortfolio(id: string): Promise<void>;
  getManualTransactions(portfolioId: string, tx?: DbClient): Promise<ManualTransaction[]>;
  getManualTransaction(id: string): Promise<ManualTransaction | undefined>;
  createManualTransaction(data: InsertManualTransaction, tx?: DbClient): Promise<ManualTransaction>;
  deleteManualTransaction(id: string): Promise<void>;
  deleteManualTransactionsByPosition(portfolioId: string, positionKey: string): Promise<void>;
  getTradeTransactions(tenantId: string, tx?: DbClient, tenantPortfolios?: readonly Portfolio[]): Promise<TradeTransaction[]>;
  getTradeTransactionsBySwitchPair(tenantId: string, switchPairId: string, tx?: DbClient): Promise<TradeTransaction[]>;
  getTradeTransaction(id: string, tx?: DbClient): Promise<TradeTransaction | undefined>;
  createTradeTransaction(data: InsertTradeTransaction & { id?: string; createdAt?: Date }, tx?: DbClient): Promise<TradeTransaction>;
  deleteTradeTransaction(id: string, tx?: DbClient): Promise<void>;
  migrateNullUserIds(userId: string): Promise<void>;
  getSystemCache(key: string): Promise<{ value: string; updatedAt: Date } | undefined>;
  setSystemCache(key: string, value: string): Promise<void>;

  // ─── Tenants ─────────────────────────────────────────
  createTenant(data: InsertTenant): Promise<Tenant>;
  getTenant(id: string): Promise<Tenant | undefined>;
  getTenantBySlug(slug: string): Promise<Tenant | undefined>;
  getTenantsForUser(userId: string): Promise<(Tenant & { role: string; memberStatus: string })[]>;
  updateTenant(id: string, data: Partial<InsertTenant>): Promise<Tenant | undefined>;

  // ─── Profiles ─────────────────────────────────────────
  getProfile(userId: string): Promise<Profile | undefined>;
  upsertProfile(data: InsertProfile): Promise<Profile>;

  // ─── Tenant Members ───────────────────────────────────
  createTenantMember(data: InsertTenantMember): Promise<TenantMember>;
  getTenantMember(tenantId: string, userId: string): Promise<TenantMember | undefined>;
  getTenantMembers(tenantId: string): Promise<(TenantMember & { username: string })[]>;
  updateTenantMember(id: string, data: Partial<InsertTenantMember>): Promise<TenantMember | undefined>;
  deleteTenantMember(tenantId: string, userId: string): Promise<void>;

  // ─── Tenant Invitations ───────────────────────────────
  createTenantInvitation(data: InsertTenantInvitation): Promise<TenantInvitation>;
  getTenantInvitationByToken(token: string): Promise<TenantInvitation | undefined>;
  getTenantInvitations(tenantId: string): Promise<TenantInvitation[]>;
  updateTenantInvitation(id: string, data: Partial<InsertTenantInvitation>): Promise<TenantInvitation | undefined>;

  // ─── Tenant Settings ──────────────────────────────────
  getTenantSettings(tenantId: string): Promise<TenantSettings | undefined>;
  upsertTenantSettings(tenantId: string, settingsJson: unknown): Promise<TenantSettings>;

  // ─── Audit Logs ───────────────────────────────────────
  createAuditLog(data: InsertAuditLog): Promise<void>;
  getAuditLogs(tenantId: string, limit?: number): Promise<AuditLog[]>;

  // ─── SIF (Global / Public Reference Data) ─────────────
  getSifMasterList(options?: { includeInactive?: boolean }): Promise<SifMaster[]>;
  getSifMaster(id: string): Promise<SifMaster | undefined>;
  createSifMaster(data: InsertSifMaster): Promise<SifMaster>;
  updateSifMaster(id: string, data: Partial<InsertSifMaster>): Promise<SifMaster | undefined>;
  deleteSifMaster(id: string): Promise<void>;
  bulkUpsertSifMaster(rows: InsertSifMaster[]): Promise<SifMaster[]>;
  getSifNavHistory(sifId: string, from?: string, to?: string): Promise<SifNavHistory[]>;
  appendSifNavHistory(rows: InsertSifNavHistory[]): Promise<SifNavHistory[]>;
  getSifHoldingsDisclosure(sifId: string, asOf?: string): Promise<SifHoldingsDisclosure[]>;
  getSifHoldingsDisclosureDates(sifId: string): Promise<string[]>;
  replaceSifHoldingsDisclosure(sifId: string, asOfDate: string, rows: InsertSifHoldingsDisclosure[]): Promise<SifHoldingsDisclosure[]>;
  appendSifHoldingsDisclosure(rows: InsertSifHoldingsDisclosure[]): Promise<SifHoldingsDisclosure[]>;
  getSifDisclosureEvents(sifId: string): Promise<SifDisclosureEvent[]>;
  createSifDisclosureEvent(data: InsertSifDisclosureEvent): Promise<SifDisclosureEvent>;
  getSifManagerHistory(sifId: string): Promise<SifManagerHistory[]>;
  appendSifManagerHistory(data: InsertSifManagerHistory): Promise<SifManagerHistory>;

  getFamilyGroups(tenantId: string): Promise<FamilyGroup[]>;
  getFamilyGroupMembers(tenantId: string): Promise<FamilyGroupMember[]>;
  upsertFamilyGroup(data: InsertFamilyGroup): Promise<FamilyGroup>;
  updateFamilyGroup(id: string, tenantId: string, patch: Partial<Pick<FamilyGroup, "name" | "color" | "displayOrder">>): Promise<FamilyGroup | null>;
  deleteFamilyGroup(id: string, tenantId: string): Promise<void>;
  addFamilyGroupMember(groupId: string, tenantId: string, entityName: string): Promise<FamilyGroupMember>;
  removeFamilyGroupMember(groupId: string, tenantId: string, entityName: string): Promise<void>;
  setPortfolioFamilyGroup(portfolioId: string, tenantId: string, familyGroupId: string | null): Promise<void>;
}

function userIdWhere(col: any, userId?: UserIdFilter) {
  if (!userId) return undefined;
  if (Array.isArray(userId)) return inArray(col, userId);
  return eq(col, userId);
}

export class DatabaseStorage implements IStorage {
  // ─── Users ──────────────────────────────────────────
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }
  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user;
  }
  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(ilike(users.email, email));
    return user;
  }
  async createUser(user: InsertUser): Promise<User> {
    const [created] = await db.insert(users).values(user).returning();
    return created;
  }
  async listAllUsers(): Promise<User[]> {
    return db.select().from(users).orderBy(users.username);
  }
  async updateUserPassword(id: string, hashedPassword: string): Promise<void> {
    await db.update(users).set({ password: hashedPassword }).where(eq(users.id, id));
  }
  async updateUserEmail(id: string, email: string | null): Promise<void> {
    await db.update(users).set({ email }).where(eq(users.id, id));
  }
  async createPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<PasswordResetToken> {
    const [created] = await db.insert(passwordResetTokens)
      .values({ userId, tokenHash, expiresAt }).returning();
    return created;
  }
  async getValidPasswordResetToken(tokenHash: string): Promise<PasswordResetToken | undefined> {
    const [token] = await db.select().from(passwordResetTokens)
      .where(and(
        eq(passwordResetTokens.tokenHash, tokenHash),
        isNull(passwordResetTokens.usedAt),
        sql`${passwordResetTokens.expiresAt} > now()`,
      ));
    return token;
  }
  async markPasswordResetTokenUsed(id: string): Promise<void> {
    await db.update(passwordResetTokens).set({ usedAt: new Date() }).where(eq(passwordResetTokens.id, id));
  }
  async deleteUser(id: string): Promise<void> {
    await db.delete(users).where(eq(users.id, id));
  }

  // ─── Groups ─────────────────────────────────────────
  async createGroup(name: string, createdBy: string): Promise<Group> {
    const [group] = await db.insert(groups).values({ name, createdBy }).returning();
    await db.insert(groupMembers).values({ groupId: group.id, userId: createdBy, role: "admin" });
    return group;
  }
  async getGroups(userId: string): Promise<(Group & { memberCount: number; role: string })[]> {
    const memberships = await db.select().from(groupMembers).where(eq(groupMembers.userId, userId));
    if (memberships.length === 0) return [];
    const groupIds = memberships.map(m => m.groupId);
    const allGroups = await db.select().from(groups).where(inArray(groups.id, groupIds));
    const allMembers = await db.select().from(groupMembers).where(inArray(groupMembers.groupId, groupIds));
    return allGroups.map(g => ({
      ...g,
      memberCount: allMembers.filter(m => m.groupId === g.id).length,
      role: memberships.find(m => m.groupId === g.id)?.role || "member",
    }));
  }
  async getGroup(id: string): Promise<Group | undefined> {
    const [group] = await db.select().from(groups).where(eq(groups.id, id));
    return group;
  }
  async getGroupMembers(groupId: string): Promise<(GroupMember & { username: string })[]> {
    const members = await db.select().from(groupMembers).where(eq(groupMembers.groupId, groupId));
    const memberUserIds = members.map(m => m.userId);
    if (memberUserIds.length === 0) return [];
    const memberUsers = await db.select().from(users).where(inArray(users.id, memberUserIds));
    const userMap = new Map(memberUsers.map(u => [u.id, u.username]));
    return members.map(m => ({ ...m, username: userMap.get(m.userId) || "unknown" }));
  }
  async addGroupMember(groupId: string, userId: string, role = "member"): Promise<GroupMember> {
    const [member] = await db.insert(groupMembers).values({ groupId, userId, role }).returning();
    return member;
  }
  async removeGroupMember(groupId: string, userId: string): Promise<void> {
    await db.delete(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  }
  async deleteGroup(id: string): Promise<void> {
    await db.delete(groups).where(eq(groups.id, id));
  }
  async getVisibleUserIds(userId: string): Promise<string[]> {
    const memberships = await db.select().from(groupMembers).where(eq(groupMembers.userId, userId));
    if (memberships.length === 0) return [userId];
    const groupIds = memberships.map(m => m.groupId);
    const allMembers = await db.select().from(groupMembers).where(inArray(groupMembers.groupId, groupIds));
    const userIds = new Set(allMembers.map(m => m.userId));
    userIds.add(userId);
    return Array.from(userIds);
  }

  // ─── App Settings ────────────────────────────────────
  async getAppSetting<T = unknown>(key: string): Promise<T | null> {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key));
    if (!row) return null;
    try { return JSON.parse(row.valueJson) as T; } catch { return null; }
  }

  async setAppSetting<T = unknown>(key: string, value: T): Promise<void> {
    const valueJson = JSON.stringify(value);
    await db.insert(appSettings)
      .values({ key, valueJson, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { valueJson, updatedAt: new Date() } });
  }

  // ─── Entities ───────────────────────────────────────
  async getEntities(userId?: UserIdFilter, tenantId?: string, tx?: DbClient): Promise<Entity[]> {
    if (tenantId) return (tx ?? db).select().from(entities).where(eq(entities.tenantId, tenantId));
    const w = userIdWhere(entities.userId, userId);
    if (w) return db.select().from(entities).where(w);
    return db.select().from(entities);
  }
  async deduplicateEntities(): Promise<number> {
    // Find (name, tenant_id) groups that have more than one row and keep the
    // oldest one, re-pointing every FK before deleting the duplicates.
    const result = await db.execute(sql`
      WITH dupes AS (
        -- For each (name, tenant_id) group that has duplicates, find the winner
        -- (oldest created_at) and list the losers.
        SELECT
          winner.id   AS winner_id,
          loser.id    AS loser_id
        FROM entities loser
        JOIN (
          -- Pick the lexicographically smallest id as the canonical winner
          SELECT LOWER(name) AS lname, tenant_id, MIN(id) AS winner_id
          FROM entities
          GROUP BY LOWER(name), tenant_id
          HAVING COUNT(*) > 1
        ) grp ON LOWER(loser.name) = grp.lname
               AND (loser.tenant_id = grp.tenant_id
                    OR (loser.tenant_id IS NULL AND grp.tenant_id IS NULL))
               AND loser.id <> grp.winner_id
        JOIN entities winner ON winner.id = grp.winner_id
      )
      -- Re-point every FK table before deleting.
      , _fix_entity_aliases AS (
        UPDATE entity_aliases ea
        SET entity_id = d.winner_id
        FROM dupes d WHERE ea.entity_id = d.loser_id
        RETURNING ea.id
      )
      , _fix_portfolios AS (
        UPDATE portfolios p
        SET entity_id = d.winner_id
        FROM dupes d WHERE p.entity_id = d.loser_id
        RETURNING p.id
      )
      , _fix_holdings AS (
        UPDATE equity_holdings h
        SET entity_id = d.winner_id
        FROM dupes d WHERE h.entity_id = d.loser_id
        RETURNING h.id
      )
      , _fix_private_investments AS (
        UPDATE private_investments pi
        SET entity_id = d.winner_id
        FROM dupes d WHERE pi.entity_id = d.loser_id
        RETURNING pi.id
      )
      , _fix_private_equity_funds AS (
        UPDATE private_equity_funds pef
        SET entity_id = d.winner_id
        FROM dupes d WHERE pef.entity_id = d.loser_id
        RETURNING pef.id
      )
      , _fix_debt_funds AS (
        UPDATE debt_funds df
        SET entity_id = d.winner_id
        FROM dupes d WHERE df.entity_id = d.loser_id
        RETURNING df.id
      )
      , _fix_real_estate AS (
        UPDATE real_estate_properties re
        SET entity_id = d.winner_id
        FROM dupes d WHERE re.entity_id = d.loser_id
        RETURNING re.id
      )
      , _fix_insurance AS (
        UPDATE insurance_policies ip
        SET entity_id = d.winner_id
        FROM dupes d WHERE ip.entity_id = d.loser_id
        RETURNING ip.id
      )
      , _fix_fixed_income AS (
        UPDATE fixed_income_holdings fi
        SET entity_id = d.winner_id
        FROM dupes d WHERE fi.entity_id = d.loser_id
        RETURNING fi.id
      )
      DELETE FROM entities e
      USING dupes d
      WHERE e.id = d.loser_id
      RETURNING e.id
    `);
    const count = (result as any).rowCount ?? (result as any).length ?? 0;
    return count;
  }

  async backfillEntityTenantIds(): Promise<number> {
    // Self-heal: entities created before tenant-aware resolution have a null
    // tenant_id and become invisible to tenant-scoped reads (showing as "Not
    // linked"). Two passes — idempotent, only touches null tenant_id.

    // Pass 1: reattach via portfolio reference (entity already has holdings)
    const pass1 = await db.execute(sql`
      UPDATE entities e
      SET tenant_id = sub.tenant_id
      FROM (
        SELECT entity_id, MIN(tenant_id) AS tenant_id
        FROM portfolios
        WHERE entity_id IS NOT NULL AND tenant_id IS NOT NULL
        GROUP BY entity_id
        HAVING COUNT(DISTINCT tenant_id) = 1
      ) sub
      WHERE e.id = sub.entity_id AND e.tenant_id IS NULL
      RETURNING e.id
    `);

    // Pass 2: reattach via the creator's tenant membership (entity exists but
    // has no portfolios yet — e.g. a newly added family member)
    const pass2 = await db.execute(sql`
      UPDATE entities e
      SET tenant_id = tm.tenant_id
      FROM tenant_members tm
      WHERE e.user_id = tm.user_id
        AND e.tenant_id IS NULL
      RETURNING e.id
    `);

    const c1 = (pass1 as any).rowCount ?? (pass1 as any).length ?? 0;
    const c2 = (pass2 as any).rowCount ?? (pass2 as any).length ?? 0;
    return c1 + c2;
  }
  async createEntity(entity: InsertEntity, tx?: DbClient): Promise<Entity> {
    const [created] = await (tx ?? db).insert(entities).values(entity).returning();
    return created;
  }
  async updateEntitySecureFields(id: string, fields: { panNumber?: string | null; dateOfBirth?: string | null }): Promise<Entity | undefined> {
    const set: Record<string, string | null> = {};
    if (fields.panNumber !== undefined) set.panNumber = fields.panNumber;
    if (fields.dateOfBirth !== undefined) set.dateOfBirth = fields.dateOfBirth;
    if (Object.keys(set).length === 0) {
      const all = await db.select().from(entities).where(eq(entities.id, id));
      return all[0];
    }
    const [updated] = await db.update(entities).set(set).where(eq(entities.id, id)).returning();
    return updated;
  }
  async getEntityAliases(tx?: DbClient): Promise<EntityAlias[]> {
    return (tx ?? db).select().from(entityAliases);
  }
  async createEntityAlias(alias: InsertEntityAlias): Promise<EntityAlias> {
    const [created] = await db.insert(entityAliases).values(alias).returning();
    return created;
  }
  async deleteEntityAlias(id: string): Promise<void> {
    await db.delete(entityAliases).where(eq(entityAliases.id, id));
  }

  // ─── Portfolios ────────────────────────────────────
  async getPortfolios(userId?: UserIdFilter, tenantId?: string, tx?: DbClient): Promise<Portfolio[]> {
    const client = tx ?? db;
    if (tenantId) return client.select().from(portfolios).where(eq(portfolios.tenantId, tenantId)).orderBy(portfolios.createdAt);
    const w = userIdWhere(portfolios.userId, userId);
    if (w) return client.select().from(portfolios).where(w).orderBy(portfolios.createdAt);
    return client.select().from(portfolios).orderBy(portfolios.createdAt);
  }
  async getPortfolio(id: string): Promise<Portfolio | undefined> {
    const [p] = await db.select().from(portfolios).where(eq(portfolios.id, id));
    return p;
  }
  async getPortfolioForTenant(id: string, tenantId: string, tx?: DbClient): Promise<Portfolio | undefined> {
    const client = tx ?? db;
    const [portfolio] = await client
      .select()
      .from(portfolios)
      .where(and(eq(portfolios.id, id), eq(portfolios.tenantId, tenantId)));
    return portfolio;
  }
  async getPortfoliosByType(type: string, userId?: UserIdFilter): Promise<Portfolio[]> {
    const w = userIdWhere(portfolios.userId, userId);
    if (w) return db.select().from(portfolios).where(and(eq(portfolios.type, type), w)).orderBy(portfolios.name);
    return db.select().from(portfolios).where(eq(portfolios.type, type)).orderBy(portfolios.name);
  }
  async createPortfolio(portfolio: InsertPortfolio, tx?: DbClient): Promise<Portfolio> {
    const [created] = await (tx ?? db).insert(portfolios).values(portfolio).returning();
    return created;
  }
  async updatePortfolio(id: string, data: Partial<InsertPortfolio>, tx?: DbClient): Promise<Portfolio | undefined> {
    const [updated] = await (tx ?? db).update(portfolios).set(data).where(eq(portfolios.id, id)).returning();
    return updated;
  }
  async deletePortfolio(id: string): Promise<void> {
    await db.transaction(async tx => {
      const [portfolio] = await tx.select().from(portfolios).where(eq(portfolios.id, id));
      if (portfolio) await assertStockContainerRemoval(tx, portfolio);
      const childSnapshots = await tx.select().from(snapshots).where(eq(snapshots.portfolioId, id));
      for (const snap of childSnapshots) await tx.delete(equityHoldings).where(eq(equityHoldings.snapshotId, snap.id));
      await tx.delete(snapshots).where(eq(snapshots.portfolioId, id));
      await tx.delete(portfolios).where(eq(portfolios.id, id));
    });
  }

  // ─── Snapshots ──────────────────────────────────────
  async getSnapshots(): Promise<Snapshot[]> {
    return (await db.select().from(snapshots).orderBy(desc(snapshots.createdAt))).map(row => reviewedTriveniSnapshot(reviewedInvestecSnapshot(row)));
  }
  async getSnapshotsByPortfolio(portfolioId: string, tx?: DbClient): Promise<Snapshot[]> {
    return (await (tx ?? db).select().from(snapshots).where(eq(snapshots.portfolioId, portfolioId)).orderBy(desc(snapshots.createdAt))).map(row => reviewedTriveniSnapshot(reviewedInvestecSnapshot(row)));
  }
  async getSnapshot(id: string): Promise<Snapshot | undefined> {
    const [snap] = await db.select().from(snapshots).where(eq(snapshots.id, id));
    return snap ? reviewedTriveniSnapshot(reviewedInvestecSnapshot(snap)) : snap;
  }
  async createSnapshot(snapshot: InsertSnapshot, tx?: DbClient): Promise<Snapshot> {
    const [created] = await (tx ?? db).insert(snapshots).values(snapshot).returning();
    return created;
  }
  async updateSnapshotReturns(id: string, returns: { r1m?: number | null; r3m?: number | null; r1y?: number | null; r3y?: number | null; r5y?: number | null; rSI?: number | null }): Promise<void> {
    await db.update(snapshots).set({
      r1m: returns.r1m,
      r3m: returns.r3m,
      r1y: returns.r1y,
      r3y: returns.r3y,
      r5y: returns.r5y,
      rSI: returns.rSI,
    }).where(eq(snapshots.id, id));
  }
  async deleteSnapshot(id: string): Promise<void> {
    await db.transaction(async tx => {
      const [parent] = await tx.select({ portfolio: portfolios }).from(snapshots)
        .innerJoin(portfolios, eq(portfolios.id, snapshots.portfolioId)).where(eq(snapshots.id, id));
      if (parent) await assertStockContainerRemoval(tx, parent.portfolio, id);
      await tx.delete(equityHoldings).where(eq(equityHoldings.snapshotId, id));
      await tx.delete(statementAttachments).where(eq(statementAttachments.snapshotId, id));
      await tx.delete(snapshots).where(eq(snapshots.id, id));
    });
  }
  async saveStatementAttachment(snapshotId: string, fileName: string, mimeType: string, fileData: Buffer, tx?: DbClient): Promise<void> {
    const client = tx ?? db;
    await client.delete(statementAttachments).where(eq(statementAttachments.snapshotId, snapshotId));
    await client.insert(statementAttachments).values({ snapshotId, fileName, mimeType, fileData });
  }
  async getStatementAttachment(snapshotId: string): Promise<{ fileName: string; mimeType: string; fileData: Buffer } | null> {
    const [row] = await db.select({
      fileName: statementAttachments.fileName,
      mimeType: statementAttachments.mimeType,
      fileData: statementAttachments.fileData,
    }).from(statementAttachments).where(eq(statementAttachments.snapshotId, snapshotId));
    return row ?? null;
  }
  async hasStatementAttachment(snapshotId: string): Promise<boolean> {
    const [row] = await db.select({ id: statementAttachments.id })
      .from(statementAttachments).where(eq(statementAttachments.snapshotId, snapshotId));
    return !!row;
  }

  async getSnapshotsByUserIds(userIds: string[]): Promise<Snapshot[]> {
    if (userIds.length === 0) return [];
    const userPortfolios = await db
      .select({ id: portfolios.id })
      .from(portfolios)
      .where(inArray(portfolios.userId, userIds));
    if (userPortfolios.length === 0) return [];
    const portfolioIds = userPortfolios.map(p => p.id);
    return (await db
      .select()
      .from(snapshots)
      .where(inArray(snapshots.portfolioId, portfolioIds))
      .orderBy(desc(snapshots.createdAt))).map(row => reviewedTriveniSnapshot(reviewedInvestecSnapshot(row)));
  }

  async getSnapshotsByTenantId(tenantId: string, tx?: DbClient): Promise<Snapshot[]> {
    const client = tx ?? db;
    const tenantPortfolios = await client
      .select({ id: portfolios.id })
      .from(portfolios)
      .where(eq(portfolios.tenantId, tenantId));
    if (tenantPortfolios.length === 0) return [];
    const portfolioIds = tenantPortfolios.map(p => p.id);
    return (await client
      .select()
      .from(snapshots)
      .where(inArray(snapshots.portfolioId, portfolioIds))
      .orderBy(desc(snapshots.createdAt))).map(row => reviewedTriveniSnapshot(reviewedInvestecSnapshot(row)));
  }

  // ─── Holdings ───────────────────────────────────────
  async getHolding(id: string): Promise<EquityHolding | undefined> {
    const [holding] = await db.select().from(equityHoldings).where(and(eq(equityHoldings.id, id),
      sql`coalesce(${equityHoldings.rawRowJson}->>'__removedDirectStock', 'false') <> 'true'`));
    return holding ? reviewedGmrHolding(reviewedVarunPurchaseCost(reviewedInvestecHolding(holding))) : holding;
  }

  async getHoldingsBySnapshot(snapshotId: string, tx?: DbClient): Promise<EquityHolding[]> {
    const { projectReviewedCurrentHolding } = await import("./reviewed-current-holding");
    const { TRIVENI_CONTINUITY_SNAPSHOT, TRIVENI_ALLOTMENT_IDS, TRIVENI_RETAINED_IDS, restoreReviewedTriveniAllotments } = await import("./reviewed-triveni-continuity");
    const client = tx ?? db;
    let rows = await client.select().from(equityHoldings).where(eq(equityHoldings.snapshotId, snapshotId));
    if (snapshotId === TRIVENI_CONTINUITY_SNAPSHOT) {
      // Same portfolio only; normal tenant access/RLS remains in force.
      const [snapshot] = await client.select().from(snapshots).where(eq(snapshots.id, snapshotId));
      if (snapshot?.portfolioId) {
        const originals = await client.select({ holding: equityHoldings }).from(equityHoldings)
          .innerJoin(snapshots, eq(snapshots.id, equityHoldings.snapshotId))
          .where(and(eq(snapshots.portfolioId, snapshot.portfolioId),
            inArray(equityHoldings.id, [...TRIVENI_ALLOTMENT_IDS, ...TRIVENI_RETAINED_IDS])));
        rows = restoreReviewedTriveniAllotments(rows, originals.map(row => row.holding));
      }
    }
    return rows.map(row => projectReviewedCurrentHolding(row));
  }

  async getHoldingsByCompanyName(companyName: string): Promise<EquityHolding[]> {
    const allPortfolios = await db.select().from(portfolios);
    const mfPortfolios = allPortfolios.filter(p => p.type === "MUTUAL_FUND");
    if (mfPortfolios.length === 0) return [];

    const results: EquityHolding[] = [];
    for (const portfolio of mfPortfolios) {
      const snaps = await db.select().from(snapshots)
        .where(eq(snapshots.portfolioId, portfolio.id))
        .orderBy(desc(snapshots.createdAt))
        .limit(1);
      if (snaps.length > 0) {
        const holdings = await db.select().from(equityHoldings)
          .where(and(
            eq(equityHoldings.snapshotId, snaps[0].id),
            eq(equityHoldings.companyName, companyName)
          ));
        results.push(...holdings);
      }
    }
    return results;
  }
  async createHolding(holding: InsertEquityHolding, tx?: DbClient): Promise<EquityHolding> {
    const [created] = await this.createHoldings([holding], tx);
    return created;
  }
  async createHoldings(holdingsData: InsertEquityHolding[], tx?: DbClient): Promise<EquityHolding[]> {
    if (holdingsData.length === 0) return [];
    if (!tx) return db.transaction(inner => this.createHoldings(holdingsData, inner));
    const { assignInvestmentPositionIds } = await import("./investment-position-links");
    const linked = await assignInvestmentPositionIds(tx, holdingsData);
    return tx.insert(equityHoldings).values(linked).returning();
  }
  async updateHolding(id: string, data: Partial<InsertEquityHolding>, tx?: DbClient): Promise<EquityHolding | undefined> {
    if (!tx) return db.transaction(transaction => this.updateHolding(id, data, transaction));
    const [source] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, id));
    if (source) await assertStoredStockHoldingWrite(tx, source, data);
    const [updated] = await (tx ?? db).update(equityHoldings).set(data).where(eq(equityHoldings.id, id)).returning();
    return updated;
  }
  async deleteHolding(id: string, tx?: DbClient): Promise<void> {
    if (!tx) return db.transaction(transaction => this.deleteHolding(id, transaction));
    const [source] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, id));
    if (source) await assertStoredStockHoldingWrite(tx, source);
    await (tx ?? db).delete(equityHoldings).where(eq(equityHoldings.id, id));
  }
  async updateSnapshotTotalValue(id: string, totalValue: number, tx?: DbClient): Promise<void> {
    await (tx ?? db).update(snapshots).set({ totalValue }).where(eq(snapshots.id, id));
  }

  // ─── Companies ──────────────────────────────────────
  async getCompanies(): Promise<Company[]> {
    return db.select().from(companies).orderBy(companies.name);
  }
  async getCompany(id: string): Promise<Company | undefined> {
    const [company] = await db.select().from(companies).where(eq(companies.id, id));
    return company;
  }
  async searchCompanies(query: string): Promise<Company[]> {
    return db.select().from(companies)
      .where(ilike(companies.name, `%${query}%`))
      .limit(20);
  }
  async createCompany(company: InsertCompany): Promise<Company> {
    const [created] = await db.insert(companies).values(company).returning();
    return created;
  }
  async updateCompany(id: string, data: Partial<InsertCompany>): Promise<Company | undefined> {
    const [updated] = await db.update(companies).set(data).where(eq(companies.id, id)).returning();
    return updated;
  }

  // ─── Notes ──────────────────────────────────────────
  async getNotesByCompany(companyId: string, tenantId?: string): Promise<Note | undefined> {
    const condition = tenantId
      ? and(eq(notes.companyId, companyId), eq(notes.tenantId, tenantId))
      : eq(notes.companyId, companyId);
    const [note] = await db.select().from(notes).where(condition);
    return note;
  }
  async upsertNote(note: InsertNote): Promise<Note> {
    const existing = await this.getNotesByCompany(note.companyId, note.tenantId);
    if (existing) {
      const [updated] = await db.update(notes)
        .set({ ...note, updatedAt: new Date() })
        .where(and(eq(notes.id, existing.id), eq(notes.tenantId, note.tenantId)))
        .returning();
      return updated;
    }
    const [created] = await db.insert(notes).values(note).returning();
    return created;
  }

  // ─── Peers ────────────────────────────────────────────
  async getPeersByCompany(companyId: string): Promise<Peer[]> {
    return db.select().from(peers).where(eq(peers.companyId, companyId));
  }
  async getPeer(id: string): Promise<Peer | undefined> {
    const [row] = await db.select().from(peers).where(eq(peers.id, id));
    return row;
  }
  async createPeer(peer: InsertPeer): Promise<Peer> {
    const [created] = await db.insert(peers).values(peer).returning();
    return created;
  }
  async updatePeer(id: string, data: Partial<InsertPeer>): Promise<Peer | undefined> {
    const [updated] = await db.update(peers).set(data).where(eq(peers.id, id)).returning();
    return updated;
  }
  async deletePeer(id: string): Promise<void> {
    await db.delete(peers).where(eq(peers.id, id));
  }

  // ─── Catalysts ──────────────────────────────────────
  async getCatalystsByCompany(companyId: string, tenantId: string): Promise<Catalyst[]> {
    return db.select().from(catalysts)
      .where(and(eq(catalysts.companyId, companyId), eq(catalysts.tenantId, tenantId)));
  }
  async getCatalyst(id: string): Promise<Catalyst | undefined> {
    const [row] = await db.select().from(catalysts).where(eq(catalysts.id, id));
    return row;
  }
  async createCatalyst(catalyst: InsertCatalyst): Promise<Catalyst> {
    const [created] = await db.insert(catalysts).values(catalyst).returning();
    return created;
  }
  async updateCatalyst(id: string, data: Partial<InsertCatalyst>): Promise<Catalyst | undefined> {
    const [updated] = await db.update(catalysts).set(data).where(eq(catalysts.id, id)).returning();
    return updated;
  }
  async deleteCatalyst(id: string): Promise<void> {
    await db.delete(catalysts).where(eq(catalysts.id, id));
  }

  // ─── Triggers ───────────────────────────────────────
  async getTriggersByCompany(companyId: string, tenantId: string): Promise<Trigger[]> {
    return db.select().from(triggers)
      .where(and(eq(triggers.companyId, companyId), eq(triggers.tenantId, tenantId)));
  }
  async getTrigger(id: string): Promise<Trigger | undefined> {
    const [row] = await db.select().from(triggers).where(eq(triggers.id, id));
    return row;
  }
  async createTrigger(trigger: InsertTrigger): Promise<Trigger> {
    const [created] = await db.insert(triggers).values(trigger).returning();
    return created;
  }
  async updateTrigger(id: string, data: Partial<InsertTrigger>): Promise<Trigger | undefined> {
    const [updated] = await db.update(triggers).set(data).where(eq(triggers.id, id)).returning();
    return updated;
  }
  async deleteTrigger(id: string): Promise<void> {
    await db.delete(triggers).where(eq(triggers.id, id));
  }

  // ─── Decisions ──────────────────────────────────────
  async getDecisions(userId?: UserIdFilter, tenantId?: string): Promise<Decision[]> {
    if (tenantId) return db.select().from(decisions).where(eq(decisions.tenantId, tenantId)).orderBy(desc(decisions.createdAt));
    const w = userIdWhere(decisions.userId, userId);
    if (w) return db.select().from(decisions).where(w).orderBy(desc(decisions.createdAt));
    return db.select().from(decisions).orderBy(desc(decisions.createdAt));
  }
  async getDecisionsByCompany(companyId: string, tenantId: string): Promise<Decision[]> {
    return db.select().from(decisions)
      .where(and(eq(decisions.companyId, companyId), eq(decisions.tenantId, tenantId)))
      .orderBy(desc(decisions.createdAt));
  }
  async createDecision(decision: InsertDecision): Promise<Decision> {
    const [created] = await db.insert(decisions).values(decision).returning();
    return created;
  }
  async getDecision(id: string): Promise<Decision | undefined> {
    const [row] = await db.select().from(decisions).where(eq(decisions.id, id));
    return row;
  }
  async updateDecision(id: string, data: Partial<InsertDecision>): Promise<Decision | undefined> {
    const [updated] = await db.update(decisions).set(data).where(eq(decisions.id, id)).returning();
    return updated;
  }

  // ─── Watchlist ──────────────────────────────────────
  async getWatchlist(userId?: UserIdFilter, tenantId?: string): Promise<WatchlistItem[]> {
    if (tenantId) return db.select().from(watchlist).where(eq(watchlist.tenantId, tenantId)).orderBy(desc(watchlist.createdAt));
    const w = userIdWhere(watchlist.userId, userId);
    if (w) return db.select().from(watchlist).where(w).orderBy(desc(watchlist.createdAt));
    return db.select().from(watchlist).orderBy(desc(watchlist.createdAt));
  }
  async addToWatchlist(item: InsertWatchlistItem): Promise<WatchlistItem> {
    const [created] = await db.insert(watchlist).values(item).returning();
    return created;
  }
  async getWatchlistItem(id: string): Promise<WatchlistItem | undefined> {
    const [row] = await db.select().from(watchlist).where(eq(watchlist.id, id));
    return row;
  }
  async updateWatchlistItem(id: string, data: Partial<InsertWatchlistItem>): Promise<WatchlistItem | undefined> {
    const [updated] = await db.update(watchlist).set(data).where(eq(watchlist.id, id)).returning();
    return updated;
  }
  async removeFromWatchlist(id: string): Promise<void> {
    await db.delete(watchlist).where(eq(watchlist.id, id));
  }

  // ─── Screener Pins ──────────────────────────────────
  async getScreenerPins(tenantId: string, userId: string): Promise<ScreenerPin[]> {
    return db.select().from(screenerPins)
      .where(and(eq(screenerPins.tenantId, tenantId), eq(screenerPins.userId, userId)))
      .orderBy(desc(screenerPins.pinnedAt));
  }
  async upsertScreenerPin(pin: InsertScreenerPin): Promise<ScreenerPin> {
    const [row] = await db.insert(screenerPins).values(pin)
      .onConflictDoUpdate({
        target: [screenerPins.tenantId, screenerPins.userId, screenerPins.ticker],
        set: {
          name: pin.name ?? null,
          exchange: pin.exchange ?? null,
          country: pin.country ?? null,
          sector: pin.sector ?? null,
          currency: pin.currency ?? null,
        },
      })
      .returning();
    return row;
  }
  async removeScreenerPin(tenantId: string, userId: string, ticker: string): Promise<void> {
    await db.delete(screenerPins).where(and(
      eq(screenerPins.tenantId, tenantId),
      eq(screenerPins.userId, userId),
      eq(screenerPins.ticker, ticker),
    ));
  }

  // ─── Themes ─────────────────────────────────────────
  async getThemes(userId?: UserIdFilter, tenantId?: string): Promise<Theme[]> {
    if (tenantId) return db.select().from(themes).where(eq(themes.tenantId, tenantId)).orderBy(desc(themes.createdAt));
    const w = userIdWhere(themes.userId, userId);
    if (w) return db.select().from(themes).where(w).orderBy(desc(themes.createdAt));
    return db.select().from(themes).orderBy(desc(themes.createdAt));
  }
  async getTheme(id: string): Promise<Theme | undefined> {
    const [theme] = await db.select().from(themes).where(eq(themes.id, id));
    return theme;
  }
  async createTheme(theme: InsertTheme): Promise<Theme> {
    const [created] = await db.insert(themes).values(theme).returning();
    return created;
  }
  async updateTheme(id: string, data: Partial<InsertTheme>): Promise<Theme | undefined> {
    const [updated] = await db.update(themes).set({ ...data, updatedAt: new Date() }).where(eq(themes.id, id)).returning();
    return updated;
  }
  async getThemeCompanies(themeId: string): Promise<ThemeCompany[]> {
    return db.select().from(themeCompanies).where(eq(themeCompanies.themeId, themeId));
  }
  async createThemeCompany(tc: InsertThemeCompany): Promise<ThemeCompany> {
    const [created] = await db.insert(themeCompanies).values(tc).returning();
    return created;
  }
  async getThemeSources(themeId: string): Promise<ThemeSource[]> {
    return db.select().from(themeSources).where(eq(themeSources.themeId, themeId));
  }
  async createThemeSource(ts: InsertThemeSource): Promise<ThemeSource> {
    const [created] = await db.insert(themeSources).values(ts).returning();
    return created;
  }
  async getMutualFundData(companyId: string): Promise<MutualFundData | undefined> {
    const [data] = await db.select().from(mutualFundData).where(eq(mutualFundData.companyId, companyId));
    return data;
  }
  async getMutualFundDataBySchemeCodes(codes: string[]): Promise<Pick<MutualFundData, "schemeCode" | "return1y" | "return3y">[]> {
    if (!codes.length) return [];
    return db.select({ schemeCode: mutualFundData.schemeCode, return1y: mutualFundData.return1y, return3y: mutualFundData.return3y })
      .from(mutualFundData)
      .where(inArray(mutualFundData.schemeCode, codes));
  }
  async getAllMutualFundData(): Promise<MutualFundData[]> {
    return db.select().from(mutualFundData);
  }
  async getMutualFundSchemeNames(): Promise<{ name: string; schemeCode: string | null }[]> {
    return db.select({ name: companies.name, schemeCode: mutualFundData.schemeCode })
      .from(mutualFundData).innerJoin(companies, eq(mutualFundData.companyId, companies.id))
      .orderBy(companies.name);
  }
  async upsertMutualFundData(data: InsertMutualFundData): Promise<MutualFundData> {
    const existing = await this.getMutualFundData(data.companyId);
    if (existing) {
      const [updated] = await db.update(mutualFundData).set({ ...data, updatedAt: new Date() }).where(eq(mutualFundData.id, existing.id)).returning();
      return updated;
    }
    const [created] = await db.insert(mutualFundData).values(data).returning();
    return created;
  }
  async getResearchedEquityIds(userId?: UserIdFilter, tenantId?: string): Promise<string[]> {
    if (tenantId) {
      const rows = await db.select({ companyId: researchedEquities.companyId }).from(researchedEquities).where(eq(researchedEquities.tenantId, tenantId));
      return rows.map(r => r.companyId);
    }
    const w = userIdWhere(researchedEquities.userId, userId);
    if (w) {
      const rows = await db.select({ companyId: researchedEquities.companyId }).from(researchedEquities).where(w);
      return rows.map(r => r.companyId);
    }
    const rows = await db.select({ companyId: researchedEquities.companyId }).from(researchedEquities);
    return rows.map(r => r.companyId);
  }
  async addResearchedEquity(companyId: string, userId?: string, tenantId?: string): Promise<void> {
    if (!tenantId) throw new Error("A tenant is required to add a researched equity");
    const conditions = and(eq(researchedEquities.companyId, companyId), eq(researchedEquities.tenantId, tenantId));
    const existing = await db.select().from(researchedEquities).where(conditions);
    if (existing.length === 0) {
      await db.insert(researchedEquities).values({ companyId, userId: userId || null, tenantId });
    }
  }
  async removeResearchedEquity(companyId: string, userId?: string, tenantId?: string): Promise<void> {
    const conditions = tenantId
      ? and(eq(researchedEquities.companyId, companyId), eq(researchedEquities.tenantId, tenantId))
      : userId
        ? and(eq(researchedEquities.companyId, companyId), eq(researchedEquities.userId, userId))
        : eq(researchedEquities.companyId, companyId);
    await db.delete(researchedEquities).where(conditions);
  }
  // ─── MF Manager History ──────────────────────────────
  async getMfManagerHistory(companyId: string): Promise<MfManagerHistory[]> {
    return db.select().from(mfManagerHistory)
      .where(eq(mfManagerHistory.companyId, companyId))
      .orderBy(desc(mfManagerHistory.isCurrent), desc(mfManagerHistory.startDate));
  }
  async upsertMfManagerCurrent(companyId: string, managerName: string, startDate: string | null, source: string): Promise<void> {
    // Get existing history for this fund
    const existing = await db.select().from(mfManagerHistory).where(eq(mfManagerHistory.companyId, companyId));
    const currentEntries = existing.filter(e => e.isCurrent);
    const sameManager = currentEntries.find(e => e.managerName.toLowerCase().trim() === managerName.toLowerCase().trim());
    if (sameManager) {
      // Already tracked — update startDate if we now have one and didn't before
      if (startDate && !sameManager.startDate) {
        await db.update(mfManagerHistory).set({ startDate }).where(eq(mfManagerHistory.id, sameManager.id));
      }
      return;
    }
    // Manager changed — end all current entries
    if (currentEntries.length > 0) {
      const today = new Date().toISOString().split("T")[0];
      await db.update(mfManagerHistory)
        .set({ isCurrent: false, endDate: today })
        .where(and(eq(mfManagerHistory.companyId, companyId), eq(mfManagerHistory.isCurrent, true)));
    }
    // Insert new current entry
    await db.insert(mfManagerHistory).values({ companyId, managerName, startDate, endDate: null, isCurrent: true, source });
  }
  async addMfManagerHistoryEntry(data: InsertMfManagerHistory): Promise<MfManagerHistory> {
    if (data.isCurrent) {
      // Mark all existing current entries as ended
      const today = new Date().toISOString().split("T")[0];
      await db.update(mfManagerHistory)
        .set({ isCurrent: false, endDate: today })
        .where(and(eq(mfManagerHistory.companyId, data.companyId), eq(mfManagerHistory.isCurrent, true)));
    }
    const [row] = await db.insert(mfManagerHistory).values(data).returning();
    return row;
  }
  async deleteMfManagerHistoryEntry(id: string): Promise<void> {
    await db.delete(mfManagerHistory).where(eq(mfManagerHistory.id, id));
  }
  // ─── Private Investments ────────────────────────────
  async getPrivateInvestments(userId?: UserIdFilter, tenantId?: string): Promise<PrivateInvestment[]> {
    if (tenantId) return db.select().from(privateInvestments).where(eq(privateInvestments.tenantId, tenantId)).orderBy(desc(privateInvestments.createdAt));
    const w = userIdWhere(privateInvestments.userId, userId);
    if (w) return db.select().from(privateInvestments).where(w).orderBy(desc(privateInvestments.createdAt));
    return db.select().from(privateInvestments).orderBy(desc(privateInvestments.createdAt));
  }
  async getPrivateInvestment(id: string, tx: DbClient = db): Promise<PrivateInvestment | undefined> {
    const [inv] = await tx.select().from(privateInvestments).where(eq(privateInvestments.id, id));
    return inv;
  }
  async getPrivateInvestmentsByEntity(entityId: string): Promise<PrivateInvestment[]> {
    return db.select().from(privateInvestments).where(eq(privateInvestments.entityId, entityId)).orderBy(desc(privateInvestments.createdAt));
  }
  async createPrivateInvestment(data: InsertPrivateInvestment): Promise<PrivateInvestment> {
    const [created] = await db.insert(privateInvestments).values(data).returning();
    return created;
  }
  async updatePrivateInvestment(id: string, data: Partial<InsertPrivateInvestment>): Promise<PrivateInvestment | undefined> {
    const [updated] = await db.update(privateInvestments).set({ ...data, updatedAt: new Date() }).where(eq(privateInvestments.id, id)).returning();
    return updated;
  }
  async deletePrivateInvestment(id: string, tx: DbClient = db): Promise<void> {
    await tx.delete(privateInvestments).where(eq(privateInvestments.id, id));
  }
  async deleteAllPrivateInvestments(tenantId: string, tx: DbClient = db): Promise<number> {
    const rows = await tx.delete(privateInvestments).where(eq(privateInvestments.tenantId, tenantId)).returning({ id: privateInvestments.id });
    return rows.length;
  }
  // ─── Private Equity Funds ─────────────────────────────
  async getPrivateEquityFunds(userId?: UserIdFilter, tenantId?: string, tx: DbClient = db): Promise<PrivateEquityFund[]> {
    if (tenantId) return tx.select().from(privateEquityFunds).where(eq(privateEquityFunds.tenantId, tenantId)).orderBy(desc(privateEquityFunds.createdAt));
    const w = userIdWhere(privateEquityFunds.userId, userId);
    if (w) return tx.select().from(privateEquityFunds).where(w).orderBy(desc(privateEquityFunds.createdAt));
    return tx.select().from(privateEquityFunds).orderBy(desc(privateEquityFunds.createdAt));
  }
  async getPrivateEquityFund(id: string, tx: DbClient = db): Promise<PrivateEquityFund | undefined> {
    const [fund] = await tx.select().from(privateEquityFunds).where(eq(privateEquityFunds.id, id));
    return fund;
  }
  async getPrivateEquityFundsByEntity(entityId: string): Promise<PrivateEquityFund[]> {
    return db.select().from(privateEquityFunds).where(eq(privateEquityFunds.entityId, entityId)).orderBy(desc(privateEquityFunds.createdAt));
  }
  async createPrivateEquityFund(data: InsertPrivateEquityFund, tx: DbClient = db): Promise<PrivateEquityFund> {
    const [created] = await tx.insert(privateEquityFunds).values(data).returning();
    return created;
  }
  async updatePrivateEquityFund(id: string, data: Partial<InsertPrivateEquityFund>, tx: DbClient = db): Promise<PrivateEquityFund | undefined> {
    const [updated] = await tx.update(privateEquityFunds).set({ ...data, updatedAt: new Date() }).where(eq(privateEquityFunds.id, id)).returning();
    return updated;
  }
  async deletePrivateEquityFund(id: string, tenantId: string, tx: DbClient = db): Promise<void> {
    await tx.delete(privateEquityFunds).where(and(
      eq(privateEquityFunds.id, id),
      eq(privateEquityFunds.tenantId, tenantId),
    ));
  }
  async deleteAllPrivateEquityFunds(tenantId: string): Promise<number> {
    const rows = await db.delete(privateEquityFunds).where(eq(privateEquityFunds.tenantId, tenantId)).returning({ id: privateEquityFunds.id });
    return rows.length;
  }
  // ─── Simulation Portfolios ─────────────────────────────
  async getSimulationPortfolios(userId?: UserIdFilter, tenantId?: string): Promise<SimulationPortfolio[]> {
    if (tenantId) return db.select().from(simulationPortfolios).where(eq(simulationPortfolios.tenantId, tenantId)).orderBy(desc(simulationPortfolios.createdAt));
    const w = userIdWhere(simulationPortfolios.userId, userId);
    if (w) return db.select().from(simulationPortfolios).where(w).orderBy(desc(simulationPortfolios.createdAt));
    return db.select().from(simulationPortfolios).orderBy(desc(simulationPortfolios.createdAt));
  }
  async getSimulationPortfolio(id: string): Promise<SimulationPortfolio | undefined> {
    const [p] = await db.select().from(simulationPortfolios).where(eq(simulationPortfolios.id, id));
    return p;
  }
  async createSimulationPortfolio(data: InsertSimulationPortfolio): Promise<SimulationPortfolio> {
    const [created] = await db.insert(simulationPortfolios).values(data).returning();
    return created;
  }
  async updateSimulationPortfolio(id: string, data: Partial<InsertSimulationPortfolio>): Promise<SimulationPortfolio | undefined> {
    const [updated] = await db.update(simulationPortfolios).set({ ...data, updatedAt: new Date() }).where(eq(simulationPortfolios.id, id)).returning();
    return updated;
  }
  async deleteSimulationPortfolio(id: string): Promise<void> {
    await db.delete(simulationPortfolios).where(eq(simulationPortfolios.id, id));
  }
  // ─── Simulation Holdings ──────────────────────────────
  async getSimulationHoldings(portfolioId: string): Promise<SimulationHolding[]> {
    return db.select().from(simulationHoldings).where(eq(simulationHoldings.simulationPortfolioId, portfolioId)).orderBy(desc(simulationHoldings.createdAt));
  }
  async getSimulationHolding(id: string): Promise<SimulationHolding | undefined> {
    const [h] = await db.select().from(simulationHoldings).where(eq(simulationHoldings.id, id));
    return h;
  }
  async createSimulationHolding(data: InsertSimulationHolding): Promise<SimulationHolding> {
    const [created] = await db.insert(simulationHoldings).values(data).returning();
    return created;
  }
  async updateSimulationHolding(id: string, data: Partial<InsertSimulationHolding>): Promise<SimulationHolding | undefined> {
    const [updated] = await db.update(simulationHoldings).set(data).where(eq(simulationHoldings.id, id)).returning();
    return updated;
  }
  async deleteSimulationHolding(id: string): Promise<void> {
    await db.delete(simulationHoldings).where(eq(simulationHoldings.id, id));
  }
  // ─── MF Portfolio Snapshots ──────────────────────────
  async getMfPortfolioSnapshots(userId?: UserIdFilter, tenantId?: string): Promise<MfPortfolioSnapshot[]> {
    if (tenantId) return db.select().from(mfPortfolioSnapshots).where(eq(mfPortfolioSnapshots.tenantId, tenantId)).orderBy(desc(mfPortfolioSnapshots.createdAt));
    const w = userIdWhere(mfPortfolioSnapshots.userId, userId);
    if (w) return db.select().from(mfPortfolioSnapshots).where(w).orderBy(desc(mfPortfolioSnapshots.createdAt));
    return db.select().from(mfPortfolioSnapshots).orderBy(desc(mfPortfolioSnapshots.createdAt));
  }
  async getMfPortfolioSnapshot(id: string): Promise<MfPortfolioSnapshot | undefined> {
    const [s] = await db.select().from(mfPortfolioSnapshots).where(eq(mfPortfolioSnapshots.id, id));
    return s;
  }
  async createMfPortfolioSnapshot(data: InsertMfPortfolioSnapshot): Promise<MfPortfolioSnapshot> {
    const [created] = await db.insert(mfPortfolioSnapshots).values(data).returning();
    return created;
  }
  async updateMfPortfolioSnapshot(id: string, data: Partial<InsertMfPortfolioSnapshot>): Promise<MfPortfolioSnapshot | undefined> {
    const [updated] = await db.update(mfPortfolioSnapshots).set(data).where(eq(mfPortfolioSnapshots.id, id)).returning();
    return updated;
  }
  async deleteMfPortfolioSnapshot(id: string): Promise<void> {
    await db.delete(mfPortfolioSnapshots).where(eq(mfPortfolioSnapshots.id, id));
  }
  // ─── MF Snapshot Funds ──────────────────────────────
  async getMfSnapshotFunds(snapshotId: string): Promise<MfSnapshotFund[]> {
    return db.select().from(mfSnapshotFunds).where(eq(mfSnapshotFunds.snapshotId, snapshotId));
  }
  async createMfSnapshotFunds(funds: InsertMfSnapshotFund[]): Promise<MfSnapshotFund[]> {
    if (funds.length === 0) return [];
    return db.insert(mfSnapshotFunds).values(funds).returning();
  }
  // ─── PMS Cash Flows ──────────────────────────────────
  async getPmsCashFlows(portfolioId: string, tx?: DbClient): Promise<PmsCashFlow[]> {
    const client = tx ?? db;
    const native = await client.select().from(pmsCashFlows)
      .where(eq(pmsCashFlows.portfolioId, portfolioId)).orderBy(desc(pmsCashFlows.date));
    const [portfolio] = await client.select().from(portfolios).where(eq(portfolios.id, portfolioId));
    if (portfolio?.type === "ALTERNATIVES" && /^invits?$/i.test(portfolio.category || "") && portfolio.tenantId) {
      const [transactions, setup] = await Promise.all([
        client.select().from(tradeTransactions).where(and(eq(tradeTransactions.portfolioId, portfolioId),
          eq(tradeTransactions.tenantId, portfolio.tenantId))),
        client.select().from(invitRecords).where(and(eq(invitRecords.portfolioId, portfolioId),
          eq(invitRecords.tenantId, portfolio.tenantId))),
      ]);
      return [...native, ...invitTradeCashFlows(portfolio, transactions, setup)];
    }
    if (native.length) return native.map(row => ({
      ...row, pmsLedger: portfolio?.type === "PMS",
      fundGroupKey: portfolio?.type === "PMS"
        ? `${portfolio.name.trim().replace(/\s+/g, " ").toUpperCase()}::${portfolio.entityId || ""}::${String(portfolio.currency || "INR").toUpperCase()}` : row.fundGroupKey,
    }));
    const provenance = String(portfolio?.provenance || "");
    if (portfolio?.type !== "ALTERNATIVES" || !provenance.startsWith("fixed_income:")) return native;
    const sourceId = provenance.slice("fixed_income:".length);
    const source = await client.select().from(manualAssetCashFlows).where(and(
      eq(manualAssetCashFlows.tenantId, portfolio.tenantId!),
      eq(manualAssetCashFlows.assetClass, "FIXED_INCOME"),
      eq(manualAssetCashFlows.assetId, sourceId),
    )).orderBy(desc(manualAssetCashFlows.date));
    return source.map((row): PmsCashFlow => ({
      id: `fixed_income:${row.id}`,
      portfolioId,
      date: row.date,
      amount: Number(row.amount),
      grossAmount: row.grossAmount == null ? null : Number(row.grossAmount),
      withholdingTax: row.withholdingTax == null ? null : Number(row.withholdingTax),
      taxJurisdiction: null,
      type: row.type,
      financialYear: null,
      description: row.description,
      createdAt: row.createdAt,
      tenantId: row.tenantId,
      entityId: row.entityId,
      fundGroupKey: `${portfolio.name.trim().replace(/\s+/g, " ").toUpperCase()}::${portfolio.entityId || ""}::${String(portfolio.currency || "INR").toUpperCase()}`,
      currency: row.currency,
      sourceType: row.sourceType,
      evidenceReference: row.evidenceReference,
      evidenceMetadata: { projectedFrom: "FIXED_INCOME", sourceAssetId: sourceId, sourceCashFlowId: row.id },
      evidenceIdentity: row.entryKind === "ORIGINAL" ? `fixed_income:cash_flow:${row.id}` : null,
      entryKind: row.entryKind,
      supersedesId: row.supersedesId ? `fixed_income:${row.supersedesId}` : null,
      actorUserId: row.actorUserId,
    }));
  }
  async getPmsCashFlow(id: string, tx?: DbClient): Promise<PmsCashFlow | undefined> {
    const [row] = await (tx ?? db).select().from(pmsCashFlows).where(eq(pmsCashFlows.id, id));
    return row;
  }
  async createPmsCashFlow(data: InsertPmsCashFlow, tx?: DbClient): Promise<PmsCashFlow> {
    const [row] = await (tx ?? db).insert(pmsCashFlows).values(data).returning();
    return row;
  }
  async updatePmsCashFlow(id: string, data: Partial<InsertPmsCashFlow>, tx?: DbClient): Promise<PmsCashFlow | undefined> {
    if (!tx || !data.actorUserId) throw new Error("Cash-flow corrections require an authenticated tenant transaction");
    const [existing] = await tx.select().from(pmsCashFlows).where(eq(pmsCashFlows.id, id)).for("update");
    if (!existing) return undefined;
    if (existing.evidenceMetadata?.aifRecordId || existing.evidenceMetadata?.invitRecordId) throw Object.assign(new Error("Use the investment distribution workflow to correct its linked receipt and components atomically."), { status: 409 });
    const [successor] = await tx.select({ id: pmsCashFlows.id }).from(pmsCashFlows)
      .where(eq(pmsCashFlows.supersedesId, id)).limit(1);
    if (successor || existing.entryKind === "REVERSAL") {
      throw Object.assign(new Error("This entry has already been corrected or reversed. Refresh the ledger before editing again."), { status: 409 });
    }
    const { id: _id, createdAt: _createdAt, ...original } = existing;
    const [correction] = await tx.insert(pmsCashFlows).values({
      ...original,
      ...data,
      portfolioId: existing.portfolioId,
      tenantId: existing.tenantId,
      entityId: existing.entityId,
      fundGroupKey: existing.fundGroupKey,
      currency: existing.currency,
      entryKind: "CORRECTION",
      supersedesId: id,
      sourceType: "MANUAL",
      actorUserId: data.actorUserId,
    }).returning();
    return correction;
  }
  async deletePmsCashFlow(id: string, tx?: DbClient): Promise<void> {
    const [existing] = await (tx ?? db).select().from(pmsCashFlows).where(eq(pmsCashFlows.id, id));
    if (existing?.evidenceMetadata?.invitRecordId) throw Object.assign(new Error("Reverse the InvIT distribution in its review screen so cash and lot tax costs change together."), { status: 409 });
    await (tx ?? db).delete(pmsCashFlows).where(eq(pmsCashFlows.id, id));
  }
  // ─── PMS Industry Schemes ─────────────────────────────
  async getPmsIndustrySchemes(): Promise<PmsIndustryScheme[]> {
    return db.select().from(pmsIndustrySchemes).orderBy(desc(pmsIndustrySchemes.infoRatioSI));
  }
  async createPmsIndustryScheme(data: InsertPmsIndustryScheme): Promise<PmsIndustryScheme> {
    const [row] = await db.insert(pmsIndustrySchemes).values(data).returning();
    return row;
  }
  async updatePmsIndustryScheme(id: string, data: Partial<InsertPmsIndustryScheme>): Promise<PmsIndustryScheme | undefined> {
    const [updated] = await db.update(pmsIndustrySchemes).set({ ...data, updatedAt: new Date() }).where(eq(pmsIndustrySchemes.id, id)).returning();
    return updated;
  }
  async deletePmsIndustryScheme(id: string): Promise<void> {
    await db.delete(pmsIndustrySchemes).where(eq(pmsIndustrySchemes.id, id));
  }
  async bulkUpsertPmsIndustrySchemes(schemes: InsertPmsIndustryScheme[]): Promise<PmsIndustryScheme[]> {
    if (schemes.length === 0) return [];
    const results: PmsIndustryScheme[] = [];
    for (const scheme of schemes) {
      const existing = await db.select().from(pmsIndustrySchemes)
        .where(and(
          eq(pmsIndustrySchemes.strategyName, scheme.strategyName),
          eq(pmsIndustrySchemes.managerName, scheme.managerName),
        ));
      if (existing.length > 0) {
        const [updated] = await db.update(pmsIndustrySchemes)
          .set({ ...scheme, updatedAt: new Date() })
          .where(eq(pmsIndustrySchemes.id, existing[0].id))
          .returning();
        results.push(updated);
      } else {
        const [created] = await db.insert(pmsIndustrySchemes).values(scheme).returning();
        results.push(created);
      }
    }
    return results;
  }
  // ─── PMS Scheme Overrides (tenant-owned) ─────────────
  async getPmsSchemeOverrides(tenantId: string): Promise<PmsSchemeOverride[]> {
    return db.select().from(pmsSchemeOverrides).where(eq(pmsSchemeOverrides.tenantId, tenantId));
  }
  async upsertPmsSchemeOverride(data: InsertPmsSchemeOverride): Promise<PmsSchemeOverride> {
    const [row] = await db.insert(pmsSchemeOverrides)
      .values(data)
      .onConflictDoUpdate({
        target: [pmsSchemeOverrides.tenantId, pmsSchemeOverrides.portfolioId],
        set: { schemeId: data.schemeId, updatedAt: new Date() },
      })
      .returning();
    return row;
  }
  async deletePmsSchemeOverride(tenantId: string, portfolioId: string): Promise<void> {
    await db.delete(pmsSchemeOverrides).where(and(
      eq(pmsSchemeOverrides.tenantId, tenantId),
      eq(pmsSchemeOverrides.portfolioId, portfolioId),
    ));
  }
  // ─── PE Industry Funds ──────────────────────────────
  async getPeIndustryFunds(): Promise<PeIndustryFund[]> {
    return db.select().from(peIndustryFunds).orderBy(desc(peIndustryFunds.tvpiNet));
  }
  async bulkUpsertPeIndustryFunds(funds: InsertPeIndustryFund[]): Promise<PeIndustryFund[]> {
    if (funds.length === 0) return [];
    const results: PeIndustryFund[] = [];
    for (const fund of funds) {
      const existing = await db.select().from(peIndustryFunds)
        .where(and(
          eq(peIndustryFunds.fundName, fund.fundName),
          eq(peIndustryFunds.fundManager, fund.fundManager),
        ));
      if (existing.length > 0) {
        const [updated] = await db.update(peIndustryFunds)
          .set({ ...fund, updatedAt: new Date() })
          .where(eq(peIndustryFunds.id, existing[0].id))
          .returning();
        results.push(updated);
      } else {
        const [created] = await db.insert(peIndustryFunds).values(fund).returning();
        results.push(created);
      }
    }
    return results;
  }
  // ─── Goals ──────────────────────────────────────────
  async getGoals(userId?: UserIdFilter, tenantId?: string): Promise<Goal[]> {
    if (tenantId) return db.select().from(goals).where(eq(goals.tenantId, tenantId)).orderBy(desc(goals.createdAt));
    const w = userIdWhere(goals.userId, userId);
    if (w) return db.select().from(goals).where(w).orderBy(desc(goals.createdAt));
    return db.select().from(goals).orderBy(desc(goals.createdAt));
  }
  async getGoal(id: string): Promise<Goal | undefined> {
    const [g] = await db.select().from(goals).where(eq(goals.id, id));
    return g;
  }
  async createGoal(data: InsertGoal): Promise<Goal> {
    const [created] = await db.insert(goals).values(data).returning();
    return created;
  }
  async updateGoal(id: string, data: Partial<InsertGoal>): Promise<Goal | undefined> {
    const [updated] = await db.update(goals).set({ ...data, updatedAt: new Date() }).where(eq(goals.id, id)).returning();
    return updated;
  }
  async deleteGoal(id: string): Promise<void> {
    await db.delete(goals).where(eq(goals.id, id));
  }
  // ─── Stress Test Scenarios ──────────────────────────
  async getStressScenarios(userId?: UserIdFilter, tenantId?: string): Promise<StressScenario[]> {
    if (tenantId) return db.select().from(stressScenarios).where(eq(stressScenarios.tenantId, tenantId)).orderBy(desc(stressScenarios.createdAt));
    const w = userIdWhere(stressScenarios.userId, userId);
    if (w) return db.select().from(stressScenarios).where(w).orderBy(desc(stressScenarios.createdAt));
    return db.select().from(stressScenarios).orderBy(desc(stressScenarios.createdAt));
  }
  async getStressScenario(id: string): Promise<StressScenario | undefined> {
    const [s] = await db.select().from(stressScenarios).where(eq(stressScenarios.id, id));
    return s;
  }
  async createStressScenario(data: InsertStressScenario): Promise<StressScenario> {
    const [created] = await db.insert(stressScenarios).values(data).returning();
    return created;
  }
  async updateStressScenario(id: string, data: Partial<InsertStressScenario>): Promise<StressScenario | undefined> {
    const [updated] = await db.update(stressScenarios).set({ ...data, updatedAt: new Date() }).where(eq(stressScenarios.id, id)).returning();
    return updated;
  }
  async deleteStressScenario(id: string): Promise<void> {
    await db.delete(stressScenarios).where(eq(stressScenarios.id, id));
  }
  // ─── Rebalance Targets ──────────────────────────────
  async getRebalanceTargets(userId?: UserIdFilter, tenantId?: string): Promise<RebalanceTarget[]> {
    if (tenantId) return db.select().from(rebalanceTargets).where(eq(rebalanceTargets.tenantId, tenantId)).orderBy(desc(rebalanceTargets.createdAt));
    const w = userIdWhere(rebalanceTargets.userId, userId);
    if (w) return db.select().from(rebalanceTargets).where(w).orderBy(desc(rebalanceTargets.createdAt));
    return db.select().from(rebalanceTargets).orderBy(desc(rebalanceTargets.createdAt));
  }
  async getRebalanceTarget(id: string): Promise<RebalanceTarget | undefined> {
    const [record] = await db.select().from(rebalanceTargets).where(eq(rebalanceTargets.id, id));
    return record;
  }
  async createRebalanceTarget(data: InsertRebalanceTarget): Promise<RebalanceTarget> {
    const [created] = await db.insert(rebalanceTargets).values(data).returning();
    return created;
  }
  async updateRebalanceTarget(id: string, data: Partial<InsertRebalanceTarget>): Promise<RebalanceTarget | undefined> {
    const [updated] = await db.update(rebalanceTargets).set(data).where(eq(rebalanceTargets.id, id)).returning();
    return updated;
  }
  async deleteRebalanceTarget(id: string): Promise<void> {
    await db.delete(rebalanceTargets).where(eq(rebalanceTargets.id, id));
  }
  // ─── Audit Events ──────────────────────────────────
  async getAuditEvents(limit = 100, userId?: UserIdFilter, tenantId?: string): Promise<AuditEvent[]> {
    if (tenantId) return db.select().from(auditEvents).where(eq(auditEvents.tenantId, tenantId)).orderBy(desc(auditEvents.createdAt)).limit(limit);
    const w = userIdWhere(auditEvents.userId, userId);
    if (w) return db.select().from(auditEvents).where(w).orderBy(desc(auditEvents.createdAt)).limit(limit);
    return db.select().from(auditEvents).orderBy(desc(auditEvents.createdAt)).limit(limit);
  }
  async createAuditEvent(data: InsertAuditEvent): Promise<AuditEvent> {
    const [created] = await db.insert(auditEvents).values(data).returning();
    return created;
  }
  // ─── PMS Churn ─────────────────────────────────────────
  async getPmsChurnByFy(fiscalYear: string): Promise<PmsChurn[]> {
    return db.select().from(pmsChurn).where(eq(pmsChurn.fiscalYear, fiscalYear)).orderBy(pmsChurn.portfolioId, pmsChurn.quarter);
  }
  async getPmsChurn(id: string): Promise<PmsChurn | undefined> {
    const [row] = await db.select().from(pmsChurn).where(eq(pmsChurn.id, id));
    return row;
  }
  async createPmsChurn(data: InsertPmsChurn): Promise<PmsChurn> {
    const [row] = await db.insert(pmsChurn).values(data).returning();
    return row;
  }
  async updatePmsChurn(id: string, data: Partial<InsertPmsChurn>): Promise<PmsChurn | undefined> {
    const [updated] = await db.update(pmsChurn).set(data).where(eq(pmsChurn.id, id)).returning();
    return updated;
  }
  async deletePmsChurn(id: string): Promise<void> {
    await db.delete(pmsChurn).where(eq(pmsChurn.id, id));
  }
  // ─── AI Insights ──────────────────────────────────────
  async getAiInsights(tenantId?: string, limit = 50): Promise<AiInsight[]> {
    if (tenantId) return db.select().from(aiInsights).where(eq(aiInsights.tenantId, tenantId)).orderBy(desc(aiInsights.createdAt)).limit(limit);
    return db.select().from(aiInsights).orderBy(desc(aiInsights.createdAt)).limit(limit);
  }
  async getAiInsightsByType(type: string, tenantId?: string): Promise<AiInsight[]> {
    if (tenantId) return db.select().from(aiInsights).where(and(eq(aiInsights.type, type), eq(aiInsights.tenantId, tenantId))).orderBy(desc(aiInsights.createdAt)).limit(20);
    return db.select().from(aiInsights).where(eq(aiInsights.type, type)).orderBy(desc(aiInsights.createdAt)).limit(20);
  }
  async getAiInsight(id: string): Promise<AiInsight | undefined> {
    const [row] = await db.select().from(aiInsights).where(eq(aiInsights.id, id));
    return row;
  }
  async createAiInsight(data: InsertAiInsight): Promise<AiInsight> {
    const [row] = await db.insert(aiInsights).values(data).returning();
    return row;
  }
  async deleteAiInsight(id: string): Promise<void> {
    await db.delete(aiInsights).where(eq(aiInsights.id, id));
  }
  // ─── Debt Funds ────────────────────────────────────────
  async getDebtFunds(userId?: UserIdFilter, tenantId?: string): Promise<DebtFund[]> {
    if (tenantId) return db.select().from(debtFunds).where(eq(debtFunds.tenantId, tenantId)).orderBy(desc(debtFunds.currentValue));
    const w = userIdWhere(debtFunds.userId, userId);
    if (w) return db.select().from(debtFunds).where(w).orderBy(desc(debtFunds.currentValue));
    return db.select().from(debtFunds).orderBy(desc(debtFunds.currentValue));
  }
  async getDebtFund(id: string, tx?: DbClient): Promise<DebtFund | undefined> {
    const [row] = await (tx ?? db).select().from(debtFunds).where(eq(debtFunds.id, id));
    return row;
  }
  async createDebtFund(data: InsertDebtFund): Promise<DebtFund> {
    const [row] = await db.insert(debtFunds).values(data).returning();
    return row;
  }
  async updateDebtFund(id: string, data: Partial<InsertDebtFund>, tx?: DbClient): Promise<DebtFund | undefined> {
    const [row] = await (tx ?? db).update(debtFunds).set({ ...data, updatedAt: new Date() }).where(eq(debtFunds.id, id)).returning();
    return row;
  }
  async deleteDebtFund(id: string, tx?: DbClient): Promise<void> {
    await (tx ?? db).delete(debtFunds).where(eq(debtFunds.id, id));
  }
  async deleteAllDebtFunds(tenantId: string): Promise<number> {
    const rows = await db.delete(debtFunds).where(eq(debtFunds.tenantId, tenantId)).returning({ id: debtFunds.id });
    return rows.length;
  }
  // ─── Fixed Income Holdings ─────────────────────────────
  async getFixedIncomeHoldings(userId?: UserIdFilter, tenantId?: string): Promise<FixedIncomeHolding[]> {
    if (tenantId) return db.select().from(fixedIncomeHoldings).where(and(
      eq(fixedIncomeHoldings.tenantId, tenantId), isNull(fixedIncomeHoldings.reclassifiedAt),
    )).orderBy(desc(fixedIncomeHoldings.currentValue));
    const w = userIdWhere(fixedIncomeHoldings.userId, userId);
    if (w) return db.select().from(fixedIncomeHoldings).where(and(w, isNull(fixedIncomeHoldings.reclassifiedAt))).orderBy(desc(fixedIncomeHoldings.currentValue));
    return db.select().from(fixedIncomeHoldings).where(isNull(fixedIncomeHoldings.reclassifiedAt)).orderBy(desc(fixedIncomeHoldings.currentValue));
  }
  async getFixedIncomeHolding(id: string): Promise<FixedIncomeHolding | undefined> {
    const [row] = await db.select().from(fixedIncomeHoldings).where(and(
      eq(fixedIncomeHoldings.id, id), isNull(fixedIncomeHoldings.reclassifiedAt),
    ));
    return row;
  }
  async createFixedIncomeHolding(data: InsertFixedIncomeHolding): Promise<FixedIncomeHolding> {
    const [row] = await db.insert(fixedIncomeHoldings).values(data).returning();
    return row;
  }
  async updateFixedIncomeHolding(id: string, data: Partial<InsertFixedIncomeHolding>): Promise<FixedIncomeHolding | undefined> {
    const [row] = await db.update(fixedIncomeHoldings).set({ ...data, updatedAt: new Date() }).where(eq(fixedIncomeHoldings.id, id)).returning();
    return row;
  }
  async deleteFixedIncomeHolding(id: string): Promise<void> {
    await db.delete(fixedIncomeHoldings).where(eq(fixedIncomeHoldings.id, id));
  }
  async deleteAllFixedIncomeHoldings(tenantId: string): Promise<number> {
    const rows = await db.delete(fixedIncomeHoldings).where(and(
      eq(fixedIncomeHoldings.tenantId, tenantId), isNull(fixedIncomeHoldings.reclassifiedAt),
    )).returning({ id: fixedIncomeHoldings.id });
    return rows.length;
  }
  // ─── Insurance Policies ──────────────────────────────────
  async getInsurancePolicies(userId?: UserIdFilter, tenantId?: string): Promise<InsurancePolicy[]> {
    if (tenantId) return db.select().from(insurancePolicies).where(eq(insurancePolicies.tenantId, tenantId)).orderBy(desc(insurancePolicies.currentValue));
    const w = userIdWhere(insurancePolicies.userId, userId);
    if (w) return db.select().from(insurancePolicies).where(w).orderBy(desc(insurancePolicies.currentValue));
    return db.select().from(insurancePolicies).orderBy(desc(insurancePolicies.currentValue));
  }
  async getInsurancePolicy(id: string, tenantId: string): Promise<InsurancePolicy | undefined> {
    const [row] = await db.select().from(insurancePolicies)
      .where(and(eq(insurancePolicies.id, id), eq(insurancePolicies.tenantId, tenantId)));
    return row;
  }
  async createInsurancePolicy(data: InsertInsurancePolicy, client: DbClient = db): Promise<InsurancePolicy> {
    const [row] = await client.insert(insurancePolicies).values(data).returning();
    return row;
  }

  async createAiForecast(data: InsertAiForecast): Promise<AiForecast> {
    const [row] = await db.insert(aiForecasts).values(data).returning();
    return row;
  }

  async getAiForecastsByTicker(tenantId: string, ticker: string, limit = 10): Promise<AiForecast[]> {
    return db.select().from(aiForecasts)
      .where(and(eq(aiForecasts.tenantId, tenantId), eq(aiForecasts.ticker, ticker.toUpperCase())))
      .orderBy(desc(aiForecasts.createdAt))
      .limit(limit);
  }
  async updateInsurancePolicy(id: string, tenantId: string, data: Partial<InsertInsurancePolicy>, client: DbClient = db): Promise<InsurancePolicy | undefined> {
    const [row] = await client.update(insurancePolicies).set({ ...data, updatedAt: new Date() })
      .where(and(eq(insurancePolicies.id, id), eq(insurancePolicies.tenantId, tenantId))).returning();
    return row;
  }
  async archiveInsurancePolicyForRenewal(id: string, tenantId: string, client: DbClient = db): Promise<InsurancePolicy | undefined> {
    const [row] = await client.update(insurancePolicies)
      .set({ archivedAt: new Date(), status: "Archived", updatedAt: new Date() })
      .where(and(
        eq(insurancePolicies.id, id),
        eq(insurancePolicies.tenantId, tenantId),
        isNull(insurancePolicies.archivedAt),
      ))
      .returning();
    return row;
  }
  async deleteInsurancePolicy(id: string, tenantId: string): Promise<boolean> {
    const rows = await db.delete(insurancePolicies).where(and(
      eq(insurancePolicies.id, id),
      eq(insurancePolicies.tenantId, tenantId),
      isNull(insurancePolicies.archivedAt),
    )).returning({ id: insurancePolicies.id });
    return rows.length > 0;
  }
  async deleteAllInsurancePolicies(tenantId: string): Promise<number> {
    const rows = await db.delete(insurancePolicies).where(and(
      eq(insurancePolicies.tenantId, tenantId),
      isNull(insurancePolicies.archivedAt),
    )).returning({ id: insurancePolicies.id });
    return rows.length;
  }
  async upsertInsurancePolicyDocument(policyId: string, tenantId: string, file: { fileName: string; mimeType: string; fileData: Buffer }, client: DbClient = db): Promise<InsurancePolicyDocument> {
    const [row] = await client.insert(insurancePolicyDocuments).values({
      policyId, tenantId, fileName: file.fileName, mimeType: file.mimeType,
      fileSize: file.fileData.length, fileData: file.fileData,
    }).onConflictDoUpdate({
      target: insurancePolicyDocuments.policyId,
      set: { fileName: file.fileName, mimeType: file.mimeType, fileSize: file.fileData.length, fileData: file.fileData, tenantId, updatedAt: new Date() },
    }).returning();
    return row;
  }
  async getInsurancePolicyDocument(policyId: string, tenantId: string, client: DbClient = db): Promise<InsurancePolicyDocument | undefined> {
    const [row] = await client.select().from(insurancePolicyDocuments)
      .where(and(eq(insurancePolicyDocuments.policyId, policyId), eq(insurancePolicyDocuments.tenantId, tenantId)));
    return row;
  }
  async deleteInsurancePolicyDocument(policyId: string, tenantId: string, client: DbClient = db): Promise<boolean> {
    const rows = await client.delete(insurancePolicyDocuments)
      .where(and(eq(insurancePolicyDocuments.policyId, policyId), eq(insurancePolicyDocuments.tenantId, tenantId)))
      .returning({ id: insurancePolicyDocuments.id });
    return rows.length > 0;
  }
  // ─── Real Estate Properties ──────────────────────────────
  async getRealEstateProperties(userId?: UserIdFilter, tenantId?: string): Promise<RealEstateProperty[]> {
    if (tenantId) return db.select().from(realEstateProperties).where(eq(realEstateProperties.tenantId, tenantId)).orderBy(desc(realEstateProperties.currentValue));
    const w = userIdWhere(realEstateProperties.userId, userId);
    if (w) return db.select().from(realEstateProperties).where(w).orderBy(desc(realEstateProperties.currentValue));
    return db.select().from(realEstateProperties).orderBy(desc(realEstateProperties.currentValue));
  }
  async getRealEstateProperty(id: string): Promise<RealEstateProperty | undefined> {
    const [row] = await db.select().from(realEstateProperties).where(eq(realEstateProperties.id, id));
    return row;
  }
  async createRealEstateProperty(data: InsertRealEstateProperty): Promise<RealEstateProperty> {
    const [row] = await db.insert(realEstateProperties).values(data).returning();
    return row;
  }
  async updateRealEstateProperty(id: string, data: Partial<InsertRealEstateProperty>): Promise<RealEstateProperty | undefined> {
    const [row] = await db.update(realEstateProperties).set({ ...data, updatedAt: new Date() }).where(eq(realEstateProperties.id, id)).returning();
    return row;
  }
  async deleteRealEstateProperty(id: string): Promise<void> {
    await db.delete(realEstateProperties).where(eq(realEstateProperties.id, id));
  }
  async getRealEstateSellers(propertyId: string, tenantId: string, client: DbClient = db): Promise<RealEstateSeller[]> {
    return client.select().from(realEstateSellers)
      .where(and(eq(realEstateSellers.propertyId, propertyId), eq(realEstateSellers.tenantId, tenantId)))
      .orderBy(realEstateSellers.acquisitionDate, realEstateSellers.createdAt);
  }
  async getRealEstateSeller(id: string, propertyId: string, tenantId: string, client: DbClient = db): Promise<RealEstateSeller | undefined> {
    const [row] = await client.select().from(realEstateSellers).where(and(
      eq(realEstateSellers.id, id), eq(realEstateSellers.propertyId, propertyId), eq(realEstateSellers.tenantId, tenantId),
    ));
    return row;
  }
  async createRealEstateSeller(data: InsertRealEstateSeller, client: DbClient = db): Promise<RealEstateSeller> {
    const [row] = await client.insert(realEstateSellers).values(data).returning();
    return row;
  }
  async updateRealEstateSeller(id: string, propertyId: string, tenantId: string, data: Partial<InsertRealEstateSeller>, client: DbClient = db): Promise<RealEstateSeller | undefined> {
    const [row] = await client.update(realEstateSellers).set({ ...data, updatedAt: new Date() }).where(and(
      eq(realEstateSellers.id, id), eq(realEstateSellers.propertyId, propertyId), eq(realEstateSellers.tenantId, tenantId),
    )).returning();
    return row;
  }
  async deleteRealEstateSeller(id: string, propertyId: string, tenantId: string, client: DbClient = db): Promise<boolean> {
    const rows = await client.delete(realEstateSellers).where(and(
      eq(realEstateSellers.id, id), eq(realEstateSellers.propertyId, propertyId), eq(realEstateSellers.tenantId, tenantId),
    )).returning({ id: realEstateSellers.id });
    return rows.length > 0;
  }
  async getRealEstateDocuments(propertyId: string, tenantId: string, client: DbClient = db): Promise<RealEstateDocument[]> {
    return client.select().from(realEstateDocuments).where(and(
      eq(realEstateDocuments.propertyId, propertyId), eq(realEstateDocuments.tenantId, tenantId),
    )).orderBy(desc(realEstateDocuments.documentDate), desc(realEstateDocuments.createdAt));
  }
  async getRealEstateDocument(id: string, propertyId: string, tenantId: string, client: DbClient = db): Promise<RealEstateDocument | undefined> {
    const [row] = await client.select().from(realEstateDocuments).where(and(
      eq(realEstateDocuments.id, id), eq(realEstateDocuments.propertyId, propertyId), eq(realEstateDocuments.tenantId, tenantId),
    ));
    return row;
  }
  async createRealEstateDocument(data: typeof realEstateDocuments.$inferInsert, client: DbClient = db): Promise<RealEstateDocument> {
    const [row] = await client.insert(realEstateDocuments).values(data).returning();
    return row;
  }
  async updateRealEstateDocument(id: string, propertyId: string, tenantId: string, data: Partial<typeof realEstateDocuments.$inferInsert>, client: DbClient = db): Promise<RealEstateDocument | undefined> {
    const [row] = await client.update(realEstateDocuments).set({ ...data, updatedAt: new Date() }).where(and(
      eq(realEstateDocuments.id, id), eq(realEstateDocuments.propertyId, propertyId), eq(realEstateDocuments.tenantId, tenantId),
    )).returning();
    return row;
  }
  async deleteRealEstateDocument(id: string, propertyId: string, tenantId: string, client: DbClient = db): Promise<boolean> {
    const rows = await client.delete(realEstateDocuments).where(and(
      eq(realEstateDocuments.id, id), eq(realEstateDocuments.propertyId, propertyId), eq(realEstateDocuments.tenantId, tenantId),
    )).returning({ id: realEstateDocuments.id });
    return rows.length > 0;
  }
  async getEquityLineHoldings(bucket: string, userId?: UserIdFilter, tenantId?: string, tx?: DbClient): Promise<EquityLineHolding[]> {
    const client = tx ?? db;
    const current = bucket === "CASH" ? isNull(equityLineHoldings.reclassifiedToFixedIncomeId)
      : bucket === "IIFL" ? sql`${equityLineHoldings.rawRowJson}->>'iiflStatementSupersededBy' IS NULL` : undefined;
    if (tenantId) {
      return client.select().from(equityLineHoldings)
        .where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, bucket), current))
        .orderBy(desc(equityLineHoldings.currentValue));
    }
    const w = userIdWhere(equityLineHoldings.userId, userId);
    const cond = and(w, eq(equityLineHoldings.bucket, bucket), current);
    return client.select().from(equityLineHoldings).where(cond).orderBy(desc(equityLineHoldings.currentValue));
  }
  async getEquityLineHolding(id: string, tx?: DbClient): Promise<EquityLineHolding | undefined> {
    const [row] = await (tx ?? db).select().from(equityLineHoldings).where(eq(equityLineHoldings.id, id));
    return row;
  }
  async createEquityLineHolding(data: InsertEquityLineHolding, tx?: DbClient): Promise<EquityLineHolding> {
    const [row] = await (tx ?? db).insert(equityLineHoldings).values(data).returning();
    return row;
  }
  async updateEquityLineHolding(id: string, data: Partial<InsertEquityLineHolding>, tx?: DbClient): Promise<EquityLineHolding | undefined> {
    const [row] = await (tx ?? db).update(equityLineHoldings).set({ ...data, updatedAt: new Date() }).where(eq(equityLineHoldings.id, id)).returning();
    return row;
  }
  async deleteEquityLineHolding(id: string, tx?: DbClient): Promise<void> {
    await (tx ?? db).delete(equityLineHoldings).where(eq(equityLineHoldings.id, id));
  }
  async deleteAllEquityLineHoldings(bucket: string, tenantId: string): Promise<number> {
    const rows = await db.delete(equityLineHoldings)
      .where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, bucket)))
      .returning({ id: equityLineHoldings.id });
    return rows.length;
  }

  // ─── MF Performance Trackers ────────────────────────────
  async getMfPerformanceTrackers(userId?: UserIdFilter, tenantId?: string): Promise<MfPerformanceTracker[]> {
    if (tenantId) return db.select().from(mfPerformanceTrackers).where(eq(mfPerformanceTrackers.tenantId, tenantId)).orderBy(desc(mfPerformanceTrackers.createdAt));
    const w = userIdWhere(mfPerformanceTrackers.userId, userId);
    if (w) return db.select().from(mfPerformanceTrackers).where(w).orderBy(desc(mfPerformanceTrackers.createdAt));
    return db.select().from(mfPerformanceTrackers).orderBy(desc(mfPerformanceTrackers.createdAt));
  }
  async getMfPerformanceTracker(id: string): Promise<MfPerformanceTracker | undefined> {
    const [row] = await db.select().from(mfPerformanceTrackers).where(eq(mfPerformanceTrackers.id, id));
    return row;
  }
  async createMfPerformanceTracker(data: InsertMfPerformanceTracker): Promise<MfPerformanceTracker> {
    const [row] = await db.insert(mfPerformanceTrackers).values(data).returning();
    return row;
  }
  async updateMfPerformanceTracker(id: string, data: Partial<InsertMfPerformanceTracker>): Promise<MfPerformanceTracker | undefined> {
    const [row] = await db.update(mfPerformanceTrackers).set(data).where(eq(mfPerformanceTrackers.id, id)).returning();
    return row;
  }
  async deleteMfPerformanceTracker(id: string): Promise<void> {
    await db.delete(mfPerformanceTrackers).where(eq(mfPerformanceTrackers.id, id));
  }
  // ─── MF Performance Checkpoints ─────────────────────────
  async getMfPerformanceCheckpoints(trackerId: string): Promise<MfPerformanceCheckpoint[]> {
    return db.select().from(mfPerformanceCheckpoints).where(eq(mfPerformanceCheckpoints.trackerId, trackerId)).orderBy(desc(mfPerformanceCheckpoints.checkpointDate));
  }
  async createMfPerformanceCheckpoint(data: InsertMfPerformanceCheckpoint): Promise<MfPerformanceCheckpoint> {
    const [row] = await db.insert(mfPerformanceCheckpoints).values(data).returning();
    return row;
  }
  async getMfPerformanceCheckpoint(id: string): Promise<MfPerformanceCheckpoint | undefined> {
    const [row] = await db.select().from(mfPerformanceCheckpoints).where(eq(mfPerformanceCheckpoints.id, id));
    return row;
  }
  async deleteMfPerformanceCheckpoint(id: string): Promise<void> {
    await db.delete(mfPerformanceCheckpoints).where(eq(mfPerformanceCheckpoints.id, id));
  }

  // ─── Manual Portfolios ──────────────────────────────────
  async getManualPortfolios(userId?: string, tenantId?: string): Promise<ManualPortfolio[]> {
    if (tenantId) return db.select().from(manualPortfolios).where(eq(manualPortfolios.tenantId, tenantId)).orderBy(desc(manualPortfolios.createdAt));
    if (userId) return db.select().from(manualPortfolios).where(eq(manualPortfolios.userId, userId)).orderBy(desc(manualPortfolios.createdAt));
    return db.select().from(manualPortfolios).orderBy(desc(manualPortfolios.createdAt));
  }
  async getManualPortfolio(id: string): Promise<ManualPortfolio | undefined> {
    const [row] = await db.select().from(manualPortfolios).where(eq(manualPortfolios.id, id));
    return row;
  }
  async createManualPortfolio(data: InsertManualPortfolio): Promise<ManualPortfolio> {
    const [row] = await db.insert(manualPortfolios).values(data).returning();
    return row;
  }
  async deleteManualPortfolio(id: string): Promise<void> {
    await db.delete(manualPortfolios).where(eq(manualPortfolios.id, id));
  }
  // ─── Manual Transactions ─────────────────────────────────
  async getManualTransactions(portfolioId: string, tx: DbClient = db): Promise<ManualTransaction[]> {
    return tx.select().from(manualTransactions).where(eq(manualTransactions.portfolioId, portfolioId)).orderBy(manualTransactions.date);
  }
  async getManualTransaction(id: string): Promise<ManualTransaction | undefined> {
    const [row] = await db.select().from(manualTransactions).where(eq(manualTransactions.id, id));
    return row;
  }
  async createManualTransaction(data: InsertManualTransaction, tx: DbClient = db): Promise<ManualTransaction> {
    const [row] = await tx.insert(manualTransactions).values(data).returning();
    return row;
  }
  async deleteManualTransaction(id: string): Promise<void> {
    await db.delete(manualTransactions).where(eq(manualTransactions.id, id));
  }

  async deleteManualTransactionsByPosition(portfolioId: string, positionKey: string): Promise<void> {
    await db.delete(manualTransactions).where(
      and(
        eq(manualTransactions.portfolioId, portfolioId),
        or(eq(manualTransactions.ticker, positionKey), eq(manualTransactions.name, positionKey))
      )
    );
  }

  // ─── Trade Transactions (permanent buy/sell ledger) ──────
  // All methods accept an optional tx so callers can run them inside a
  // tenant-context transaction (withTenantDbContext) — required for RLS,
  // which reads app.active_tenant_id set via SET LOCAL on that transaction.
  async getTradeTransactions(tenantId: string, tx?: DbClient, tenantPortfolios?: readonly Portfolio[]): Promise<TradeTransaction[]> {
    const rows = await (tx ?? db).select().from(tradeTransactions)
      .where(and(eq(tradeTransactions.tenantId, tenantId), activeStockTransactionPredicate()))
      .orderBy(desc(tradeTransactions.tradeDate), desc(tradeTransactions.createdAt));
    const { contractNoteImports } = await import("@shared/schema");
    const notes = await (tx ?? db).select().from(contractNoteImports).where(eq(contractNoteImports.tenantId, tenantId));
    const { projectManualEvidenceLinks } = await import("./contract-note-evidence-links");
    const { projectReviewedIrbTrades } = await import("./reviewed-irb-history");
    const { projectReviewedArtemisTrades } = await import("./reviewed-artemis-history");
    const { projectReviewedCholaTrades } = await import("./reviewed-closed-chola-history");
    const { projectReviewedClosedSgHistory } = await import("./reviewed-closed-sg-history");
    const { projectReviewedAstecPromoterTrades } = await import("./reviewed-astec-promoter-links");
    const { projectReviewedCholaOwnerTrades } = await import("./reviewed-chola-owner-links");
    const { projectReviewedJyotiHistory } = await import("./reviewed-jyoti-history");
    const { projectReviewedFullStockHistories } = await import("./reviewed-full-stock-histories");
    const { projectReviewedTriveniHistory } = await import("./reviewed-triveni-history");
    const { projectReviewedAstecAgarwalHistory } = await import("./reviewed-astec-agarwal-history");
    const ownerReviewedRows = projectReviewedAstecAgarwalHistory(projectManualEvidenceLinks(rows, notes), tenantId);
    const reviewedRows = projectReviewedAstecIsins(projectReviewedGmrHistory(projectReviewedTriveniHistory(projectReviewedFullStockHistories(projectReviewedJyotiHistory(projectReviewedCholaOwnerTrades(projectReviewedAstecPromoterTrades(projectReviewedClosedSgHistory(projectReviewedArtemisTrades(projectReviewedCholaTrades(projectReviewedIrbTrades(ownerReviewedRows, tenantId), tenantId), tenantId)), tenantId), tenantId), tenantId), tenantId), tenantId), tenantId), tenantId);
    const { projectReviewedAstecGmrHistory } = await import("./reviewed-astec-gmr-history");
    const datedRows = projectReviewedSouthIndianBankHistory(projectReviewedSiemensHistory(projectReviewedPatelHistory(projectReviewedAstecGmrHistory(projectReviewedAshokEnteroHistory(projectReviewedAstecEnteroHistory(
      projectReviewedAstecBhartiHistory(projectReviewedAstecNiftySale(reviewedRows, tenantId), tenantId), tenantId), tenantId), tenantId), tenantId), tenantId), tenantId);
    const completeRows = projectReviewedIolHistory(projectReviewedZeeHistory(datedRows, tenantId), tenantId);
    const { attachReviewedHistoryPortfolioScope } = await import("./reviewed-history-portfolio-scope");
    return attachReviewedHistoryPortfolioScope(completeRows,
      tenantPortfolios ?? await this.getPortfolios(undefined, tenantId, tx), tenantId);
  }
  async getTradeTransactionsBySwitchPair(tenantId: string, switchPairId: string, tx?: DbClient): Promise<TradeTransaction[]> {
    return (tx ?? db).select().from(tradeTransactions).where(and(
      eq(tradeTransactions.tenantId, tenantId),
      eq(tradeTransactions.switchPairId, switchPairId),
    )).orderBy(tradeTransactions.createdAt);
  }
  async getTradeTransaction(id: string, tx?: DbClient): Promise<TradeTransaction | undefined> {
    const [row] = await (tx ?? db).select().from(tradeTransactions).where(and(eq(tradeTransactions.id, id), activeStockTransactionPredicate()));
    return row;
  }
  async createTradeTransaction(data: InsertTradeTransaction & { id?: string; createdAt?: Date }, tx?: DbClient): Promise<TradeTransaction> {
    if (!tx) return db.transaction(transaction => this.createTradeTransaction(data, transaction));
    await assertStockLedgerMutation(tx, data, "create");
    const [row] = await (tx ?? db).insert(tradeTransactions).values(data).returning();
    return row;
  }
  async deleteTradeTransaction(id: string, tx?: DbClient): Promise<void> {
    if (!tx) return db.transaction(transaction => this.deleteTradeTransaction(id, transaction));
    const [target] = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.id, id));
    if (target) await assertStockLedgerMutation(tx, target, "delete");
    await (tx ?? db).delete(tradeTransactions).where(eq(tradeTransactions.id, id));
  }
  async updateTradeTransaction(id: string, data: Partial<InsertTradeTransaction>, tx?: DbClient): Promise<TradeTransaction> {
    if (!tx) return db.transaction(transaction => this.updateTradeTransaction(id, data, transaction));
    const [target] = await tx.select().from(tradeTransactions).where(eq(tradeTransactions.id, id));
    if (target) await assertStockLedgerMutation(tx, target, "update");
    const [row] = await (tx ?? db).update(tradeTransactions).set(data).where(eq(tradeTransactions.id, id)).returning();
    return row;
  }

  async migrateNullUserIds(userId: string): Promise<void> {
    const tables = [
      { table: entities, col: entities.userId },
      { table: portfolios, col: portfolios.userId },
      { table: notes, col: notes.userId },
      { table: catalysts, col: catalysts.userId },
      { table: triggers, col: triggers.userId },
      { table: decisions, col: decisions.userId },
      { table: watchlist, col: watchlist.userId },
      { table: themes, col: themes.userId },
      { table: privateInvestments, col: privateInvestments.userId },
      { table: privateEquityFunds, col: privateEquityFunds.userId },
      { table: simulationPortfolios, col: simulationPortfolios.userId },
      { table: mfPortfolioSnapshots, col: mfPortfolioSnapshots.userId },
      { table: mfPerformanceTrackers, col: mfPerformanceTrackers.userId },
      { table: goals, col: goals.userId },
      { table: rebalanceTargets, col: rebalanceTargets.userId },
      { table: auditEvents, col: auditEvents.userId },
      { table: aiInsights, col: aiInsights.userId },
      { table: debtFunds, col: debtFunds.userId },
      { table: researchedEquities, col: researchedEquities.userId },
    ];

    for (const { table, col } of tables) {
      await db.update(table).set({ userId }).where(isNull(col));
    }
  }

  async getSystemCache(key: string): Promise<{ value: string; updatedAt: Date } | undefined> {
    const rows = await db.select().from(systemCache).where(eq(systemCache.key, key));
    return rows[0] ? { value: rows[0].value, updatedAt: rows[0].updatedAt } : undefined;
  }

  async setSystemCache(key: string, value: string): Promise<void> {
    await db.insert(systemCache)
      .values({ key, value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: systemCache.key, set: { value, updatedAt: new Date() } });
  }

  // ─── Tenants ─────────────────────────────────────────
  async createTenant(data: InsertTenant): Promise<Tenant> {
    const [row] = await db.insert(tenants).values(data).returning();
    return row;
  }

  async getTenant(id: string): Promise<Tenant | undefined> {
    const [row] = await db.select().from(tenants).where(eq(tenants.id, id));
    return row;
  }

  async getTenantBySlug(slug: string): Promise<Tenant | undefined> {
    const [row] = await db.select().from(tenants).where(eq(tenants.slug, slug));
    return row;
  }

  async getTenantsForUser(userId: string): Promise<(Tenant & { role: string; memberStatus: string })[]> {
    const rows = await db
      .select({
        id: tenants.id, name: tenants.name, slug: tenants.slug,
        plan: tenants.plan, status: tenants.status,
        createdAt: tenants.createdAt, updatedAt: tenants.updatedAt,
        role: tenantMembers.role,
        memberStatus: tenantMembers.status,
      })
      .from(tenantMembers)
      .innerJoin(tenants, eq(tenantMembers.tenantId, tenants.id))
      .where(and(
        eq(tenantMembers.userId, userId),
        eq(tenantMembers.status, "active"),
        eq(tenants.status, "active"),
      ))
      .orderBy(tenants.slug, tenants.createdAt);
    return rows;
  }

  async updateTenant(id: string, data: Partial<InsertTenant>): Promise<Tenant | undefined> {
    const [row] = await db
      .update(tenants)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(tenants.id, id))
      .returning();
    return row;
  }

  // ─── Profiles ─────────────────────────────────────────
  async getProfile(userId: string): Promise<Profile | undefined> {
    const [row] = await db.select().from(profiles).where(eq(profiles.userId, userId));
    return row;
  }

  async upsertProfile(data: InsertProfile): Promise<Profile> {
    const [row] = await db
      .insert(profiles)
      .values(data)
      .onConflictDoUpdate({
        target: profiles.userId,
        set: { email: data.email, fullName: data.fullName, updatedAt: new Date() },
      })
      .returning();
    return row;
  }

  // ─── Tenant Members ───────────────────────────────────
  async createTenantMember(data: InsertTenantMember): Promise<TenantMember> {
    const [row] = await db.insert(tenantMembers).values(data).returning();
    return row;
  }

  async getTenantMember(tenantId: string, userId: string): Promise<TenantMember | undefined> {
    const [row] = await db
      .select()
      .from(tenantMembers)
      .where(and(eq(tenantMembers.tenantId, tenantId), eq(tenantMembers.userId, userId)));
    return row;
  }

  async getTenantMembers(tenantId: string): Promise<(TenantMember & { username: string })[]> {
    const rows = await db
      .select({ ...getTableColumns(tenantMembers), username: users.username })
      .from(tenantMembers)
      .innerJoin(users, eq(tenantMembers.userId, users.id))
      .where(eq(tenantMembers.tenantId, tenantId))
      .orderBy(tenantMembers.createdAt);
    return rows;
  }

  async updateTenantMember(id: string, data: Partial<InsertTenantMember>): Promise<TenantMember | undefined> {
    const [row] = await db
      .update(tenantMembers)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(tenantMembers.id, id))
      .returning();
    return row;
  }

  async deleteTenantMember(tenantId: string, userId: string): Promise<void> {
    await db
      .delete(tenantMembers)
      .where(and(eq(tenantMembers.tenantId, tenantId), eq(tenantMembers.userId, userId)));
  }

  // ─── Tenant Invitations ───────────────────────────────
  async createTenantInvitation(data: InsertTenantInvitation): Promise<TenantInvitation> {
    const { randomBytes } = await import("crypto");
    const token = randomBytes(32).toString("hex");
    const [row] = await db.insert(tenantInvitations).values({ ...data, token }).returning();
    return row;
  }

  async getTenantInvitationByToken(token: string): Promise<TenantInvitation | undefined> {
    const [row] = await db
      .select()
      .from(tenantInvitations)
      .where(eq(tenantInvitations.token, token));
    return row;
  }

  async getTenantInvitations(tenantId: string): Promise<TenantInvitation[]> {
    return db
      .select()
      .from(tenantInvitations)
      .where(eq(tenantInvitations.tenantId, tenantId))
      .orderBy(desc(tenantInvitations.createdAt));
  }

  async updateTenantInvitation(id: string, data: Partial<InsertTenantInvitation>): Promise<TenantInvitation | undefined> {
    const [row] = await db
      .update(tenantInvitations)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(tenantInvitations.id, id))
      .returning();
    return row;
  }

  // ─── Tenant Settings ──────────────────────────────────
  async getTenantSettings(tenantId: string): Promise<TenantSettings | undefined> {
    const [row] = await db
      .select()
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId));
    return row;
  }

  async upsertTenantSettings(tenantId: string, settingsJson: unknown): Promise<TenantSettings> {
    const [row] = await db
      .insert(tenantSettings)
      .values({ tenantId, settingsJson })
      .onConflictDoUpdate({
        target: tenantSettings.tenantId,
        set: { settingsJson, updatedAt: new Date() },
      })
      .returning();
    return row;
  }

  // ─── Audit Logs ───────────────────────────────────────
  async createAuditLog(data: InsertAuditLog): Promise<void> {
    await db.insert(auditLogs).values(data);
  }

  async getAuditLogs(tenantId: string, limit = 200): Promise<AuditLog[]> {
    return db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, tenantId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);
  }

  // ─── SIF (Global / Public Reference Data) ────────────────
  async getSifMasterList(options?: { includeInactive?: boolean }): Promise<SifMaster[]> {
    if (options?.includeInactive) {
      return db.select().from(sifMaster).orderBy(sifMaster.amc, sifMaster.name);
    }
    return db.select().from(sifMaster).where(eq(sifMaster.isActive, true)).orderBy(sifMaster.amc, sifMaster.name);
  }

  async getSifMaster(id: string): Promise<SifMaster | undefined> {
    const [row] = await db.select().from(sifMaster).where(eq(sifMaster.id, id));
    return row;
  }

  async createSifMaster(data: InsertSifMaster): Promise<SifMaster> {
    const [row] = await db.insert(sifMaster).values(data).returning();
    return row;
  }

  async updateSifMaster(id: string, data: Partial<InsertSifMaster>): Promise<SifMaster | undefined> {
    const [row] = await db
      .update(sifMaster)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(sifMaster.id, id))
      .returning();
    return row;
  }

  async deleteSifMaster(id: string): Promise<void> {
    await db.delete(sifMaster).where(eq(sifMaster.id, id));
  }

  async bulkUpsertSifMaster(rows: InsertSifMaster[]): Promise<SifMaster[]> {
    if (rows.length === 0) return [];
    const out: SifMaster[] = [];
    for (const r of rows) {
      const [existing] = await db
        .select()
        .from(sifMaster)
        .where(and(eq(sifMaster.amc, r.amc), eq(sifMaster.name, r.name)));
      if (existing) {
        const [updated] = await db
          .update(sifMaster)
          .set({ ...r, updatedAt: new Date() })
          .where(eq(sifMaster.id, existing.id))
          .returning();
        out.push(updated);
      } else {
        const [created] = await db.insert(sifMaster).values(r).returning();
        out.push(created);
      }
    }
    return out;
  }

  async getSifNavHistory(sifId: string, from?: string, to?: string): Promise<SifNavHistory[]> {
    const conds: any[] = [eq(sifNavHistory.sifId, sifId)];
    if (from) conds.push(sql`${sifNavHistory.asOfDate} >= ${from}`);
    if (to) conds.push(sql`${sifNavHistory.asOfDate} <= ${to}`);
    return db.select().from(sifNavHistory).where(and(...conds)).orderBy(desc(sifNavHistory.asOfDate));
  }

  async appendSifNavHistory(rows: InsertSifNavHistory[]): Promise<SifNavHistory[]> {
    if (rows.length === 0) return [];
    const out: SifNavHistory[] = [];
    for (const r of rows) {
      const [row] = await db
        .insert(sifNavHistory)
        .values(r)
        .onConflictDoUpdate({
          target: [sifNavHistory.sifId, sifNavHistory.asOfDate],
          set: { nav: r.nav, source: r.source },
        })
        .returning();
      out.push(row);
    }
    return out;
  }

  async getSifHoldingsDisclosure(sifId: string, asOf?: string): Promise<SifHoldingsDisclosure[]> {
    if (asOf) {
      return db
        .select()
        .from(sifHoldingsDisclosure)
        .where(and(eq(sifHoldingsDisclosure.sifId, sifId), eq(sifHoldingsDisclosure.asOfDate, asOf)));
    }
    const [latest] = await db
      .select({ asOfDate: sifHoldingsDisclosure.asOfDate })
      .from(sifHoldingsDisclosure)
      .where(eq(sifHoldingsDisclosure.sifId, sifId))
      .orderBy(desc(sifHoldingsDisclosure.asOfDate))
      .limit(1);
    if (!latest) return [];
    return db
      .select()
      .from(sifHoldingsDisclosure)
      .where(and(eq(sifHoldingsDisclosure.sifId, sifId), eq(sifHoldingsDisclosure.asOfDate, latest.asOfDate)));
  }

  async getSifHoldingsDisclosureDates(sifId: string): Promise<string[]> {
    const rows = await db
      .selectDistinct({ asOfDate: sifHoldingsDisclosure.asOfDate })
      .from(sifHoldingsDisclosure)
      .where(eq(sifHoldingsDisclosure.sifId, sifId))
      .orderBy(desc(sifHoldingsDisclosure.asOfDate));
    return rows.map((r) => r.asOfDate);
  }

  async replaceSifHoldingsDisclosure(sifId: string, asOfDate: string, rows: InsertSifHoldingsDisclosure[]): Promise<SifHoldingsDisclosure[]> {
    await db
      .delete(sifHoldingsDisclosure)
      .where(and(eq(sifHoldingsDisclosure.sifId, sifId), eq(sifHoldingsDisclosure.asOfDate, asOfDate)));
    if (rows.length === 0) return [];
    return db.insert(sifHoldingsDisclosure).values(rows).returning();
  }

  async appendSifHoldingsDisclosure(rows: InsertSifHoldingsDisclosure[]): Promise<SifHoldingsDisclosure[]> {
    if (rows.length === 0) return [];
    return db.insert(sifHoldingsDisclosure).values(rows).returning();
  }

  async getSifDisclosureEvents(sifId: string): Promise<SifDisclosureEvent[]> {
    return db
      .select()
      .from(sifDisclosureEvent)
      .where(eq(sifDisclosureEvent.sifId, sifId))
      .orderBy(desc(sifDisclosureEvent.eventDate));
  }

  async createSifDisclosureEvent(data: InsertSifDisclosureEvent): Promise<SifDisclosureEvent> {
    const [row] = await db.insert(sifDisclosureEvent).values(data).returning();
    return row;
  }

  async getSifManagerHistory(sifId: string): Promise<SifManagerHistory[]> {
    return db
      .select()
      .from(sifManagerHistory)
      .where(eq(sifManagerHistory.sifId, sifId))
      .orderBy(desc(sifManagerHistory.isCurrent), desc(sifManagerHistory.startDate));
  }

  async appendSifManagerHistory(data: InsertSifManagerHistory): Promise<SifManagerHistory> {
    if (data.isCurrent) {
      const newStart = data.startDate ?? new Date().toISOString().slice(0, 10);
      await db
        .update(sifManagerHistory)
        .set({ isCurrent: false, endDate: newStart })
        .where(and(eq(sifManagerHistory.sifId, data.sifId), eq(sifManagerHistory.isCurrent, true)));
    }
    const [row] = await db.insert(sifManagerHistory).values(data).returning();
    return row;
  }

  // ─── Family Groups ────────────────────────────────────────────────────────
  async getFamilyGroups(tenantId: string): Promise<FamilyGroup[]> {
    return db
      .select()
      .from(familyGroups)
      .where(eq(familyGroups.tenantId, tenantId))
      .orderBy(familyGroups.displayOrder, familyGroups.name);
  }

  async getFamilyGroupMembers(tenantId: string): Promise<FamilyGroupMember[]> {
    return db
      .select()
      .from(familyGroupMembers)
      .where(eq(familyGroupMembers.tenantId, tenantId));
  }

  async upsertFamilyGroup(data: InsertFamilyGroup): Promise<FamilyGroup> {
    const [row] = await db.insert(familyGroups).values(data).returning();
    return row;
  }

  async updateFamilyGroup(id: string, tenantId: string, patch: Partial<Pick<FamilyGroup, "name" | "color" | "displayOrder">>): Promise<FamilyGroup | null> {
    const [row] = await db
      .update(familyGroups)
      .set(patch)
      .where(and(eq(familyGroups.id, id), eq(familyGroups.tenantId, tenantId)))
      .returning();
    return row ?? null;
  }

  async deleteFamilyGroup(id: string, tenantId: string): Promise<void> {
    await db
      .delete(familyGroups)
      .where(and(eq(familyGroups.id, id), eq(familyGroups.tenantId, tenantId)));
  }

  async addFamilyGroupMember(groupId: string, tenantId: string, entityName: string): Promise<FamilyGroupMember> {
    const [row] = await db
      .insert(familyGroupMembers)
      .values({ groupId, tenantId, entityName })
      .onConflictDoNothing()
      .returning();
    return row;
  }

  async removeFamilyGroupMember(groupId: string, tenantId: string, entityName: string): Promise<void> {
    await db
      .delete(familyGroupMembers)
      .where(and(
        eq(familyGroupMembers.groupId, groupId),
        eq(familyGroupMembers.tenantId, tenantId),
        eq(familyGroupMembers.entityName, entityName)
      ));
  }

  async setPortfolioFamilyGroup(portfolioId: string, tenantId: string, familyGroupId: string | null): Promise<void> {
    await db
      .update(portfolios)
      .set({ familyGroupId })
      .where(and(eq(portfolios.id, portfolioId), eq(portfolios.tenantId, tenantId)));
  }
}

export const storage = new DatabaseStorage();
