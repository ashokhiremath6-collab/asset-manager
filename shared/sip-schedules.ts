import { z } from "zod";

const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Enter a valid calendar date.");

export const sipScheduleInput = z.object({
  entityId: z.string().min(1).max(100),
  beneficiaryName: z.string().trim().max(200).nullable().optional(),
  schemeName: z.string().trim().min(3).max(300),
  isin: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/).nullable().optional(),
  folio: z.string().trim().min(1).max(80),
  plan: z.enum(["DIRECT", "REGULAR"]),
  option: z.enum(["GROWTH", "IDCW"]),
  amount: z.number().finite().positive().max(1e9),
  dayOfMonth: z.number().int().min(1).max(31),
  startDate: calendarDate.refine(v => v >= "2000-01-01", "Start date must be on or after 1 January 2000."),
  endDate: calendarDate.nullable().optional(),
  graceDays: z.number().int().min(0).max(31),
}).strict();
export const sipSchedulePatch = sipScheduleInput.partial().extend({
  version: z.number().int().positive(),
  status: z.enum(["ACTIVE", "PAUSED"]).optional(),
}).strict();

export type SipScheduleInput = z.infer<typeof sipScheduleInput>;
export type SipSchedule = SipScheduleInput & {
  id: string; status: "ACTIVE" | "PAUSED"; pausedOn?: string | null;
};
export type SipTrade = {
  id: string; entityId: string | null; accountId?: string | null; name: string;
  isin?: string | null; action: string; tradeDate: string; amount: number | null;
  quantity: number; needsReview?: boolean | null;
};
export type SipInstalment = {
  month: string; dueDate: string; amount: number;
  status: "UPCOMING" | "AWAITING" | "OVERDUE" | "CONFIRMED" | "REVIEW";
  reason?: string; transactions: { id: string; date: string; amount: number; units: number; fingerprint: string }[];
};
export const normalizedFolio = (value: string) => value.trim().replace(/\s+/g, "").toUpperCase();
const normalizedName = (value: string) => value.trim().replace(/\s+/g, " ").toUpperCase();
export const sipTradeFingerprint = (trade: SipTrade) => JSON.stringify([
  trade.id, trade.entityId, trade.accountId, trade.name, trade.isin,
  trade.action, trade.tradeDate, trade.amount, trade.quantity, trade.needsReview || false,
]);
export const sipReviewKey = (schedule: Partial<Record<keyof SipScheduleInput, unknown>>) => JSON.stringify(
  // Beneficiary is descriptive metadata, not financial identity. Preserve existing approvals.
  Object.keys(sipScheduleInput.shape).filter(key => key !== "beneficiaryName")
    .map(key => schedule[key as keyof SipScheduleInput] ?? null));
export function sipPauseWindows(audit: unknown) {
  if (!Array.isArray(audit)) return [];
  return audit.flatMap(event => {
    if (event.action !== "UPDATE" || event.before?.status !== "PAUSED" || event.after?.status !== "ACTIVE" ||
        typeof event.before.pausedOn !== "string" || typeof event.at !== "string") return [];
    const first = new Date(`${event.before.pausedOn}T00:00:00Z`);
    first.setUTCDate(first.getUTCDate() + 1);
    const resume = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata",
      year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(event.at));
    return [{ from: first.toISOString().slice(0, 10), until: resume }];
  });
}

export function validateSipDates(input: SipScheduleInput) {
  if (input.endDate && input.endDate < input.startDate)
    throw new Error("The end date cannot precede the start date.");
  const name = input.schemeName.toUpperCase();
  if ((input.plan === "DIRECT" && /\bREGULAR\b/.test(name)) ||
      (input.plan === "REGULAR" && /\bDIRECT\b/.test(name)) ||
      (input.option === "GROWTH" && /\bIDCW\b|\bDIVIDEND\b/.test(name)) ||
      (input.option === "IDCW" && /\bGROWTH\b/.test(name)))
    throw new Error("The selected plan or option conflicts with the scheme name. Correct the selection or name before saving.");
}

// Expectations are projections, never financial transactions. No timer, NAV
// estimate, or background job is allowed to turn a due date into an allotment.
export function projectSipInstalments(schedule: SipSchedule, trades: SipTrade[], today: string,
  accepted: { month: string; tradeId: string; fingerprint: string }[] = [],
  pausedWindows: { from: string; until: string }[] = []): SipInstalment[] {
  const [startYear, startMonth] = schedule.startDate.split("-").map(Number);
  const current = new Date(`${today}T00:00:00Z`);
  const horizon = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + 2, 0))
    .toISOString().slice(0, 10);
  const stop = [horizon, schedule.endDate, schedule.status === "PAUSED" ? schedule.pausedOn || today : null]
    .filter((date): date is string => !!date).sort()[0];
  const result: SipInstalment[] = [];
  for (let year = startYear, month = startMonth; result.length < 600;) {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const dueDate = `${year}-${String(month).padStart(2, "0")}-${String(Math.min(schedule.dayOfMonth, last)).padStart(2, "0")}`;
    if (dueDate > stop) break;
    if (dueDate >= schedule.startDate && !pausedWindows.some(window => dueDate >= window.from && dueDate < window.until)) {
      const period = dueDate.slice(0, 7);
      const sameFolio = trades.filter(trade => trade.action === "BUY" && trade.entityId === schedule.entityId &&
        normalizedFolio(trade.accountId || "") === normalizedFolio(schedule.folio) &&
        trade.tradeDate.slice(0, 7) === period && trade.tradeDate <= today && trade.tradeDate >= schedule.startDate &&
        (!schedule.endDate || trade.tradeDate <= schedule.endDate));
      const identityMatches = sameFolio.filter(trade => {
        const name = normalizedName(trade.name);
        const contradictoryPlan = (schedule.plan === "DIRECT" && /\bREGULAR\b/.test(name)) ||
          (schedule.plan === "REGULAR" && /\bDIRECT\b/.test(name));
        if (contradictoryPlan) return false;
        if (schedule.isin) return trade.isin?.toUpperCase() === schedule.isin.toUpperCase();
        // A generic fund name does not prove Direct vs Regular. Keep it
        // reviewable until an ISIN or explicit plan-specific name is recorded.
        return normalizedName(trade.name) === normalizedName(schedule.schemeName) &&
          (schedule.plan === "DIRECT" ? /\bDIRECT\b/ : /\bREGULAR\b/).test(name);
      });
      const matches = identityMatches.filter(trade => !trade.needsReview &&
        trade.quantity > 0 && trade.amount != null &&
        Math.abs(trade.amount - schedule.amount) <= 0.01);
      const reviewed = identityMatches.filter(trade => !trade.needsReview && trade.quantity > 0 &&
        trade.amount != null && trade.amount > 0 && accepted.some(decision =>
          decision.month === period && decision.tradeId === trade.id && decision.fingerprint === sipTradeFingerprint(trade)));
      const graceEnd = new Date(`${dueDate}T00:00:00Z`);
      graceEnd.setUTCDate(graceEnd.getUTCDate() + schedule.graceDays);
      const status = reviewed.length === 1 || (matches.length === 1 && identityMatches.length === 1) ? "CONFIRMED"
        : sameFolio.length ? "REVIEW" : dueDate > today ? "UPCOMING"
        : today > graceEnd.toISOString().slice(0, 10) ? "OVERDUE" : "AWAITING";
      result.push({ month: period, dueDate, amount: schedule.amount, status,
        ...(status === "REVIEW" ? { reason: "Recorded purchases need review: identity, amount, units or multiple possible instalments differ. No new purchase was created." } : {}),
        transactions: (status === "CONFIRMED" ? (reviewed.length === 1 ? reviewed : matches) : identityMatches).map(trade => ({
          id: trade.id, date: trade.tradeDate, amount: trade.amount || 0, units: trade.quantity,
          fingerprint: sipTradeFingerprint(trade),
        })),
      });
    }
    month++; if (month > 12) { month = 1; year++; }
  }
  return result.reverse();
}
