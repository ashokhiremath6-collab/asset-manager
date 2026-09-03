import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeDirectEquityScopeHeads,
  DirectEquityReplayOversellError,
  replayDirectEquityBasis,
  type DirectEquityLedgerRow,
} from "./direct-equity-ledger-rebase";

const row = (id: string, action: "BUY" | "SELL", quantity: number, price: number, day: number,
  extra: Partial<DirectEquityLedgerRow> = {}): DirectEquityLedgerRow => ({
  id, action, quantity, price, tradeDate: `2026-01-${String(day).padStart(2, "0")}`,
  createdAt: new Date(Date.UTC(2026, 0, day)), portfolioId: "portfolio",
  portfolioType: "DIRECT_EQUITY", appliedSnapshotId: "snapshot", entryMode: "APPLIED",
  entityId: "owner-a", ticker: "ABC", name: "ABC Ltd", ...extra,
});

test("old buy correction/reversal is replayed before a later sale", () => {
  const sale = row("sale", "SELL", 60, 150, 2);
  const corrected = replayDirectEquityBasis(
    { quantity: 100, purchaseValue: 10_000 },
    [row("corrected-buy", "BUY", 70, 100, 1), sale],
  );
  assert.equal(corrected.quantity, 110);
  assert.equal(corrected.purchaseValue, 11_000);
  assert.equal(corrected.saleBasisById.get("sale"), 100);

  const reversed = replayDirectEquityBasis(
    { quantity: 100, purchaseValue: 10_000 },
    [sale],
  );
  assert.equal(reversed.quantity, 40, "reversing the old BUY retains the valid later sale");
  assert.equal(reversed.purchaseValue, 4_000);
});

test("mixed-price buys derive the auditable average cost of a later sale", () => {
  const result = replayDirectEquityBasis(
    { quantity: 0, purchaseValue: 0 },
    [row("buy-1", "BUY", 100, 100, 1), row("buy-2", "BUY", 100, 200, 2),
      row("sale", "SELL", 60, 250, 3)],
  );
  assert.equal(result.saleBasisById.get("sale"), 150);
  assert.equal(result.quantity, 140);
  assert.equal(result.purchaseValue, 21_000);
  assert.equal(result.avgCost, 150);
});

test("an invalid corrected sequence rejects an oversell atomically before persistence", () => {
  assert.throws(
    () => replayDirectEquityBasis(
      { quantity: 0, purchaseValue: 0 },
      [row("corrected-buy", "BUY", 50, 100, 1), row("sale", "SELL", 60, 150, 2)],
    ),
    (error) => error instanceof DirectEquityReplayOversellError &&
      /60 units requested, 50 available/.test(error.message),
  );
});

test("scope contains only the target security and owner", () => {
  const target = row("target", "BUY", 100, 100, 1);
  const same = row("same", "SELL", 20, 120, 2);
  const otherOwner = row("other-owner", "BUY", 10, 10, 2, { entityId: "owner-b" });
  const otherSecurity = row("other-security", "BUY", 10, 10, 2, { ticker: "XYZ", name: "XYZ Ltd" });
  assert.deepEqual(
    activeDirectEquityScopeHeads([target, same, otherOwner, otherSecurity], target).map((item) => item.id),
    ["target", "same"],
  );
});