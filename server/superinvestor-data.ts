import { db } from "./db";
import { superinvestorHoldings, type InsertSuperinvestorHolding, type SuperinvestorHolding } from "@shared/schema";
import { and, eq, sql, desc, inArray } from "drizzle-orm";

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (c === "," && !inQ) {
        out.push(cur); cur = "";
      } else cur += c;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  };
  const header = parseLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  return lines.slice(1).map((line) => {
    const cols = parseLine(line);
    const row: Record<string, string> = {};
    header.forEach((h, i) => { row[h] = cols[i] ?? ""; });
    return row;
  });
}

function pick(row: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== "") return row[k];
  }
  return "";
}

function toNum(s: string): number | null {
  if (!s) return null;
  const cleaned = s.replace(/,/g, "").replace(/[₹$%]/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return isFinite(n) ? n : null;
}

export interface ParsedHoldingRow {
  companyName: string;
  ticker: string | null;
  sector: string | null;
  holdingPct: number | null;
  shares: number | null;
  marketValueCr: number | null;
}

export function parseTrendlyneCsv(csvText: string): ParsedHoldingRow[] {
  const rows = parseCsv(csvText);
  const out: ParsedHoldingRow[] = [];
  for (const r of rows) {
    const companyName = pick(r, ["company", "company_name", "stock", "stock_name", "name", "scrip", "security"]);
    if (!companyName) continue;
    const ticker = pick(r, ["symbol", "ticker", "nse_symbol", "nse_code", "bse_code", "code"]);
    const sector = pick(r, ["sector", "industry"]);
    const holdingPct = toNum(pick(r, ["holding", "holding_pct", "holding_percent", "stake", "stake_pct", "pct", "percentage", "holding_in_company", "shareholding"]));
    const shares = toNum(pick(r, ["shares", "no_of_shares", "quantity", "qty", "no_of_shares_held", "holding_qty"]));
    const marketValueCr = toNum(pick(r, ["value_cr", "market_value_cr", "value_rs_cr", "value", "market_value", "holding_value_cr", "value_in_cr", "investment_value"]));
    out.push({ companyName, ticker: ticker || null, sector: sector || null, holdingPct, shares, marketValueCr });
  }
  return out;
}

export async function replaceSnapshot(params: {
  tenantId: string;
  uploadedBy: string | null;
  investorName: string;
  asOfDate: string;
  rows: ParsedHoldingRow[];
}): Promise<number> {
  const { tenantId, uploadedBy, investorName, asOfDate, rows } = params;
  const inserts: InsertSuperinvestorHolding[] = rows.map((r) => ({
    tenantId, uploadedBy, investorName, asOfDate,
    ticker: r.ticker, companyName: r.companyName, sector: r.sector,
    holdingPct: r.holdingPct, shares: r.shares, marketValueCr: r.marketValueCr,
    source: "trendlyne_csv",
  }));
  // Atomic: replacement either fully succeeds or leaves prior snapshot intact.
  await db.transaction(async (tx) => {
    await tx.delete(superinvestorHoldings).where(and(
      eq(superinvestorHoldings.tenantId, tenantId),
      eq(superinvestorHoldings.investorName, investorName),
      eq(superinvestorHoldings.asOfDate, asOfDate),
    ));
    const CHUNK = 200;
    for (let i = 0; i < inserts.length; i += CHUNK) {
      await tx.insert(superinvestorHoldings).values(inserts.slice(i, i + CHUNK));
    }
  });
  return inserts.length;
}

export async function listInvestors(tenantId: string): Promise<Array<{ investorName: string; snapshots: string[]; latestDate: string; holdingsCount: number }>> {
  const rows = await db.select({
    investorName: superinvestorHoldings.investorName,
    asOfDate: superinvestorHoldings.asOfDate,
  }).from(superinvestorHoldings).where(eq(superinvestorHoldings.tenantId, tenantId));
  const map = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!map.has(r.investorName)) map.set(r.investorName, new Map());
    const m = map.get(r.investorName)!;
    m.set(r.asOfDate, (m.get(r.asOfDate) ?? 0) + 1);
  }
  const out: Array<{ investorName: string; snapshots: string[]; latestDate: string; holdingsCount: number }> = [];
  for (const [name, dateMap] of map.entries()) {
    const snapshots = Array.from(dateMap.keys()).sort().reverse();
    const latestDate = snapshots[0];
    out.push({ investorName: name, snapshots, latestDate, holdingsCount: dateMap.get(latestDate) ?? 0 });
  }
  return out.sort((a, b) => a.investorName.localeCompare(b.investorName));
}

export async function getPortfolio(tenantId: string, investorName: string, asOfDate?: string): Promise<SuperinvestorHolding[]> {
  let date = asOfDate;
  if (!date) {
    const latest = await db.select({ d: superinvestorHoldings.asOfDate })
      .from(superinvestorHoldings)
      .where(and(eq(superinvestorHoldings.tenantId, tenantId), eq(superinvestorHoldings.investorName, investorName)))
      .orderBy(desc(superinvestorHoldings.asOfDate)).limit(1);
    if (latest.length === 0) return [];
    date = latest[0].d;
  }
  return await db.select().from(superinvestorHoldings).where(and(
    eq(superinvestorHoldings.tenantId, tenantId),
    eq(superinvestorHoldings.investorName, investorName),
    eq(superinvestorHoldings.asOfDate, date),
  ));
}

export interface MovementRow {
  companyName: string;
  ticker: string | null;
  sector: string | null;
  prevPct: number | null;
  currPct: number | null;
  deltaPct: number | null;
  prevShares: number | null;
  currShares: number | null;
  deltaShares: number | null;
  action: "NEW" | "EXIT" | "ADDED" | "REDUCED" | "UNCHANGED";
}

export async function getMovement(tenantId: string, investorName: string): Promise<{ fromDate: string | null; toDate: string | null; rows: MovementRow[] }> {
  const dates = await db.selectDistinct({ d: superinvestorHoldings.asOfDate })
    .from(superinvestorHoldings)
    .where(and(eq(superinvestorHoldings.tenantId, tenantId), eq(superinvestorHoldings.investorName, investorName)))
    .orderBy(desc(superinvestorHoldings.asOfDate));
  if (dates.length === 0) return { fromDate: null, toDate: null, rows: [] };
  const toDate = dates[0].d;
  const fromDate = dates[1]?.d ?? null;
  const curr = await getPortfolio(tenantId, investorName, toDate);
  const prev = fromDate ? await getPortfolio(tenantId, investorName, fromDate) : [];
  const keyOf = (h: { ticker: string | null; companyName: string }) =>
    (h.ticker?.trim() || h.companyName.trim()).toUpperCase().replace(/\s+/g, " ");
  // If a snapshot has duplicates for the same key, sum shares and take max pct so the comparison is well-defined.
  const collapse = (rows: SuperinvestorHolding[]) => {
    const m = new Map<string, SuperinvestorHolding>();
    for (const r of rows) {
      const k = keyOf(r);
      const ex = m.get(k);
      if (!ex) { m.set(k, { ...r }); continue; }
      ex.shares = (ex.shares ?? 0) + (r.shares ?? 0);
      ex.holdingPct = Math.max(ex.holdingPct ?? 0, r.holdingPct ?? 0);
      ex.marketValueCr = (ex.marketValueCr ?? 0) + (r.marketValueCr ?? 0);
    }
    return m;
  };
  const prevMap = collapse(prev);
  const currMap = collapse(curr);
  const keys = new Set<string>([...prevMap.keys(), ...currMap.keys()]);
  const rows: MovementRow[] = [];
  // Tolerances: <0.5% shares change AND <0.05 pct-point change → effectively unchanged.
  const SHARE_TOL_REL = 0.005;
  const PCT_TOL_ABS = 0.05;
  for (const k of keys) {
    const p = prevMap.get(k);
    const c = currMap.get(k);
    const prevPct = p?.holdingPct ?? null;
    const currPct = c?.holdingPct ?? null;
    const prevShares = p?.shares ?? null;
    const currShares = c?.shares ?? null;
    const deltaPct = currPct != null && prevPct != null ? currPct - prevPct : null;
    const deltaShares = currShares != null && prevShares != null ? currShares - prevShares : null;
    let action: MovementRow["action"];
    if (!p && c) action = "NEW";
    else if (p && !c) action = "EXIT";
    else {
      const shareBase = Math.max(Math.abs(prevShares ?? 0), Math.abs(currShares ?? 0), 1);
      const shareUnchanged = deltaShares == null || Math.abs(deltaShares) / shareBase < SHARE_TOL_REL;
      const pctUnchanged = deltaPct == null || Math.abs(deltaPct) < PCT_TOL_ABS;
      if (shareUnchanged && pctUnchanged) action = "UNCHANGED";
      else if ((deltaShares ?? 0) > 0 || (deltaPct ?? 0) > 0) action = "ADDED";
      else if ((deltaShares ?? 0) < 0 || (deltaPct ?? 0) < 0) action = "REDUCED";
      else action = "UNCHANGED";
    }
    rows.push({
      companyName: (c?.companyName || p?.companyName)!,
      ticker: c?.ticker ?? p?.ticker ?? null,
      sector: c?.sector ?? p?.sector ?? null,
      prevPct, currPct, deltaPct, prevShares, currShares, deltaShares, action,
    });
  }
  rows.sort((a, b) => {
    const order = { NEW: 0, ADDED: 1, REDUCED: 2, EXIT: 3, UNCHANGED: 4 } as const;
    if (order[a.action] !== order[b.action]) return order[a.action] - order[b.action];
    return Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0);
  });
  return { fromDate, toDate, rows };
}

export interface OverlapRow {
  companyName: string;
  ticker: string | null;
  sector: string | null;
  investors: Array<{ investorName: string; asOfDate: string; holdingPct: number | null }>;
  count: number;
}

export async function getOverlap(tenantId: string, investorNames: string[]): Promise<OverlapRow[]> {
  if (investorNames.length < 2) return [];
  const keyOf = (h: { ticker: string | null; companyName: string }) =>
    (h.ticker?.trim() || h.companyName.trim()).toUpperCase().replace(/\s+/g, " ");
  const map = new Map<string, OverlapRow & { _seen: Set<string> }>();
  for (const name of investorNames) {
    const holdings = await getPortfolio(tenantId, name);
    // Dedupe per investor: collapse duplicate rows to one entry (sum shares, max pct).
    const byKey = new Map<string, SuperinvestorHolding>();
    for (const h of holdings) {
      const k = keyOf(h);
      const ex = byKey.get(k);
      if (!ex) { byKey.set(k, { ...h }); continue; }
      ex.shares = (ex.shares ?? 0) + (h.shares ?? 0);
      ex.holdingPct = Math.max(ex.holdingPct ?? 0, h.holdingPct ?? 0);
      ex.marketValueCr = (ex.marketValueCr ?? 0) + (h.marketValueCr ?? 0);
    }
    for (const [k, h] of byKey.entries()) {
      if (!map.has(k)) {
        map.set(k, { companyName: h.companyName, ticker: h.ticker, sector: h.sector, investors: [], count: 0, _seen: new Set() });
      }
      const row = map.get(k)!;
      if (row._seen.has(name)) continue; // hard guard: never count an investor twice for the same key
      row._seen.add(name);
      row.investors.push({ investorName: name, asOfDate: h.asOfDate, holdingPct: h.holdingPct });
      row.count++;
    }
  }
  return Array.from(map.values())
    .filter((r) => r.count >= 2)
    .map(({ _seen, ...r }) => r)
    .sort((a, b) => b.count - a.count || (b.investors[0]?.holdingPct ?? 0) - (a.investors[0]?.holdingPct ?? 0));
}

export async function deleteSnapshot(tenantId: string, investorName: string, asOfDate: string): Promise<number> {
  const res = await db.delete(superinvestorHoldings).where(and(
    eq(superinvestorHoldings.tenantId, tenantId),
    eq(superinvestorHoldings.investorName, investorName),
    eq(superinvestorHoldings.asOfDate, asOfDate),
  )).returning({ id: superinvestorHoldings.id });
  return res.length;
}

export const FAMOUS_INDIAN_INVESTORS = [
  "Rakesh Jhunjhunwala", "Rekha Jhunjhunwala", "Radhakishan Damani", "Dolly Khanna", "Vijay Kedia",
  "Ashish Kacholia", "Mukul Agrawal", "Porinju Veliyath", "Sunil Singhania", "Anil Kumar Goel",
  "Ashish Dhawan", "Hiren Ved", "Madhusudan Kela", "Ramesh Damani", "Nemish Shah",
  "Akash Bhanshali", "Bharat Shah", "Basant Maheshwari", "Saurabh Mukherjea", "Shyam Sekhar",
  "Mohnish Pabrai", "Sanjoy Bhattacharyya", "Kenneth Andrade", "Samir Arora", "Prashant Jain",
  "S. Naren", "Pankaj Tibrewal", "Neelesh Surana", "Anand Radhakrishnan", "Sohini Andani",
  "Vinit Sambre", "R. Janakiraman", "Harsha Upadhyaya", "Atul Bhole", "Aniruddha Naha",
  "Manish Bhandari", "Sangeetha S", "Subramanian P", "Bhavook Tripathi", "Hitesh Doshi",
  "Vallabh Bhansali", "Nikhil Vora", "Ricky Kirpalani", "Sandip Sabharwal", "Devang Mehta",
  "Safir Anand", "Sanjeev Pandiya", "Ajay Piramal", "Rajiv Khanna", "Sanjeev Bhasin",
  "Raamdeo Agrawal", "Motilal Oswal", "Nilesh Shah", "Vetri Subramaniam", "Sundeep Sikka",
  "Mahesh Patil", "Sankaran Naren", "Krishna Sanghavi", "Roshi Jain", "Shreyash Devalkar",
  "Manish Sonthalia", "Kalpen Parekh", "Navneet Munot", "Lakshmikanth Reddy", "Chirag Setalvad",
];
