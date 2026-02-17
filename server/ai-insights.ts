import OpenAI from "openai";
import { storage } from "./storage";
import { getExchangeRate } from "./financial-data";

const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

export async function buildPortfolioContext(): Promise<string> {
  const portfolios = await storage.getPortfolios();
  const entities = await storage.getEntities();
  const entityMap = Object.fromEntries(entities.map(e => [e.id, e.name]));

  const fxRates: Record<string, number> = { INR: 1 };
  const uniqueCurrencies = Array.from(new Set(portfolios.map(p => (p.currency || "INR").toUpperCase())));
  for (const cur of uniqueCurrencies) {
    if (cur !== "INR" && !fxRates[cur]) {
      try { fxRates[cur] = await getExchangeRate(cur, "INR"); } catch { fxRates[cur] = 1; }
    }
  }

  const sections: string[] = [];

  sections.push("=== PORTFOLIO OVERVIEW ===");
  let totalValueInr = 0;
  const portfolioSummaries: string[] = [];

  for (const p of portfolios) {
    const snaps = await storage.getSnapshotsByPortfolio(p.id);
    const latest = snaps[0];
    if (!latest) continue;
    const currency = (p.currency || "INR").toUpperCase();
    const fx = fxRates[currency] || 1;
    const valueInr = (latest.totalValue || 0) * fx;
    totalValueInr += valueInr;
    const entityName = p.entityId ? entityMap[p.entityId] || "" : "";
    portfolioSummaries.push(`- ${p.name} (${p.type}, ${entityName}): ₹${(valueInr / 10000000).toFixed(2)} Cr [${currency}]`);

    const holdings = await storage.getHoldingsBySnapshot(latest.id);
    const topHoldings = holdings
      .filter(h => h.currentValue && h.currentValue > 0)
      .sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0))
      .slice(0, 5);

    if (topHoldings.length > 0) {
      for (const h of topHoldings) {
        const cv = (h.currentValue || 0) * fx;
        const pv = (h.purchaseValue || (h.quantity * h.avgCost)) * fx;
        const gain = cv - pv;
        const gainPct = pv > 0 ? ((gain / pv) * 100).toFixed(1) : "N/A";
        portfolioSummaries.push(`  * ${h.companyName}: ₹${(cv / 100000).toFixed(1)}L (${gain >= 0 ? "+" : ""}${gainPct}%)`);
      }
    }
  }

  const piList = await storage.getPrivateInvestments();
  const activePi = piList.filter(i => i.status === "Active");
  let piTotal = 0;
  for (const pi of activePi) {
    const cur = (pi.currency || "INR").toUpperCase();
    if (cur !== "INR" && !fxRates[cur]) {
      try { fxRates[cur] = await getExchangeRate(cur, "INR"); } catch { fxRates[cur] = 1; }
    }
    const val = (pi.currentValuation || 0) * (fxRates[cur] || 1);
    piTotal += val;
    const moic = pi.investedAmount && pi.investedAmount > 0 ? ((pi.currentValuation || 0) / pi.investedAmount).toFixed(2) : "N/A";
    portfolioSummaries.push(`- PI: ${pi.companyName} (${pi.stage || "N/A"}, MOIC: ${moic}x): ₹${(val / 10000000).toFixed(2)} Cr`);
  }
  totalValueInr += piTotal;

  const peList = await storage.getPrivateEquityFunds();
  const activePe = peList.filter(f => f.status === "Active" || f.status === "Partially Realized");
  let peTotal = 0;
  for (const pe of activePe) {
    const cur = (pe.currency || "INR").toUpperCase();
    if (cur !== "INR" && !fxRates[cur]) {
      try { fxRates[cur] = await getExchangeRate(cur, "INR"); } catch { fxRates[cur] = 1; }
    }
    const val = (pe.nav || 0) * (fxRates[cur] || 1);
    peTotal += val;
    portfolioSummaries.push(`- PE Fund: ${pe.fundName} (TVPI: ${pe.tvpiX || "N/A"}x): ₹${(val / 10000000).toFixed(2)} Cr`);
  }
  totalValueInr += peTotal;

  sections.push(`Total Portfolio Value: ₹${(totalValueInr / 10000000).toFixed(2)} Cr`);
  sections.push(portfolioSummaries.join("\n"));

  const decisions = await storage.getDecisions();
  if (decisions.length > 0) {
    sections.push("\n=== RECENT DECISIONS (Last 20) ===");
    const recentDecisions = decisions.slice(0, 20);
    for (const d of recentDecisions) {
      sections.push(`- ${d.companyName}: ${d.action} at ₹${d.targetPrice || "N/A"} (${d.rationale || "No rationale"}) [${d.status}] ${d.createdAt ? new Date(d.createdAt).toLocaleDateString() : ""}`);
    }
  }

  const goals = await storage.getGoals();
  if (goals.length > 0) {
    sections.push("\n=== FINANCIAL GOALS ===");
    for (const g of goals) {
      const progress = g.targetAmount > 0 ? ((g.currentAmount / g.targetAmount) * 100).toFixed(0) : "0";
      sections.push(`- ${g.name} (${g.category}): ₹${(g.currentAmount / 10000000).toFixed(2)} / ₹${(g.targetAmount / 10000000).toFixed(2)} Cr (${progress}% complete, target: ${g.targetDate || "N/A"}) [${g.priority}]`);
    }
  }

  const watchlistItems = await storage.getWatchlist();
  if (watchlistItems.length > 0) {
    sections.push("\n=== WATCHLIST ===");
    for (const w of watchlistItems.slice(0, 15)) {
      sections.push(`- ${w.companyName} (${w.ticker || "N/A"}): Target ₹${w.targetPrice || "N/A"}, Thesis: ${w.thesis || "N/A"}`);
    }
  }

  return sections.join("\n");
}

const SYSTEM_PROMPT = `You are an expert investment analyst and portfolio advisor for an Indian HNI (High Net Worth Individual) investor. You have deep knowledge of Indian equity markets (NSE/BSE), mutual funds, PMS (Portfolio Management Services), private investments, and global markets.

Your role is to analyze the investor's portfolio data and provide actionable, data-driven insights. Be specific — reference actual holdings, numbers, and percentages. Avoid generic advice.

Key guidelines:
- Use Indian financial conventions (Cr for crores, L for lakhs, ₹ for INR)
- Reference specific stocks, funds, and portfolio positions by name
- Provide quantitative analysis with specific numbers
- Be direct and actionable — say what to do, not just what to consider
- Consider the investor's existing portfolio composition when making suggestions
- Highlight concentration risks, sector biases, and correlation concerns
- Consider tax implications (STCG @20%, LTCG @12.5% above ₹1.25L exemption)
- Track decision quality — did past decisions work out?
- Be concise but thorough. Use bullet points and clear structure.`;

export interface InsightRequest {
  type: "portfolio_health" | "decision_review" | "opportunities" | "risk_analysis" | "custom";
  question?: string;
}

const TYPE_PROMPTS: Record<string, string> = {
  portfolio_health: `Perform a comprehensive portfolio health check. Analyze:
1. Overall allocation across Direct Equity, PMS, MF, Foreign Stocks, Private Investments, Private Equity
2. Concentration risk — any single stock >10% of total portfolio? Any sector >30%?
3. Entity-wise distribution — is wealth well-distributed across family entities?
4. Top performers and underperformers with specific returns
5. Overall portfolio quality assessment with a score out of 10
6. 3-5 specific, actionable recommendations to improve the portfolio`,

  decision_review: `Review the investor's recent investment decisions and outcomes. Analyze:
1. Success rate of past buy/sell decisions
2. Patterns in successful decisions — what worked and why?
3. Common mistakes or biases observed
4. Holdings that need attention (significant underperformers)
5. Pending decisions that need follow-up
6. Specific recommendations based on decision patterns`,

  opportunities: `Based on the current portfolio composition, identify:
1. Sectors or themes that are underrepresented
2. Stocks on the watchlist that deserve immediate attention
3. Rebalancing opportunities between portfolio types
4. Any portfolio gaps (missing asset classes, geographies, or themes)
5. Private investment/PE positions that may need exit planning
6. Specific actionable opportunities with timing considerations`,

  risk_analysis: `Perform a comprehensive risk analysis:
1. Concentration risk — top 5 holdings as % of total portfolio
2. Sector exposure analysis — over/underweight sectors
3. Currency risk from foreign holdings
4. Liquidity risk from private investments and PE
5. Market cap risk — small cap vs large cap exposure
6. Tail risk scenarios — what happens in a 30-40% market crash?
7. Tax efficiency analysis
8. Specific risk mitigation recommendations`,
};

export async function generateInsight(request: InsightRequest) {
  const context = await buildPortfolioContext();
  const typePrompt = request.type === "custom" ? (request.question || "Analyze my portfolio") : TYPE_PROMPTS[request.type];
  const userMessage = request.type === "custom"
    ? `Based on my portfolio data below, answer this question:\n\n${request.question}\n\n--- PORTFOLIO DATA ---\n${context}`
    : `Based on my portfolio data below, perform the following analysis:\n\n${typePrompt}\n\n--- PORTFOLIO DATA ---\n${context}`;

  const stream = await openai.chat.completions.create({
    model: "gpt-4o",
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userMessage },
    ],
    stream: true,
    max_completion_tokens: 4096,
  });

  return stream;
}

export function getInsightTitle(type: string, question?: string): string {
  switch (type) {
    case "portfolio_health": return "Portfolio Health Check";
    case "decision_review": return "Decision Review & Patterns";
    case "opportunities": return "Opportunity Analysis";
    case "risk_analysis": return "Risk Analysis";
    case "custom": return question?.slice(0, 80) || "Custom Analysis";
    default: return "AI Insight";
  }
}
