import assert from "node:assert/strict";
import test from "node:test";
import { parseFtFundSearchHtml, parseFtFundSummaryHtml } from "./ft-fund-data";

test("FT fund search keeps exact ISIN and share-class currency", () => {
  const html = `<a href="/data/funds/tearsheet/summary?s=LU0056508442:USD" class="mod-ui-link">
    BlackRock Global Funds - World Technology Fund A2
  </a>`;
  assert.deepEqual(parseFtFundSearchHtml(html), [{
    name: "BlackRock Global Funds - World Technology Fund A2",
    symbol: "LU0056508442:USD",
    isin: "LU0056508442",
    currency: "USD",
    exchange: "FT Funds",
    instrumentKind: "MUTUALFUND",
    provider: "FT_FUNDS",
  }]);
});

test("FT fund quote retains provider date and native unit", () => {
  const html = `
    <h1 class="mod-tearsheet-overview__header__name mod-tearsheet-overview__header__name--large">
      BlackRock Global Funds - World Technology Fund A2
    </h1>
    <span class="mod-ui-data-list__label">Price (USD)</span>
    <span class="mod-ui-data-list__value">147.00</span>
    <div class="mod-disclaimer">Data delayed at least 20 minutes, as of Aug 28 2026.</div>`;
  assert.deepEqual(parseFtFundSummaryHtml(html, "LU0056508442:USD"), {
    providerInstrumentKey: "LU0056508442:USD",
    name: "BlackRock Global Funds - World Technology Fund A2",
    isin: "LU0056508442",
    price: 147,
    currency: "USD",
    marketDate: "2026-08-28",
  });
});

test("FT quote rejects a different share-class currency or missing date", () => {
  const wrongCurrency = `
    <h1 class="mod-tearsheet-overview__header__name">Fund</h1>
    <span class="mod-ui-data-list__label">Price (GBP)</span>
    <span class="mod-ui-data-list__value">100</span>
    <div>Data delayed, as of Aug 28 2026.</div>`;
  assert.equal(parseFtFundSummaryHtml(wrongCurrency, "LU0056508442:USD"), null);
  assert.equal(parseFtFundSummaryHtml(wrongCurrency.replace("GBP", "USD").replace(/Data delayed[^<]+/, ""), "LU0056508442:USD"), null);
});