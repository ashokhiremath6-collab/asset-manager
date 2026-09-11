import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createServer } from "node:http";
import { registerLrsCategoryXirrRoute, type CurrentLrsXirrHolding } from "./lrs-category-xirr";
import type { TenantDbTx } from "./tenantContext";
import type { DatedFxResult } from "./dated-fx";

const holding = (id: string, investmentType = "ORDINARY SHARES", overrides = {}): CurrentLrsXirrHolding => ({
  id, name: id, entityId: "owner-a", advisorId: "advisor-a", investmentType,
  quantity: 1, nativeCurrentValue: 120, currency: "USD", priceDate: "2025-01-01",
  ...overrides,
});

test("bond category cannot override unavailable holding history with a ledger fallback", async () => {
  await fixture([holding("bond", "BONDS & DEBENTURES", {
    xirrEvidence: { status: "unavailable", reason: "Complete dated buy history is required." },
  })], async get => {
    const result = (await get()).categories["BONDS & DEBENTURES"];
    assert.equal(result.status, "unavailable");
    assert.equal(result.value, null);
    assert.match(result.reason, /Complete dated buy history/);
  });
});

test("individual INR returns use dated FX and share category evidence without extra ledger reads", async () => {
  const calls: string[] = [];
  await fixture([holding("usd"), holding("eur", "MUTUAL FUNDS", { currency: "EUR" })], async (get, selected) => {
    const response = await get();
    const expected = ((120 * 90 / (100 * 80)) ** (365 / 366) - 1) * 100;
    assert.ok(Math.abs(response.holdingReturns.usd.value - expected) < 0.00001);
    assert.equal(response.holdingReturns.usd.currency, "INR");
    assert.equal(response.holdingReturns.usd.value, response.categories["ORDINARY SHARES"].value);
    assert.equal(response.holdingReturns.eur.status, "unavailable");
    assert.equal(response.holdingReturns.eur.value, null);
    assert.deepEqual(selected.sort(), ["eur", "usd"]);
    assert.equal(new Set(calls).size, calls.length, "FX requests are shared by rows and totals");
  }, async (currency, date) => {
    calls.push(`${currency}:${date}`);
    return currency === "EUR"
      ? { status: "unavailable", currency, requestedDate: date, date: null, rateToInr: null, source: "fixture", message: "Missing FX" }
      : { status: "available", currency, requestedDate: date, date, rateToInr: date === "2024-01-01" ? 80 : 90, source: "fixture" };
  });
});

async function fixture(
  rows: CurrentLrsXirrHolding[],
  run: (get: (query?: string) => Promise<any>, selected: string[], dates: string[]) => Promise<void>,
  resolveFx?: (currency: string, date: string) => Promise<DatedFxResult>,
) {
  const app = express();
  const selected: string[] = [];
  const dates: string[] = [];
  registerLrsCategoryXirrRoute(app, {
    resolveTenantId: async () => "tenant-a",
    userId: () => "user-a",
    withTenant: async (user, tenant, callback) => {
      assert.equal(user, "user-a");
      assert.equal(tenant, "tenant-a");
      return callback({} as TenantDbTx);
    },
    loadCurrentHoldings: async (tenant, user) => {
      assert.equal(tenant, "tenant-a"); assert.equal(user, "user-a");
      return rows;
    },
    loadLedger: async (_tx, tenant, id, _diagnostic, throughDate) => {
      assert.equal(tenant, "tenant-a");
      selected.push(id);
      dates.push(throughDate!);
      if (id === "missing") return null;
      return {
        cashFlows: [{
          date: "2024-01-01", amount: id === "small" ? -10 : -100,
          currency: rows.find(row => row.id === id)!.investmentCurrency || rows.find(row => row.id === id)!.currency!,
        }],
        projectedQuantity: id === "mismatch" ? 0 : 1, purchasedQuantity: 1,
        soldQuantity: id === "mismatch" ? 1 : 0,
      };
    },
    getDatedFxRate: resolveFx || (async (currency, date) => currency === "EUR"
      ? { status: "unavailable", currency, requestedDate: date, date: null, rateToInr: null, source: "fixture", message: "Missing fixture FX" }
      : { status: "available", currency, requestedDate: date, date, rateToInr: 80, source: "fixture" }),
  });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    await run(async (query = "") => {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/lrs/category-xirr${query}`);
      assert.equal(response.status, 200);
      return response.json();
    }, selected, dates);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

test("current asset-class XIRR combines cash flows, not holding percentages, and does not return a headline", async () => {
  await fixture([holding("large"), holding("small", "ORDINARY SHARES", { nativeCurrentValue: 30 })], async (get, selected) => {
    const result = await get();
    assert.equal(result.scope, "current-holdings");
    assert.equal(result.headline, undefined);
    assert.deepEqual(selected.sort(), ["large", "small"]);
    const ordinary = result.categories["ORDINARY SHARES"];
    assert.equal(ordinary.status, "calculated");
    assert.equal(ordinary.holdingCount, 2);
    // Combined return: 150/110, annualised over the leap year.
    assert.ok(Math.abs(ordinary.value - ((150 / 110) ** (365 / 366) - 1) * 100) < 0.001);
  });
});

test("investment classes including ELN calculate independently; cash remains not applicable", async () => {
  const classes = ["ORDINARY SHARES", "MUTUAL FUNDS", "ALTERNATIVE FUNDS", "BONDS & DEBENTURES", "PARTICIPATION CERTIFICATE"];
  await fixture([
    ...classes.map((category, i) => holding(`asset-${i}`, category)),
    holding("missing", "CASH INVESTMENTS"), holding("eln", "ELN"),
  ], async (get, selected) => {
    const result = await get();
    for (const category of classes) assert.equal(result.categories[category].status, "calculated", category);
    assert.equal(result.categories["CASH INVESTMENTS"].status, "unavailable");
    assert.equal(result.categories["CASH INVESTMENTS"].notApplicable, true);
    assert.equal(result.categories["CASH INVESTMENTS"].value, null);
    assert.match(result.categories["CASH INVESTMENTS"].reason, /cash balances/);
    assert.equal(result.categories.ELN.notApplicable, false);
    assert.equal(result.categories.ELN.status, "calculated");
    assert.ok(selected.includes("eln"));
    assert.ok(!selected.includes("missing"), "cash does not load a transaction ledger");
  });
});

test("cash-only scopes need no dated FX or ledger and do not change holdings", async () => {
  const rows = [
    holding("cash-a", "CASH INVESTMENTS", { currency: "EUR", priceDate: null, nativeCurrentValue: 43 }),
    holding("cash-b", "BANK CASH", { entityId: "owner-b", priceDate: null, nativeCurrentValue: 72000 }),
    holding("savings", "SAVINGS", { entityId: "owner-b", currency: "SGD", priceDate: null, nativeCurrentValue: 500 }),
    holding("investment-account", "INVESTMENT ACCOUNT", { entityId: "owner-b", currency: "USD", priceDate: null, nativeCurrentValue: 200 }),
  ];
  const before = JSON.stringify(rows);
  await fixture(rows, async (get, selected) => {
    const all = await get();
    for (const category of ["CASH INVESTMENTS", "BANK CASH", "SAVINGS", "INVESTMENT ACCOUNT"]) {
      assert.equal(all.categories[category].notApplicable, true);
      assert.equal(all.categories[category].holdingCount, 1);
      assert.equal(all.categories[category].value, null);
    }
    assert.deepEqual(Object.keys((await get("?entityIds=owner-a")).categories), ["CASH INVESTMENTS"]);
    assert.deepEqual(selected, []);
    assert.equal(JSON.stringify(rows), before);
    assert.equal(all.headline, undefined);
  });
});

test("entity, advisor, investment type, empty scope and unassigned filters select only visible holdings", async () => {
  await fixture([
    holding("a"), holding("b", "MUTUAL FUNDS", { entityId: "owner-b", advisorId: null }),
    holding("unassigned", "MUTUAL FUNDS", { entityId: null, advisorId: null }),
  ], async (get, selected) => {
    assert.deepEqual((await get("?entityIds=")).categories, {});
    assert.equal(selected.length, 0);
    const a = await get("?entityIds=owner-a&advisorId=advisor-a&investmentType=ORDINARY%20SHARES");
    assert.equal(a.categories["ORDINARY SHARES"].holdingCount, 1);
    assert.deepEqual(selected, ["a"]);
    const b = await get("?entityIds=owner-b&includeUnassigned=true&advisorId=unassigned&investmentType=MUTUAL%20FUNDS");
    assert.equal(b.categories["MUTUAL FUNDS"].holdingCount, 2);
    assert.deepEqual(selected, ["a", "b", "unassigned"]);
  });
});

test("live timestamp terminal is dated in IST, statement dates normalize, and unrelated FX gaps stay isolated", async () => {
  await fixture([
    holding("live", "ORDINARY SHARES", { priceDate: "2024-12-31T23:45:00.000Z", asOfDate: "01-Aug-2024" }),
    holding("dated", "BONDS & DEBENTURES", { priceDate: "01-Jan-2025" }),
    holding("fx-gap", "MUTUAL FUNDS", { currency: "EUR" }),
  ], async (get, _selected, dates) => {
    const result = await get();
    assert.deepEqual(dates, ["2025-01-01", "2025-01-01", "2025-01-01"]);
    assert.equal(result.categories["ORDINARY SHARES"].status, "calculated");
    assert.equal(result.categories["BONDS & DEBENTURES"].status, "calculated");
    assert.match(result.categories["MUTUAL FUNDS"].reason, /FX/);
  });
});

test("zero return is calculated; unit and missing native valuation errors fail closed", async () => {
  await fixture([
    holding("zero", "ORDINARY SHARES", { nativeCurrentValue: 100 }),
    holding("mismatch", "MUTUAL FUNDS"),
    holding("no-native", "BONDS & DEBENTURES", {
      nativeCurrentValue: null, currentValue: 9600, currency: "INR", investmentCurrency: "USD",
    }),
  ], async get => {
    const result = await get();
    assert.equal(result.categories["ORDINARY SHARES"].status, "calculated");
    assert.ok(Math.abs(result.categories["ORDINARY SHARES"].value) < 1e-5);
    assert.equal(result.categories["MUTUAL FUNDS"].status, "unavailable");
    assert.equal(result.categories["BONDS & DEBENTURES"].status, "unavailable");
  });
});

test("an explicit dated INR valuation can close USD history without inventing or saving a native valuation", async () => {
  const rows = [holding("fund", "MUTUAL FUNDS", {
    nativeCurrentValue: null, currentValue: 9600, currentValueInr: 9600,
    currency: "INR", investmentCurrency: "USD",
  })];
  const before = JSON.stringify(rows);
  const calls: string[] = [];
  await fixture(rows, async get => {
    const result = (await get()).categories["MUTUAL FUNDS"];
    assert.equal(result.status, "calculated");
    // USD 100 at historical INR 80/USD invested; terminal observation INR 9600.
    // Terminal FX is 96, not 80: it must cancel, not reprice the saved INR value.
    assert.ok(Math.abs(result.value - ((9600 / 8000) ** (365 / 366) - 1) * 100) < 0.001);
    assert.deepEqual(calls.sort(), ["USD:2024-01-01", "USD:2025-01-01"]);
    assert.equal(JSON.stringify(rows), before);
  }, async (currency, date) => {
    calls.push(`${currency}:${date}`);
    return { status: "available", currency, requestedDate: date, date,
      rateToInr: date === "2025-01-01" ? 96 : 80, source: "fixture" };
  });
});

test("INR terminal normalization requires a date and valid dated FX; native observations take priority", async () => {
  await fixture([
    holding("dated-fx-missing", "MUTUAL FUNDS", { nativeCurrentValue: null, currentValueInr: 9600, currency: "EUR" }),
    holding("undated", "BONDS & DEBENTURES", { nativeCurrentValue: null, currentValueInr: 9600, priceDate: null }),
    holding("native-priority", "ORDINARY SHARES", { nativeCurrentValue: 120, currentValueInr: 999999 }),
    holding("invalid-inr", "ALTERNATIVE FUNDS", { nativeCurrentValue: null, currentValueInr: -10 }),
  ], async get => {
    const result = (await get()).categories;
    assert.equal(result["MUTUAL FUNDS"].status, "unavailable");
    assert.match(result["MUTUAL FUNDS"].reason, /Dated FX/);
    assert.equal(result["BONDS & DEBENTURES"].status, "unavailable");
    assert.equal(result["ALTERNATIVE FUNDS"].status, "unavailable");
    assert.ok(Math.abs(result["ORDINARY SHARES"].value - ((120 / 100) ** (365 / 366) - 1) * 100) < 0.001);
  });
});