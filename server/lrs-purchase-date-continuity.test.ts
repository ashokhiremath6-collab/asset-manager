import test from "node:test";
import assert from "node:assert/strict";
import { buildLrsPurchaseDateLookup, applyLrsDisplayPurchaseDates, reviewedLrsDisplayPurchaseDate } from "./lrs-purchase-date-continuity";

const old = { id: "old", entityId: "owner", accountId: "account", rawRowJson: { ISIN: "US0079031078" } };
const current = { ...old, id: "september", purchaseDate: null };

test("approved manual dates apply only to the reviewed funds, scope and unchanged source dates", () => {
  const tenant = "e873be72-912d-4be9-adb8-79667d3b0c55";
  const scope = { entityId: "385d6231-c13c-476c-85b1-5e5035137e62", accountId: "S-392549-0" };
  const sources = [
    { ...scope, id: "a87864ae-ef79-4b02-b94e-405ce70697d4", purchaseDate: "2025-10-09",
      rawRowJson: { investmentCurrency: "USD" } },
    { ...scope, id: "2480a59e-14a3-4a9e-aeb4-20e0c99dbe4c", purchaseDate: "2026-02-12",
      rawRowJson: { investmentCurrency: "USD" } },
  ];
  const position = (code: string) => ({ ...scope,
    rawRowJson: { securityCode: code, nativeCurrency: "USD" }, quantity: 62.68618, currentValue: 12345 });
  const before = JSON.stringify(sources);
  for (const [code, expected] of [
    ["OMGSAAU ID(USD)", "2025-10-09"],
    ["PICPGPU SW(C)", "2026-02-12"],
    ["PICPGPU SW(USD)", "2026-02-12"],
  ]) {
    const row = position(code);
    const unchanged = JSON.stringify(row);
    assert.equal(reviewedLrsDisplayPurchaseDate(tenant, row, sources, "2026-10-31"), expected);
    assert.equal(JSON.stringify(row), unchanged);
    assert.equal(reviewedLrsDisplayPurchaseDate("other", row, sources), null);
    assert.equal(reviewedLrsDisplayPurchaseDate(tenant, { ...row, entityId: "other" }, sources), null);
    assert.equal(reviewedLrsDisplayPurchaseDate(tenant, { ...row, accountId: "other" }, sources), null);
    assert.equal(reviewedLrsDisplayPurchaseDate(tenant, { ...row, purchaseDate: "2026-03-01" }, sources), null);
    assert.equal(reviewedLrsDisplayPurchaseDate(tenant, row, sources, "2025-01-01"), null);
    assert.equal(reviewedLrsDisplayPurchaseDate(tenant, row, []), null);
    assert.equal(reviewedLrsDisplayPurchaseDate(tenant, row,
      sources.map(source => ({ ...source, purchaseDate: "2026-04-01" }))), null);
  }
  assert.equal(reviewedLrsDisplayPurchaseDate(tenant, position("OTHER"), sources), null);
  assert.equal(reviewedLrsDisplayPurchaseDate(tenant, {
    ...scope, rawRowJson: { securityCode: "PICPGPU SW(USD)", nativeCurrency: "EUR" },
  }, sources), null);
  assert.equal(JSON.stringify(sources), before);
});

test("new statement IDs retain a date from the existing positive-unit buy history", () => {
  const lookup = buildLrsPurchaseDateLookup([old], new Map([["old", [
    { action: "BUY", tradeDate: "2024-09-16", quantity: 317 },
    { action: "BUY", tradeDate: "2024-09-17", quantity: 0 },
    { action: "SELL", tradeDate: "2024-09-15", quantity: 10 },
  ]]]));
  assert.equal(lookup(current, "2026-09-30"), "2024-09-16");
  assert.equal(lookup({ ...current, entityId: "other" }), null);
  assert.equal(lookup({ ...current, accountId: "other" }), null);
  assert.equal(lookup({ ...current, rawRowJson: { ISIN: "US02079K3059" } }), null);
  assert.equal(lookup({ ...current, accountId: null }), null);
});

test("retain saved corrected date without inventing transactions or changing inputs", () => {
  const positions = [{ ...old, purchaseDate: "2020-09-10" }];
  const before = JSON.stringify(positions);
  assert.equal(buildLrsPurchaseDateLookup(positions, new Map())(current), "2020-09-10");
  assert.equal(JSON.stringify(positions), before);
});

test("ELN identifiers normalize annotations and account formatting for dated buys", () => {
  const source = { ...old, accountId: "Account No: S-123-0",
    rawRowJson: { ISIN: "XS3228888569USD" }, purchaseDate: "2025-12-02" };
  const lookup = buildLrsPurchaseDateLookup([source], new Map());
  assert.equal(lookup({ ...current, accountId: "S-123-0",
    rawRowJson: { securityCode: "XS3228888569" } }, "2026-10-31"), "2025-12-02");
});

test("Alternatives subscription supplies a date but exchanges and income do not", () => {
  const fund = { ...old, rawRowJson: { securityCode: "FUND ID(USD)" } };
  const history = new Map([["old", [
    { action: "EXCHANGE_IN", tradeDate: "2025-01-01", quantity: 10 },
    { action: "INTEREST", tradeDate: "2025-02-01", quantity: 10 },
    { action: "SUBSCRIPTION", tradeDate: "2025-10-06", quantity: 1277.06 },
  ]]]);
  const before = JSON.stringify([...history]);
  const lookup = buildLrsPurchaseDateLookup([fund], history);
  assert.equal(lookup({ ...fund, id: "october" }, "2026-10-31"), "2025-10-06");
  assert.equal(lookup({ ...fund, entityId: "other" }), null);
  assert.equal(lookup({ ...fund, rawRowJson: { securityCode: "OTHER ID(USD)" } }), null);
  assert.equal(JSON.stringify([...history]), before);
});

test("conflicting dates and future evidence are not guessed", () => {
  const lookup = buildLrsPurchaseDateLookup([
    { ...old, purchaseDate: "2020-09-10" },
    { ...old, id: "other", purchaseDate: "2021-09-10" },
  ], new Map());
  assert.equal(lookup(current), null);
  assert.equal(lookup(current, "2019-12-31"), null);
});

test("rendered dates carry to newer exact-identity statement rows without changing financial fields", () => {
  const rows = [
    { ...old, id: "august", purchaseDate: "2025-10-06", asOfDate: "2026-08-31", irr: 57.53 },
    { ...current, asOfDate: "2026-09-30", irr: 32.02 },
    { ...current, id: "other-account", accountId: "other", asOfDate: "2026-09-30", irr: 83.04 },
  ];
  const before = structuredClone(rows);
  const result = applyLrsDisplayPurchaseDates(rows);
  assert.equal(result[1].purchaseDate, "2025-10-06");
  assert.equal(result[1].irr, 32.02);
  assert.equal(result[2].purchaseDate, null);
  assert.deepEqual(rows, before);
});
