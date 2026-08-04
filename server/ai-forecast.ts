// AI Analyst Forecast — combines the user's own qualitative research (concall
// takeaways, news, channel checks, management guidance) with the app's historic
// financial data to produce a realistic, scenario-based forward view.
//
// Uses Claude via Replit AI Integrations (same client pattern as concall-summary).
import Anthropic from "@anthropic-ai/sdk";

const anthropic = new Anthropic({
  apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
});

// Client-supplied numeric context, trimmed from the forecast the user is viewing.
export interface AiForecastContext {
  currency?: string | null;
  currentPrice?: number | null;
  currentPE?: number | null;
  marketCap?: number | null;
  roe?: number | null;
  bookValue?: number | null;
  years?: string[];
  sales?: (number | null)[];
  netProfit?: (number | null)[];
  eps?: (number | null)[];
  opm?: (number | null)[];
  ttmEps?: number | null;
  // Deterministic model's own scenario view (for the AI to anchor/adjust)
  modelScenarios?: Array<{
    year: string;
    projectedEPSBear?: number;
    projectedEPS?: number;
    projectedEPSBull?: number;
    priceTargetBear?: number;
    priceTargetBase?: number;
    priceTargetBull?: number;
  }>;
  about?: string | null;
  // Valuation cross-check inputs (from the app's DCF engines)
  reverseDcf?: {
    impliedGrowthAtBase?: number | null; // EPS CAGR implied by today's price
    discountRate?: number | null;
    terminalPE?: number | null;
    horizon?: number | null;
  } | null;
  forwardDcfValue?: number | null;   // Forward DCF (FCFE) intrinsic value per share
  fcfDcfValue?: number | null;       // 2-stage FCF DCF intrinsic value per share
  // Balance-sheet history (server-injected from Screener for Indian tickers) so
  // claims like "huge cash reserves" can be verified with actual figures.
  balanceSheet?: {
    years: string[];                     // annual years (no TTM)
    cash: (number | null)[];             // cash & equivalents
    investments: (number | null)[];      // investments (incl. current)
    borrowings: (number | null)[];       // total borrowings
    netCash: (number | null)[];          // cash + investments − borrowings
    unit?: string | null;                // e.g. "₹ Cr"
  } | null;
}

// Compact accounting-integrity summary from the app's forensic engine (server-side).
export interface ForensicSummary {
  beneishScore: number | null;
  beneishVerdict: string;
  cfoToPatLatest: number | null;      // cash conversion (CFO/PAT), latest year
  accrualRatioLatest: number | null;
  debtorDays: (number | null)[];      // recent trend
  debtToEquityLatest: number | null;
  fcfYield: number | null;
  redFlags: Array<{ flag: string; severity: string; detail: string }>;
}

export interface AiForecastScenario {
  epsCagrPct: number | null;
  exitPE: number | null;
  priceTarget3y: number | null;
  rationale: string;
}

export interface AiForecastResult {
  summary: string;
  bear: AiForecastScenario;
  base: AiForecastScenario;
  bull: AiForecastScenario;
  keyDrivers: string[];
  risks: string[];
  watchItems: string[];
  qualitativeImpact: string; // how the user's research changed the purely quantitative view
  valuationCrossCheck: string;   // does the forecast survive the DCF reality check?
  accountingIntegrity: string;   // Beneish/forensic assessment in plain language
  confidence: "low" | "medium" | "high";
}

const num = (v: number | null | undefined, d = 1) =>
  v == null || !isFinite(v) ? "n/a" : v.toFixed(d);

function buildDataBlock(ctx: AiForecastContext): string {
  const rows: string[] = [];
  const yrs = ctx.years ?? [];
  for (let i = 0; i < yrs.length; i++) {
    rows.push(
      `${yrs[i]}: sales=${num(ctx.sales?.[i])} netProfit=${num(ctx.netProfit?.[i])} EPS=${num(ctx.eps?.[i], 2)} OPM%=${num(ctx.opm?.[i])}`,
    );
  }
  const scen = (ctx.modelScenarios ?? [])
    .map((s) =>
      `${s.year}: EPS bear/base/bull=${num(s.projectedEPSBear, 2)}/${num(s.projectedEPS, 2)}/${num(s.projectedEPSBull, 2)}; price target bear/base/bull=${num(s.priceTargetBear, 0)}/${num(s.priceTargetBase, 0)}/${num(s.priceTargetBull, 0)}`,
    )
    .join("\n");
  const dcfBits: string[] = [];
  if (ctx.reverseDcf?.impliedGrowthAtBase != null) {
    dcfBits.push(`Reverse DCF: today's price implies an EPS CAGR of ${num(ctx.reverseDcf.impliedGrowthAtBase)}% over ${ctx.reverseDcf.horizon ?? 10} years (discount rate ${num(ctx.reverseDcf.discountRate)}%, terminal P/E ${num(ctx.reverseDcf.terminalPE)}). Any forecast growth above this means the stock is undervalued at today's price; below means overvalued.`);
  }
  if (ctx.forwardDcfValue != null) dcfBits.push(`Forward DCF (FCFE) intrinsic value: ${num(ctx.forwardDcfValue, 0)} per share.`);
  if (ctx.fcfDcfValue != null) dcfBits.push(`2-stage FCF DCF intrinsic value: ${num(ctx.fcfDcfValue, 0)} per share.`);
  let bsBlock = "";
  const bs = ctx.balanceSheet;
  if (bs && bs.years?.length) {
    const bsRows = bs.years.map((y, i) =>
      `${y}: cash&equivalents=${num(bs.cash?.[i], 0)} investments=${num(bs.investments?.[i], 0)} totalBorrowings=${num(bs.borrowings?.[i], 0)} netCash=${num(bs.netCash?.[i], 0)}`,
    );
    bsBlock = `Balance sheet (annual${bs.unit ? `, ${bs.unit}` : ""}; netCash = cash + investments − borrowings; use these actual figures to confirm or refute any claims about cash reserves, debt or balance-sheet strength):\n${bsRows.join("\n")}`;
  }
  return [
    `Current price: ${num(ctx.currentPrice, 2)} ${ctx.currency ?? ""}, P/E: ${num(ctx.currentPE)}, Market cap: ${num(ctx.marketCap, 0)}, ROE%: ${num(ctx.roe)}, Book value: ${num(ctx.bookValue)}, TTM EPS: ${num(ctx.ttmEps, 2)}`,
    `Historic annual financials:\n${rows.join("\n") || "n/a"}`,
    bsBlock,
    `Deterministic model scenarios (statistical extrapolation only — no qualitative input):\n${scen || "n/a"}`,
    dcfBits.length ? `DCF VALUATION CROSS-CHECKS:\n${dcfBits.join("\n")}` : "",
    ctx.about ? `Company description: ${ctx.about}` : "",
  ].filter(Boolean).join("\n\n");
}

function buildForensicBlock(f: ForensicSummary | null | undefined): string {
  if (!f) return "";
  const flags = f.redFlags.slice(0, 8).map((r) => `- [${r.severity}] ${r.flag}: ${r.detail}`).join("\n");
  return `ACCOUNTING INTEGRITY (app's forensic engine, from reported financials):
Beneish M-Score: ${num(f.beneishScore, 2)} (verdict: ${f.beneishVerdict}; > -1.78 suggests possible earnings manipulation, < -2.22 is typically clean)
Cash conversion (CFO/PAT, latest): ${num(f.cfoToPatLatest, 2)}
Accrual ratio (latest): ${num(f.accrualRatioLatest, 3)}
Debtor days trend (oldest→latest): ${f.debtorDays.map((d) => num(d, 0)).join(" → ") || "n/a"}
Debt/Equity (latest): ${num(f.debtToEquityLatest, 2)}
FCF yield: ${num(f.fcfYield, 1)}%
Red flags:
${flags || "none detected"}`;
}

export async function generateAiForecast(args: {
  ticker: string;
  companyName?: string | null;
  userNotes: string;
  context: AiForecastContext;
  researchNotes?: string | null; // saved thesis/catalysts from the app's research module
  forensic?: ForensicSummary | null;
  transcript?: { date?: string | null; text: string } | null; // management concall transcript
}): Promise<AiForecastResult> {
  const { ticker, companyName, userNotes, context, researchNotes, forensic, transcript } = args;
  const transcriptBlock = transcript?.text
    ? `\nMANAGEMENT CONCALL TRANSCRIPT${transcript.date ? ` (${transcript.date})` : ""} — primary source, weigh management commentary against the reported numbers; guidance is a claim, not a fact:\n${transcript.text.slice(0, 60000)}\n`
    : "";

  const prompt = `You are an experienced equity analyst producing a realistic 3-year forward view for ${companyName || ticker} (${ticker}).

QUANTITATIVE DATA (from the app's financial database):
${buildDataBlock(context)}
${forensic ? `\n${buildForensicBlock(forensic)}\n` : ""}
${transcriptBlock}
${researchNotes ? `\nSAVED RESEARCH IN THE APP (user's own thesis/catalysts):\n${researchNotes.slice(0, 8000)}\n` : ""}
USER'S QUALITATIVE RESEARCH (gathered from various sources — treat as the key differentiating input, but apply analyst judgment and skepticism; do not simply accept optimistic claims):
${userNotes.slice(0, 20000)}

TASK: Combine the qualitative information with the historic financials to produce a realistic forecast. Explicitly address EVERY distinct claim or thesis point in the user's research (e.g. "undervalued", "huge cash reserves", "big order win") — confirm it, challenge it, or state plainly that the data provided here cannot verify it; never silently ignore a claim. Cover this claim-by-claim assessment in "qualitativeImpact" (and in "summary" where material). Adjust the deterministic model's scenarios where the qualitative evidence justifies it, and say explicitly where and why you deviated. Be conservative about hype and one-off items; anchor on demonstrated financial history unless there is concrete evidence of change (orders, capacity, regulation, management guidance with track record).

REALITY CHECKS (mandatory):
1. Valuation: compare each scenario's EPS CAGR against the reverse-DCF implied growth and the DCF intrinsic values. If your base case requires growth well above what the market already prices in, say so and justify it or temper the scenario.
2. Accounting integrity: weigh the Beneish M-Score, cash conversion, accrual ratio, debtor-days trend, and red flags. If reported earnings look low quality (poor CFO/PAT, rising receivables, gray/manipulator M-Score), discount the EPS base you project from and lower confidence accordingly — reported numbers that don't convert to cash should not be extrapolated at face value.

Respond with ONLY a JSON object (no markdown fences) of this exact shape:
{
  "summary": "5-8 sentence analyst summary of the forward view",
  "bear": {"epsCagrPct": number, "exitPE": number, "priceTarget3y": number, "rationale": "1-3 sentences"},
  "base": {"epsCagrPct": number, "exitPE": number, "priceTarget3y": number, "rationale": "1-3 sentences"},
  "bull": {"epsCagrPct": number, "exitPE": number, "priceTarget3y": number, "rationale": "1-3 sentences"},
  "keyDrivers": ["3-6 short items"],
  "risks": ["3-6 short items"],
  "watchItems": ["2-5 concrete things to monitor that would confirm/refute the thesis"],
  "qualitativeImpact": "2-4 sentences on how the user's research changed the purely statistical forecast (or why it didn't)",
  "valuationCrossCheck": "2-4 sentences: does the forecast survive the reverse-DCF / DCF reality check? Is the market already pricing in more or less growth than you project?",
  "accountingIntegrity": "2-4 sentences: assessment of earnings quality from the Beneish score, cash conversion, accruals and red flags, and how it affected your forecast (write 'No forensic data available' if none was provided)",
  "confidence": "low" | "medium" | "high"
}
Price targets must be in the same currency as the current price. epsCagrPct is annualized EPS growth over the next 3 years in percent.`;

  const resp = await anthropic.messages.create({
    model: "claude-sonnet-4-5",
    max_tokens: 2500,
    messages: [{ role: "user", content: prompt }],
  });

  const text = resp.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();

  // Robust JSON extraction: strip fences if present, find outermost braces.
  const cleaned = text.replace(/^```(?:json)?/m, "").replace(/```$/m, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) {
    throw Object.assign(new Error("AI returned an unparseable response"), { code: "AI_BAD_JSON" });
  }
  let parsed: any;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw Object.assign(new Error("AI returned invalid JSON"), { code: "AI_BAD_JSON" });
  }

  const scen = (s: any): AiForecastScenario => ({
    epsCagrPct: typeof s?.epsCagrPct === "number" ? s.epsCagrPct : null,
    exitPE: typeof s?.exitPE === "number" ? s.exitPE : null,
    priceTarget3y: typeof s?.priceTarget3y === "number" ? s.priceTarget3y : null,
    rationale: typeof s?.rationale === "string" ? s.rationale : "",
  });
  const strArr = (v: any): string[] => Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 8) : [];

  return {
    summary: typeof parsed.summary === "string" ? parsed.summary : "",
    bear: scen(parsed.bear),
    base: scen(parsed.base),
    bull: scen(parsed.bull),
    keyDrivers: strArr(parsed.keyDrivers),
    risks: strArr(parsed.risks),
    watchItems: strArr(parsed.watchItems),
    qualitativeImpact: typeof parsed.qualitativeImpact === "string" ? parsed.qualitativeImpact : "",
    valuationCrossCheck: typeof parsed.valuationCrossCheck === "string" ? parsed.valuationCrossCheck : "",
    accountingIntegrity: typeof parsed.accountingIntegrity === "string" ? parsed.accountingIntegrity : "",
    confidence: ["low", "medium", "high"].includes(parsed.confidence) ? parsed.confidence : "medium",
  };
}
