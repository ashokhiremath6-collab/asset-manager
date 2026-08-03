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
  return [
    `Current price: ${num(ctx.currentPrice, 2)} ${ctx.currency ?? ""}, P/E: ${num(ctx.currentPE)}, Market cap: ${num(ctx.marketCap, 0)}, ROE%: ${num(ctx.roe)}, Book value: ${num(ctx.bookValue)}, TTM EPS: ${num(ctx.ttmEps, 2)}`,
    `Historic annual financials:\n${rows.join("\n") || "n/a"}`,
    `Deterministic model scenarios (statistical extrapolation only — no qualitative input):\n${scen || "n/a"}`,
    ctx.about ? `Company description: ${ctx.about}` : "",
  ].filter(Boolean).join("\n\n");
}

export async function generateAiForecast(args: {
  ticker: string;
  companyName?: string | null;
  userNotes: string;
  context: AiForecastContext;
  researchNotes?: string | null; // saved thesis/catalysts from the app's research module
}): Promise<AiForecastResult> {
  const { ticker, companyName, userNotes, context, researchNotes } = args;

  const prompt = `You are an experienced equity analyst producing a realistic 3-year forward view for ${companyName || ticker} (${ticker}).

QUANTITATIVE DATA (from the app's financial database):
${buildDataBlock(context)}
${researchNotes ? `\nSAVED RESEARCH IN THE APP (user's own thesis/catalysts):\n${researchNotes.slice(0, 8000)}\n` : ""}
USER'S QUALITATIVE RESEARCH (gathered from various sources — treat as the key differentiating input, but apply analyst judgment and skepticism; do not simply accept optimistic claims):
${userNotes.slice(0, 20000)}

TASK: Combine the qualitative information with the historic financials to produce a realistic forecast. Adjust the deterministic model's scenarios where the qualitative evidence justifies it, and say explicitly where and why you deviated. Be conservative about hype and one-off items; anchor on demonstrated financial history unless there is concrete evidence of change (orders, capacity, regulation, management guidance with track record).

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
    confidence: ["low", "medium", "high"].includes(parsed.confidence) ? parsed.confidence : "medium",
  };
}
