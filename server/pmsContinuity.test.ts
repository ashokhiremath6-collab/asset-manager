import { test } from "node:test";
import assert from "node:assert/strict";
import { continuityFingerprint, inspectPmsContinuity, issueContinuityToken, verifyContinuityToken } from "./pms-continuity";
const candidate = { date: "2026-08-31", value: 110, sinceInception: 12, currency: "INR" };
const row = (date: string, value = 100, sinceInception: number | null = 10) =>
  ({ id: date, date, value, sinceInception, createdAt: `${date}T10:00:00.000Z` });
const check = (c = candidate, history = [row("2026-07-31")], flows: any[] = []) => inspectPmsContinuity(c, history, flows, "2026-09-13");
test("normal consecutive statements do not interrupt saving", () => assert.deepEqual(check(), []));
test("first statement establishes a baseline without pretending history is complete", () => assert.deepEqual(check(candidate, []), []));
test("a large unexplained move requires review but recorded top-ups explain value changes", () => {
  assert.ok(check({ ...candidate, value: 210 }).some(x => x.code === "UNUSUAL_VALUE_CHANGE"));
  assert.deepEqual(check({ ...candidate, value: 210 }, [row("2026-07-31")], [{ date: "2026-08-15", type: "INVESTMENT", amount: 100 }]), []);
});
test("withdrawals are recognised; a complete unexplained loss or zero-to-positive jump requires review", () => {
  assert.deepEqual(check({ ...candidate, value: 10 }, [row("2026-07-31")], [{ date: "2026-08-15", type: "WITHDRAWAL", amount: 90 }]), []);
  assert.ok(check({ ...candidate, value: 0 }).some(x => x.code === "UNUSUAL_VALUE_CHANGE"));
  assert.ok(check(candidate, [row("2026-07-31", 0)]).some(x => x.code === "UNUSUAL_VALUE_CHANGE"));
});
test("income withholding explains fund-value reduction without pretending it is net XIRR cash", () => {
  assert.deepEqual(check({ ...candidate, value: 10 }, [row("2026-07-31")],
    [{ date: "2026-08-15", type: "DIVIDEND", amount: 50, grossAmount: 90 }]), []);
});
test("missing intervening months are reported without assuming end-of-month dates", () => {
  assert.ok(check(candidate, [row("2026-06-30")]).some(x => x.code === "MISSING_MONTHS"));
  assert.deepEqual(check({ ...candidate, date: "2026-03-31" }, [row("2026-02-28")]), []);
});
test("same-date changes require intentional revision; identical repeats do not", () => {
  assert.ok(check(candidate, [row("2026-08-31")]).some(x => x.code === "REVISED_STATEMENT"));
  assert.deepEqual(check(candidate, [row("2026-08-31", 110, 12)]), []);
});
test("backdated imports check both neighbours rather than only the previous month", () => {
  const issues = check({ ...candidate, date: "2026-07-31" }, [row("2026-06-30"), row("2026-08-31", 500)]);
  assert.ok(issues.some(x => x.code === "BACKDATED_IMPORT"));
  assert.ok(issues.some(x => x.code === "UNUSUAL_VALUE_CHANGE" && x.message.includes("2026-08-31")));
});
test("latest revision replaces an old same-date value for comparison", () => {
  assert.deepEqual(check(candidate, [row("2026-07-31", 1000), { ...row("2026-07-31"), id: "revised", createdAt: "2026-08-01T10:00:00.000Z" }]), []);
});
test("unreadable history and implausible return scale are explicit warnings", () => {
  const issues = check({ ...candidate, sinceInception: 1200 }, [row("bad-date")]);
  assert.ok(issues.some(x => x.code === "UNUSABLE_HISTORY"));
  assert.ok(issues.some(x => x.code === "RETURN_SCALE"));
});
test("invalid dates, future reports and negative values are hard validation errors", () => {
  for (const date of ["2026-02-30", "2026-09-14", "bad-date"]) assert.throws(() => check({ ...candidate, date }));
  assert.throws(() => check({ ...candidate, value: -1 }));
});
test("invalid cash-flow history is disclosed rather than silently explaining a value change", () => {
  assert.ok(check(candidate, [row("2026-07-31")], [{ date: "bad-date", type: "INVESTMENT", amount: 100 }])
    .some(issue => issue.code === "UNUSABLE_CASH_MOVEMENTS"));
});
test("explicit statement XIRR scale is checked separately from a missing since-inception figure", () => {
  const issues = inspectPmsContinuity({ ...candidate, sinceInception: null, statedXirr: 1200 },
    [{ ...row("2026-07-31"), statedXirr: 12 }], [], "2026-09-13");
  assert.ok(issues.some(issue => issue.code === "XIRR_SCALE"));
});
test("the reported change from 78.19% to 65.57% does not interrupt a normal statement save", () => {
  assert.deepEqual(inspectPmsContinuity(
    { date: "2026-11-01", value: 217053419.18, sinceInception: 65.57, statedXirr: 16.71, currency: "INR" },
    [{ ...row("2026-10-02", 210000000, 78.19), statedXirr: 28 }],
    [], "2026-11-02",
  ), []);
});
test("return-only movements in either direction do not request confirmation", () => {
  for (const [previous, next] of [[10, 60], [60, 10], [-30, 20]]) {
    assert.deepEqual(inspectPmsContinuity(
      { ...candidate, sinceInception: next, statedXirr: next },
      [{ ...row("2026-07-31", 100, previous), statedXirr: previous }],
      [], "2026-09-13",
    ), []);
  }
});
test("approval token is bound to the exact data and expires", t => {
  let now = 1000000;
  t.mock.method(Date, "now", () => now);
  const fingerprint = continuityFingerprint({ tenant: "one", actor: "reviewer", value: 100, history: ["version-a"] });
  const token = issueContinuityToken(fingerprint);
  assert.ok(verifyContinuityToken(token, fingerprint));
  assert.equal(verifyContinuityToken(token, continuityFingerprint({ tenant: "two", value: 100 })), false);
  assert.equal(verifyContinuityToken(token + "tampered", fingerprint), false);
  now += 16 * 60 * 1000;
  assert.equal(verifyContinuityToken(token, fingerprint), false);
});