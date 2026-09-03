import assert from "node:assert/strict";
import test from "node:test";
import {
  stockTradeMatchesPosition,
  validateStockTradeDraft,
} from "../client/src/lib/stock-position";
import { historyOnlyCorrectionErrors } from "./trade-history";

const position = {
  holdingId: "holding-new",
  portfolioId: "portfolio-a",
  holding: {
    companyName: "Faze Three Limited",
    ticker: "FAZE3Q.BO",
    isin: "INE963C01033",
    entityId: "entity-a",
  },
};

test("stock history accepts the exact holding and older rows with the same approved identity", () => {
  assert.equal(
    stockTradeMatchesPosition({ appliedHoldingId: "holding-new" }, position),
    true,
  );
  assert.equal(
    stockTradeMatchesPosition({
      appliedHoldingId: "holding-old",
      portfolioId: "portfolio-a",
      entityId: "entity-a",
      isin: "INE963C01033",
      name: "Legacy spelling",
    }, position),
    true,
  );
});

test("stock history rejects another portfolio, family entity, or similarly named stock", () => {
  assert.equal(
    stockTradeMatchesPosition({
      portfolioId: "portfolio-b",
      entityId: "entity-a",
      isin: "INE963C01033",
    }, position),
    false,
  );
  assert.equal(
    stockTradeMatchesPosition({
      portfolioId: "portfolio-a",
      entityId: "entity-b",
      isin: "INE963C01033",
    }, position),
    false,
  );
  assert.equal(
    stockTradeMatchesPosition({
      portfolioId: "portfolio-a",
      entityId: "entity-a",
      ticker: "FAZE3Q-OTHER.BO",
      name: "Faze Three Limited Preference",
    }, {
      ...position,
      holding: { ...position.holding, isin: null },
    }),
    false,
  );
});

test("batch draft validation requires a dated positive quantity and price", () => {
  assert.deepEqual(
    validateStockTradeDraft({
      action: "BUY",
      tradeDate: "2026-09-02",
      quantity: "1000",
      price: "24.90",
      amount: "",
    }, "2026-09-02"),
    [],
  );
  assert.deepEqual(
    validateStockTradeDraft({
      action: "SELL",
      tradeDate: "2026-09-03",
      quantity: "0",
      price: "",
      amount: "",
    }, "2026-09-02"),
    [
      "Enter a quantity greater than zero.",
      "Enter a price greater than zero.",
      "Use a valid trade date that is not in the future.",
    ],
  );
});

test("stock history accepts a positive dividend payout without quantity or price", () => {
  assert.deepEqual(
    validateStockTradeDraft({
      action: "DIVIDEND",
      tradeDate: "2026-09-02",
      quantity: "",
      price: "",
      amount: "12500.50",
    }, "2026-09-03"),
    [],
  );
  assert.deepEqual(
    validateStockTradeDraft({
      action: "DIVIDEND",
      tradeDate: "2026-09-02",
      quantity: "",
      price: "",
      amount: "0",
    }, "2026-09-03"),
    ["Enter a dividend payout greater than zero."],
  );
});

test("history-only corrections cannot change locked identity or transaction semantics", () => {
  assert.deepEqual(
    historyOnlyCorrectionErrors({
      action: "BUY",
      tradeDate: "2026-09-02",
      quantity: 25,
      price: 101.5,
      notes: "Corrected broker entry",
    }),
    {},
  );
  const errors = historyOnlyCorrectionErrors({
    action: "SWITCH_OUT",
    entityId: "another-owner",
    name: "Another stock",
    price: 0,
    amount: 1000,
  });
  assert.equal(errors.action, "Share history action must be BUY or SELL");
  assert.equal(errors.entityId, "This field is locked to the selected stock position");
  assert.equal(errors.name, "This field is locked to the selected stock position");
  assert.equal(errors.amount, "This field is locked to the selected stock position");
  assert.equal(errors.price, "Price must be a positive number");
});