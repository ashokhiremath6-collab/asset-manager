import test from "node:test";
import assert from "node:assert/strict";
import { buildDashboardMonthlyActivity } from "./dashboard-monthly-activity";
import { dashboardMonthRange } from "@shared/dashboard-monthly-activity";
import { matchesIdentitySafeEntityScope } from "@shared/entity-scope";

const trade = (id: string, date: string, action: string, quantity: number, extra: any = {}) => ({
  id, tenantId: "tenant", tradeDate: date, action, quantity, amount: quantity * 10,
  currency: "INR", name: "Sample Fund", portfolioType: "MUTUAL_FUND", portfolioId: "funds",
  appliedHoldingId: "holding", entityId: "owner", entityName: "Owner", ...extra,
});
const flow = (id: string, date: string, type: string, extra: any = {}) => ({
  id, tenantId: "tenant", date, type, amount: "100", currency: "INR",
  assetClass: "PRIVATE_EQUITY", assetId: "pe", entityId: "owner", entryKind: "ORIGINAL", ...extra,
});
const base = (extra: any = {}) => ({
  tenantId: "tenant", startDate: "2026-10-01", endDate: "2026-10-19",
  trades: [], flows: [], entities: [{ id: "owner", name: "Owner" }, { id: "other", name: "Other" }],
  portfolios: [{ id: "funds", name: "Funds", type: "MUTUAL_FUND" },
    { id: "pms", name: "Sample PMS", type: "PMS", entityId: "owner" },
    { id: "alt", name: "Sample Alternatives", type: "ALTERNATIVES", entityId: "owner" }],
  assets: [{ id: "pe", name: "Sample PE", assetClass: "PRIVATE_EQUITY", entityId: "owner" }],
  matchesEntity: () => true, ...extra,
});

test("calendar ranges support arbitrary past months, leap years and current IST date", () => {
  assert.deepEqual(dashboardMonthRange("2024-02", "2026-10-19"), { startDate: "2024-02-01", endDate: "2024-02-29" });
  assert.deepEqual(dashboardMonthRange("2026-10", "2026-10-19"), { startDate: "2026-10-01", endDate: "2026-10-19" });
  for (const month of ["2026-11", "2026-00", "2026-13", "2026-1", "2026-10-01", "1899-01"])
    assert.equal(dashboardMonthRange(month, "2026-10-19"), null);
});

test("prior-month buys establish top-ups, partial and full exits; exited positions need no current row", () => {
  const rows = buildDashboardMonthlyActivity(base({ trades: [
    trade("initial", "2026-09-15", "BUY", 10), trade("topup", "2026-10-01", "BUY", 5),
    trade("partial", "2026-10-02", "SELL", 4), trade("full", "2026-10-03", "SELL", 11),
    trade("future", "2026-11-01", "BUY", 20),
  ] }));
  assert.deepEqual(rows.map(r => [r.id, r.kind, r.amount]), [
    ["trade:full", "Full redemption", 110], ["trade:partial", "Partial redemption", 40],
    ["trade:topup", "Additional investment", -50],
  ]);
});

test("new investment and switches retain cash direction without duplicating cash settlement legs", () => {
  const rows = buildDashboardMonthlyActivity(base({ trades: [
    trade("new", "2026-10-01", "BUY", 10), trade("in", "2026-10-02", "SWITCH_IN", 2),
    trade("out", "2026-10-03", "SWITCH_OUT", 2), trade("cash", "2026-10-01", "BUY", 10, { legKind: "CASH" }),
    trade("interest", "2026-10-04", "INTEREST", 1),
  ] }));
  assert.deepEqual(rows.map(r => r.kind), ["Switch out", "Switch in", "New investment"]);
  assert.deepEqual(rows.map(r => r.direction), ["withdrawal", "investment", "investment"]);
});

test("corrections and reversals outside the selected month retire old financial entries", () => {
  const rows = buildDashboardMonthlyActivity(base({ trades: [
    trade("old", "2026-10-01", "BUY", 10),
    trade("new", "2026-11-01", "BUY", 11, { correctionOfTransactionId: "old" }),
    trade("void", "2026-10-02", "SELL", 2),
    trade("undo", "2026-11-01", "BUY", 2, { reversalOfTransactionId: "void" }),
  ], flows: [
    flow("f-old", "2026-10-01", "INVESTMENT"),
    flow("f-new", "2026-11-01", "INVESTMENT", { entryKind: "CORRECTION", supersedesId: "f-old" }),
    flow("f-void", "2026-10-02", "WITHDRAWAL"),
    flow("f-undo", "2026-11-01", "WITHDRAWAL", { entryKind: "REVERSAL", supersedesId: "f-void" }),
  ] }));
  assert.deepEqual(rows, []);
});

test("portfolio and asset cash flows cover native classes, preserve cash/currency and omit income", () => {
  const classes = ["DEBT_FUND", "FIXED_INCOME", "REAL_ESTATE", "INSURANCE_INVESTMENT",
    "PRIVATE_EQUITY", "PRIVATE_INVESTMENT", "PROMOTER", "IIFL"];
  const rows = buildDashboardMonthlyActivity(base({ flows: [
    ...classes.map(c => flow(c, "2026-10-01", "INVESTMENT", { assetClass: c, assetId: c, currency: c === "IIFL" ? "USD" : "INR" })),
    flow("pms-flow", "2026-10-02", "CONTRIBUTION", { portfolioId: "pms" }),
    flow("alt-flow", "2026-10-03", "PRINCIPAL_REPAYMENT", { portfolioId: "alt" }),
    flow("interest", "2026-10-04", "INTEREST"),
  ] }));
  assert.equal(rows.length, 10);
  assert.equal(rows.find(r => r.id.endsWith("pms-flow"))?.assetClass, "PMS");
  assert.equal(rows.find(r => r.id.endsWith("alt-flow"))?.amount, 100);
  const usd = rows.find(r => r.currency === "USD")!;
  assert.equal(usd.amount, -100);
  assert.equal(usd.amountInr, null);
  assert.equal(rows.find(r => r.assetClass === "Private Equity")?.name, "Private Equity");
});

test("tenant and exact entity boundaries include legacy unique names but not other owners", () => {
  const scope = { entityIds: new Set(["owner"]), uniqueEntityNames: new Set(["OWNER"]), includeUnassigned: false };
  const rows = buildDashboardMonthlyActivity(base({
    matchesEntity: (entityId: string | null, entityName: string | null) => matchesIdentitySafeEntityScope({ entityId, entityName }, scope),
    trades: [
      trade("mine", "2026-10-01", "BUY", 1), trade("legacy", "2026-10-02", "BUY", 1, { entityId: null, entityName: "owner" }),
      trade("wrong-tenant", "2026-10-01", "BUY", 1, { tenantId: "elsewhere" }),
      trade("other", "2026-10-01", "BUY", 1, { entityId: "other", entityName: "Other" }),
      trade("unknown", "2026-10-01", "BUY", 1, { entityId: "missing", entityName: "Owner" }),
      trade("unassigned", "2026-10-01", "BUY", 1, { entityId: null, entityName: null }),
    ], flows: [flow("other-tenant", "2026-10-01", "INVESTMENT", { tenantId: "elsewhere" })],
  }));
  assert.deepEqual(rows.map(r => r.id).sort(), ["trade:legacy", "trade:mine"]);
  assert.equal(rows.find(r => r.id === "trade:legacy")?.entityId, "owner");
});

test("explicit settlement amounts override rounded prices; unknown amounts remain unavailable", () => {
  const rows = buildDashboardMonthlyActivity(base({ trades: [
    trade("settled", "2026-10-01", "BUY", 1, { signedCashAmount: -10.75 }),
    trade("missing", "2026-10-02", "SELL", 1, { amount: null }),
  ] }));
  assert.equal(rows.find(r => r.id === "trade:settled")?.amount, -10.75);
  assert.equal(rows.find(r => r.id === "trade:missing")?.amount, null);
});

test("cash-only redemptions and incomplete unit histories never claim a full exit", () => {
  const rows = buildDashboardMonthlyActivity(base({ trades: [trade("sale", "2026-10-01", "SELL", 10)],
    flows: [flow("cash-return", "2026-10-02", "WITHDRAWAL")] }));
  assert.ok(rows.every(r => r.kind === "Redemption"));
});
