import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { projectSipInstalments, sipPauseWindows, sipReviewKey, sipScheduleInput, sipTradeFingerprint, validateSipDates, type SipSchedule, type SipTrade } from "../shared/sip-schedules";

const schedule: SipSchedule = {
  id: "schedule", entityId: "owner", schemeName: "Example Flexi Cap Regular Growth",
  isin: "INF000000001", folio: "12345", plan: "REGULAR", option: "GROWTH",
  amount: 2000, dayOfMonth: 31, startDate: "2026-01-01", endDate: null,
  graceDays: 7, status: "ACTIVE",
};
const trade: SipTrade = {
  id: "purchase", entityId: "owner", accountId: "12345", name: schedule.schemeName,
  isin: schedule.isin, action: "BUY", tradeDate: "2026-02-28", amount: 2000, quantity: 20,
};
test("monthly expectations clamp to month end and never manufacture purchases", () => {
  const rows = projectSipInstalments(schedule, [], "2026-03-02");
  assert.equal(rows.find(row => row.month === "2026-02")?.dueDate, "2026-02-28");
  assert.equal(rows.find(row => row.month === "2026-01")?.status, "OVERDUE");
  assert.equal(rows.find(row => row.month === "2026-02")?.status, "AWAITING");
  assert.equal(rows.find(row => row.month === "2026-03")?.status, "UPCOMING");
  assert.ok(rows.every(row => row.transactions.length === 0));
  assert.equal(projectSipInstalments({ ...schedule, startDate: "2024-02-01" }, [], "2024-02-29")
    .find(row => row.month === "2024-02")?.dueDate, "2024-02-29");
});
test("only an effective same-owner folio and exact plan identity can confirm", () => {
  const status = (trades: SipTrade[]) => projectSipInstalments(schedule, trades, "2026-03-10")
    .find(row => row.month === "2026-02")?.status;
  assert.equal(status([trade]), "CONFIRMED");
  assert.equal(status([{ ...trade, entityId: "other-owner" }]), "OVERDUE");
  assert.equal(status([{ ...trade, accountId: "different-folio" }]), "OVERDUE");
  for (const changed of [
    { ...trade, isin: "INF000000002" }, { ...trade, amount: 1999.9 },
    { ...trade, quantity: 0 }, { ...trade, needsReview: true },
    { ...trade, name: "Example Direct Growth" },
  ]) assert.equal(status([changed]), "REVIEW");
  assert.equal(status([trade, { ...trade, id: "second" }]), "REVIEW");
  const generic = { ...schedule, isin: null, schemeName: "Example Flexi Cap Fund" };
  assert.equal(projectSipInstalments(generic, [{ ...trade, isin: null, name: generic.schemeName }], "2026-03-10")
    .find(row => row.month === "2026-02")?.status, "REVIEW");
});
test("explicit exact-purchase review handles rounding without changing economics", () => {
  const printed = { ...trade, amount: 1999.9 };
  const before = JSON.stringify(printed);
  const accepted = [{ month: "2026-02", tradeId: printed.id, fingerprint: sipTradeFingerprint(printed) }];
  const rows = projectSipInstalments(schedule, [printed], "2026-03-10", accepted);
  assert.equal(rows.find(row => row.month === "2026-02")?.status, "CONFIRMED");
  assert.equal(JSON.stringify(printed), before);
  assert.equal(projectSipInstalments(schedule, [{ ...printed, quantity: 21 }], "2026-03-10", accepted)
    .find(row => row.month === "2026-02")?.status, "REVIEW");
  assert.notEqual(sipReviewKey(schedule), sipReviewKey({ ...schedule, amount: 3000 }));
  assert.equal(sipReviewKey(schedule), sipReviewKey({ ...schedule, beneficiaryName: "Example Beneficiary" }));
});
test("end and pause dates stop future expectations; future trades do not confirm", () => {
  assert.ok(projectSipInstalments({ ...schedule, endDate: "2026-02-28" }, [], "2026-05-01")
    .every(row => row.dueDate <= "2026-02-28"));
  assert.ok(projectSipInstalments({ ...schedule, status: "PAUSED", pausedOn: "2026-02-10" }, [], "2026-05-01")
    .every(row => row.dueDate <= "2026-02-10"));
  assert.notEqual(projectSipInstalments(schedule, [trade], "2026-02-10")
    .find(row => row.month === "2026-02")?.status, "CONFIRMED");
});
test("invalid dates, values, client tenant ids and contradictory plans are rejected", () => {
  const { id: _, status: _s, ...valid } = schedule;
  assert.equal(sipScheduleInput.safeParse(valid).success, true);
  assert.equal(sipScheduleInput.parse({ ...valid, beneficiaryName: "  Example Beneficiary  " }).beneficiaryName, "Example Beneficiary");
  assert.equal(sipScheduleInput.safeParse({ ...valid, beneficiaryName: "x".repeat(201) }).success, false);
  for (const change of [{ startDate: "2026-02-30" }, { amount: 0 }, { dayOfMonth: 32 },
    { tenantId: "client-supplied" }, { isin: "wrong" }])
    assert.equal(sipScheduleInput.safeParse({ ...valid, ...change }).success, false);
  assert.throws(() => validateSipDates({ ...valid, endDate: "2025-01-01" }), /end date/);
  assert.throws(() => validateSipDates({ ...valid, plan: "DIRECT" }), /conflicts/);
});
test("resuming does not manufacture overdue instalments from the paused interval", () => {
  const windows = sipPauseWindows([{
    action: "UPDATE", at: "2026-04-01T10:00:00.000Z",
    before: { status: "PAUSED", pausedOn: "2026-02-10" }, after: { status: "ACTIVE" },
  }]);
  const rows = projectSipInstalments(schedule, [], "2026-05-10", [], windows);
  assert.equal(rows.some(row => row.month === "2026-02" || row.month === "2026-03"), false);
  assert.equal(rows.some(row => row.month === "2026-04"), true);
});
test("schedule routes are tenant scoped, role checked, versioned and never post money", () => {
  const source = readFileSync("server/sip-schedule-routes.ts", "utf8");
  assert.match(source, /resolveActiveTenantId/);
  assert.match(source, /checkTenantRole\(req, res, tenantId, "analyst"\)/);
  assert.match(source, /eq\(sipSchedules\.tenantId, tenantId\)/);
  assert.match(source, /patch\.version !== existing\.version/);
  assert.match(source, /selectCurrentLedgerVersions/);
  assert.match(source, /pg_advisory_xact_lock/);
  assert.doesNotMatch(source, /insert\(tradeTransactions\)|update\(equityHoldings\)|setInterval|setTimeout/);
});
