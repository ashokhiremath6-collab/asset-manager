import { assetDateToIso, formatAssetDate } from "./asset-date";
import { resolvedInsuranceCategory, resolvedInsurancePurpose } from "./insurance-policy";

/** Presentation only: never changes policy identity, dates, cover or ownership. */
export type InsuranceRegisterRecord = {
  id: string;
  entityId?: string | null;
  policyName?: string | null;
  policyType?: string | null;
  category?: string | null;
  purpose?: string | null;
  description?: string | null;
  notes?: string | null;
  fundValue?: number | null;
  currentValue?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  maturityDate?: string | null;
  status?: string | null;
  archivedAt?: unknown;
  renewedFromPolicyId?: string | null;
};

export type CoverageSummary = {
  state: "VALID" | "RENEWAL_DUE" | "EXPIRED" | "UPCOMING" | "UNKNOWN" | "INACTIVE" | "ARCHIVED";
  label: string;
  comment: string;
  renewalDate: string | null;
};

export function insuranceTodayIso() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)!.value).join("-");
}

export function insuranceCoverageStatus(
  policy: InsuranceRegisterRecord, today = insuranceTodayIso(),
): CoverageSummary {
  const end = assetDateToIso(policy.endDate || policy.maturityDate);
  const start = assetDateToIso(policy.startDate);
  if (policy.archivedAt) return {
    state: "ARCHIVED", label: "Archived", renewalDate: end,
    comment: "Previous policy retained as history; not treated as current cover.",
  };
  if (/^(inactive|cancelled|canceled|lapsed|surrendered|terminated|void|matured)$/i.test(policy.status?.trim() || "")) {
    return { state: "INACTIVE", label: "Not active", renewalDate: end,
      comment: "Policy is marked inactive; valid cover is not confirmed. Review or record a replacement." };
  }
  if (policy.status?.trim().toLowerCase() === "expired") return {
    state: "EXPIRED", label: "Expired", renewalDate: end,
    comment: `Policy is marked expired.${end ? ` Recorded renewal due ${formatAssetDate(end)}.` : ""} Record or review its replacement.`,
  };
  if (!end || !start || end < start) return {
    state: "UNKNOWN", label: "Check dates", renewalDate: end,
    comment: `Valid cover cannot be confirmed from the recorded dates.${end ? ` Recorded expiry ${formatAssetDate(end)}.` : ""} Check the policy document and update the dates.`,
  };
  if (end < today) return {
    state: "EXPIRED", label: "Expired", renewalDate: end,
    comment: `Recorded cover expired ${formatAssetDate(end)}; renewal was due then. No current cover is confirmed by this record.`,
  };
  if (start > today) return {
    state: "UPCOMING", label: "Starts later", renewalDate: end,
    comment: `Cover starts ${formatAssetDate(start)}, not yet in force. Next renewal due ${formatAssetDate(end)}.`,
  };
  const daysToExpiry = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return {
    state: daysToExpiry <= 30 ? "RENEWAL_DUE" : "VALID",
    label: daysToExpiry <= 30 ? "Renewal due soon" : "Valid by recorded dates",
    renewalDate: end,
    comment: `Recorded cover is in date through ${formatAssetDate(end)}. Renewal due ${formatAssetDate(end)}${daysToExpiry === 0 ? " (today)" : daysToExpiry <= 30 ? ` (in ${daysToExpiry} days)` : ""}.`,
  };
}

/** Reports the next expiry of cover that is in force, not a later replacement's expiry. */
export function summariseCarCoverage(policies: InsuranceRegisterRecord[], today = insuranceTodayIso()): CoverageSummary {
  const current = policies.filter(policy => !policy.archivedAt);
  const summaries = current.map(policy => insuranceCoverageStatus(policy, today));
  const valid = summaries.filter(summary => summary.state === "VALID" || summary.state === "RENEWAL_DUE")
    .sort((a, b) => a.renewalDate!.localeCompare(b.renewalDate!));
  if (valid.length) {
    const otherCount = summaries.length - valid.length;
    return { ...valid[0], comment: `At least one recorded policy is in date. Next renewal due ${formatAssetDate(valid[0].renewalDate)}.${otherCount ? ` ${otherCount} other policy record(s) need checking; see their status below.` : ""} Check documents for the scope of cover.` };
  }
  if (!summaries.length) return {
    state: "UNKNOWN", label: "No current policy recorded", renewalDate: null,
    comment: "Only archived policies are recorded for this car. Current cover is not confirmed; review Archives and record the renewal if available.",
  };
  const upcoming = summaries.filter(summary => summary.state === "UPCOMING")
    .sort((a, b) => a.renewalDate!.localeCompare(b.renewalDate!));
  if (upcoming.length) return { ...upcoming[0],
    comment: `No policy is confirmed in force today. ${upcoming[0].comment}` };
  if (summaries.some(summary => summary.state === "UNKNOWN")) return {
    state: "UNKNOWN", label: "Cover needs checking", renewalDate: null,
    comment: "No policy can be confirmed in force from the recorded dates. Check the documents and complete or correct the dates.",
  };
  const latest = [...summaries].sort((a, b) => (b.renewalDate || "").localeCompare(a.renewalDate || ""))[0];
  return { ...latest, comment: `No policy is confirmed in force today. ${latest.comment}` };
}

const STATES = new Set("AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TN TR TS TG UK UL UP UT WB".split(" "));

export function recordedVehicleRegistration(policy: InsuranceRegisterRecord): string | null {
  const text = [policy.description, policy.notes, policy.policyName].filter(Boolean).join(" ").toUpperCase();
  const numbers = new Set<string>();
  for (const match of text.matchAll(/\b([A-Z]{2})[\s-]*(\d{1,2})[\s-]*([A-Z]{1,3})[\s-]*(\d{1,4})\b/g)) {
    if (STATES.has(match[1])) numbers.add(`${match[1]}${match[2]}${match[3]}${match[4]}`);
  }
  for (const match of text.matchAll(/\b(\d{2})[\s-]*BH[\s-]*(\d{4})[\s-]*([A-Z]{1,2})\b/g)) {
    numbers.add(`${match[1]}BH${match[2]}${match[3]}`);
  }
  // Multiple registrations are reviewable evidence, not permission to choose a car.
  return numbers.size === 1 ? [...numbers][0] : null;
}

export function groupCarPolicies<T extends InsuranceRegisterRecord>(policies: T[]) {
  const cars = policies.filter(policy => resolvedInsurancePurpose(policy) === "PROTECTION" && resolvedInsuranceCategory(policy) === "CARS");
  const byId = new Map(cars.map(policy => [policy.id, policy]));
  function registrationFor(policy: T): string | null {
    const seen = new Set<string>();
    let record: T | undefined = policy;
    while (record && !seen.has(record.id)) {
      seen.add(record.id);
      const registration = recordedVehicleRegistration(record);
      if (registration) return registration;
      const parent: T | undefined = record.renewedFromPolicyId ? byId.get(record.renewedFromPolicyId) : undefined;
      record = parent?.entityId === policy.entityId ? parent : undefined;
    }
    return null;
  }
  const groups = new Map<string, { key: string; title: string; registration: string | null; policies: T[]; archivedPolicies: T[] }>();
  for (const policy of cars) {
    const registration = registrationFor(policy);
    const key = JSON.stringify([policy.entityId || null, registration || policy.id]);
    const group = groups.get(key) || {
      key, registration,
      title: registration || (policy.description || policy.notes || policy.policyName || "Unidentified car").split("\n")[0].slice(0, 140),
      policies: [], archivedPolicies: [],
    };
    (policy.archivedAt ? group.archivedPolicies : group.policies).push(policy);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => ({
    ...group, coverage: summariseCarCoverage([...group.policies, ...group.archivedPolicies]),
  })).sort((a, b) => a.title.localeCompare(b.title));
}
