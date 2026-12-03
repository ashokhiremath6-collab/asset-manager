import { sql } from "drizzle-orm";
import { bankCashTenantPolicies } from "./bank-cash-policies";
import { invitPolicyExpressions } from "./invit-access";
import {
  pgTable,
  text,
  varchar,
  integer,
  real,
  doublePrecision,
  numeric,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
  customType,
  date,
  pgPolicy,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() { return "bytea"; },
});
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// ─── Sessions (managed by connect-pg-simple) ────────────
export const sessions = pgTable("session", {
  sid: varchar("sid").primaryKey(),
  sess: jsonb("sess").notNull(),
  expire: timestamp("expire", { precision: 6 }).notNull(),
});

// ─── Groups ─────────────────────────────────────────────
export const groups = pgTable("groups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const groupMembers = pgTable("group_members", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  groupId: varchar("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull(),
  role: text("role").notNull().default("member"),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
});

export const insertGroupSchema = createInsertSchema(groups).omit({ id: true, createdAt: true });
export const insertGroupMemberSchema = createInsertSchema(groupMembers).omit({ id: true, joinedAt: true });
export type Group = typeof groups.$inferSelect;
export type GroupMember = typeof groupMembers.$inferSelect;
export type InsertGroup = z.infer<typeof insertGroupSchema>;
export type InsertGroupMember = z.infer<typeof insertGroupMemberSchema>;

// ─── Users ──────────────────────────────────────────────
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  email: text("email"),
  isSystemAdmin: boolean("is_system_admin").notNull().default(false),
  investorOnly: boolean("investor_only").notNull().default(false),
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
  email: true,
});
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

// Self-service password reset tokens. Only a hash of the token is stored; the
// raw token is emailed to the user and never persisted.
export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;

// ─── Entities (Canonical owners) ────────────────────────
export const entities = pgTable("entities", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  panNumber: text("pan_number"),
  dateOfBirth: text("date_of_birth"), // YYYY-MM-DD; used for DOB-based statement PDF passwords (e.g. DDMMYYYY)
  userId: varchar("user_id"),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_entities_tenant_id").on(t.tenantId),
  index("idx_entities_tenant_user").on(t.tenantId, t.userId),
]);

export const entityAliases = pgTable("entity_aliases", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  alias: text("alias").notNull(),
});

export const insertEntitySchema = createInsertSchema(entities).omit({ id: true });
export const insertEntityAliasSchema = createInsertSchema(entityAliases).omit({ id: true });
export type Entity = typeof entities.$inferSelect;
export type EntityAlias = typeof entityAliases.$inferSelect;
export type InsertEntity = z.infer<typeof insertEntitySchema>;
export type InsertEntityAlias = z.infer<typeof insertEntityAliasSchema>;

// ─── Portfolios ─────────────────────────────────────────
export const portfolios = pgTable("portfolios", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  type: text("type").notNull(),
  parentId: varchar("parent_id"),
  manager: text("manager"),
  description: text("description"),
  // Sub-category within a type (used by ALTERNATIVES: Commodity, Debentures,
  // Insurance/Pension, Invits, Jewellery, …)
  category: text("category"),
  market: text("market"),
  currency: text("currency"),
  /** Free-text investment/purchase date shown & editable in the chevron tables. */
  purchaseDate: text("purchase_date"),
  // Retained schema evidence fields. The restored application does not depend
  // on them, but production data created by later versions must not be dropped.
  acquisitionCost: real("acquisition_cost"),
  acquisitionDate: text("acquisition_date"),
  provenance: text("provenance"),
  // Server-written custody identity from an imported NSDL/CDSL CAS. These
  // fields are excluded from general portfolio create/update request bodies.
  custodySource: text("custody_source"), // NSDL_CDSL_CAS
  custodyDepository: text("custody_depository"), // NSDL | CDSL
  custodyDpId: text("custody_dp_id"),
  custodyClientId: text("custody_client_id"),
  custodyEvidenceHash: text("custody_evidence_hash"), // SHA-256 of server-parsed custody CAS
  entityId: varchar("entity_id").references(() => entities.id),
  userId: varchar("user_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
  familyGroupId: varchar("family_group_id").references(() => familyGroups.id, { onDelete: "set null" }),
}, (t) => [
  index("idx_portfolios_tenant_id").on(t.tenantId),
  index("idx_portfolios_tenant_user").on(t.tenantId, t.userId),
]);

export const insertPortfolioSchema = createInsertSchema(portfolios).omit({ id: true, createdAt: true });
export type Portfolio = typeof portfolios.$inferSelect;
export type InsertPortfolio = z.infer<typeof insertPortfolioSchema>;

// ─── Snapshots ──────────────────────────────────────────
export const snapshots = pgTable("snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  portfolioId: varchar("portfolio_id"),
  asOfDate: text("as_of_date").notNull(),
  sourceName: text("source_name"),
  evidenceKind: text("evidence_kind"),
  totalValue: doublePrecision("total_value"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Stated period returns (%) from the PMS statement — if present, used in the
  // scorecard instead of computing TWRR from the time-series.
  r1m: real("r1m"),
  r3m: real("r3m"),
  r1y: real("r1y"),
  r3y: real("r3y"),
  r5y: real("r5y"),
  rSI: real("r_si"),
});

export const insertSnapshotSchema = createInsertSchema(snapshots).omit({ id: true, createdAt: true });
export type Snapshot = typeof snapshots.$inferSelect;
export type InsertSnapshot = z.infer<typeof insertSnapshotSchema>;

// SIP mandates describe expectations only. All financial entries remain in
// the existing reviewed trade ledger; no generated instalment changes wealth.
export const sipSchedules = pgTable("sip_schedules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  beneficiaryName: text("beneficiary_name"),
  schemeName: text("scheme_name").notNull(),
  isin: text("isin"),
  folio: text("folio").notNull(),
  plan: text("plan").notNull(),
  option: text("option").notNull(),
  amount: doublePrecision("amount").notNull(),
  dayOfMonth: integer("day_of_month").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date"),
  graceDays: integer("grace_days").notNull().default(7),
  status: text("status").notNull().default("ACTIVE"),
  pausedOn: text("paused_on"),
  version: integer("version").notNull().default(1),
  audit: jsonb("audit").notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => [
  index("sip_schedules_tenant_idx").on(t.tenantId, t.entityId),
  pgPolicy("sip_schedules_tenant", {
    for: "all", to: "public",
    using: sql`${t.tenantId} = current_app_tenant_id()`,
    withCheck: sql`${t.tenantId} = current_app_tenant_id()`,
  }),
]).enableRLS();

// ─── Equity Holdings Snapshot ───────────────────────────
// Global, provider-neutral identity for securities. Imported identifiers remain
// on holding rows; this nullable relationship is an additive resolution layer.
export const securityMaster = pgTable("security_master", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  canonicalName: text("canonical_name").notNull(),
  normalizedIsin: text("normalized_isin"),
  providerTicker: text("provider_ticker"),
  exchange: text("exchange"),
  market: text("market"),
  currency: text("currency"),
  securityType: text("security_type"), // INVIT is distinct from listed equity.
  status: text("status").notNull().default("unresolved"),
  source: text("source").notNull(),
  provenance: jsonb("provenance"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_security_master_normalized_isin")
    .on(t.normalizedIsin)
    .where(sql`${t.normalizedIsin} is not null`),
  index("idx_security_master_provider_ticker").on(t.providerTicker),
  check("security_master_status_check", sql`${t.status} in ('listed', 'private', 'unresolved')`),
]);

export const securityAliases = pgTable("security_aliases", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  securityId: varchar("security_id").notNull().references(() => securityMaster.id, { onDelete: "cascade" }),
  alias: text("alias").notNull(),
  normalizedAlias: text("normalized_alias").notNull(),
  source: text("source").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_security_aliases_normalized").on(t.normalizedAlias),
  index("idx_security_aliases_security_id").on(t.securityId),
]);

export const insertSecurityMasterSchema = createInsertSchema(securityMaster).omit({ id: true, createdAt: true, updatedAt: true });
export const insertSecurityAliasSchema = createInsertSchema(securityAliases).omit({ id: true, createdAt: true });
export type SecurityMaster = typeof securityMaster.$inferSelect;
export type InsertSecurityMaster = z.infer<typeof insertSecurityMasterSchema>;
export type SecurityAlias = typeof securityAliases.$inferSelect;
export type InsertSecurityAlias = z.infer<typeof insertSecurityAliasSchema>;

export const equityHoldings = pgTable("equity_holdings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  snapshotId: varchar("snapshot_id").notNull().references(() => snapshots.id),
  entityId: varchar("entity_id").references(() => entities.id),
  companyName: text("company_name").notNull(),
  ticker: text("ticker"),
  isin: text("isin"),
  exchange: text("exchange"),
  series: text("series"),
  market: text("market"),
  currency: text("currency"),
  accountId: text("account_id"),
  quantity: real("quantity").notNull(),
  lotSize: real("lot_size"),
  avgCost: real("avg_cost"),
  allocationPct: real("allocation_pct"),
  purchaseValue: doublePrecision("purchase_value"),
  marketPrice: real("market_price"),
  currentValue: doublePrecision("current_value"),
  gainValue: real("gain_value"),
  gainPct: real("gain_pct"),
  irr: real("irr"),
  purchaseDate: text("purchase_date"),
  needsReview: boolean("needs_review").default(false).notNull(),
  rawHoldingText: text("raw_holding_text"),
  rawRowJson: jsonb("raw_row_json"),
  securityId: varchar("security_id").references(() => securityMaster.id, { onDelete: "set null" }),
  // Server-owned investment lineage, carried between snapshots. Legacy rows
  // resolve through their retained source ID and corrected security evidence.
  positionId: varchar("position_id"),
}, (t) => [
  index("idx_equity_holdings_security_id").on(t.securityId),
  index("idx_equity_holdings_position_id").on(t.positionId),
]);

export const insertEquityHoldingSchema = createInsertSchema(equityHoldings).omit({ id: true, positionId: true });
export type EquityHolding = typeof equityHoldings.$inferSelect;
export type InsertEquityHolding = z.infer<typeof insertEquityHoldingSchema>;

// Tenant-owned labels for grouping listed-stock positions. Assignments are
// identity based (not snapshot-row based), so they survive statement reimports.
export const stockCategories = pgTable("stock_categories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  portfolioId: varchar("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_stock_categories_portfolio_name").on(t.tenantId, t.portfolioId, t.normalizedName),
  index("idx_stock_categories_tenant_portfolio").on(t.tenantId, t.portfolioId),
]);

export const stockCategoryAssignments = pgTable("stock_category_assignments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  portfolioId: varchar("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  categoryId: varchar("category_id").notNull().references(() => stockCategories.id, { onDelete: "cascade" }),
  // Null means the legacy whole-security assignment. Quantity splits are
  // owner-specific so the same stock can follow different strategies for
  // different family members while surviving snapshot reimports.
  ownerKey: text("owner_key"),
  allocatedQuantity: real("allocated_quantity"),
  securityId: varchar("security_id").references(() => securityMaster.id, { onDelete: "cascade" }),
  normalizedIsin: text("normalized_isin"),
  normalizedTicker: text("normalized_ticker"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_stock_category_assignment_security").on(t.tenantId, t.portfolioId, t.categoryId, t.ownerKey, t.securityId)
    .where(sql`${t.securityId} is not null`),
  uniqueIndex("uq_stock_category_assignment_isin").on(t.tenantId, t.portfolioId, t.categoryId, t.ownerKey, t.normalizedIsin)
    .where(sql`${t.normalizedIsin} is not null`),
  uniqueIndex("uq_stock_category_assignment_ticker").on(t.tenantId, t.portfolioId, t.categoryId, t.ownerKey, t.normalizedTicker)
    .where(sql`${t.normalizedTicker} is not null`),
  index("idx_stock_category_assignments_category").on(t.categoryId),
  check("stock_category_assignment_identity_check",
    sql`${t.securityId} is not null or ${t.normalizedIsin} is not null or ${t.normalizedTicker} is not null`),
  check("stock_category_assignment_quantity_check",
    sql`${t.allocatedQuantity} is null or ${t.allocatedQuantity} > 0`),
]);

export const insertStockCategorySchema = createInsertSchema(stockCategories).omit({ id: true, createdAt: true, updatedAt: true });
export type StockCategory = typeof stockCategories.$inferSelect;
export type StockCategoryAssignment = typeof stockCategoryAssignments.$inferSelect;

// Tenant-owned advisors and LRS row metadata.  Holdings continue to live in
// the existing FOREIGN_STOCKS snapshot model so all established FX/current-view
// readers can consume them. A tombstone is intentionally metadata, rather than
// a fake sale, so statement evidence is never rewritten.
export const lrsAdvisors = pgTable("lrs_advisors", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_lrs_advisors_tenant_name").on(t.tenantId, t.normalizedName),
  index("idx_lrs_advisors_tenant").on(t.tenantId),
]);

export const lrsEntryMetadata = pgTable("lrs_entry_metadata", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  holdingId: varchar("holding_id").notNull().references(() => equityHoldings.id, { onDelete: "cascade" }),
  advisorId: varchar("advisor_id").references(() => lrsAdvisors.id),
  investmentType: text("investment_type"),
  isManualEntry: boolean("is_manual_entry").default(false).notNull(),
  valuationDate: text("valuation_date"),
  couponRate: real("coupon_rate"),
  maturityDate: text("maturity_date"),
  notes: text("notes"),
  deletedAt: timestamp("deleted_at"),
  deletionSnapshot: jsonb("deletion_snapshot"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_lrs_entry_metadata_holding").on(t.holdingId),
  index("idx_lrs_entry_metadata_tenant").on(t.tenantId),
  index("idx_lrs_entry_metadata_advisor").on(t.advisorId),
]);

// Record-only LRS purchase/sale/dividend/split history. Every change is a new revision:
// source holdings and trade_transactions are never updated by this feature.
// recordId is also allowed to be an imported trade transaction id so an
// audited display correction can overlay that evidence without rewriting it.
export const lrsRecordHistoryEvents = pgTable("lrs_record_history_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  recordId: varchar("record_id").notNull().default(sql`gen_random_uuid()`),
  holdingId: varchar("holding_id").notNull(),
  sourceTradeTransactionId: varchar("source_trade_transaction_id"),
  source: text("source").notNull(), // manual | imported
  version: integer("version").notNull(),
  action: text("action").notNull(), // BUY | SELL | DIVIDEND | INTEREST (coupon) | SPLIT
  tradeDate: text("trade_date").notNull(),
  quantity: real("quantity"),
  price: real("price"),
  fees: real("fees").notNull().default(0),
  amount: real("amount").notNull(),
  grossAmount: doublePrecision("gross_amount"),
  taxWithheld: doublePrecision("tax_withheld"),
  netAmount: doublePrecision("net_amount"),
  currency: text("currency").notNull(),
  notes: text("notes"),
  isDeleted: boolean("is_deleted").notNull().default(false),
  createdByUserId: varchar("created_by_user_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_lrs_record_history_revision").on(t.tenantId, t.recordId, t.version),
  index("idx_lrs_record_history_holding").on(t.tenantId, t.holdingId),
  index("idx_lrs_record_history_source_trade").on(t.tenantId, t.sourceTradeTransactionId),
  check("lrs_record_history_source_check", sql`${t.source} in ('manual', 'imported')`),
  check("lrs_record_history_action_check", sql`${t.action} in ('BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'SPLIT')`),
  check("lrs_record_history_version_check", sql`${t.version} > 0`),
  // Deletion markers preserve imported evidence, including legacy zero units.
  check("lrs_record_history_quantity_check", sql`${t.isDeleted} OR ${t.action} IN ('DIVIDEND', 'INTEREST') OR (${t.action} = 'SPLIT' AND ${t.quantity} <> 0) OR ${t.quantity} > 0`),
  check("lrs_record_history_price_check", sql`${t.action} in ('DIVIDEND', 'INTEREST', 'SPLIT') OR ${t.price} >= 0`),
  check("lrs_record_history_fees_check", sql`${t.fees} >= 0`),
  check("lrs_record_history_sell_fees_check",
    sql`${t.action} <> 'SELL' or ${t.fees} <= ${t.quantity} * ${t.price}`),
  check("lrs_record_history_dividend_fields_check", sql`
    (${t.action} IN ('DIVIDEND', 'INTEREST') AND ${t.quantity} IS NULL AND ${t.price} IS NULL
      AND ${t.fees} = 0 AND ${t.grossAmount} > 0 AND ${t.taxWithheld} >= 0
      AND ${t.taxWithheld} <= ${t.grossAmount}
      AND abs(${t.netAmount} - (${t.grossAmount} - ${t.taxWithheld}))
        <= 1e-6 * greatest(1.0, abs(${t.grossAmount}), abs(${t.taxWithheld}))
      AND abs(${t.amount}::double precision - ${t.netAmount})
        <= 1e-6 * greatest(1.0, abs(${t.netAmount})))
    OR (${t.action} = 'SPLIT' AND ${t.quantity} IS NOT NULL AND ${t.quantity} <> 0
      AND ${t.price} IS NULL AND ${t.fees} = 0 AND ${t.amount} = 0
      AND ${t.grossAmount} IS NULL AND ${t.taxWithheld} IS NULL AND ${t.netAmount} IS NULL)
    OR
    (${t.action} NOT IN ('DIVIDEND', 'INTEREST', 'SPLIT') AND ${t.quantity} IS NOT NULL AND ${t.price} IS NOT NULL
      AND ${t.grossAmount} IS NULL AND ${t.taxWithheld} IS NULL AND ${t.netAmount} IS NULL)
  `),
]);

// ─── Companies ──────────────────────────────────────────
// Global reference table — no tenant_id
export const companies = pgTable("companies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  ticker: text("ticker"),
  exchange: text("exchange"),
  market: text("market"),
  currency: text("currency"),
  sector: text("sector"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertCompanySchema = createInsertSchema(companies).omit({ id: true, createdAt: true });
export type Company = typeof companies.$inferSelect;
export type InsertCompany = z.infer<typeof insertCompanySchema>;

// ─── Notes / Thesis ─────────────────────────────────────
export const notes = pgTable("notes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").notNull().references(() => companies.id),
  userId: varchar("user_id"),
  thesis: text("thesis"),
  bullCase: text("bull_case"),
  baseCase: text("base_case"),
  bearCase: text("bear_case"),
  risksJson: jsonb("risks_json").$type<string[]>(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_notes_tenant_id").on(t.tenantId),
  index("idx_notes_tenant_company").on(t.tenantId, t.companyId),
]);

export const insertNoteSchema = createInsertSchema(notes).omit({ id: true, updatedAt: true });
export type Note = typeof notes.$inferSelect;
export type InsertNote = z.infer<typeof insertNoteSchema>;

// ─── Peers ─────────────────────────────────────────────
export const peers = pgTable("peers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").notNull().references(() => companies.id),
  peerName: text("peer_name").notNull(),
  peerTicker: text("peer_ticker"),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_peers_tenant_id").on(t.tenantId),
  index("idx_peers_tenant_company").on(t.tenantId, t.companyId),
]);

export const insertPeerSchema = createInsertSchema(peers).omit({ id: true });
export type Peer = typeof peers.$inferSelect;
export type InsertPeer = z.infer<typeof insertPeerSchema>;

// ─── AI Forecast Analyses ───────────────────────────────
// User-supplied qualitative research + AI-generated forecast, saved per ticker.
export const aiForecasts = pgTable("ai_forecasts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  ticker: text("ticker").notNull(),
  companyName: text("company_name"),
  userInput: text("user_input").notNull(),
  resultJson: jsonb("result_json").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_ai_forecasts_tenant_ticker").on(t.tenantId, t.ticker),
]);

export const insertAiForecastSchema = createInsertSchema(aiForecasts).omit({ id: true, createdAt: true });
export type AiForecast = typeof aiForecasts.$inferSelect;
export type InsertAiForecast = z.infer<typeof insertAiForecastSchema>;

// ─── Catalysts ──────────────────────────────────────────
export const catalysts = pgTable("catalysts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").notNull().references(() => companies.id),
  userId: varchar("user_id"),
  date: text("date"),
  description: text("description").notNull(),
  expectedImpact: text("expected_impact"),
  confidence: integer("confidence"),
  status: text("status").notNull().default("Pending"),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_catalysts_tenant_id").on(t.tenantId),
  index("idx_catalysts_tenant_company").on(t.tenantId, t.companyId),
]);

export const insertCatalystSchema = createInsertSchema(catalysts).omit({ id: true });
export type Catalyst = typeof catalysts.$inferSelect;
export type InsertCatalyst = z.infer<typeof insertCatalystSchema>;

// ─── Triggers ───────────────────────────────────────────
export const triggers = pgTable("triggers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").notNull().references(() => companies.id),
  userId: varchar("user_id"),
  conditionText: text("condition_text").notNull(),
  rationale: text("rationale"),
  triggerType: text("trigger_type").notNull().default("Review"),
  reviewDate: text("review_date"),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_triggers_tenant_id").on(t.tenantId),
  index("idx_triggers_tenant_company").on(t.tenantId, t.companyId),
]);

export const insertTriggerSchema = createInsertSchema(triggers).omit({ id: true });
export type Trigger = typeof triggers.$inferSelect;
export type InsertTrigger = z.infer<typeof insertTriggerSchema>;

// ─── Decisions ──────────────────────────────────────────
export const decisions = pgTable("decisions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").references(() => companies.id),
  userId: varchar("user_id"),
  companyName: text("company_name"),
  decisionType: text("decision_type").notNull(),
  rationale: text("rationale").notNull(),
  confidence: integer("confidence").notNull(),
  sizing: text("sizing"),
  whatWouldMakeMeWrong: text("what_would_make_me_wrong"),
  reviewDate: text("review_date"),
  outcomeNotes: text("outcome_notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_decisions_tenant_id").on(t.tenantId),
  index("idx_decisions_tenant_user").on(t.tenantId, t.userId),
]);

export const insertDecisionSchema = createInsertSchema(decisions).omit({ id: true, createdAt: true });
export type Decision = typeof decisions.$inferSelect;
export type InsertDecision = z.infer<typeof insertDecisionSchema>;

// ─── Watchlist ──────────────────────────────────────────
export const watchlist = pgTable("watchlist", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").references(() => companies.id),
  userId: varchar("user_id"),
  companyName: text("company_name").notNull(),
  ticker: text("ticker"),
  exchange: text("exchange"),
  market: text("market"),
  tags: jsonb("tags").$type<string[]>(),
  entryCondition: text("entry_condition"),
  alertKeywords: jsonb("alert_keywords").$type<string[]>(),
  reminderDate: text("reminder_date"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_watchlist_tenant_id").on(t.tenantId),
  index("idx_watchlist_tenant_user").on(t.tenantId, t.userId),
]);

export const insertWatchlistSchema = createInsertSchema(watchlist).omit({ id: true, createdAt: true });
export type WatchlistItem = typeof watchlist.$inferSelect;
export type InsertWatchlistItem = z.infer<typeof insertWatchlistSchema>;

// ─── Screener Pins (tenant-owned shortlist for Opportunity Screener) ────────
export const screenerPins = pgTable("screener_pins", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  userId: varchar("user_id").notNull(),
  ticker: text("ticker").notNull(),
  name: text("name"),
  exchange: text("exchange"),
  country: text("country"),
  sector: text("sector"),
  currency: text("currency"),
  pinnedAt: timestamp("pinned_at").defaultNow().notNull(),
}, (t) => [
  index("idx_screener_pins_tenant_user").on(t.tenantId, t.userId),
  uniqueIndex("uq_screener_pins_tenant_user_ticker").on(t.tenantId, t.userId, t.ticker),
]);

export const insertScreenerPinSchema = createInsertSchema(screenerPins).omit({ id: true, pinnedAt: true });
export type ScreenerPin = typeof screenerPins.$inferSelect;
export type InsertScreenerPin = z.infer<typeof insertScreenerPinSchema>;

// ─── Themes / Opportunities ────────────────────────────
export const themes = pgTable("themes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  name: text("name").notNull(),
  geography: text("geography").notNull().default("India"),
  keywordsJson: jsonb("keywords_json").$type<string[]>(),
  industryBrief: text("industry_brief"),
  risksText: text("risks_text"),
  indicatorsJson: jsonb("indicators_json").$type<string[]>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_themes_tenant_id").on(t.tenantId),
  index("idx_themes_tenant_user").on(t.tenantId, t.userId),
]);

export const insertThemeSchema = createInsertSchema(themes).omit({ id: true, createdAt: true, updatedAt: true });
export type Theme = typeof themes.$inferSelect;
export type InsertTheme = z.infer<typeof insertThemeSchema>;

export const themeCompanies = pgTable("theme_companies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  themeId: varchar("theme_id").notNull().references(() => themes.id),
  companyName: text("company_name").notNull(),
  ticker: text("ticker"),
  relevanceScore: integer("relevance_score"),
  rationale: text("rationale"),
  qualityScore: integer("quality_score"),
  growthScore: integer("growth_score"),
  valuationScore: integer("valuation_score"),
  evidenceJson: jsonb("evidence_json").$type<string[]>(),
});

export const insertThemeCompanySchema = createInsertSchema(themeCompanies).omit({ id: true });
export type ThemeCompany = typeof themeCompanies.$inferSelect;
export type InsertThemeCompany = z.infer<typeof insertThemeCompanySchema>;

export const themeSources = pgTable("theme_sources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  themeId: varchar("theme_id").notNull().references(() => themes.id),
  title: text("title").notNull(),
  source: text("source"),
  url: text("url"),
  publishedAt: text("published_at"),
  snippet: text("snippet"),
});

export const insertThemeSourceSchema = createInsertSchema(themeSources).omit({ id: true });
export type ThemeSource = typeof themeSources.$inferSelect;
export type InsertThemeSource = z.infer<typeof insertThemeSourceSchema>;

// ─── Mutual Fund Data ─────────────────────────────────
// Hybrid table: market reference data + some user-specific fields.
// tenant_id is nullable; full hybrid split deferred to Phase 4+.
export const mutualFundData = pgTable("mutual_fund_data", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").notNull().references(() => companies.id),
  schemeCode: text("scheme_code"),
  category: text("category"),
  subCategory: text("sub_category"),
  fundHouse: text("fund_house"),
  fundManager: text("fund_manager"),
  benchmark: text("benchmark"),
  investmentStyle: text("investment_style"),
  aum: real("aum"),
  expenseRatio: real("expense_ratio"),
  exitLoad: text("exit_load"),
  launchDate: text("launch_date"),
  return6m: real("return_6m"),
  return1y: real("return_1y"),
  return3y: real("return_3y"),
  return5y: real("return_5y"),
  benchReturn1y: real("bench_return_1y"),
  benchReturn3y: real("bench_return_3y"),
  categoryRank: integer("category_rank"),
  categoryTotal: integer("category_total"),
  sharpeRatio: real("sharpe_ratio"),
  sortinoRatio: real("sortino_ratio"),
  stdDeviation: real("std_deviation"),
  maxDrawdown: real("max_drawdown"),
  beta: real("beta"),
  alpha: real("alpha"),
  navLatest: real("nav_latest"),
  navDate: text("nav_date"),
  returnSinceInception: real("return_since_inception"),
  manualPurchaseDate: text("manual_purchase_date"),
  prospectNotes: text("prospect_notes"),
  categoryOutlook: text("category_outlook"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_mutual_fund_data_tenant_id").on(t.tenantId),
  index("idx_mutual_fund_data_tenant_company").on(t.tenantId, t.companyId),
]);

export const insertMutualFundDataSchema = createInsertSchema(mutualFundData).omit({ id: true, updatedAt: true });
export type MutualFundData = typeof mutualFundData.$inferSelect;
export type InsertMutualFundData = z.infer<typeof insertMutualFundDataSchema>;

// ─── Private Investments ─────────────────────────────
export const privateInvestments = pgTable("private_investments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  entityId: varchar("entity_id").references(() => entities.id),
  companyName: text("company_name").notNull(),
  sector: text("sector"),
  stage: text("stage"),
  instrumentType: text("instrument_type"),
  // Explicit provenance lets manual records be updated directly while legacy
  // null-source records remain conservatively treated as imported.
  source: text("source"),
  investmentDate: text("investment_date"),
  quantity: real("quantity"),
  avgCost: real("avg_cost"),
  marketPrice: real("market_price"),
  amountInvested: real("amount_invested"),
  currentValuation: real("current_valuation"),
  stakePct: real("stake_pct"),
  currency: text("currency").default("INR"),
  status: text("status").notNull().default("Active"),
  moic: real("moic"),
  irr: real("irr"),
  exitDate: text("exit_date"),
  exitAmount: real("exit_amount"),
  notes: text("notes"),
  contactPerson: text("contact_person"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_private_investments_tenant_id").on(t.tenantId),
  index("idx_private_investments_tenant_user").on(t.tenantId, t.userId),
]);

export const insertPrivateInvestmentSchema = createInsertSchema(privateInvestments).omit({ id: true, createdAt: true, updatedAt: true });
export type PrivateInvestment = typeof privateInvestments.$inferSelect;
export type InsertPrivateInvestment = z.infer<typeof insertPrivateInvestmentSchema>;

// ─── Private Equity Funds ──────────────────────────────
export const privateEquityFunds = pgTable("private_equity_funds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  entityId: varchar("entity_id").references(() => entities.id),
  fundName: text("fund_name").notNull(),
  fundManager: text("fund_manager"),
  strategy: text("strategy"),
  vintageYear: integer("vintage_year"),
  committedCapital: real("committed_capital"),
  calledCapital: real("called_capital"),
  distributions: real("distributions"),
  nav: real("nav"),
  dpi: real("dpi"),
  tvpi: real("tvpi"),
  rvpi: real("rvpi"),
  irr: real("irr"),
  currency: text("currency").default("INR"),
  status: text("status").notNull().default("Active"),
  investmentDate: text("investment_date"),
  maturityDate: text("maturity_date"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_private_equity_funds_tenant_id").on(t.tenantId),
  index("idx_private_equity_funds_tenant_user").on(t.tenantId, t.userId),
  uniqueIndex("uq_private_equity_tenant_owner_name").on(
    sql`coalesce(${t.tenantId}, '')`,
    sql`coalesce(${t.entityId}, '')`,
    sql`lower(trim(${t.fundName}))`,
  ),
]);

export const insertPrivateEquityFundSchema = createInsertSchema(privateEquityFunds).omit({ id: true, createdAt: true, updatedAt: true });
export type PrivateEquityFund = typeof privateEquityFunds.$inferSelect;
export type InsertPrivateEquityFund = z.infer<typeof insertPrivateEquityFundSchema>;

// ─── Simulation Portfolios ──────────────────────────────
export const simulationPortfolios = pgTable("simulation_portfolios", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  name: text("name").notNull(),
  theme: text("theme"),
  description: text("description"),
  currency: text("currency").default("INR"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_simulation_portfolios_tenant_id").on(t.tenantId),
  index("idx_simulation_portfolios_tenant_user").on(t.tenantId, t.userId),
]);

export const insertSimulationPortfolioSchema = createInsertSchema(simulationPortfolios).omit({ id: true, createdAt: true, updatedAt: true });
export type SimulationPortfolio = typeof simulationPortfolios.$inferSelect;
export type InsertSimulationPortfolio = z.infer<typeof insertSimulationPortfolioSchema>;

// ─── Simulation Holdings ──────────────────────────────
// Child of simulation_portfolios — inherits tenant via parent FK
export const simulationHoldings = pgTable("simulation_holdings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  simulationPortfolioId: varchar("simulation_portfolio_id").notNull().references(() => simulationPortfolios.id, { onDelete: "cascade" }),
  companyName: text("company_name").notNull(),
  ticker: text("ticker"),
  exchange: text("exchange"),
  market: text("market"),
  currency: text("currency").default("INR"),
  quantity: real("quantity").notNull(),
  buyPrice: real("buy_price").notNull(),
  buyDate: text("buy_date"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertSimulationHoldingSchema = createInsertSchema(simulationHoldings).omit({ id: true, createdAt: true });
export type SimulationHolding = typeof simulationHoldings.$inferSelect;
export type InsertSimulationHolding = z.infer<typeof insertSimulationHoldingSchema>;

// ─── MF Portfolio Snapshots ──────────────────────────────
export const mfPortfolioSnapshots = pgTable("mf_portfolio_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  name: text("name").notNull(),
  snapshotDate: text("snapshot_date").notNull(),
  notes: text("notes"),
  totalValue: real("total_value"),
  totalInvested: real("total_invested"),
  avgScore: real("avg_score"),
  fundCount: integer("fund_count"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_mf_portfolio_snapshots_tenant_id").on(t.tenantId),
  index("idx_mf_portfolio_snapshots_tenant_user").on(t.tenantId, t.userId),
]);

export const insertMfPortfolioSnapshotSchema = createInsertSchema(mfPortfolioSnapshots).omit({ id: true, createdAt: true });
export type MfPortfolioSnapshot = typeof mfPortfolioSnapshots.$inferSelect;
export type InsertMfPortfolioSnapshot = z.infer<typeof insertMfPortfolioSnapshotSchema>;

// ─── MF Snapshot Funds ───────────────────────────────────
// Child of mf_portfolio_snapshots — inherits tenant via parent FK
export const mfSnapshotFunds = pgTable("mf_snapshot_funds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  snapshotId: varchar("snapshot_id").notNull().references(() => mfPortfolioSnapshots.id, { onDelete: "cascade" }),
  fundName: text("fund_name").notNull(),
  schemeCode: text("scheme_code"),
  category: text("category"),
  entityName: text("entity_name"),
  currentValue: real("current_value"),
  investedValue: real("invested_value"),
  return1y: real("return_1y"),
  return3y: real("return_3y"),
  return5y: real("return_5y"),
  alpha3y: real("alpha_3y"),
  alpha5y: real("alpha_5y"),
  sortinoRatio: real("sortino_ratio"),
  sharpeRatio: real("sharpe_ratio"),
  maxDrawdown: real("max_drawdown"),
  compositeScore: real("composite_score"),
  decision: text("decision"),
  decisionLabel: text("decision_label"),
  decisionReason: text("decision_reason"),
});

export const insertMfSnapshotFundSchema = createInsertSchema(mfSnapshotFunds).omit({ id: true });
export type MfSnapshotFund = typeof mfSnapshotFunds.$inferSelect;
export type InsertMfSnapshotFund = z.infer<typeof insertMfSnapshotFundSchema>;

// ─── MF Performance Trackers ─────────────────────────────
export const mfPerformanceTrackers = pgTable("mf_performance_trackers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  name: text("name").notNull(),
  baselineSnapshotId: varchar("baseline_snapshot_id").notNull().references(() => mfPortfolioSnapshots.id, { onDelete: "cascade" }),
  baselineDate: text("baseline_date").notNull(),
  notes: text("notes"),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  lastCheckpointAt: timestamp("last_checkpoint_at"),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_mf_performance_trackers_tenant_id").on(t.tenantId),
  index("idx_mf_performance_trackers_tenant_user").on(t.tenantId, t.userId),
]);

export const insertMfPerformanceTrackerSchema = createInsertSchema(mfPerformanceTrackers).omit({ id: true, createdAt: true, lastCheckpointAt: true });
export type MfPerformanceTracker = typeof mfPerformanceTrackers.$inferSelect;
export type InsertMfPerformanceTracker = z.infer<typeof insertMfPerformanceTrackerSchema>;

// ─── MF Performance Checkpoints ──────────────────────────
// Child of mf_performance_trackers — inherits tenant via parent FK
export const mfPerformanceCheckpoints = pgTable("mf_performance_checkpoints", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  trackerId: varchar("tracker_id").notNull().references(() => mfPerformanceTrackers.id, { onDelete: "cascade" }),
  checkpointDate: text("checkpoint_date").notNull(),
  baselineTotalValue: real("baseline_total_value"),
  currentTotalValue: real("current_total_value"),
  baselineTotalInvested: real("baseline_total_invested"),
  currentTotalInvested: real("current_total_invested"),
  baselineReturnPct: real("baseline_return_pct"),
  currentReturnPct: real("current_return_pct"),
  baselineAvgScore: real("baseline_avg_score"),
  currentAvgScore: real("current_avg_score"),
  baselineAvgSortino: real("baseline_avg_sortino"),
  currentAvgSortino: real("current_avg_sortino"),
  baselineAvgSharpe: real("baseline_avg_sharpe"),
  currentAvgSharpe: real("current_avg_sharpe"),
  baselineMaxDrawdown: real("baseline_max_drawdown"),
  currentMaxDrawdown: real("current_max_drawdown"),
  baselineIrr: real("baseline_irr"),
  currentIrr: real("current_irr"),
  baselineFundCount: integer("baseline_fund_count"),
  currentFundCount: integer("current_fund_count"),
  baselineFundsJson: text("baseline_funds_json"),
  currentFundsJson: text("current_funds_json"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertMfPerformanceCheckpointSchema = createInsertSchema(mfPerformanceCheckpoints).omit({ id: true, createdAt: true });
export type MfPerformanceCheckpoint = typeof mfPerformanceCheckpoints.$inferSelect;
export type InsertMfPerformanceCheckpoint = z.infer<typeof insertMfPerformanceCheckpointSchema>;

// ─── PMS Cash Flows (for Real IRR) ──────────────────────
// Child of portfolios — inherits tenant via parent FK
export const pmsCashFlows = pgTable("pms_cash_flows", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  portfolioId: varchar("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  date: text("date").notNull(),
  amount: doublePrecision("amount").notNull(),
  grossAmount: doublePrecision("gross_amount"),
  withholdingTax: doublePrecision("withholding_tax"),
  taxJurisdiction: text("tax_jurisdiction"),
  type: text("type").notNull(),
  financialYear: text("financial_year"),
  description: text("description"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").references(() => entities.id, { onDelete: "restrict" }),
  fundGroupKey: text("fund_group_key"),
  currency: text("currency").notNull().default("INR"),
  sourceType: text("source_type").notNull().default("MANUAL"),
  evidenceReference: text("evidence_reference"),
  evidenceMetadata: jsonb("evidence_metadata").$type<Record<string, unknown> | null>(),
  evidenceIdentity: text("evidence_identity"),
  entryKind: text("entry_kind").notNull().default("ORIGINAL"),
  supersedesId: varchar("supersedes_id"),
  actorUserId: varchar("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
}, (t) => [
  index("idx_pms_flows_tenant_fund_date").on(t.tenantId, t.entityId, t.portfolioId, t.date),
  uniqueIndex("uq_pms_flows_supersedes").on(t.supersedesId),
  uniqueIndex("uq_pms_flows_evidence")
    .on(t.tenantId, sql`COALESCE(${t.entityId}, '')`, t.fundGroupKey, t.evidenceIdentity)
    .where(sql`${t.entryKind} = 'ORIGINAL' AND ${t.evidenceIdentity} IS NOT NULL`),
  check("pms_flows_date_check", sql`${t.date} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  check("pms_flows_amount_check", sql`${t.amount} > 0`),
  check("pms_flows_gross_amount_check", sql`${t.grossAmount} IS NULL OR ${t.grossAmount} > 0`),
  check("pms_flows_withholding_tax_check", sql`${t.withholdingTax} IS NULL OR ${t.withholdingTax} >= 0`),
  check("pms_flows_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  check("pms_flows_kind_check", sql`${t.entryKind} IN ('ORIGINAL','CORRECTION','REVERSAL')`),
  check("pms_flows_parent_check", sql`(${t.entryKind} = 'ORIGINAL' AND ${t.supersedesId} IS NULL) OR (${t.entryKind} <> 'ORIGINAL' AND ${t.supersedesId} IS NOT NULL)`),
  check("pms_flows_source_check", sql`${t.sourceType} IN ('MANUAL','STATEMENT','IMPORT')`),
  check("pms_flows_type_check_v2", sql`${t.type} IN ('CONTRIBUTION','WITHDRAWAL','CAPITAL_DISTRIBUTION','TAX_PAYMENT','INVESTMENT','DISTRIBUTION','INTEREST','DIVIDEND','PRINCIPAL_REPAYMENT')`),
]);

export const insertPmsCashFlowSchema = createInsertSchema(pmsCashFlows, {
  evidenceMetadata: z.record(z.unknown()).nullable().optional(),
}).omit({ id: true, createdAt: true });
export type PmsCashFlow = typeof pmsCashFlows.$inferSelect;
export type InsertPmsCashFlow = z.infer<typeof insertPmsCashFlowSchema>;

// ─── PMS Industry Schemes (League Table) ─────────────────
// Global reference table — no tenant_id
export const pmsIndustrySchemes = pgTable("pms_industry_schemes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  strategyName: text("strategy_name").notNull(),
  managerName: text("manager_name").notNull(),
  fundManagerPerson: text("fund_manager_person"),
  category: text("category"),
  aumCr: real("aum_cr"),
  return1m: real("return_1m"),
  return3m: real("return_3m"),
  return6m: real("return_6m"),
  return1y: real("return_1y"),
  return2y: real("return_2y"),
  return3y: real("return_3y"),
  return5y: real("return_5y"),
  returnSI: real("return_si"),
  alpha1y: real("alpha_1y"),
  alphaSI: real("alpha_si"),
  beta1y: real("beta_1y"),
  sd1y: real("sd_1y"),
  sharpe1y: real("sharpe_1y"),
  infoRatioSI: real("info_ratio_si"),
  relativeAlpha1y: real("relative_alpha_1y"),
  pctPositiveMonths: real("pct_positive_months"),
  consistencyRatio: real("consistency_ratio"),
  benchmark: text("benchmark"),
  inceptionDate: text("inception_date"),
  minInvestmentLacs: real("min_investment_lacs"),
  feeStructure: text("fee_structure"),
  source: text("source"),
  asOfDate: text("as_of_date"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertPmsIndustrySchemeSchema = createInsertSchema(pmsIndustrySchemes).omit({ id: true, createdAt: true, updatedAt: true });
export type PmsIndustryScheme = typeof pmsIndustrySchemes.$inferSelect;
export type InsertPmsIndustryScheme = z.infer<typeof insertPmsIndustrySchemeSchema>;

// ─── PMS Scheme Overrides ─────────────────────────────────
// Tenant-owned manual mapping from a PMS portfolio to a catalog scheme in
// pms_industry_schemes. Used by the Performance Scorecard so users can pin a
// boutique/renamed PMS portfolio to the correct catalog scheme when fuzzy
// auto-matching misses. tenant_id is set server-side only (never trusted from
// the frontend). One override per (tenant, portfolio).
export const pmsSchemeOverrides = pgTable("pms_scheme_overrides", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  portfolioId: varchar("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  schemeId: varchar("scheme_id").notNull().references(() => pmsIndustrySchemes.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_pms_scheme_overrides_tenant_id").on(t.tenantId),
  uniqueIndex("uq_pms_scheme_overrides_tenant_portfolio").on(t.tenantId, t.portfolioId),
]);

export const insertPmsSchemeOverrideSchema = createInsertSchema(pmsSchemeOverrides).omit({ id: true, createdAt: true, updatedAt: true });
export type PmsSchemeOverride = typeof pmsSchemeOverrides.$inferSelect;
export type InsertPmsSchemeOverride = z.infer<typeof insertPmsSchemeOverrideSchema>;

// ─── PE/AIF Industry Funds ────────────────────────────────
// Global reference table — no tenant_id
export const peIndustryFunds = pgTable("pe_industry_funds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  fundName: text("fund_name").notNull(),
  fundManager: text("fund_manager").notNull(),
  category: text("category"),
  strategy: text("strategy"),
  vintageYear: integer("vintage_year"),
  fundSizeCr: real("fund_size_cr"),
  deployedCr: real("deployed_cr"),
  realizedValueCr: real("realized_value_cr"),
  unrealizedValueCr: real("unrealized_value_cr"),
  tvpiGross: real("tvpi_gross"),
  tvpiNet: real("tvpi_net"),
  dpiNet: real("dpi_net"),
  rvpiNet: real("rvpi_net"),
  irrGross: real("irr_gross"),
  irrNet: real("irr_net"),
  moic: real("moic"),
  pmeAlpha: real("pme_alpha"),
  benchmark: text("benchmark"),
  currency: text("currency").default("INR"),
  status: text("status").default("Active"),
  sebiCategory: text("sebi_category"),
  numPortfolioCompanies: integer("num_portfolio_companies"),
  numExits: integer("num_exits"),
  inceptionDate: text("inception_date"),
  source: text("source"),
  asOfDate: text("as_of_date"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertPeIndustryFundSchema = createInsertSchema(peIndustryFunds).omit({ id: true, createdAt: true, updatedAt: true });
export type PeIndustryFund = typeof peIndustryFunds.$inferSelect;
export type InsertPeIndustryFund = z.infer<typeof insertPeIndustryFundSchema>;

// ─── Financial Goals ─────────────────────────────────────
export const goals = pgTable("goals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  name: text("name").notNull(),
  targetAmount: real("target_amount").notNull(),
  targetDate: text("target_date"),
  currentAmount: real("current_amount").default(0),
  currency: text("currency").default("INR"),
  category: text("category"),
  priority: text("priority").default("Medium"),
  notes: text("notes"),
  linkedPortfolioIds: jsonb("linked_portfolio_ids").$type<string[]>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_goals_tenant_id").on(t.tenantId),
  index("idx_goals_tenant_user").on(t.tenantId, t.userId),
]);

export const insertGoalSchema = createInsertSchema(goals).omit({ id: true, createdAt: true, updatedAt: true });
export type Goal = typeof goals.$inferSelect;
export type InsertGoal = z.infer<typeof insertGoalSchema>;

// ─── Stress Test Scenarios (custom, user-defined) ────────
export const stressScenarios = pgTable("stress_scenarios", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  name: text("name").notNull(),
  description: text("description"),
  equityDrawdown: real("equity_drawdown").notNull(),
  sectorDrawdowns: jsonb("sector_drawdowns").$type<Record<string, number>>(),
  mcapDrawdowns: jsonb("mcap_drawdowns").$type<Record<string, number>>(),
  classDrawdowns: jsonb("class_drawdowns").$type<Record<string, number>>(),
  recoveryMonths: integer("recovery_months").notNull().default(0),
  lastCurrentValue: real("last_current_value"),
  lastStressedValue: real("last_stressed_value"),
  lastImpact: real("last_impact"),
  lastImpactPct: real("last_impact_pct"),
  lastComputedAt: timestamp("last_computed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_stress_scenarios_tenant_id").on(t.tenantId),
  index("idx_stress_scenarios_tenant_user").on(t.tenantId, t.userId),
]);

export const insertStressScenarioSchema = createInsertSchema(stressScenarios).omit({ id: true, createdAt: true, updatedAt: true });
export type StressScenario = typeof stressScenarios.$inferSelect;
export type InsertStressScenario = z.infer<typeof insertStressScenarioSchema>;

// ─── Rebalancing Targets ─────────────────────────────────
export const rebalanceTargets = pgTable("rebalance_targets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  name: text("name").notNull(),
  dimension: text("dimension").notNull(),
  targetPct: real("target_pct").notNull(),
  thresholdPct: real("threshold_pct").default(5),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_rebalance_targets_tenant_id").on(t.tenantId),
  index("idx_rebalance_targets_tenant_user").on(t.tenantId, t.userId),
]);

export const insertRebalanceTargetSchema = createInsertSchema(rebalanceTargets).omit({ id: true, createdAt: true });
export type RebalanceTarget = typeof rebalanceTargets.$inferSelect;
export type InsertRebalanceTarget = z.infer<typeof insertRebalanceTargetSchema>;

// ─── Audit Events ────────────────────────────────────────
export const auditEvents = pgTable("audit_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id"),
  action: text("action").notNull(),
  details: text("details"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_audit_events_tenant_id").on(t.tenantId),
  index("idx_audit_events_tenant_user").on(t.tenantId, t.userId),
]);

export const insertAuditEventSchema = createInsertSchema(auditEvents).omit({ id: true, createdAt: true });
export type AuditEvent = typeof auditEvents.$inferSelect;
export type InsertAuditEvent = z.infer<typeof insertAuditEventSchema>;

// ─── PMS Churn (Quarterly Realized Gains) ────────────────
// Child of portfolios — inherits tenant via parent FK
export const pmsChurn = pgTable("pms_churn", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  portfolioId: varchar("portfolio_id").notNull(),
  fiscalYear: text("fiscal_year").notNull(),
  quarter: text("quarter").notNull(),
  realizedStcg: real("realized_stcg").default(0),
  realizedLtcg: real("realized_ltcg").default(0),
  turnover: real("turnover"),
  tradesCount: integer("trades_count"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertPmsChurnSchema = createInsertSchema(pmsChurn).omit({ id: true, createdAt: true });
export type PmsChurn = typeof pmsChurn.$inferSelect;
export type InsertPmsChurn = z.infer<typeof insertPmsChurnSchema>;

// ─── AI Insights ────────────────────────────────────────
export const aiInsights = pgTable("ai_insights", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  type: text("type").notNull(),
  title: text("title").notNull(),
  content: text("content").notNull(),
  context: jsonb("context"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_ai_insights_tenant_id").on(t.tenantId),
  index("idx_ai_insights_tenant_user").on(t.tenantId, t.userId),
]);

export const insertAiInsightSchema = createInsertSchema(aiInsights).omit({ id: true, createdAt: true });
export type AiInsight = typeof aiInsights.$inferSelect;
export type InsertAiInsight = z.infer<typeof insertAiInsightSchema>;

// ─── Debt Funds ──────────────────────────────────────────
export const debtFunds = pgTable("debt_funds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  entityId: varchar("entity_id").references(() => entities.id),
  fundName: text("fund_name").notNull(),
  schemeCode: text("scheme_code"),
  category: text("category"),
  subCategory: text("sub_category"),
  fundHouse: text("fund_house"),
  fundManager: text("fund_manager"),
  benchmark: text("benchmark"),
  investedAmount: real("invested_amount").notNull(),
  currentValue: real("current_value").notNull(),
  units: real("units"),
  nav: real("nav"),
  purchaseDate: text("purchase_date"),
  ytm: real("ytm"),
  modifiedDuration: real("modified_duration"),
  averageMaturity: real("average_maturity"),
  macaulayDuration: real("macaulay_duration"),
  aum: real("aum"),
  expenseRatio: real("expense_ratio"),
  exitLoad: text("exit_load"),
  creditQualityAAA: real("credit_quality_aaa"),
  creditQualityAA: real("credit_quality_aa"),
  creditQualityA: real("credit_quality_a"),
  creditQualityBBB: real("credit_quality_bbb"),
  creditQualityBelowBBB: real("credit_quality_below_bbb"),
  creditQualitySovereign: real("credit_quality_sovereign"),
  creditQualityCash: real("credit_quality_cash"),
  return1m: real("return_1m"),
  return3m: real("return_3m"),
  return6m: real("return_6m"),
  return1y: real("return_1y"),
  return3y: real("return_3y"),
  return5y: real("return_5y"),
  riskLevel: text("risk_level"),
  growwRating: real("groww_rating"),
  notes: text("notes"),
  // CAS/MF Central identity is deliberately stored separately from the
  // display name: names and plan labels are not authoritative identifiers.
  sourceIsin: text("source_isin"),
  sourceFolio: text("source_folio"),
  sourceAsOfDate: text("source_as_of_date"),
  reconciliationProvenance: jsonb("reconciliation_provenance"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_debt_funds_tenant_id").on(t.tenantId),
  index("idx_debt_funds_tenant_user").on(t.tenantId, t.userId),
  uniqueIndex("uq_debt_funds_tenant_normalized_identity")
    .on(t.tenantId, sql`upper(trim(${t.sourceIsin}))`, sql`upper(trim(coalesce(${t.sourceFolio}, '')))` )
    .where(sql`${t.sourceIsin} is not null`),
]);

export const insertDebtFundSchema = createInsertSchema(debtFunds).omit({ id: true, createdAt: true, updatedAt: true });
export type DebtFund = typeof debtFunds.$inferSelect;
export type InsertDebtFund = z.infer<typeof insertDebtFundSchema>;

// ─── Insurance Policies ──────────────────────────────────
export const insurancePolicies = pgTable("insurance_policies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  entityId: varchar("entity_id").references(() => entities.id),
  policyNumber: text("policy_number").notNull(),
  policyName: text("policy_name").notNull(),
  insurer: text("insurer"),
  purpose: text("purpose"),
  category: text("category"),
  policyType: text("policy_type"),
  planName: text("plan_name"),
  premiumAmount: real("premium_amount"),
  // Confirmed number of annual premiums paid; null on legacy records with
  // unknown payment history. Do not derive from the policy start date.
  premiumPaidYears: integer("premium_paid_years"),
  premiumCurrency: text("premium_currency").notNull().default("INR"),
  sumAssured: real("sum_assured"),
  sumInsuredCurrency: text("sum_insured_currency").notNull().default("INR"),
  currentValue: real("current_value"),
  maturityDate: text("maturity_date"),
  startDate: text("start_date"),
  endDate: text("end_date"),
  description: text("description"),
  premiumFrequency: text("premium_frequency"),
  status: text("status").default("Active"),
  nominee: text("nominee"),
  units: real("units"),
  nav: real("nav"),
  fundValue: real("fund_value"),
  notes: text("notes"),
  source: text("source"),
  renewedFromPolicyId: varchar("renewed_from_policy_id"),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_insurance_policies_tenant_id").on(t.tenantId),
  index("idx_insurance_policies_tenant_user").on(t.tenantId, t.userId),
]);

export const insertInsurancePolicySchema = createInsertSchema(insurancePolicies).omit({ id: true, createdAt: true, updatedAt: true });
export type InsurancePolicy = typeof insurancePolicies.$inferSelect;
export type InsertInsurancePolicy = z.infer<typeof insertInsurancePolicySchema>;

// Declare the same policies in the schema source as in development setup.
// Otherwise schema synchronization can retain names but lose predicates.
function documentTenantPolicies(table: string) {
  const predicate = sql`tenant_id = NULLIF(current_setting('app.active_tenant_id', true), '')`;
  return [
    pgPolicy(`${table}_select_policy`, { for: "select", to: "public", using: predicate }),
    pgPolicy(`${table}_insert_policy`, { for: "insert", to: "public", withCheck: predicate }),
    pgPolicy(`${table}_update_policy`, { for: "update", to: "public", using: predicate, withCheck: predicate }),
    pgPolicy(`${table}_delete_policy`, { for: "delete", to: "public", using: predicate }),
  ];
}

export const insurancePolicyDocuments = pgTable("insurance_policy_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  policyId: varchar("policy_id").notNull().references(() => insurancePolicies.id, { onDelete: "cascade" }),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileData: bytea("file_data").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_insurance_policy_documents_policy").on(t.policyId),
  index("idx_insurance_policy_documents_tenant").on(t.tenantId),
  ...documentTenantPolicies("insurance_policy_documents"),
]).enableRLS();

export type InsurancePolicyDocument = typeof insurancePolicyDocuments.$inferSelect;

// ─── Real Estate Properties ──────────────────────────────
export const realEstateProperties = pgTable("real_estate_properties", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  entityId: varchar("entity_id").references(() => entities.id),
  propertyName: text("property_name").notNull(),
  propertyType: text("property_type"),
  address: text("address"),
  city: text("city"),
  purchasePrice: real("purchase_price"),
  currentValue: real("current_value"),
  purchaseDate: text("purchase_date"),
  area: text("area"),
  ownership: text("ownership"),
  rentalIncome: real("rental_income"),
  loanOutstanding: real("loan_outstanding"),
  status: text("status").default("Owned"),
  notes: text("notes"),
  source: text("source"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_real_estate_tenant_id").on(t.tenantId),
  index("idx_real_estate_tenant_user").on(t.tenantId, t.userId),
]);

export const insertRealEstatePropertySchema = createInsertSchema(realEstateProperties).omit({ id: true, createdAt: true, updatedAt: true });
export type RealEstateProperty = typeof realEstateProperties.$inferSelect;
export type InsertRealEstateProperty = z.infer<typeof insertRealEstatePropertySchema>;

// Retained append-only source-ledger schemas. These declarations protect
// production evidence created by later versions even though the restored Reco
// implementation does not currently expose their write APIs.
export const externalCashEvents = pgTable("external_cash_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").notNull().references(() => entities.id, { onDelete: "restrict" }),
  eventType: text("event_type").notNull(),
  eventDate: text("event_date").notNull(),
  periodMonth: text("period_month"),
  taxYear: text("tax_year"),
  amount: real("amount").notNull(),
  currency: text("currency").notNull(),
  category: text("category"),
  notes: text("notes"),
  evidenceReference: text("evidence_reference"),
  evidenceMetadata: jsonb("evidence_metadata").$type<Record<string, unknown> | null>(),
  sourceFingerprint: text("source_fingerprint"),
  entryKind: text("entry_kind").notNull().default("ORIGINAL"),
  supersedesId: varchar("supersedes_id"),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_external_cash_events_scope_date").on(t.tenantId, t.entityId, t.eventDate),
  index("idx_external_cash_events_supersedes").on(t.supersedesId),
  uniqueIndex("uq_external_cash_events_supersedes").on(t.supersedesId),
  uniqueIndex("uq_external_cash_events_monthly_spending")
    .on(t.tenantId, t.entityId, t.currency, t.periodMonth)
    .where(sql`${t.entryKind} = 'ORIGINAL' AND ${t.eventType} = 'HOUSEHOLD_SPENDING'`),
  uniqueIndex("uq_external_cash_events_original_fingerprint")
    .on(t.tenantId, t.sourceFingerprint)
    .where(sql`${t.entryKind} = 'ORIGINAL' AND ${t.sourceFingerprint} IS NOT NULL`),
  check("external_cash_events_type_check", sql`${t.eventType} IN ('FRESH_INFUSION','HOUSEHOLD_SPENDING','TAX','OTHER_INFLOW','OTHER_OUTFLOW')`),
  check("external_cash_events_kind_check", sql`${t.entryKind} IN ('ORIGINAL','CORRECTION','REVERSAL')`),
  check("external_cash_events_positive_amount", sql`${t.amount} > 0`),
  check("external_cash_events_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  check("external_cash_events_date_check", sql`${t.eventDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  check("external_cash_events_month_check", sql`${t.periodMonth} IS NULL OR ${t.periodMonth} ~ '^[0-9]{4}-[0-9]{2}$'`),
  check("external_cash_events_spending_month_check", sql`(${t.eventType} <> 'HOUSEHOLD_SPENDING') OR (${t.periodMonth} IS NOT NULL AND ${t.periodMonth} = substring(${t.eventDate} from 1 for 7))`),
  check("external_cash_events_tax_year_check", sql`(${t.eventType} <> 'TAX') OR (${t.taxYear} IS NOT NULL AND ${t.taxYear} ~ '^[0-9]{4}(-[0-9]{2})?$')`),
  check("external_cash_events_parent_check", sql`(${t.entryKind} = 'ORIGINAL' AND ${t.supersedesId} IS NULL) OR (${t.entryKind} <> 'ORIGINAL' AND ${t.supersedesId} IS NOT NULL)`),
  check("external_cash_events_fingerprint_check", sql`(${t.entryKind} <> 'ORIGINAL') OR (${t.sourceFingerprint} IS NOT NULL)`),
]);

export const insertExternalCashEventSchema = createInsertSchema(externalCashEvents)
  .omit({ id: true, createdAt: true })
  .superRefine((value, context) => {
    if (value.eventType === "TAX" && !value.taxYear) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["taxYear"], message: "taxYear is required for tax events" });
    }
    if (value.entryKind === "ORIGINAL" && !value.sourceFingerprint) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["sourceFingerprint"], message: "Original events require a source fingerprint" });
    }
  });
export type ExternalCashEvent = typeof externalCashEvents.$inferSelect;
export type InsertExternalCashEvent = z.infer<typeof insertExternalCashEventSchema>;

export const propertyCapitalImprovements = pgTable("property_capital_improvements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").notNull().references(() => entities.id, { onDelete: "restrict" }),
  propertyId: varchar("property_id").notNull().references(() => realEstateProperties.id, { onDelete: "restrict" }),
  improvementDate: text("improvement_date").notNull(),
  amount: real("amount").notNull(),
  currency: text("currency").notNull(),
  description: text("description").notNull(),
  notes: text("notes"),
  evidenceMetadata: jsonb("evidence_metadata").$type<Record<string, unknown> | null>(),
  entryKind: text("entry_kind").notNull().default("ORIGINAL"),
  supersedesId: varchar("supersedes_id"),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_property_improvements_scope_date").on(t.tenantId, t.entityId, t.improvementDate),
  index("idx_property_improvements_property").on(t.propertyId),
  index("idx_property_improvements_supersedes").on(t.supersedesId),
  uniqueIndex("uq_property_improvements_supersedes").on(t.supersedesId),
  check("property_improvements_kind_check", sql`${t.entryKind} IN ('ORIGINAL','CORRECTION','REVERSAL')`),
  check("property_improvements_positive_amount", sql`${t.amount} > 0`),
  check("property_improvements_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  check("property_improvements_date_check", sql`${t.improvementDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  check("property_improvements_parent_check", sql`(${t.entryKind} = 'ORIGINAL' AND ${t.supersedesId} IS NULL) OR (${t.entryKind} <> 'ORIGINAL' AND ${t.supersedesId} IS NOT NULL)`),
]);
export const insertPropertyCapitalImprovementSchema = createInsertSchema(propertyCapitalImprovements).omit({ id: true, createdAt: true });
export type PropertyCapitalImprovement = typeof propertyCapitalImprovements.$inferSelect;
export type InsertPropertyCapitalImprovement = z.infer<typeof insertPropertyCapitalImprovementSchema>;

// Append-only, manually staged ledger for asset classes that do not have an
// authoritative transaction ledger of their own.
export const manualAssetCashFlows = pgTable("manual_asset_cash_flows", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  assetClass: text("asset_class").notNull(),
  assetId: varchar("asset_id").notNull(),
  entityId: varchar("entity_id").references(() => entities.id, { onDelete: "restrict" }),
  currency: text("currency").notNull(),
  date: text("date").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  units: numeric("units", { precision: 28, scale: 8 }),
  type: text("type").notNull(),
  grossAmount: numeric("gross_amount", { precision: 15, scale: 2 }),
  withholdingTax: numeric("withholding_tax", { precision: 15, scale: 2 }),
  description: text("description"),
  evidenceReference: text("evidence_reference"),
  sourceType: text("source_type").notNull().default("MANUAL"),
  entryKind: text("entry_kind").notNull().default("ORIGINAL"),
  supersedesId: varchar("supersedes_id"),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_manual_asset_flows_boundary").on(t.tenantId, t.assetClass, t.assetId, t.currency, t.date),
  index("idx_manual_asset_flows_entity").on(t.tenantId, t.entityId, t.date),
  uniqueIndex("uq_manual_asset_flows_supersedes").on(t.supersedesId),
  check("manual_asset_flows_class_check", sql`${t.assetClass} IN ('DEBT_FUND','FIXED_INCOME','REAL_ESTATE','INSURANCE_INVESTMENT','PRIVATE_EQUITY','PRIVATE_INVESTMENT','PROMOTER','IIFL')`),
  check("manual_asset_flows_date_check", sql`${t.date} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  check("manual_asset_flows_amount_check", sql`${t.amount} > 0`),
  check("manual_asset_flows_gross_check", sql`${t.grossAmount} IS NULL OR ${t.grossAmount} > 0`),
  check("manual_asset_flows_tax_check", sql`${t.withholdingTax} IS NULL OR ${t.withholdingTax} >= 0`),
  check("manual_asset_flows_income_net_check", sql`(
    ${t.type} IN ('INTEREST','DIVIDEND')
    AND ${t.grossAmount} IS NOT NULL
    AND ${t.withholdingTax} IS NOT NULL
    AND ${t.withholdingTax} < ${t.grossAmount}
    AND ${t.amount} = ${t.grossAmount} - ${t.withholdingTax}
  ) OR (
    ${t.type} NOT IN ('INTEREST','DIVIDEND')
    AND ${t.grossAmount} IS NULL
    AND ${t.withholdingTax} IS NULL
  )`),
  check("manual_asset_flows_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  check("manual_asset_flows_source_check", sql`${t.sourceType} IN ('MANUAL','STATEMENT','IMPORT')`),
  check("manual_asset_flows_kind_check", sql`${t.entryKind} IN ('ORIGINAL','CORRECTION','REVERSAL')`),
  check("manual_asset_flows_parent_check", sql`(${t.entryKind} = 'ORIGINAL' AND ${t.supersedesId} IS NULL) OR (${t.entryKind} <> 'ORIGINAL' AND ${t.supersedesId} IS NOT NULL)`),
  check("manual_asset_flows_type_check", sql`${t.type} IN ('CONTRIBUTION','WITHDRAWAL','CAPITAL_DISTRIBUTION','TAX_PAYMENT','INVESTMENT','DISTRIBUTION','INTEREST','DIVIDEND','PRINCIPAL_REPAYMENT')`),
]);
export const insertManualAssetCashFlowSchema = createInsertSchema(manualAssetCashFlows).omit({ id: true, createdAt: true });
export type ManualAssetCashFlow = typeof manualAssetCashFlows.$inferSelect;
export type InsertManualAssetCashFlow = z.infer<typeof insertManualAssetCashFlowSchema>;

export const assetValuationObservations = pgTable("asset_valuation_observations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").references(() => entities.id, { onDelete: "restrict" }),
  assetClass: text("asset_class").notNull(),
  assetId: varchar("asset_id").notNull(),
  assetName: text("asset_name").notNull(),
  valuationDate: text("valuation_date").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  externalInflows: numeric("external_inflows", { precision: 15, scale: 2 }).notNull().default("0"),
  externalOutflows: numeric("external_outflows", { precision: 15, scale: 2 }).notNull().default("0"),
  currency: text("currency").notNull(),
  sourceType: text("source_type").notNull(),
  evidenceReference: text("evidence_reference"),
  evidenceMetadata: jsonb("evidence_metadata").$type<Record<string, unknown> | null>(),
  sourceFingerprint: text("source_fingerprint"),
  entryKind: text("entry_kind").notNull().default("ORIGINAL"),
  supersedesId: varchar("supersedes_id"),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_asset_valuations_boundary").on(t.tenantId, t.assetClass, t.assetId, t.currency, t.valuationDate),
  index("idx_asset_valuations_entity").on(t.tenantId, t.entityId, t.valuationDate),
  uniqueIndex("uq_asset_valuations_supersedes").on(t.supersedesId),
  uniqueIndex("uq_asset_valuations_source_fingerprint")
    .on(t.tenantId, t.sourceFingerprint)
    .where(sql`${t.entryKind} = 'ORIGINAL' AND ${t.sourceFingerprint} IS NOT NULL`),
  check("asset_valuations_class_check", sql`${t.assetClass} IN ('REAL_ESTATE','PRIVATE_INVESTMENT','PRIVATE_EQUITY','INSURANCE_INVESTMENT','DEBT_FUND','FIXED_INCOME','PROMOTER','IIFL','LEGACY_BANK_CASH','SHORT_TERM_FUNDS')`),
  check("asset_valuations_source_check", sql`${t.sourceType} IN ('MANUAL','STATEMENT','IMPORT')`),
  check("asset_valuations_kind_check", sql`${t.entryKind} IN ('ORIGINAL','CORRECTION','REVERSAL')`),
  check("asset_valuations_amount_check", sql`${t.amount} >= 0`),
  check("asset_valuations_flows_check", sql`${t.externalInflows} >= 0 AND ${t.externalOutflows} >= 0`),
  check("asset_valuations_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  check("asset_valuations_date_check", sql`${t.valuationDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  check("asset_valuations_parent_check", sql`(${t.entryKind} = 'ORIGINAL' AND ${t.supersedesId} IS NULL) OR (${t.entryKind} <> 'ORIGINAL' AND ${t.supersedesId} IS NOT NULL)`),
]);
export const insertAssetValuationObservationSchema = createInsertSchema(assetValuationObservations).omit({ id: true, createdAt: true });
export type AssetValuationObservation = typeof assetValuationObservations.$inferSelect;
export type InsertAssetValuationObservation = z.infer<typeof insertAssetValuationObservationSchema>;

export const instrumentIdentityResolutions = pgTable("instrument_identity_resolutions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  assetClass: text("asset_class").notNull(),
  sourceScope: text("source_scope").notNull(),
  aliasKey: text("alias_key").notNull(),
  displayName: text("display_name").notNull(),
  currency: text("currency").notNull(),
  isin: text("isin"),
  ticker: text("ticker"),
  schemeCode: text("scheme_code"),
  exchange: text("exchange"),
  status: text("status").notNull().default("CONFIRMED"),
  resolutionSource: text("resolution_source").notNull().default("AUTO_EXACT"),
  evidenceMetadata: jsonb("evidence_metadata").$type<Record<string, unknown> | null>(),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_instrument_identity_alias").on(t.tenantId, t.assetClass, t.sourceScope, t.aliasKey, t.currency),
  index("idx_instrument_identity_scope").on(t.tenantId, t.assetClass, t.sourceScope),
  index("idx_instrument_identity_isin").on(t.tenantId, t.isin),
  check("instrument_identity_class_check", sql`${t.assetClass} IN ('DIRECT_EQUITY','MUTUAL_FUND','FOREIGN_STOCKS')`),
  check("instrument_identity_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  check("instrument_identity_status_check", sql`${t.status} IN ('CONFIRMED','AMBIGUOUS')`),
  check("instrument_identity_source_check", sql`${t.resolutionSource} IN ('AUTO_EXACT','USER_CONFIRMED')`),
  check("instrument_identity_exact_check", sql`${t.status} <> 'CONFIRMED' OR ${t.isin} IS NOT NULL OR ${t.ticker} IS NOT NULL OR ${t.schemeCode} IS NOT NULL`),
]);
export const insertInstrumentIdentityResolutionSchema = createInsertSchema(instrumentIdentityResolutions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InstrumentIdentityResolution = typeof instrumentIdentityResolutions.$inferSelect;
export type InsertInstrumentIdentityResolution = z.infer<typeof insertInstrumentIdentityResolutionSchema>;

export const instrumentPriceObservations = pgTable("instrument_price_observations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  provider: text("provider").notNull(),
  providerInstrumentKey: text("provider_instrument_key").notNull(),
  observationDate: text("observation_date").notNull(),
  unitPrice: numeric("unit_price", { precision: 18, scale: 6 }).notNull(),
  currency: text("currency").notNull(),
  evidenceMetadata: jsonb("evidence_metadata").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_instrument_price_observation").on(t.provider, t.providerInstrumentKey, t.observationDate, t.currency),
  index("idx_instrument_price_boundary").on(t.provider, t.providerInstrumentKey, t.currency, t.observationDate),
  check("instrument_price_provider_check", sql`${t.provider} IN ('YAHOO','AMFI')`),
  check("instrument_price_date_check", sql`${t.observationDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
  check("instrument_price_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  check("instrument_price_positive_check", sql`${t.unitPrice} > 0`),
]);
export type InstrumentPriceObservation = typeof instrumentPriceObservations.$inferSelect;

export const realEstateSellers = pgTable("real_estate_sellers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  propertyId: varchar("property_id").notNull().references(() => realEstateProperties.id, { onDelete: "cascade" }),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  sellerName: text("seller_name").notNull(),
  acquisitionDate: text("acquisition_date"),
  consideration: real("consideration"),
  shareOrArea: text("share_or_area"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_real_estate_sellers_property").on(t.propertyId),
  index("idx_real_estate_sellers_tenant").on(t.tenantId),
  ...documentTenantPolicies("real_estate_sellers"),
]).enableRLS();

export const insertRealEstateSellerSchema = createInsertSchema(realEstateSellers).omit({ id: true, createdAt: true, updatedAt: true });
export type RealEstateSeller = typeof realEstateSellers.$inferSelect;
export type InsertRealEstateSeller = z.infer<typeof insertRealEstateSellerSchema>;

export const realEstateDocuments = pgTable("real_estate_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  propertyId: varchar("property_id").notNull().references(() => realEstateProperties.id, { onDelete: "cascade" }),
  sellerId: varchar("seller_id").references(() => realEstateSellers.id, { onDelete: "restrict" }),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  category: text("category").notNull(),
  title: text("title"),
  documentDate: text("document_date"),
  notes: text("notes"),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileData: bytea("file_data").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_real_estate_documents_property").on(t.propertyId),
  index("idx_real_estate_documents_seller").on(t.sellerId),
  index("idx_real_estate_documents_tenant").on(t.tenantId),
  ...documentTenantPolicies("real_estate_documents"),
]).enableRLS();

export const insertRealEstateDocumentSchema = createInsertSchema(realEstateDocuments).omit({ id: true, createdAt: true, updatedAt: true });
export type RealEstateDocument = typeof realEstateDocuments.$inferSelect;
export type InsertRealEstateDocument = z.infer<typeof insertRealEstateDocumentSchema>;

// ─── Equity Line Holdings (Promoter Investments & IIFL) ───────────────────
// Listed-share style holdings that don't fit the existing portfolio modules.
// A single table with a `bucket` discriminator backs both the "Promoter
// Investments" and "IIFL" sidebar sections. Each row is one security/line item
// (company, quantity, cost, current value, owning entity), sourced from the
// Wealth Register Excel or entered manually.
export const equityLineHoldings = pgTable("equity_line_holdings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  bucket: text("bucket").notNull(), // "PROMOTER" | "IIFL" | "CASH" | "STF"
  name: text("name").notNull(),
  entityName: text("entity_name"),
  ticker: text("ticker"),
  isin: text("isin"),
  exchange: text("exchange"),
  series: text("series"),
  quantity: real("quantity"),
  avgCost: real("avg_cost"),
  marketPrice: real("market_price"),
  purchaseValue: real("purchase_value"),
  currentValue: real("current_value"),
  irrPct: real("irr_pct"),
  purchaseDate: text("purchase_date"),
  notes: text("notes"),
  source: text("source"),
  needsReview: boolean("needs_review").default(false).notNull(),
  rawHoldingText: text("raw_holding_text"),
  rawRowJson: jsonb("raw_row_json"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
  securityId: varchar("security_id").references(() => securityMaster.id, { onDelete: "set null" }),
  // Retain imported CASH evidence after an atomic move to Fixed Income.
  reclassifiedToFixedIncomeId: varchar("reclassified_to_fixed_income_id").references(() => fixedIncomeHoldings.id),
  reclassifiedAt: timestamp("reclassified_at"),
}, (t) => [
  index("idx_equity_line_tenant_id").on(t.tenantId),
  index("idx_equity_line_tenant_bucket").on(t.tenantId, t.bucket),
  index("idx_equity_line_security_id").on(t.securityId),
  uniqueIndex("uq_equity_line_reclassified_fd").on(t.reclassifiedToFixedIncomeId),
]);

export const insertEquityLineHoldingSchema = createInsertSchema(equityLineHoldings).omit({
  id: true, createdAt: true, updatedAt: true, reclassifiedToFixedIncomeId: true, reclassifiedAt: true,
});
export type EquityLineHolding = typeof equityLineHoldings.$inferSelect;
export type InsertEquityLineHolding = z.infer<typeof insertEquityLineHoldingSchema>;

// ─── Bank & Cash Accounts ──────────────────────────────────────────────────
// Broker cash is not a bank account or an equity holding. Its opening balance
// is immutable; subsequent trades are projected from the existing trade ledger.
export const brokerCashAccounts = pgTable("broker_cash_accounts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  tradingCode: text("trading_code").notNull(),
  openingDate: text("opening_date").notNull(),
  openingBalance: numeric("opening_balance", { precision: 20, scale: 2 }).notNull(),
  includeManualTrades: boolean("include_manual_trades").notNull().default(true),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("uq_broker_cash_code").on(t.tenantId, t.tradingCode),
  uniqueIndex("uq_broker_cash_entity").on(t.tenantId, t.entityId),
  pgPolicy("broker_cash_accounts_tenant", {
    for: "all",
    using: sql`${t.tenantId} = current_setting('app.active_tenant_id', true)`,
    withCheck: sql`${t.tenantId} = current_setting('app.active_tenant_id', true)`,
  }),
]).enableRLS();

export const brokerCashTransfers = pgTable("broker_cash_transfers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  accountId: varchar("account_id").notNull().references(() => brokerCashAccounts.id),
  bankAccountId: varchar("bank_account_id").notNull().references(() => bankCashAccounts.id),
  date: text("date").notNull(),
  direction: text("direction").notNull(),
  amount: numeric("amount", { precision: 20, scale: 2 }).notNull(),
  reference: text("reference").notNull(),
  requestId: varchar("request_id").notNull(),
  bankAlreadyIncluded: boolean("bank_already_included").notNull(),
  bankBalanceId: varchar("bank_balance_id"),
  reversalOf: varchar("reversal_of"),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("uq_broker_transfer_request").on(t.tenantId, t.requestId),
  uniqueIndex("uq_broker_transfer_reference").on(t.tenantId, t.accountId, t.reference),
  uniqueIndex("uq_broker_transfer_reversal").on(t.tenantId, t.reversalOf),
  pgPolicy("broker_cash_transfers_tenant", {
    for: "all",
    using: sql`${t.tenantId} = current_setting('app.active_tenant_id', true)`,
    withCheck: sql`${t.tenantId} = current_setting('app.active_tenant_id', true)`,
  }),
]).enableRLS();

// Account identifiers are retained only for the reviewed account record. Statement
// files and extracted text are deliberately never persisted.
export const bankCashAccounts = pgTable("bank_cash_accounts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  bankName: text("bank_name").notNull(),
  accountType: text("account_type").notNull().default("SAVINGS"),
  accountNumber: text("account_number"),
  crn: text("crn"),
  currency: text("currency").notNull().default("INR"),
  source: text("source").notNull().default("manual"),
  legacyHoldingId: varchar("legacy_holding_id").references(() => equityLineHoldings.id, { onDelete: "set null" }),
  reclassifiedToFixedIncomeId: varchar("reclassified_to_fixed_income_id").references(() => fixedIncomeHoldings.id),
  reclassifiedAt: timestamp("reclassified_at"),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_bank_cash_accounts_tenant").on(t.tenantId),
  index("idx_bank_cash_accounts_tenant_entity").on(t.tenantId, t.entityId),
  uniqueIndex("uq_bank_cash_accounts_legacy_holding").on(t.legacyHoldingId),
  uniqueIndex("uq_bank_cash_accounts_reclassified_fd").on(t.reclassifiedToFixedIncomeId),
  ...bankCashTenantPolicies("bank_cash_accounts"),
]).enableRLS();

export const bankCashBalances = pgTable("bank_cash_balances", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  accountId: varchar("account_id").notNull().references(() => bankCashAccounts.id, { onDelete: "cascade" }),
  balanceDate: text("balance_date").notNull(),
  latestBalance: numeric("latest_balance", { precision: 20, scale: 2 }).notNull(),
  source: text("source").notNull(),
  statementHash: text("statement_hash"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_bank_cash_balances_tenant_account").on(t.tenantId, t.accountId),
  uniqueIndex("uq_bank_cash_balance_statement_hash").on(t.tenantId, t.statementHash),
  ...bankCashTenantPolicies("bank_cash_balances"),
]).enableRLS();

// Hashes make both balance-only and full-history imports idempotent.
// Original PDFs and transaction evidence are private, tenant-scoped and optional
// so earlier balance-only imports remain explicitly distinguishable.
export const bankCashStatementImports = pgTable("bank_cash_statement_imports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  statementHash: text("statement_hash").notNull(),
  accountId: varchar("account_id").notNull().references(() => bankCashAccounts.id, { onDelete: "cascade" }),
  balanceId: varchar("balance_id").notNull().references(() => bankCashBalances.id, { onDelete: "cascade" }),
  fileName: text("file_name"),
  fileData: bytea("file_data"),
  history: jsonb("history").$type<import("./bank-statement-history").BankStatementHistory>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_bank_cash_import_tenant_hash").on(t.tenantId, t.statementHash),
  index("idx_bank_cash_imports_tenant").on(t.tenantId),
  ...bankCashTenantPolicies("bank_cash_statement_imports"),
]).enableRLS();

export const insertBankCashAccountSchema = createInsertSchema(bankCashAccounts).omit({
  id: true, tenantId: true, createdBy: true, createdAt: true, updatedAt: true,
  reclassifiedToFixedIncomeId: true, reclassifiedAt: true,
});
export const insertBankCashBalanceSchema = createInsertSchema(bankCashBalances).omit({ id: true, tenantId: true, createdAt: true });
export type BankCashAccount = typeof bankCashAccounts.$inferSelect;
export type BankCashBalance = typeof bankCashBalances.$inferSelect;
export type BankCashStatementImport = typeof bankCashStatementImports.$inferSelect;

// ─── Fixed Income Holdings ───────────────────────────────
export const fixedIncomeHoldings = pgTable("fixed_income_holdings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  entityId: varchar("entity_id").references(() => entities.id),
  instrumentName: text("instrument_name").notNull(),
  isin: text("isin"),
  instrumentType: text("instrument_type").notNull(),
  quantity: real("quantity").notNull(),
  faceValuePerUnit: real("face_value_per_unit"),
  purchasePrice: real("purchase_price"),
  purchaseDate: text("purchase_date"),
  currentValue: doublePrecision("current_value").notNull(),
  couponRate: text("coupon_rate"),
  maturityDate: text("maturity_date"),
  issuer: text("issuer"),
  creditRating: text("credit_rating"),
  interestFrequency: text("interest_frequency"),
  notes: text("notes"),
  // Cross-register moves retain the source row as audit evidence. Current
  // Fixed Income readers exclude archived rows after the atomic transfer.
  reclassifiedToPortfolioId: varchar("reclassified_to_portfolio_id").references(() => portfolios.id),
  reclassifiedAt: timestamp("reclassified_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_fixed_income_holdings_tenant_id").on(t.tenantId),
  index("idx_fixed_income_holdings_tenant_user").on(t.tenantId, t.userId),
]);

export const insertFixedIncomeHoldingSchema = createInsertSchema(fixedIncomeHoldings).omit({ id: true, createdAt: true, updatedAt: true });
export type FixedIncomeHolding = typeof fixedIncomeHoldings.$inferSelect;
export type InsertFixedIncomeHolding = z.infer<typeof insertFixedIncomeHoldingSchema>;

// ─── Researched Equities ─────────────────────────────────
export const researchedEquities = pgTable("researched_equities", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  companyId: varchar("company_id").notNull().references(() => companies.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
}, (t) => [
  index("idx_researched_equities_tenant_id").on(t.tenantId),
  index("idx_researched_equities_tenant_user").on(t.tenantId, t.userId),
]);

export type ResearchedEquity = typeof researchedEquities.$inferSelect;

// ─── MF Manager History ──────────────────────────────────
// Global reference table — no tenant_id
export const mfManagerHistory = pgTable("mf_manager_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  managerName: text("manager_name").notNull(),
  startDate: text("start_date"),
  endDate: text("end_date"),
  isCurrent: boolean("is_current").default(false).notNull(),
  source: text("source").default("manual").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertMfManagerHistorySchema = createInsertSchema(mfManagerHistory).omit({ id: true, createdAt: true });
export type MfManagerHistory = typeof mfManagerHistory.$inferSelect;
export type InsertMfManagerHistory = z.infer<typeof insertMfManagerHistorySchema>;

// ─── App Settings (key-value store) ─────────────────────
// System-level — no tenant_id
export const appSettings = pgTable("app_settings", {
  key: varchar("key").primaryKey(),
  valueJson: text("value_json").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ─── Manual Portfolios ──────────────────────────────────
export const manualPortfolios = pgTable("manual_portfolios", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  currency: text("currency").default("INR"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  tenantId: varchar("tenant_id").references(() => tenants.id),
}, (t) => [
  index("idx_manual_portfolios_tenant_id").on(t.tenantId),
  index("idx_manual_portfolios_tenant_user").on(t.tenantId, t.userId),
]);

export const insertManualPortfolioSchema = createInsertSchema(manualPortfolios).omit({ id: true, createdAt: true, updatedAt: true });
export type ManualPortfolio = typeof manualPortfolios.$inferSelect;
export type InsertManualPortfolio = z.infer<typeof insertManualPortfolioSchema>;

// ─── Manual Transactions ─────────────────────────────────
// Child of manual_portfolios — inherits tenant via parent FK
export const manualTransactions = pgTable("manual_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  portfolioId: varchar("portfolio_id").notNull().references(() => manualPortfolios.id, { onDelete: "cascade" }),
  assetType: text("asset_type").notNull().default("equity"),
  transactionType: text("transaction_type").notNull(),
  date: text("date").notNull(),
  ticker: text("ticker"),
  name: text("name").notNull(),
  quantity: real("quantity").notNull(),
  pricePerUnit: real("price_per_unit").notNull(),
  amount: real("amount"),
  brokerage: real("brokerage").default(0),
  currency: text("currency").default("INR"),
  notes: text("notes"),
  exchange: text("exchange"),
  schemeCode: text("scheme_code"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertManualTransactionSchema = createInsertSchema(manualTransactions).omit({ id: true, createdAt: true });
export type ManualTransaction = typeof manualTransactions.$inferSelect;
export type InsertManualTransaction = z.infer<typeof insertManualTransactionSchema>;

// ─── Trade Transactions (permanent ledger for manual buys/sells) ─────
// Every manual BUY/SELL against a statement-backed portfolio (direct equity,
// mutual funds, LRS) is recorded here. Realised gain is captured at sell time
// (sale price − avg cost of the units sold) and survives even after the
// holding is fully sold. Distinct from the legacy `manual_transactions`
// table, which belongs to the separate manual-portfolio subsystem.
// Reviewed association of manual fund history with a distinct CAS position.
// Neither source holdings nor their transaction evidence are rewritten.
export const fundHistoryLinks = pgTable("fund_history_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  sourceHoldingId: varchar("source_holding_id").notNull().references(() => equityHoldings.id),
  targetHoldingId: varchar("target_holding_id").notNull().references(() => equityHoldings.id),
  reviewedByUserId: varchar("reviewed_by_user_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_fund_history_links_source").on(t.tenantId, t.sourceHoldingId),
  index("idx_fund_history_links_target").on(t.tenantId, t.targetHoldingId),
]);

export const tradeTransactions = pgTable("trade_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  portfolioId: varchar("portfolio_id").references(() => portfolios.id, { onDelete: "set null" }),
  portfolioName: text("portfolio_name"),
  portfolioType: text("portfolio_type"),
  entityId: varchar("entity_id").references(() => entities.id),
  entityName: text("entity_name"),
  // Verbatim owner text from the broker document. `entityName` is the
  // separately reviewed/canonical tenant entity; this field is never guessed.
  originalEntityName: text("original_entity_name"),
  action: text("action").notNull(), // BUY | SELL | SWITCH_* | SUBSCRIPTION | REDEMPTION | DIVIDEND | INTEREST | FEE | CASH_TRANSFER_* | FX_* | SPLIT
  name: text("name").notNull(),
  ticker: text("ticker"),
  isin: text("isin"),
  exchange: text("exchange"),
  series: text("series"),
  brokerTradeId: text("broker_trade_id"),
  brokerOrderId: text("broker_order_id"),
  assetType: text("asset_type"), // equity | mutual_fund | foreign_stock
  quantity: real("quantity").notNull(),
  price: real("price"),
  amount: real("amount"), // quantity × price when price known
  grossAmount: real("gross_amount"),
  withholdingTax: real("withholding_tax"),
  taxJurisdiction: text("tax_jurisdiction"),
  charges: real("charges"),
  avgCostAtSale: real("avg_cost_at_sale"), // SELL only
  realizedGain: real("realized_gain"), // SELL only: (price − avgCostAtSale) × quantity
  currency: text("currency").default("INR"),
  tradeDate: text("trade_date").notNull(), // ISO YYYY-MM-DD
  // LRS statements distinguish the instruction/trade date from the date on
  // which investment cash moved. Existing rows intentionally remain null.
  valueDate: text("value_date"),
  statementClassification: text("statement_classification"),
  accountId: text("account_id"),
  // Native statement cash evidence. signedCashAmount is positive for cash
  // received and negative for cash paid; debit/credit preserve printed sides.
  signedCashAmount: real("signed_cash_amount"),
  nativeDebit: real("native_debit"),
  nativeCredit: real("native_credit"),
  sourceReference: text("source_reference"),
  // Two physical statement rows may describe one economic event. The leg kind
  // remains part of rowFingerprint while linkedEventId enables XIRR de-duping.
  linkedEventId: varchar("linked_event_id"),
  legKind: text("leg_kind"), // SECURITY | CASH | FX
  tableSource: text("table_source"),
  evidenceJson: jsonb("evidence_json").$type<any>(),
  notes: text("notes"),
  // HISTORY_ONLY rows document share history but never mutate current
  // snapshot holdings. APPLIED rows retain the existing balance-changing
  // behavior used by contract notes and post-statement manual trades.
  entryMode: text("entry_mode").notNull().default("APPLIED"), // APPLIED | HISTORY_ONLY
  // Switches may be saved as a single, explicitly unlinked leg and paired
  // later.  A linked pair always has exactly two rows sharing switchPairId.
  switchPairId: varchar("switch_pair_id"),
  switchLinkState: text("switch_link_state").notNull().default("NOT_APPLICABLE"), // NOT_APPLICABLE | UNLINKED | LINKED
  // The exact state mutated by this row.  These links make later audited
  // corrections deterministic even when a newer statement has been imported.
  appliedSnapshotId: varchar("applied_snapshot_id").references(() => snapshots.id, { onDelete: "set null" }),
  appliedHoldingId: varchar("applied_holding_id"),
  // Source/audit evidence retained exactly as extracted. Canonical fields
  // above may be reviewed, but these originals remain append-only.
  rawSourceText: text("raw_source_text"),
  rawIdentifiers: jsonb("raw_identifiers").$type<Record<string, string | number | null> | null>(),
  sourceFileHash: text("source_file_hash"),
  parserVersion: text("parser_version"),
  confidence: real("confidence"),
  needsReview: boolean("needs_review").default(false).notNull(),
  reviewReasons: jsonb("review_reasons").$type<string[] | null>(),
  destinationKey: text("destination_key"),
  rowFingerprint: text("row_fingerprint"),
  // Audited corrections append an inverse transaction instead of altering or
  // deleting the original row.
  reversalOfTransactionId: varchar("reversal_of_transaction_id"),
  reversalReason: text("reversal_reason"),
  // A replacement row created by Edit points at the evidence row it corrects.
  correctionOfTransactionId: varchar("correction_of_transaction_id"),
  correctedByUserId: varchar("corrected_by_user_id"),
  // Set when the row came from a contract-note import — links the ledger row
  // to its contract_note_imports fingerprint so the whole note can be undone.
  contractNoteImportId: varchar("contract_note_import_id").references(() => contractNoteImports.id, { onDelete: "set null" }),
  // Contract-note history reconciliation is append-only. Imported evidence is
  // retained even when a manually reconstructed event is authoritative; these
  // fields state whether the imported row contributes an economic cash flow.
  reconciliationStatus: text("reconciliation_status"), // MATCHED_EXISTING | RECORDED_NEW | CONFLICT | UNAVAILABLE
  reconciliationJson: jsonb("reconciliation_json").$type<{
    matchedTransactionIds?: string[];
    reason?: string;
    manualQuantity?: number;
    importedQuantity?: number;
    manualAmount?: number;
    importedAmount?: number;
  } | null>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_trade_transactions_tenant_id").on(t.tenantId),
  index("idx_trade_transactions_note_import").on(t.contractNoteImportId),
  index("idx_trade_transactions_tenant_date").on(t.tenantId, t.tradeDate),
  index("idx_trade_transactions_switch_pair").on(t.tenantId, t.switchPairId),
  index("idx_trade_transactions_linked_event").on(t.tenantId, t.linkedEventId),
  index("idx_trade_transactions_reconciliation").on(t.tenantId, t.reconciliationStatus),
  index("idx_trade_transactions_reversal").on(t.reversalOfTransactionId),
  index("idx_trade_transactions_correction").on(t.correctionOfTransactionId),
  uniqueIndex("uq_trade_transactions_destination_row").on(t.tenantId, t.destinationKey, t.rowFingerprint),
]);

export const insertTradeTransactionSchema = createInsertSchema(tradeTransactions, {
  rawIdentifiers: z.record(z.union([z.string(), z.number(), z.null()])).nullable().optional(),
  reviewReasons: z.array(z.string()).nullable().optional(),
  reconciliationJson: z.object({
    matchedTransactionIds: z.array(z.string()).optional(),
    reason: z.string().optional(),
    manualQuantity: z.number().optional(),
    importedQuantity: z.number().optional(),
    manualAmount: z.number().optional(),
    importedAmount: z.number().optional(),
  }).passthrough().nullable().optional(),
}).omit({ id: true, createdAt: true });
export type TradeTransaction = typeof tradeTransactions.$inferSelect;
export type InsertTradeTransaction = z.infer<typeof insertTradeTransactionSchema>;

// ─── Contract Note Imports (dedup fingerprints) ──────────
// One row per imported broker contract note. The unique index on
// (tenant_id, note_number, trade_date) blocks double-counting re-uploads.
export const contractNoteImports = pgTable("contract_note_imports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  // Server-reviewed append-only links; original fills/economics remain untouched.
  manualEvidenceLinks: jsonb("manual_evidence_links").$type<Array<{
    id: string; manualId: string; fillIds: string[]; manualSignature: string;
    actorUserId: string; linkedAt: string;
  }>>().default([]),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  broker: text("broker"),
  noteNumber: text("note_number").notNull(),
  tradeDate: text("trade_date").notNull(), // ISO YYYY-MM-DD
  bucket: text("bucket").notNull(), // equity bucket the trades were applied to, or "PORTFOLIO"
  // Set when the note was applied to a snapshot-based DIRECT_EQUITY portfolio
  // instead of an equity-line bucket.
  portfolioId: varchar("portfolio_id").references(() => portfolios.id, { onDelete: "set null" }),
  // Family member the trades were applied under (used for entity-aware undo).
  entityName: text("entity_name"),
  entryMode: text("entry_mode").notNull().default("APPLIED"), // APPLIED | HISTORY_ONLY
  tradesCount: integer("trades_count").notNull().default(0),
  sourceFileHash: text("source_file_hash"),
  parserVersion: text("parser_version"),
  sourceFormat: text("source_format"),
  documentType: text("document_type"),
  documentConfidence: real("document_confidence"),
  sourceMetadata: jsonb("source_metadata").$type<Record<string, any> | null>(),
  destinationKey: text("destination_key"),
  importFingerprint: text("import_fingerprint"),
  // A correction is a new import linked to the original; the original import
  // and all of its ledger rows remain intact.
  reversalOfImportId: varchar("reversal_of_import_id"),
  // Exact pre-import state of every holding this note touched, captured inside
  // the import transaction: { prior: <full holding rows before mutation>,
  // createdIds: <ids of holdings the import created> }. Undo restores `prior`
  // verbatim (re-inserting deleted rows with their original ids) and deletes
  // `createdIds` — a true reversal, not a recomputation.
  undoState: jsonb("undo_state").$type<{ prior: any[]; createdIds: string[]; snapshot?: { id: string; priorTotalValue: number | null; created?: boolean } } | null>(),
  // A HISTORY_ONLY broker note can be explicitly reviewed later and then applied
  // exactly once to the live book.  The source note and source ledger rows are
  // intentionally never rewritten or duplicated; this is the durable audit of
  // that separate holding-state operation.
  holdingApplicationStatus: text("holding_application_status").notNull().default("NOT_APPLIED"), // NOT_APPLIED | APPLIED
  holdingsAppliedAt: timestamp("holdings_applied_at"),
  holdingsAppliedBy: varchar("holdings_applied_by").references(() => users.id, { onDelete: "set null" }),
  holdingApplicationJson: jsonb("holding_application_json").$type<Record<string, any> | null>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_contract_note_imports_tenant_id").on(t.tenantId),
  index("idx_contract_note_imports_reversal").on(t.reversalOfImportId),
  uniqueIndex("uq_contract_note_imports_single_reversal")
    .on(t.tenantId, t.reversalOfImportId)
    .where(sql`${t.reversalOfImportId} is not null`),
  uniqueIndex("uq_contract_note_imports_destination_fingerprint").on(t.tenantId, t.destinationKey, t.importFingerprint),
]);

export type ContractNoteImport = typeof contractNoteImports.$inferSelect;

// Short-lived, server-issued confirmations for applying a previously imported
// history-only note.  Storing only a hash prevents a restart from weakening the
// review boundary and the unique note key lets a new preview supersede an old
// token without creating a second application audit.
export const contractNoteHoldingReviews = pgTable("contract_note_holding_reviews", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  noteImportId: varchar("note_import_id").notNull().references(() => contractNoteImports.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  holdingsSignature: text("holdings_signature").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdBy: varchar("created_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_contract_note_holding_review_note").on(t.tenantId, t.noteImportId),
  index("idx_contract_note_holding_reviews_expiry").on(t.tenantId, t.expiresAt),
]);

// ─── System Cache (survives server restarts) ────────────
// Server-side cache — no tenant_id
export const systemCache = pgTable("system_cache", {
  key: varchar("key", { length: 255 }).primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ─── Tenants ─────────────────────────────────────────────
export const tenants = pgTable("tenants", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  plan: text("plan").notNull().default("free"),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertTenantSchema = createInsertSchema(tenants).omit({ id: true, createdAt: true, updatedAt: true });
export type Tenant = typeof tenants.$inferSelect;
export type InsertTenant = z.infer<typeof insertTenantSchema>;

// ─── Profiles ────────────────────────────────────────────
export const profiles = pgTable("profiles", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  email: text("email"),
  fullName: text("full_name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertProfileSchema = createInsertSchema(profiles).omit({ id: true, createdAt: true, updatedAt: true });
export type Profile = typeof profiles.$inferSelect;
export type InsertProfile = z.infer<typeof insertProfileSchema>;

// ─── Tenant Members ──────────────────────────────────────
export const tenantMembers = pgTable("tenant_members", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("viewer"),
  status: text("status").notNull().default("active"),
  invitedBy: varchar("invited_by").references(() => users.id),
  joinedAt: timestamp("joined_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("tenant_members_tenant_user_unique").on(t.tenantId, t.userId),
  index("idx_tenant_members_user").on(t.userId),
  index("idx_tenant_members_tenant").on(t.tenantId),
]);

export const insertTenantMemberSchema = createInsertSchema(tenantMembers).omit({ id: true, createdAt: true, updatedAt: true });
export type TenantMember = typeof tenantMembers.$inferSelect;
export type InsertTenantMember = z.infer<typeof insertTenantMemberSchema>;

// ─── Tenant Invitations ──────────────────────────────────
export const investorAccessLinks = pgTable("investor_access_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  recipientUserId: varchar("recipient_user_id").references(() => users.id),
  label: text("label").notNull(),
  status: text("status").notNull().default("draft"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => [
  index("investor_access_tenant_idx").on(t.tenantId),
  uniqueIndex("investor_access_recipient_idx").on(t.recipientUserId),
]);

export const tenantInvitations = pgTable("tenant_invitations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  invitedBy: varchar("invited_by").notNull().references(() => users.id),
  email: text("email").notNull(),
  role: text("role").notNull().default("viewer"),
  token: varchar("token").notNull().unique(),
  status: text("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at").notNull().default(sql`now() + interval '7 days'`),
  acceptedAt: timestamp("accepted_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_tenant_invitations_email").on(t.email),
  index("idx_tenant_invitations_tenant").on(t.tenantId),
]);

export const insertTenantInvitationSchema = createInsertSchema(tenantInvitations).omit({ id: true, token: true, createdAt: true, updatedAt: true });
export type TenantInvitation = typeof tenantInvitations.$inferSelect;
export type InsertTenantInvitation = z.infer<typeof insertTenantInvitationSchema>;

// ─── Tenant Settings ─────────────────────────────────────
export const tenantSettings = pgTable("tenant_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().unique().references(() => tenants.id, { onDelete: "cascade" }),
  settingsJson: jsonb("settings_json"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertTenantSettingsSchema = createInsertSchema(tenantSettings).omit({ id: true, createdAt: true, updatedAt: true });
export type TenantSettings = typeof tenantSettings.$inferSelect;
export type InsertTenantSettings = z.infer<typeof insertTenantSettingsSchema>;

// ─── Audit Logs ──────────────────────────────────────────
export const auditLogs = pgTable("audit_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").references(() => tenants.id, { onDelete: "set null" }),
  actorUserId: varchar("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  oldValues: jsonb("old_values"),
  newValues: jsonb("new_values"),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_audit_logs_tenant_created").on(t.tenantId, t.createdAt),
  index("idx_audit_logs_actor").on(t.actorUserId),
  index("idx_audit_logs_entity").on(t.entityType, t.entityId),
]);

export const insertAuditLogSchema = createInsertSchema(auditLogs).omit({ id: true, createdAt: true });
export type AuditLog = typeof auditLogs.$inferSelect;
export type InsertAuditLog = z.infer<typeof insertAuditLogSchema>;

// ─── Holding Corrections ───────────────────────────────────────────────
// Immutable correction history shared by holding families. Imported and
// snapshot-backed rows are never updated: their effective values are obtained
// by overlaying the latest correction. Manual rows may be updated in place,
// but the same append-only record preserves their exact before/after state.
export const holdingCorrections = pgTable("holding_corrections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  holdingFamily: text("holding_family").notNull(),
  holdingId: varchar("holding_id").notNull(),
  correctionMode: text("correction_mode").notNull(), // OVERLAY | DIRECT
  version: integer("version").notNull(),
  beforeValues: jsonb("before_values").$type<Record<string, unknown>>().notNull(),
  afterValues: jsonb("after_values").$type<Record<string, unknown>>().notNull(),
  reason: text("reason").notNull(),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_holding_corrections_version").on(t.tenantId, t.holdingFamily, t.holdingId, t.version),
  index("idx_holding_corrections_lookup").on(t.tenantId, t.holdingFamily, t.holdingId, t.createdAt),
]);

export const insertHoldingCorrectionSchema = createInsertSchema(holdingCorrections).omit({ id: true, createdAt: true });
export type HoldingCorrection = typeof holdingCorrections.$inferSelect;
export type InsertHoldingCorrection = z.infer<typeof insertHoldingCorrectionSchema>;

// ─── SIF (Specialised Investment Fund) — Global Reference Data ──────────
// Phase 2: public/global reference layer. NO tenant_id on any of these tables.
// Reads are open to all logged-in users. Writes require system-admin
// authority (enforced at the route layer via checkSystemAdmin).
// No RLS is enabled on these tables (per Phase 2 plan §8).
export const sifMaster = pgTable("sif_master", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  amc: text("amc").notNull(),
  name: text("name").notNull(),
  shortName: text("short_name"),
  sebiCategory: text("sebi_category"),
  strategyType: text("strategy_type"),
  structure: text("structure"),
  intervalWindowDays: integer("interval_window_days"),
  minInvestmentInr: real("min_investment_inr"),
  minTopUpInr: real("min_top_up_inr"),
  benchmark: text("benchmark"),
  launchDate: text("launch_date"),
  expenseRatioPct: real("expense_ratio_pct"),
  performanceFeeTerms: text("performance_fee_terms"),
  exitLoad: text("exit_load"),
  lockInMonths: integer("lock_in_months"),
  derivativeGrossLimitPct: real("derivative_gross_limit_pct"),
  shortExposureLimitPct: real("short_exposure_limit_pct"),
  unhedgedShortLimitPct: real("unhedged_short_limit_pct"),
  singleIssuerLimitPct: real("single_issuer_limit_pct"),
  sectorLimitPct: real("sector_limit_pct"),
  factsheetUrl: text("factsheet_url"),
  sidUrl: text("sid_url"),
  kimUrl: text("kim_url"),
  monthlyDisclosureUrlTemplate: text("monthly_disclosure_url_template"),
  aumInrCr: real("aum_inr_cr"),
  aumAsOf: text("aum_as_of"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_sif_master_amc").on(t.amc),
  index("idx_sif_master_strategy").on(t.strategyType),
  index("idx_sif_master_structure").on(t.structure),
  index("idx_sif_master_active").on(t.isActive),
]);

export const insertSifMasterSchema = createInsertSchema(sifMaster).omit({ id: true, createdAt: true, updatedAt: true });
export type SifMaster = typeof sifMaster.$inferSelect;
export type InsertSifMaster = z.infer<typeof insertSifMasterSchema>;

export const sifNavHistory = pgTable("sif_nav_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sifId: varchar("sif_id").notNull().references(() => sifMaster.id, { onDelete: "cascade" }),
  asOfDate: text("as_of_date").notNull(),
  nav: real("nav").notNull(),
  source: text("source"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("sif_nav_history_sif_date_unique").on(t.sifId, t.asOfDate),
  index("idx_sif_nav_history_sif_date").on(t.sifId, t.asOfDate),
]);

export const insertSifNavHistorySchema = createInsertSchema(sifNavHistory).omit({ id: true, createdAt: true });
export type SifNavHistory = typeof sifNavHistory.$inferSelect;
export type InsertSifNavHistory = z.infer<typeof insertSifNavHistorySchema>;

export const sifHoldingsDisclosure = pgTable("sif_holdings_disclosure", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sifId: varchar("sif_id").notNull().references(() => sifMaster.id, { onDelete: "cascade" }),
  asOfDate: text("as_of_date").notNull(),
  instrumentName: text("instrument_name").notNull(),
  isin: text("isin"),
  instrumentType: text("instrument_type"),
  weightPct: real("weight_pct"),
  notionalPct: real("notional_pct"),
  source: text("source"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_sif_holdings_sif_date").on(t.sifId, t.asOfDate),
  index("idx_sif_holdings_isin").on(t.isin),
]);

export const insertSifHoldingsDisclosureSchema = createInsertSchema(sifHoldingsDisclosure).omit({ id: true, createdAt: true });
export type SifHoldingsDisclosure = typeof sifHoldingsDisclosure.$inferSelect;
export type InsertSifHoldingsDisclosure = z.infer<typeof insertSifHoldingsDisclosureSchema>;

export const sifDisclosureEvent = pgTable("sif_disclosure_event", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sifId: varchar("sif_id").notNull().references(() => sifMaster.id, { onDelete: "cascade" }),
  eventDate: text("event_date").notNull(),
  eventType: text("event_type"),
  summary: text("summary").notNull(),
  sourceUrl: text("source_url"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_sif_events_sif_date").on(t.sifId, t.eventDate),
]);

export const insertSifDisclosureEventSchema = createInsertSchema(sifDisclosureEvent).omit({ id: true, createdAt: true });
export type SifDisclosureEvent = typeof sifDisclosureEvent.$inferSelect;
export type InsertSifDisclosureEvent = z.infer<typeof insertSifDisclosureEventSchema>;

export const sifManagerHistory = pgTable("sif_manager_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sifId: varchar("sif_id").notNull().references(() => sifMaster.id, { onDelete: "cascade" }),
  managerName: text("manager_name").notNull(),
  startDate: text("start_date"),
  endDate: text("end_date"),
  isCurrent: boolean("is_current").notNull().default(false),
  source: text("source"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_sif_manager_sif_current").on(t.sifId, t.isCurrent),
]);

export const insertSifManagerHistorySchema = createInsertSchema(sifManagerHistory).omit({ id: true, createdAt: true });
export type SifManagerHistory = typeof sifManagerHistory.$inferSelect;
export type InsertSifManagerHistory = z.infer<typeof insertSifManagerHistorySchema>;

// ─── Opportunity Screener ────────────────────────────────
// Public/global reference data — no tenant_id. Writes are system-admin only.
export const screenerUniverse = pgTable("screener_universe", {
  ticker: varchar("ticker", { length: 32 }).primaryKey(),
  name: text("name").notNull(),
  exchange: text("exchange"),
  country: text("country"),
  source: text("source"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_screener_universe_country").on(t.country),
]);

export const insertScreenerUniverseSchema = createInsertSchema(screenerUniverse).omit({ createdAt: true, updatedAt: true });
export type ScreenerUniverse = typeof screenerUniverse.$inferSelect;
export type InsertScreenerUniverse = z.infer<typeof insertScreenerUniverseSchema>;

export const screenerMetrics = pgTable("screener_metrics", {
  ticker: varchar("ticker", { length: 32 }).primaryKey(),
  name: text("name"),
  exchange: text("exchange"),
  country: text("country"),
  sector: text("sector"),
  industry: text("industry"),
  currency: text("currency"),
  marketCap: real("market_cap"),
  marketCapBucket: text("market_cap_bucket"),
  price: real("price"),
  forwardPE: real("forward_pe"),
  trailingPE: real("trailing_pe"),
  peg: real("peg"),
  epsGrowthNextYear: real("eps_growth_next_year"),
  revenueGrowthTtm: real("revenue_growth_ttm"),
  numAnalysts: integer("num_analysts"),
  targetMean: real("target_mean"),
  targetUpsidePct: real("target_upside_pct"),
  earningsSurprises: integer("earnings_surprises"),
  return1m: real("return_1m"),
  return3m: real("return_3m"),
  growthScore: real("growth_score"),
  valueScore: real("value_score"),
  momentumScore: real("momentum_score"),
  compositeScore: real("composite_score"),
  lastScannedAt: timestamp("last_scanned_at"),
  scanError: text("scan_error"),
}, (t) => [
  index("idx_screener_metrics_composite").on(t.compositeScore),
  index("idx_screener_metrics_country").on(t.country),
  index("idx_screener_metrics_sector").on(t.sector),
]);

export const insertScreenerMetricsSchema = createInsertSchema(screenerMetrics);
export type ScreenerMetrics = typeof screenerMetrics.$inferSelect;
export type InsertScreenerMetrics = z.infer<typeof insertScreenerMetricsSchema>;

// ─── Superinvestor Holdings (tenant-owned; ingested from Trendlyne CSV exports) ──
export const superinvestorHoldings = pgTable("superinvestor_holdings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  uploadedBy: varchar("uploaded_by"),
  investorName: text("investor_name").notNull(),
  asOfDate: text("as_of_date").notNull(),
  ticker: text("ticker"),
  companyName: text("company_name").notNull(),
  sector: text("sector"),
  holdingPct: real("holding_pct"),
  shares: real("shares"),
  marketValueCr: real("market_value_cr"),
  source: text("source").notNull().default("trendlyne_csv"),
  uploadedAt: timestamp("uploaded_at").defaultNow(),
}, (t) => [
  index("idx_si_holdings_tenant").on(t.tenantId),
  index("idx_si_holdings_tenant_investor").on(t.tenantId, t.investorName),
  index("idx_si_holdings_tenant_investor_date").on(t.tenantId, t.investorName, t.asOfDate),
]);

export const insertSuperinvestorHoldingSchema = createInsertSchema(superinvestorHoldings).omit({ id: true, uploadedAt: true });
export type SuperinvestorHolding = typeof superinvestorHoldings.$inferSelect;
export type InsertSuperinvestorHolding = z.infer<typeof insertSuperinvestorHoldingSchema>;

// ─── Family Groups ───────────────────────────────────────
// Tenant-owned: defines named family branches (e.g. "Ashok Hiremath Family")
// and one optional master consolidation group.
export const familyGroups = pgTable("family_groups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  name: text("name").notNull(),
  color: text("color").default("#6366f1"),
  displayOrder: integer("display_order").notNull().default(0),
  isConsolidated: boolean("is_consolidated").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_family_groups_tenant").on(t.tenantId),
]);

export const insertFamilyGroupSchema = createInsertSchema(familyGroups).omit({ id: true, createdAt: true });
export type FamilyGroup = typeof familyGroups.$inferSelect;
export type InsertFamilyGroup = z.infer<typeof insertFamilyGroupSchema>;

// Maps entity names (by canonical string) to a family group. Using name-match
// rather than entity_id FK because duplicate entity records exist per user.
export const familyGroupMembers = pgTable("family_group_members", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  groupId: varchar("group_id").notNull().references(() => familyGroups.id, { onDelete: "cascade" }),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityName: text("entity_name").notNull(),
}, (t) => [
  index("idx_fgm_group").on(t.groupId),
  index("idx_fgm_tenant").on(t.tenantId),
  uniqueIndex("uq_fgm_group_entity").on(t.groupId, t.entityName),
]);

export const insertFamilyGroupMemberSchema = createInsertSchema(familyGroupMembers).omit({ id: true });
export type FamilyGroupMember = typeof familyGroupMembers.$inferSelect;
export type InsertFamilyGroupMember = z.infer<typeof insertFamilyGroupMemberSchema>;

// ─── MF Reconciliation ─────────────────────────────────
// Immutable run records — one per CAS parse session that was reconciled.
export const mfReconciliationRuns = pgTable("mf_reconciliation_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  createdByUserId: varchar("created_by_user_id").notNull(),
  // CAS parse session details
  sessionId: varchar("session_id").notNull(),
  sourceFileName: text("source_file_name"),
  sourceFileHash: text("source_file_hash").notNull(),
  sourceAsOfDate: text("source_as_of_date"),
  sourceHolderName: text("source_holder_name"),
  sourcePanNumber: text("source_pan_number"),
  totalSourceRows: integer("total_source_rows").notNull().default(0),
  // Run metadata
  status: text("status").notNull().default("PENDING"), // PENDING | COMPLETE
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_mf_recon_runs_tenant").on(t.tenantId),
  index("idx_mf_recon_runs_tenant_hash").on(t.tenantId, t.sourceFileHash),
  uniqueIndex("uq_mf_recon_runs_tenant_hash").on(t.tenantId, t.sourceFileHash),
]);

export const insertMfReconciliationRunSchema = createInsertSchema(mfReconciliationRuns).omit({ id: true, createdAt: true });
export type MfReconciliationRun = typeof mfReconciliationRuns.$inferSelect;
export type InsertMfReconciliationRun = z.infer<typeof insertMfReconciliationRunSchema>;

// Original source PDF retained with the immutable reconciliation run.
// Append-only: policies permit SELECT + INSERT, but never UPDATE/DELETE.
export const mfReconciliationDocuments = pgTable("mf_reconciliation_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  runId: varchar("run_id").notNull().references(() => mfReconciliationRuns.id),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileHash: text("file_hash").notNull(),
  fileData: bytea("file_data").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_mf_recon_documents_run").on(t.runId),
  index("idx_mf_recon_documents_tenant").on(t.tenantId),
  uniqueIndex("uq_mf_recon_documents_tenant_hash").on(t.tenantId, t.fileHash),
]);

export const insertMfReconciliationDocumentSchema = createInsertSchema(mfReconciliationDocuments).omit({ id: true, createdAt: true });
export type MfReconciliationDocument = typeof mfReconciliationDocuments.$inferSelect;
export type InsertMfReconciliationDocument = z.infer<typeof insertMfReconciliationDocumentSchema>;

// Tenant-private MF CAS statement vault. This is intentionally independent of
// holdings and reconciliation runs so clearing/replacing holdings never removes
// source statements. entityId is nullable for legacy/automatic imports whose
// owner was not explicitly selected.
export const casStatementDocuments = pgTable("cas_statement_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").references(() => entities.id, { onDelete: "set null" }),
  uploadedByUserId: varchar("uploaded_by_user_id").notNull().references(() => users.id),
  statementDate: date("statement_date").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileSha256: text("file_sha256").notNull(),
  fileData: bytea("file_data").notNull(),
  source: text("source").notNull(), // ARCHIVE_UPLOAD | CAS_IMPORT
  importStatus: text("import_status").notNull(), // ARCHIVED_ONLY | IMPORTED
  removedAt: timestamp("removed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_cas_statement_documents_tenant_hash").on(t.tenantId, t.fileSha256),
  index("idx_cas_statement_documents_tenant_entity_date").on(t.tenantId, t.entityId, t.statementDate),
  check("cas_statement_documents_source_check", sql`${t.source} in ('ARCHIVE_UPLOAD', 'CAS_IMPORT')`),
  check("cas_statement_documents_status_check", sql`${t.importStatus} in ('ARCHIVED_ONLY', 'IMPORTED')`),
]);

export const insertCasStatementDocumentSchema = createInsertSchema(casStatementDocuments).omit({ id: true, createdAt: true });
export type CasStatementDocument = typeof casStatementDocuments.$inferSelect;
export type InsertCasStatementDocument = z.infer<typeof insertCasStatementDocumentSchema>;

// Historical IIFL/360 ONE portfolio reports are evidence only. They must not
// be materialized as current holdings or converted into cash flows without a
// separate review.
export const iiflHistoricalReports = pgTable("iifl_historical_reports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").notNull().references(() => entities.id, { onDelete: "restrict" }),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  reportDate: date("report_date").notNull(),
  periodFrom: date("period_from"),
  periodTo: date("period_to"),
  report: jsonb("report").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileSha256: text("file_sha256").notNull(),
  fileData: bytea("file_data").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_iifl_historical_reports_tenant_hash").on(t.tenantId, t.fileSha256),
  index("idx_iifl_historical_reports_tenant_entity_date").on(t.tenantId, t.entityId, t.reportDate),
  check("iifl_historical_reports_mime_check", sql`${t.mimeType} = 'application/pdf'`),
  check("iifl_historical_reports_size_check", sql`${t.fileSize} > 0 AND ${t.fileSize} <= 10485760`),
  check("iifl_historical_reports_hash_check", sql`${t.fileSha256} ~ '^[0-9a-f]{64}$'`),
  check("iifl_historical_reports_period_check", sql`${t.periodFrom} IS NULL OR ${t.periodTo} IS NULL OR ${t.periodFrom} <= ${t.periodTo}`),
]);

// Filing metadata for immutable MF reconciliation PDFs. Bytes remain solely in
// mf_reconciliation_documents; this overlay makes historical evidence appear in
// the statement vault without copying sensitive source PDFs.
export const casStatementFilings = pgTable("cas_statement_filings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  reconciliationRunId: varchar("reconciliation_run_id").notNull()
    .references(() => mfReconciliationRuns.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").references(() => entities.id, { onDelete: "set null" }),
  statementDate: date("statement_date"),
  removedAt: timestamp("removed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_cas_statement_filings_tenant_run").on(t.tenantId, t.reconciliationRunId),
  index("idx_cas_statement_filings_tenant_entity_date").on(t.tenantId, t.entityId, t.statementDate),
]);

export type CasStatementFiling = typeof casStatementFilings.$inferSelect;

// One item per source MF row. Folio rows are reviewer-resolvable; demat rows
// are read-only custody verification evidence.
export const mfReconciliationItems = pgTable("mf_reconciliation_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  runId: varchar("run_id").notNull().references(() => mfReconciliationRuns.id, { onDelete: "cascade" }),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  // Source folio from CAS
  sourceIndex: integer("source_index").notNull(), // position in original folios array
  sourceKind: text("source_kind").notNull().default("FOLIO"), // FOLIO | DEMAT
  sourceIsin: text("source_isin").notNull(),
  sourceFolio: text("source_folio"), // folioNo — null if absent
  sourceDematClientId: text("source_demat_client_id"),
  sourceSchemeName: text("source_scheme_name"),
  sourceUnits: real("source_units"),
  sourceNav: real("source_nav"),
  sourceValue: real("source_value"),
  sourceAvgCost: real("source_avg_cost"),
  sourceTotalCost: real("source_total_cost"),
  sourceRawJson: jsonb("source_raw_json").$type<Record<string, any>>(),
  // Entity assignment
  assignedEntityId: varchar("assigned_entity_id").references(() => entities.id),
  // Comparison result (recomputed on assignment/re-assignment)
  matchStatus: text("match_status"), // MATCHED | DIFFERENT | MISSING | DUPLICATE | ENTITY_CONFLICT | UNMATCHED_ENTITY
  // Current holding snapshot at time of comparison (for evidence)
  currentPortfolioId: varchar("current_portfolio_id"),
  currentSnapshotId: varchar("current_snapshot_id"),
  currentHoldingId: varchar("current_holding_id"),
  currentUnits: real("current_units"),
  currentValue: real("current_value"),
  // Resolution
  resolution: text("resolution"), // PENDING | ASSIGNED | IGNORED | APPLIED
  reviewedByUserId: varchar("reviewed_by_user_id"),
  reviewedAt: timestamp("reviewed_at"),
  // Applied snapshot ref (when APPLY was executed)
  appliedSnapshotId: varchar("applied_snapshot_id"),
  appliedAt: timestamp("applied_at"),
  appliedByUserId: varchar("applied_by_user_id"),
  // Evidence: full array of matched/conflict holdings + duplicate source indexes
  comparisonEvidenceJson: jsonb("comparison_evidence_json").$type<Record<string, any>>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_mf_recon_items_run").on(t.runId),
  index("idx_mf_recon_items_tenant").on(t.tenantId),
  index("idx_mf_recon_items_entity").on(t.assignedEntityId),
]);

export const insertMfReconciliationItemSchema = createInsertSchema(mfReconciliationItems).omit({ id: true, createdAt: true });
export type MfReconciliationItem = typeof mfReconciliationItems.$inferSelect;
export type InsertMfReconciliationItem = z.infer<typeof insertMfReconciliationItemSchema>;

// ─── MF Reconciliation Events (append-only audit log) ───
// Immutable: INSERT only. No UPDATE/DELETE. RLS: SELECT + INSERT only.
export const mfReconciliationEvents = pgTable("mf_reconciliation_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  runId: varchar("run_id").notNull().references(() => mfReconciliationRuns.id),
  itemId: varchar("item_id").notNull().references(() => mfReconciliationItems.id),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  action: text("action").notNull(), // ASSIGN | IGNORE | APPLY | START | AUTO_VERIFY_DEMAT
  actorUserId: varchar("actor_user_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  beforeStateJson: jsonb("before_state_json").$type<Record<string, any>>(),
  afterStateJson: jsonb("after_state_json").$type<Record<string, any>>(),
  evidenceJson: jsonb("evidence_json").$type<Record<string, any>>(),
}, (t) => [
  index("idx_mf_recon_events_run").on(t.runId),
  index("idx_mf_recon_events_item").on(t.itemId),
  index("idx_mf_recon_events_tenant").on(t.tenantId),
]);

export const insertMfReconciliationEventSchema = createInsertSchema(mfReconciliationEvents).omit({ id: true, createdAt: true });
export type MfReconciliationEvent = typeof mfReconciliationEvents.$inferSelect;
export type InsertMfReconciliationEvent = z.infer<typeof insertMfReconciliationEventSchema>;

// ─── Company Research Reports ───────────────────────────
// Public reports retain only metadata + source URL. Proprietary reports retain
// the original PDF inside the tenant boundary and are never processed by AI.
export const companyResearchReports = pgTable("company_research_reports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  companyId: varchar("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // PUBLIC_LINK | PROPRIETARY_PDF
  title: text("title").notNull(),
  publisher: text("publisher"),
  analyst: text("analyst"),
  reportDate: text("report_date"), // ISO YYYY-MM-DD
  notes: text("notes"),
  sourceUrl: text("source_url"),
  sourceUrlSha256: text("source_url_sha256"),
  sourceDomain: text("source_domain"),
  accessStatus: text("access_status"), // PUBLIC for verified links
  uploadedByUserId: varchar("uploaded_by_user_id").notNull().references(() => users.id),
  fileName: text("file_name"),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  fileSha256: text("file_sha256"),
  fileData: bytea("file_data"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_company_research_reports_tenant_company").on(t.tenantId, t.companyId),
  index("idx_company_research_reports_report_date").on(t.reportDate),
  uniqueIndex("uq_company_research_reports_private_hash").on(t.tenantId, t.fileSha256),
  uniqueIndex("uq_company_research_reports_public_url").on(t.tenantId, t.companyId, t.sourceUrlSha256),
]);

export const insertCompanyResearchReportSchema = createInsertSchema(companyResearchReports).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type CompanyResearchReport = typeof companyResearchReports.$inferSelect;
export type InsertCompanyResearchReport = z.infer<typeof insertCompanyResearchReportSchema>;

// ─── PMS Statement Attachments ──────────────────────────
export const importDrafts = pgTable("import_drafts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  createdByUserId: varchar("created_by_user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(),
  portfolioId: varchar("portfolio_id").references(() => portfolios.id),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileHash: text("file_hash").notNull(),
  fileData: bytea("file_data").notNull(),
  status: text("status").notNull().default("UPLOADED"),
  version: integer("version").notNull().default(1),
  parsed: jsonb("parsed").$type<Record<string, any> | null>(),
  review: jsonb("review").$type<Record<string, any> | null>(),
  issues: jsonb("issues").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  audit: jsonb("audit").$type<Array<Record<string, any>>>().notNull().default(sql`'[]'::jsonb`),
  appliedResult: jsonb("applied_result").$type<Record<string, any> | null>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, t => [
  index("idx_import_drafts_tenant").on(t.tenantId, t.updatedAt),
  check("import_drafts_version_positive", sql`${t.version} > 0`),
  pgPolicy("import_drafts_tenant", {
    for: "all",
    using: sql`${t.tenantId} = current_setting('app.active_tenant_id', true)`,
    withCheck: sql`${t.tenantId} = current_setting('app.active_tenant_id', true)`,
  }),
]).enableRLS();

export const statementAttachments = pgTable("statement_attachments", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  snapshotId: varchar("snapshot_id").notNull().references(() => snapshots.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull().default("application/octet-stream"),
  fileData: bytea("file_data").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

// ─── DBS LRS Statement Vault ─────────────────────────────
export const dbsStatementDocuments = pgTable("dbs_statement_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  uploadedByUserId: varchar("uploaded_by_user_id").notNull().references(() => users.id),
  reportDate: text("report_date").notNull(),
  reportingCurrency: text("reporting_currency").notNull(),
  reportingTotal: real("reporting_total").notNull(),
  reconciliationStatus: text("reconciliation_status").notNull(),
  evidenceKind: text("evidence_kind").notNull(),
  classifications: jsonb("classifications").notNull(),
  snapshotIds: jsonb("snapshot_ids").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileSha256: text("file_sha256").notNull(),
  fileData: bytea("file_data").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("uq_dbs_statement_documents_tenant_hash").on(t.tenantId, t.fileSha256),
  index("idx_dbs_statement_documents_tenant_entity_date").on(t.tenantId, t.entityId, t.reportDate),
]);

export type DbsStatementDocument = typeof dbsStatementDocuments.$inferSelect;

// Reviewed, append-only source evidence for the consolidated April opening.
// This is not a dated holding valuation or a derived bridge projection.
export const aprilOpeningBaselines = pgTable("april_opening_baselines", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  reviewedByUserId: varchar("reviewed_by_user_id").notNull().references(() => users.id),
  effectiveDate: text("effective_date").notNull(),
  sourceDate: text("source_date").notNull(),
  source: text("source").notNull(),
  currency: text("currency").notNull(),
  estimated: boolean("estimated").notNull(),
  classes: jsonb("classes").$type<Array<{ name: string; amount: number }>>().notNull(),
  lrsDetail: jsonb("lrs_detail").$type<Array<{ name: string; amount: number }>>().notNull(),
  total: doublePrecision("total").notNull(),
  fileHash: text("file_hash").notNull(),
  fileName: text("file_name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_april_opening_baselines_tenant_date").on(t.tenantId, t.effectiveDate, t.createdAt),
  uniqueIndex("uq_april_opening_baselines_tenant_hash").on(t.tenantId, t.fileHash),
]);

const aifTenantPredicate = sql`tenant_id = NULLIF(current_setting('app.active_tenant_id', true), '')`;
function aifPolicies(name: string) {
  return [
    pgPolicy(`${name}_select`, { for: "select", to: "public", using: aifTenantPredicate }),
    pgPolicy(`${name}_insert`, { for: "insert", to: "public", withCheck: sql`${aifTenantPredicate} AND actor_user_id = NULLIF(current_setting('app.current_user_id', true), '')` }),
    pgPolicy(`${name}_update`, { for: "update", to: "public", using: sql`false`, withCheck: sql`false` }),
    pgPolicy(`${name}_delete`, { for: "delete", to: "public", using: sql`false` }),
  ];
}
export const aifAttachments = pgTable("aif_attachments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  portfolioId: varchar("portfolio_id").notNull().references(() => portfolios.id),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id),
  fileName: text("file_name").notNull(), mimeType: text("mime_type").notNull(),
  fileData: bytea("file_data").notNull(), createdAt: timestamp("created_at").defaultNow().notNull(),
}, () => aifPolicies("aif_attachments")).enableRLS();
export const aifRecords = pgTable("aif_records", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  portfolioId: varchar("portfolio_id").notNull().references(() => portfolios.id),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(), entryKind: text("entry_kind").notNull().default("ORIGINAL"),
  supersedesId: varchar("supersedes_id"), identity: text("identity").notNull(),
  data: jsonb("data").$type<Record<string, any>>().notNull(), reason: text("reason"),
  cashFlowId: varchar("cash_flow_id").references(() => pmsCashFlows.id),
  attachmentId: varchar("attachment_id").references(() => aifAttachments.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [
  index("aif_records_scope").on(t.tenantId, t.entityId, t.portfolioId),
  uniqueIndex("aif_records_parent").on(t.supersedesId),
  uniqueIndex("aif_records_original").on(t.tenantId, t.entityId, t.portfolioId, t.kind, t.identity).where(sql`${t.entryKind} = 'ORIGINAL'`),
  check("aif_records_kind", sql`${t.kind} IN ('SETUP','DISTRIBUTION','TAX')`),
  check("aif_records_entry_kind", sql`${t.entryKind} IN ('ORIGINAL','CORRECTION','REVERSAL')`),
  check("aif_records_parent_required", sql`(${t.entryKind} = 'ORIGINAL' AND ${t.supersedesId} IS NULL) OR (${t.entryKind} <> 'ORIGINAL' AND ${t.supersedesId} IS NOT NULL)`),
  ...aifPolicies("aif_records"),
]).enableRLS();

function peFundPolicies(name: string) {
  const owner = sql`EXISTS (SELECT 1 FROM private_equity_funds f WHERE f.id = fund_id AND f.tenant_id = ${sql.identifier(name)}.tenant_id AND f.entity_id = ${sql.identifier(name)}.entity_id)`;
  return [
    pgPolicy(`${name}_select`, { for: "select", to: "public", using: aifTenantPredicate }),
    pgPolicy(`${name}_insert`, { for: "insert", to: "public", withCheck: sql`${aifTenantPredicate} AND actor_user_id = NULLIF(current_setting('app.current_user_id', true), '') AND ${owner}` }),
    pgPolicy(`${name}_update`, { for: "update", to: "public", using: sql`false`, withCheck: sql`false` }),
    pgPolicy(`${name}_delete`, { for: "delete", to: "public", using: sql`false` }),
  ];
}
// Separate PE evidence, sharing the reviewed AIF data contract, never its rows.
export const peFundAttachments = pgTable("pe_fund_attachments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  portfolioId: varchar("fund_id").notNull().references(() => privateEquityFunds.id),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileData: bytea("file_data").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, () => peFundPolicies("pe_fund_attachments")).enableRLS();

export const peFundRecords = pgTable("pe_fund_records", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  portfolioId: varchar("fund_id").notNull().references(() => privateEquityFunds.id),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(),
  entryKind: text("entry_kind").notNull().default("ORIGINAL"),
  supersedesId: varchar("supersedes_id"),
  identity: text("identity").notNull(),
  data: jsonb("data").$type<Record<string, any>>().notNull(),
  reason: text("reason"),
  cashFlowId: varchar("cash_flow_id").references(() => manualAssetCashFlows.id),
  attachmentId: varchar("attachment_id").references(() => peFundAttachments.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [
  index("pe_fund_records_scope").on(t.tenantId, t.entityId, t.portfolioId),
  uniqueIndex("pe_fund_records_parent").on(t.supersedesId),
  uniqueIndex("pe_fund_records_original").on(t.tenantId, t.entityId, t.portfolioId, t.kind, t.identity).where(sql`${t.entryKind} = 'ORIGINAL'`),
  check("pe_fund_records_kind", sql`${t.kind} IN ('SETUP','DISTRIBUTION','TAX')`),
  check("pe_fund_records_entry_kind", sql`${t.entryKind} IN ('ORIGINAL','CORRECTION','REVERSAL')`),
  check("pe_fund_records_parent_required", sql`(${t.entryKind} = 'ORIGINAL' AND ${t.supersedesId} IS NULL) OR (${t.entryKind} <> 'ORIGINAL' AND ${t.supersedesId} IS NOT NULL)`),
  ...peFundPolicies("pe_fund_records"),
]).enableRLS();

// InvIT economics are separate from AIF capital accounts. These rows retain
// every reviewed version; lot tax costs are replayed from their active leaves.
function invitPolicies(name: string) {
  const expressions = invitPolicyExpressions(name as "invit_records" | "invit_documents");
  return [
    pgPolicy(`${name}_select`, { for: "select", to: "public", using: sql.raw(expressions.scope) }),
    pgPolicy(`${name}_insert`, { for: "insert", to: "public", withCheck: sql.raw(expressions.insert) }),
    pgPolicy(`${name}_update`, { for: "update", to: "public", using: sql`false`, withCheck: sql`false` }),
    pgPolicy(`${name}_delete`, { for: "delete", to: "public", using: sql`false` }),
  ];
}
export const invitDocuments = pgTable("invit_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  portfolioId: varchar("portfolio_id").notNull().references(() => portfolios.id),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileHash: text("file_hash").notNull(),
  fileData: bytea("file_data").notNull(),
  sourceKind: text("source_kind").notNull(),
  extraction: jsonb("extraction").$type<Record<string, any>>().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [
  uniqueIndex("invit_documents_hash").on(t.tenantId, t.entityId, t.portfolioId, t.fileHash),
  ...invitPolicies("invit_documents"),
]).enableRLS();
export const invitRecords = pgTable("invit_records", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: varchar("tenant_id").notNull().references(() => tenants.id),
  entityId: varchar("entity_id").notNull().references(() => entities.id),
  portfolioId: varchar("portfolio_id").notNull().references(() => portfolios.id),
  actorUserId: varchar("actor_user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(),
  entryKind: text("entry_kind").notNull().default("ORIGINAL"),
  supersedesId: varchar("supersedes_id"),
  identity: text("identity").notNull(),
  data: jsonb("data").$type<Record<string, any>>().notNull(),
  reason: text("reason"),
  documentId: varchar("document_id").references(() => invitDocuments.id),
  cashFlowId: varchar("cash_flow_id").references(() => pmsCashFlows.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [
  index("invit_records_scope").on(t.tenantId, t.entityId, t.portfolioId),
  uniqueIndex("invit_records_parent").on(t.supersedesId),
  uniqueIndex("invit_records_original").on(t.tenantId, t.entityId, t.portfolioId, t.kind, t.identity).where(sql`${t.entryKind} = 'ORIGINAL'`),
  check("invit_records_kind", sql`${t.kind} IN ('SETUP','DISTRIBUTION','EVIDENCE')`),
  check("invit_records_action", sql`${t.entryKind} IN ('ORIGINAL','CORRECTION','REVERSAL')`),
  check("invit_records_parent_required", sql`(${t.entryKind} = 'ORIGINAL' AND ${t.supersedesId} IS NULL) OR (${t.entryKind} <> 'ORIGINAL' AND ${t.supersedesId} IS NOT NULL)`),
  ...invitPolicies("invit_records"),
]).enableRLS();
