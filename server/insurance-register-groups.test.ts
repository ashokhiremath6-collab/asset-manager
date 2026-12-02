import assert from "node:assert/strict";
import test from "node:test";
import {
  groupCarPolicies, insuranceCoverageStatus, recordedVehicleRegistration, summariseCarCoverage,
} from "../shared/insurance-register-groups";

const today = "2026-12-02";
const car = { id: "car", entityId: "owner", category: "CARS", purpose: "PROTECTION",
  startDate: "2026-10-21", endDate: "2027-10-20", description: "Car TN43L3436 Maruti Suzuki Vitara Brezza" };

test("valid, renewal due, expiry and future cover respect inclusive dates", () => {
  assert.equal(insuranceCoverageStatus(car, today).state, "VALID");
  assert.equal(insuranceCoverageStatus({ ...car, endDate: "2027-01-01" }, today).state, "RENEWAL_DUE");
  assert.match(insuranceCoverageStatus({ ...car, endDate: today }, today).comment, /\(today\)/);
  assert.equal(insuranceCoverageStatus({ ...car, endDate: "2026-12-01" }, today).state, "EXPIRED");
  assert.equal(insuranceCoverageStatus({ ...car, startDate: "2026-12-03" }, today).state, "UPCOMING");
});

test("unknown or contradictory dates and inactive records never imply valid cover", () => {
  for (const record of [
    { ...car, startDate: null }, { ...car, endDate: null },
    { ...car, endDate: "invalid" }, { ...car, startDate: "2028-01-01" },
  ]) assert.equal(insuranceCoverageStatus(record, today).state, "UNKNOWN");
  assert.equal(insuranceCoverageStatus({ ...car, status: "Cancelled" }, today).state, "INACTIVE");
  assert.equal(insuranceCoverageStatus({ ...car, status: "Expired" }, today).state, "EXPIRED");
  assert.equal(insuranceCoverageStatus({ ...car, archivedAt: new Date() }, today).state, "ARCHIVED");
  assert.equal(insuranceCoverageStatus({ ...car, endDate: "20-10-27" }, today).renewalDate, "2027-10-20");
});

test("registrations normalize punctuation but ambiguous or absent identities stay separate", () => {
  assert.equal(recordedVehicleRegistration({ ...car, description: "TN 43 L 3436" }), "TN43L3436");
  assert.equal(recordedVehicleRegistration({ ...car, description: "MH-01-EJ-4124 Hyundai" }), "MH01EJ4124");
  assert.equal(recordedVehicleRegistration({ ...car, description: "22 BH 1234 AA" }), "22BH1234AA");
  assert.equal(recordedVehicleRegistration({ ...car, description: "TN43L3436 / MH01EJ4124" }), null);
  const groups = groupCarPolicies([
    car, { ...car, id: "second-cover", description: "TN 43 L 3436" },
    { ...car, id: "another-owner", entityId: "different-owner" },
    { ...car, id: "unidentified-1", description: "Car insurance" },
    { ...car, id: "unidentified-2", description: "Car insurance" },
  ]);
  assert.equal(groups.length, 4);
  assert.equal(groups.reduce((count, group) => count + group.policies.length, 0), 5);
  assert.equal(groups.find(group => group.policies.length === 2)?.registration, "TN43L3436");
});

test("archived-only cars remain visible without counting as current cover; linked renewals retain identity", () => {
  const archived = { ...car, id: "previous", archivedAt: new Date() };
  const next = { ...car, id: "replacement", description: "", renewedFromPolicyId: archived.id };
  const snapshot = JSON.stringify([archived, next]);
  const groups = groupCarPolicies([archived, next]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].policies.length, 1);
  assert.equal(groups[0].archivedPolicies.length, 1);
  assert.equal(groups[0].registration, "TN43L3436");
  assert.equal(JSON.stringify([archived, next]), snapshot);
  const alone = groupCarPolicies([archived])[0];
  assert.equal(alone.policies.length, 0);
  assert.equal(alone.coverage.state, "UNKNOWN");
  assert.equal(alone.coverage.label, "No current policy recorded");
  const foreignParent = groupCarPolicies([archived, { ...next, entityId: "other" }]);
  assert.equal(foreignParent.length, 2);
  const loop = groupCarPolicies([{ ...next, renewedFromPolicyId: next.id }]);
  assert.equal(loop[0].registration, null);
});

test("combined car cover chooses the next in-force expiry, not a future replacement", () => {
  const due = { ...car, id: "due", endDate: "2026-12-20" };
  const future = { ...car, id: "future", startDate: "2026-12-21", endDate: "2027-12-20" };
  const summary = summariseCarCoverage([due, future], today);
  assert.equal(summary.state, "RENEWAL_DUE");
  assert.equal(summary.renewalDate, due.endDate);
  assert.match(summary.comment, /other policy record/);
  assert.equal(summariseCarCoverage([future], today).state, "UPCOMING");
  assert.match(summariseCarCoverage([future], today).comment, /No policy is confirmed in force today/);
});

test("car grouping excludes investments and other categories without mutating totals", () => {
  assert.equal(groupCarPolicies([
    car, { ...car, id: "medical", category: "MEDICLAIM" },
    { ...car, id: "investment", purpose: "INVESTMENT" },
  ]).flatMap(group => group.policies).length, 1);
});
