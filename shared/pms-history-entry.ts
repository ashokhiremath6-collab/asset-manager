import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Use a valid calendar date");
export const pmsHistorySchema = z.object({
  initialDate: date, statementDate: date,
  initialAmount: z.number().finite().positive(),
  additionalAmount: z.number().finite().nonnegative(),
  withdrawalsAmount: z.number().finite().nonnegative(),
  confirmed: z.literal(true),
  entries: z.array(z.object({
    date, amount: z.number().finite().positive(),
    type: z.enum(["INVESTMENT", "WITHDRAWAL"]),
    description: z.string().max(300).optional(),
  }).strict()).max(500),
}).strict();

export type HistoryFlow = { date: string; amount: number; type: string };
const normalizedType = (type: string) => type === "CONTRIBUTION" ? "INVESTMENT"
  : type === "CAPITAL_DISTRIBUTION" ? "WITHDRAWAL" : type;
const key = (row: HistoryFlow) => `${row.date}|${normalizedType(row.type)}|${Math.abs(row.amount).toFixed(2)}`;

export function reconcilePmsHistory(input: z.infer<typeof pmsHistorySchema>, existing: HistoryFlow[], today: string) {
  if (input.initialDate > input.statementDate || input.statementDate > today)
    throw new Error("Opening date must be on or before the statement date, and neither may be in the future.");
  const seen = new Set(existing.map(key));
  const fresh = input.entries.filter(row => {
    if (row.date < input.initialDate || row.date > input.statementDate)
      throw new Error("Every historical event must fall between inception and the statement date.");
    if (seen.has(key(row))) return false;
    seen.add(key(row)); return true;
  });
  const totals = { initialAmount: 0, additionalAmount: 0, withdrawalsAmount: 0 };
  for (const row of [...existing, ...fresh]) {
    if (row.date > input.statementDate) continue;
    const type = normalizedType(row.type);
    if (!["INVESTMENT", "WITHDRAWAL"].includes(type)) continue;
    if (row.date < input.initialDate) throw new Error("An existing capital event predates the opening date. Review the ledger or opening date first.");
    if (!Number.isFinite(row.amount) || row.amount <= 0) throw new Error("An existing capital event has an invalid amount. Correct it first.");
    if (type === "WITHDRAWAL") totals.withdrawalsAmount += row.amount;
    else if (row.date === input.initialDate) totals.initialAmount += row.amount;
    else totals.additionalAmount += row.amount;
  }
  const labels = { initialAmount: "Initial investment", additionalAmount: "Additional contributions", withdrawalsAmount: "Withdrawals" };
  const gaps = (Object.keys(totals) as Array<keyof typeof totals>).filter(k => Math.abs(totals[k] - input[k]) > 0.011)
    .map(k => `${labels[k]}: entered ${totals[k].toFixed(2)}, statement ${input[k].toFixed(2)}, remaining ${(input[k] - totals[k]).toFixed(2)}.`);
  return { fresh, skipped: input.entries.length - fresh.length, totals, gaps };
}