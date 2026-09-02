import assert from "node:assert/strict";
import test from "node:test";
import { calculateXIRR } from "../shared/xirr";

function twoFlowXirr(start: string, end: string, opening: number, terminal: number) {
  return calculateXIRR([
    { date: new Date(`${start}T00:00:00.000Z`), amount: -opening },
    { date: new Date(`${end}T00:00:00.000Z`), amount: terminal },
  ]);
}

function expectedAnnualRate(start: string, end: string, opening: number, terminal: number) {
  const startMs = new Date(`${start}T00:00:00.000Z`).getTime();
  const endMs = new Date(`${end}T00:00:00.000Z`).getTime();
  const years = (endMs - startMs) / (365 * 24 * 60 * 60 * 1000);
  return Math.pow(terminal / opening, 1 / years) - 1;
}

test("XIRR resolves a large annualized loss on a recent purchase", () => {
  const actual = twoFlowXirr("2026-08-25", "2026-09-02", 1_048_000, 969_100);
  const expected = expectedAnnualRate("2026-08-25", "2026-09-02", 1_048_000, 969_100);
  assert.ok(actual != null);
  assert.ok(Math.abs(actual - expected) < 1e-5);
});

test("XIRR resolves a recent loss that annualizes extremely close to minus 100 percent", () => {
  const actual = twoFlowXirr("2026-08-25", "2026-09-02", 57_229_328, 42_087_484.8);
  const expected = expectedAnnualRate("2026-08-25", "2026-09-02", 57_229_328, 42_087_484.8);
  assert.ok(actual != null);
  assert.ok(actual > -1);
  assert.ok(Math.abs(actual - expected) < 1e-8);
});

test("XIRR resolves gains beyond the former positive search ceiling", () => {
  const actual = twoFlowXirr("2026-01-01", "2026-01-02", 100, 110);
  const expected = expectedAnnualRate("2026-01-01", "2026-01-02", 100, 110);
  assert.ok(actual != null);
  assert.ok(actual > 1e12);
  assert.ok(Math.abs(actual - expected) / expected < 1e-5);
});

test("XIRR rejects undefined same-date and non-finite cash flows", () => {
  const sameDate = new Date("2026-08-25T00:00:00.000Z");
  assert.equal(calculateXIRR([
    { date: sameDate, amount: -100 },
    { date: sameDate, amount: 110 },
  ]), null);
  assert.equal(calculateXIRR([
    { date: new Date("invalid"), amount: -100 },
    { date: new Date("2026-09-02T00:00:00.000Z"), amount: 110 },
  ]), null);
  assert.equal(calculateXIRR([
    { date: new Date("2026-08-25T00:00:00.000Z"), amount: Number.NaN },
    { date: new Date("2026-09-02T00:00:00.000Z"), amount: 110 },
  ]), null);
});

test("XIRR keeps guess-sensitive roots for unconventional cash flows", () => {
  const flows = [
    { date: new Date("2024-01-01T00:00:00.000Z"), amount: 40 },
    { date: new Date("2024-12-31T00:00:00.000Z"), amount: -130 },
    { date: new Date("2025-12-31T00:00:00.000Z"), amount: 100 },
  ];
  const lowerRoot = calculateXIRR(flows, 0.1);
  const upperRoot = calculateXIRR(flows, 1.1);
  assert.ok(lowerRoot != null && Math.abs(lowerRoot - 0.25) < 1e-5);
  assert.ok(upperRoot != null && Math.abs(upperRoot - 1) < 1e-5);
});

test("XIRR can resolve a tangent root through Newton iteration", () => {
  const root = calculateXIRR([
    { date: new Date("2024-01-01T00:00:00.000Z"), amount: 64 },
    { date: new Date("2024-12-31T00:00:00.000Z"), amount: -160 },
    { date: new Date("2025-12-31T00:00:00.000Z"), amount: 100 },
  ], 0.1);
  assert.ok(root != null && Math.abs(root - 0.25) < 1e-4);
});

test("XIRR still rejects cash flows without both signs", () => {
  assert.equal(calculateXIRR([
    { date: new Date("2026-08-25T00:00:00.000Z"), amount: -100 },
    { date: new Date("2026-09-02T00:00:00.000Z"), amount: -90 },
  ]), null);
});