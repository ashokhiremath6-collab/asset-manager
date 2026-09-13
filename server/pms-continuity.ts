import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type ContinuitySnapshot = { id: string; date: string; value: number; sinceInception: number | null; statedXirr?: number | null; createdAt: string };
export type ContinuityFlow = { date: string; type: string; amount: number; grossAmount?: number | null };
export type ContinuityIssue = { code: string; message: string };
export type ContinuityCandidate = {
  date: string; value: number; sinceInception: number | null; currency: string;
  statedXirr?: number | null;
};
const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date)
  && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
const month = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
const money = (n: number, currency: string) => `${currency} ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** These are review thresholds, not investment-return calculations or proof of completeness. */
export function inspectPmsContinuity(
  candidate: ContinuityCandidate, history: ContinuitySnapshot[], flows: ContinuityFlow[],
  today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()),
): ContinuityIssue[] {
  if (!validDate(candidate.date) || candidate.date > today) throw new Error("Statement date must be valid and cannot be in the future.");
  if (!Number.isFinite(candidate.value) || candidate.value < 0) throw new Error("Portfolio value must be a finite non-negative amount.");
  const issues: ContinuityIssue[] = [];
  const byDate = new Map<string, ContinuitySnapshot>();
  for (const row of [...history].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (!validDate(row.date) || !Number.isFinite(row.value) || row.value < 0) continue;
    byDate.set(row.date, row); // latest revision for each statement date
  }
  if (history.some(row => !validDate(row.date) || !Number.isFinite(row.value) || row.value < 0)) {
    issues.push({ code: "UNUSABLE_HISTORY", message: "Some earlier statement dates or values are invalid. Continuity cannot be fully checked until those records are reviewed." });
  }
  const ordered = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  const sameDate = byDate.get(candidate.date);
  if (sameDate && (Math.abs(sameDate.value - candidate.value) > 0.05 ||
      (sameDate.statedXirr != null && candidate.statedXirr != null && Math.abs(sameDate.statedXirr - candidate.statedXirr) > 0.01) ||
      (sameDate.sinceInception != null && candidate.sinceInception != null && Math.abs(sameDate.sinceInception - candidate.sinceInception) > 0.01))) {
    issues.push({ code: "REVISED_STATEMENT", message: `A statement already exists for ${candidate.date}: ${money(sameDate.value, candidate.currency)}. This report gives ${money(candidate.value, candidate.currency)} or a different since-inception return. Confirm this is an intentional revision; the older evidence will be retained.` });
  }
  const before = ordered.filter(row => row.date < candidate.date).at(-1);
  const after = ordered.find(row => row.date > candidate.date);
  const knownTypes = ["INVESTMENT", "CONTRIBUTION", "WITHDRAWAL", "DISTRIBUTION", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT", "DIVIDEND", "INTEREST"];
  const usableFlows = flows.filter(flow => validDate(flow.date) && Number.isFinite(flow.amount) && flow.amount > 0 && knownTypes.includes(flow.type));
  if (usableFlows.length !== flows.length) issues.push({
    code: "UNUSABLE_CASH_MOVEMENTS", message: "Some recorded cash movements have an invalid date, amount or unsupported type. They were not used to explain valuation changes; check the cash-flow history.",
  });
  if (after) issues.push({ code: "BACKDATED_IMPORT", message: `This report is dated ${candidate.date}, before a saved report dated ${after.date}. It will be checked against both neighbours and will not become the latest valuation solely because it was uploaded later.` });
  function interval(start: ContinuityCandidate, end: ContinuityCandidate) {
    const missingMonths = month(end.date) - month(start.date) - 1;
    if (missingMonths > 0) issues.push({ code: "MISSING_MONTHS", message: `${missingMonths} intervening month${missingMonths === 1 ? " has" : "s have"} no saved statement between ${start.date} and ${end.date}. Confirm the gap; approving it does not make the history complete.` });
    let netCapital = 0;
    for (const flow of usableFlows) {
      if (flow.date <= start.date || flow.date > end.date || !Number.isFinite(flow.amount)) continue;
      if (["INVESTMENT", "CONTRIBUTION"].includes(flow.type)) netCapital += Math.abs(flow.amount);
      if (["WITHDRAWAL", "DISTRIBUTION", "CAPITAL_DISTRIBUTION", "PRINCIPAL_REPAYMENT", "DIVIDEND", "INTEREST"].includes(flow.type)) {
        // Fund value also pays withholding, unlike the investor's net XIRR flow.
        const gross = ["DIVIDEND", "INTEREST"].includes(flow.type)
          && typeof flow.grossAmount === "number" && Number.isFinite(flow.grossAmount) && flow.grossAmount >= flow.amount
          ? flow.grossAmount : flow.amount;
        netCapital -= gross;
      }
    }
    const change = end.value - start.value - netCapital;
    const base = Math.max(start.value, Math.abs(netCapital));
    const months = Math.max(1, (Date.parse(end.date) - Date.parse(start.date)) / (31 * 86400000));
    const threshold = Math.min(0.5, 0.2 * months);
    if ((base === 0 && end.value > 0) || (base > 0 && Math.abs(change) / base > threshold)) {
      issues.push({ code: "UNUSUAL_VALUE_CHANGE", message: `From ${start.date} to ${end.date}, value changes from ${money(start.value, candidate.currency)} to ${money(end.value, candidate.currency)}, with recorded net contributions of ${money(netCapital, candidate.currency)}. The remaining movement is ${money(change, candidate.currency)}${base > 0 ? ` (${(change / base * 100).toFixed(1)}%)` : ""}. Check the units, valuation columns and missing cash movements. This is a review warning, not a calculated return.` });
    }
    if (start.sinceInception != null && end.sinceInception != null && Math.abs(end.sinceInception - start.sinceInception) >= 10) {
      issues.push({ code: "REPORTED_RETURN_CHANGE", message: `The reported since-inception figure changes from ${start.sinceInception}% to ${end.sinceInception}% between ${start.date} and ${end.date}. Check that the return method and period are comparable.` });
    }
    if (start.statedXirr != null && end.statedXirr != null && Math.abs(end.statedXirr - start.statedXirr) >= 10) {
      issues.push({ code: "STATED_XIRR_CHANGE", message: `The statement's reported annualised figure changes from ${start.statedXirr}% to ${end.statedXirr}% between ${start.date} and ${end.date}. Verify the percentage units, method and measurement period.` });
    }
  }
  if (before) interval({ ...before, currency: candidate.currency }, candidate);
  if (after) interval(candidate, { ...after, currency: candidate.currency });
  if (candidate.sinceInception != null && Math.abs(candidate.sinceInception) > 100) {
    issues.push({ code: "RETURN_SCALE", message: `The reported since-inception figure is ${candidate.sinceInception}%. Check percentage units and whether this is an absolute rather than annualised return.` });
  }
  if (candidate.statedXirr != null && Math.abs(candidate.statedXirr) > 100) {
    issues.push({ code: "XIRR_SCALE", message: `The reported XIRR is ${candidate.statedXirr}%. This may be valid, especially over a short period, but check the percentage units and return definition before saving.` });
  }
  return issues;
}

function signature(text: string) {
  if (!process.env.SESSION_SECRET) throw new Error("Continuity review signing is unavailable.");
  return createHmac("sha256", process.env.SESSION_SECRET).update(text).digest();
}
export function continuityFingerprint(input: unknown) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}
export function issueContinuityToken(fingerprint: string) {
  const expires = Date.now() + 15 * 60 * 1000;
  return `${expires}.${signature(`${expires}:${fingerprint}`).toString("base64url")}`;
}
export function verifyContinuityToken(token: unknown, fingerprint: string) {
  if (typeof token !== "string" || token.length > 200) return false;
  const [expires, hash, extra] = token.split(".");
  if (!expires || !hash || extra || !Number.isFinite(Number(expires)) || Number(expires) < Date.now()) return false;
  const actual = Buffer.from(hash, "base64url");
  const expected = signature(`${expires}:${fingerprint}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export class PmsContinuityReviewRequired extends Error {
  code = "PMS_CONTINUITY_REVIEW_REQUIRED";
  constructor(public issues: ContinuityIssue[], public token: string) {
    super("This statement needs a continuity review before it can be saved.");
  }
}