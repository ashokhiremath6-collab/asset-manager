import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateXIRR } from "@shared/xirr";
import { buildDirectEquityCompleteHistory } from "./direct-equity-complete-history";

type Flow = { date: string; amount: number };
// Independent reference: direct NPV bisection, not the production Newton/log solver.
function reference(flows: Flow[], low = -0.95, high = 10) {
  const origin = Math.min(...flows.map(f => Date.parse(f.date)));
  const npv = (rate: number) => flows.reduce((sum, f) =>
    sum + f.amount / (1 + rate) ** ((Date.parse(f.date) - origin) / 86400000 / 365), 0);
  assert.ok(npv(low) * npv(high) < 0, "reference requires a sign-changing bracket");
  for (let i = 0; i < 160; i++) {
    const mid = (low + high) / 2;
    if (npv(low) * npv(mid) <= 0) high = mid;
    else low = mid;
  }
  return (low + high) / 2;
}
const appRate = (flows: Flow[]) => calculateXIRR(flows.map(f => ({ date: new Date(f.date), amount: f.amount })));
test("a zero opening before inception cannot create an underflow XIRR root", () => {
  for (const closing of [9500, 10500]) {
    const realFlows = [
      { date: new Date("2026-09-17"), amount: -10000 },
      { date: new Date("2026-10-14"), amount: closing },
    ];
    const reportedFlows = [{ date: new Date("2025-04-01"), amount: 0 }, ...realFlows];
    const expected = (closing / 10000) ** (365 / 27) - 1;
    // Force the bracket scan as well as exercising normal Newton iteration.
    for (const iterations of [0, 200]) {
      const rate = calculateXIRR(reportedFlows, 0.1, iterations);
      assert.ok(rate !== null && Number.isFinite(rate));
      assert.ok(Math.abs(rate - expected) < 1e-8);
      assert.ok(Math.abs(rate - calculateXIRR(realFlows, 0.1, iterations)!) < 1e-10);
    }
  }
  assert.equal(appRate([{ date: "2025-04-01", amount: 0 }, { date: "2026-10-14", amount: 0 }]), null);
});
test("published spreadsheet example and one-year analytic result", () => {
  const sample = [
    { date: "2008-01-01", amount: -10000 }, { date: "2008-03-01", amount: 2750 },
    { date: "2008-10-30", amount: 4250 }, { date: "2009-02-15", amount: 3250 },
    { date: "2009-04-01", amount: 2750 },
  ];
  assert.ok(Math.abs(appRate(sample)! - 0.373362535) < 1e-8);
  assert.ok(Math.abs(appRate(sample)! - reference(sample)) < 1e-10);
  const year = [{ date: "2025-01-01", amount: -1000 }, { date: "2026-01-01", amount: 1120 }];
  assert.ok(Math.abs(appRate(year)! - 0.12) < 1e-10);
});
test("separate reference verifies lifetime, current cycle and combined portfolio cash flows", () => {
  const rows = [
    { id: "a", action: "BUY", tradeDate: "2020-01-01", quantity: 10, amount: 100 },
    { id: "b", action: "SELL", tradeDate: "2022-01-01", quantity: 10, amount: 500 },
    { id: "c", action: "BUY", tradeDate: "2026-01-01", quantity: 12, amount: 1200 },
    { id: "d", action: "SELL", tradeDate: "2026-03-01", quantity: 2, amount: 250 },
    { id: "e", action: "DIVIDEND", tradeDate: "2026-06-01", quantity: 0, amount: 25 },
  ];
  const report = buildDirectEquityCompleteHistory({
    ledgerRows: [
      ...rows.map(r => ({ ...r, appliedHoldingId: "one", currency: "INR", name: "One" })),
      { id: "other", appliedHoldingId: "two", currency: "INR", name: "Two", action: "BUY", tradeDate: "2025-01-01", quantity: 1, amount: 1000 },
    ],
    holdings: [{ id: "one", quantity: 10, currentValue: 800, currency: "INR" },
      { id: "two", quantity: 1, currentValue: 1200, currency: "INR" }],
    terminalDate: "2026-09-16",
  }).currencies[0];
  const lifetime: Flow[] = rows.map(r => ({ date: r.tradeDate, amount: r.action === "BUY" ? -r.amount : r.amount }));
  lifetime.push({ date: "2026-09-16", amount: 800 });
  const current = lifetime.filter(f => f.date >= "2026-01-01");
  const position = report.securities.find(s => s.securityKey === "holding:one")!;
  assert.ok(Math.abs(position.xirrPct! / 100 - reference(lifetime)) < 1e-9);
  assert.ok(Math.abs(position.currentHoldingsXirrPct! / 100 - reference(current)) < 1e-9);
  const combined = [...lifetime, { date: "2025-01-01", amount: -1000 }, { date: "2026-09-16", amount: 1200 }];
  assert.ok(Math.abs(report.consolidated.xirrPct! / 100 - reference(combined)) < 1e-9);
});
test("short-period returns use actual days and a fixed 365-day annualisation", () => {
  for (const days of [7, 30, 100, 365, 730]) for (const ratio of [0.9, 1.01, 1.2]) {
    const start = new Date("2025-01-01T00:00:00Z");
    const end = new Date(start.getTime() + days * 86400000);
    const expected = ratio ** (365 / days) - 1;
    const value = calculateXIRR([{ date: start, amount: -1000 }, { date: end, amount: 1000 * ratio }]);
    assert.ok(value != null && Math.abs(value - expected) / Math.max(1, Math.abs(expected)) < 1e-7,
      `${days} days, value ratio ${ratio}: ${value} vs ${expected}`);
  }
});