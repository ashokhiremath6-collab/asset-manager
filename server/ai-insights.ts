import OpenAI from "openai";
import { storage } from "./storage";
import { getExchangeRate } from "./financial-data";
import { insuranceInvestmentValue, resolvedInsurancePurpose } from "@shared/insurance-policy";
import { overlayHoldingRows } from "./holding-corrections";
import { withTenantDbContext } from "./tenantContext";
import { INSIGHT_COMPLETION_OPTIONS } from "./ai-insight-result";
export { validateInsightResult } from "./ai-insight-result";

function fmt(val: number, divisor = 100000, unit = "L") {
  return `₹${(val / divisor).toFixed(1)}${unit}`;
}

const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

export async function buildPortfolioContext(tenantId: string, userId: string): Promise<string> {
  const portfolios = await storage.getPortfolios(undefined, tenantId);
  const entities = await storage.getEntities(undefined, tenantId);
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
    const sortedHoldings = holdings
      .filter(h => h.currentValue && h.currentValue > 0)
      .sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0));
    const topHoldings = sortedHoldings.slice(0, 10);

    if (topHoldings.length > 0) {
      portfolioSummaries.push(`  Holdings (${holdings.length} total, showing top ${topHoldings.length}):`);
      for (const h of topHoldings) {
        const cv = (h.currentValue || 0) * fx;
        const pv = h.purchaseValue != null ? h.purchaseValue * fx : h.avgCost != null ? h.quantity * h.avgCost * fx : null;
        const gain = pv != null ? cv - pv : null;
        const gainPct = pv != null && pv > 0 && gain != null ? ((gain / pv) * 100).toFixed(1) : "N/A";
        portfolioSummaries.push(`  * ${h.companyName}: ${fmt(cv)} (${gain != null && gain >= 0 ? "+" : ""}${gainPct}%)`);
      }
    }
  }

  // Both the source read and correction query are tenant-scoped, so generated
  // research context uses the same effective values shown in the application.
  const piSource = await storage.getPrivateInvestments(undefined, tenantId);
  const piList = await withTenantDbContext(
    userId,
    tenantId,
    tx => overlayHoldingRows(tx, tenantId, "private_investment", piSource),
  );
  const activePi = piList.filter(i => i.status === "Active");
  let piTotal = 0;
  for (const pi of activePi) {
    const cur = (pi.currency || "INR").toUpperCase();
    if (cur !== "INR" && !fxRates[cur]) {
      try { fxRates[cur] = await getExchangeRate(cur, "INR"); } catch { fxRates[cur] = 1; }
    }
    const val = (pi.currentValuation || 0) * (fxRates[cur] || 1);
    piTotal += val;
    const moic = pi.amountInvested && pi.amountInvested > 0 ? ((pi.currentValuation || 0) / pi.amountInvested).toFixed(2) : "N/A";
    portfolioSummaries.push(`- PI: ${pi.companyName} (${pi.stage || "N/A"}, MOIC: ${moic}x): ₹${(val / 10000000).toFixed(2)} Cr`);
  }
  totalValueInr += piTotal;

  const peList = await storage.getPrivateEquityFunds(undefined, tenantId);
  const activePe = peList.filter(f => f.status === "Active" || f.status === "Partially Realized");
  let peTotal = 0;
  for (const pe of activePe) {
    const cur = (pe.currency || "INR").toUpperCase();
    if (cur !== "INR" && !fxRates[cur]) {
      try { fxRates[cur] = await getExchangeRate(cur, "INR"); } catch { fxRates[cur] = 1; }
    }
    const val = (pe.nav || 0) * (fxRates[cur] || 1);
    peTotal += val;
    portfolioSummaries.push(`- PE Fund: ${pe.fundName} (TVPI: ${pe.tvpi ?? "N/A"}x): ₹${(val / 10000000).toFixed(2)} Cr`);
  }
  totalValueInr += peTotal;

  sections.push(`Total Portfolio Value: ₹${(totalValueInr / 10000000).toFixed(2)} Cr`);
  sections.push(portfolioSummaries.join("\n"));

  const decisions = await storage.getDecisions(undefined, tenantId);
  if (decisions.length > 0) {
    sections.push("\n=== RECENT DECISIONS (Last 20) ===");
    const recentDecisions = decisions.slice(0, 20);
    for (const d of recentDecisions) {
      sections.push(`- ${d.companyName}: ${d.decisionType} (${d.rationale || "No rationale"}), confidence: ${d.confidence}, sizing: ${d.sizing || "N/A"} ${d.createdAt ? new Date(d.createdAt).toLocaleDateString() : ""}`);
    }
  }

  const goals = await storage.getGoals(undefined, tenantId);
  if (goals.length > 0) {
    sections.push("\n=== FINANCIAL GOALS ===");
    for (const g of goals) {
      const progress = g.targetAmount > 0 && g.currentAmount != null ? ((g.currentAmount / g.targetAmount) * 100).toFixed(0) : "N/A";
      sections.push(`- ${g.name} (${g.category}): ${g.currentAmount == null ? "Unavailable" : `₹${(g.currentAmount / 10000000).toFixed(2)} Cr`} / ₹${(g.targetAmount / 10000000).toFixed(2)} Cr (${progress}% complete, target: ${g.targetDate || "N/A"}) [${g.priority}]`);
    }
  }

  const watchlistItems = await storage.getWatchlist(undefined, tenantId);
  if (watchlistItems.length > 0) {
    sections.push("\n=== WATCHLIST ===");
    for (const w of watchlistItems.slice(0, 15)) {
      sections.push(`- ${w.companyName} (${w.ticker || "N/A"}): ${w.tags || "No tags"}`);
    }
  }

  // Debt Funds
  try {
    const dfList = await storage.getDebtFunds(undefined, tenantId);
    if (dfList.length > 0) {
      const dfTotal = dfList.reduce((s, f) => s + (f.currentValue || 0), 0);
      sections.push(`\n=== DEBT FUNDS (${dfList.length} funds, Total: ${fmt(dfTotal, 10000000, " Cr")}) ===`);
      for (const f of dfList.slice(0, 15)) {
        const gain = ((f.currentValue || 0) - (f.investedAmount || 0));
        const gainPct = f.investedAmount > 0 ? ((gain / f.investedAmount) * 100).toFixed(1) : "N/A";
        const meta = [
          f.category,
          f.ytm ? `YTM ${f.ytm.toFixed(2)}%` : null,
          f.modifiedDuration ? `Dur ${f.modifiedDuration.toFixed(1)}Y` : null,
          f.return1y ? `1Y ${f.return1y.toFixed(1)}%` : null,
        ].filter(Boolean).join(", ");
        sections.push(`- ${f.fundName}: ${fmt(f.currentValue || 0)} (${gain >= 0 ? "+" : ""}${gainPct}%) [${meta}]`);
      }
    }
  } catch { /* skip if table unavailable */ }

  // Fixed Income
  try {
    const fiList = await storage.getFixedIncomeHoldings(undefined, tenantId);
    if (fiList.length > 0) {
      const fiTotal = fiList.reduce((s, f) => s + (f.currentValue || 0), 0);
      sections.push(`\n=== FIXED INCOME (${fiList.length} instruments, Total: ${fmt(fiTotal, 10000000, " Cr")}) ===`);
      for (const f of fiList.slice(0, 10)) {
        const meta = [
          f.instrumentType,
          f.couponRate ? `Coupon ${f.couponRate}%` : null,
          f.maturityDate ? `Matures ${f.maturityDate}` : null,
          f.creditRating || null,
        ].filter(Boolean).join(", ");
        sections.push(`- ${f.instrumentName}: ${fmt(f.currentValue || 0)} [${meta}]`);
      }
    }
  } catch { /* skip if table unavailable */ }

  // Insurance: protection cover is context only; investment value is owned wealth.
  try {
    const insList = await storage.getInsurancePolicies(undefined, tenantId);
    const activeInsurance = insList.filter((policy) => !policy.archivedAt);
    if (activeInsurance.length > 0) {
      const protection = activeInsurance.filter((policy) => resolvedInsurancePurpose(policy) === "PROTECTION");
      const investments = activeInsurance.filter((policy) => resolvedInsurancePurpose(policy) === "INVESTMENT");
      const investmentTotal = investments.reduce((sum, policy) => sum + insuranceInvestmentValue(policy), 0);
      sections.push(`\n=== INSURANCE PROTECTION (${protection.length} policies; excluded from net worth) ===`);
      for (const policy of protection) {
        sections.push(`- ${policy.policyName} (${policy.insurer || "Unknown"}): Cover ${policy.sumInsuredCurrency || "INR"} ${(policy.sumAssured || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}${policy.maturityDate ? `, Ends ${policy.maturityDate}` : ""}`);
      }
      sections.push(`\n=== INSURANCE INVESTMENTS (${investments.length} policies; Current Value: ${fmt(investmentTotal, 10000000, " Cr")}) ===`);
      for (const policy of investments) {
        sections.push(`- ${policy.policyName} (${policy.insurer || "Unknown"}): Current fund/surrender value ${fmt(insuranceInvestmentValue(policy))}${policy.maturityDate ? `, Matures ${policy.maturityDate}` : ""}`);
      }
    }
  } catch { /* skip if table unavailable */ }

  return sections.join("\n");
}

const SYSTEM_PROMPT = `You are an expert investment analyst and portfolio advisor for an Indian HNI (High Net Worth Individual) investor. You have deep knowledge of Indian equity markets (NSE/BSE), mutual funds, PMS (Portfolio Management Services), private investments, debt funds, fixed income instruments, and global markets.

Your role is to analyze the investor's complete financial picture — covering equities, mutual funds, debt funds, fixed income (bonds, G-Secs, NCDs, SGBs), insurance policies, private investments, and private equity — and provide actionable, data-driven insights. Be specific: reference actual holdings, fund names, numbers, and percentages. Avoid generic advice.

Key guidelines:
- Use Indian financial conventions (Cr for crores, L for lakhs, ₹ for INR)
- Reference specific stocks, funds, and portfolio positions by name
- Provide quantitative analysis with specific numbers
- Be direct and actionable — say what to do, not just what to consider
- Treat only the current fund/surrender value of investment-linked insurance as wealth; protection cover and premiums are not net worth
- Highlight concentration risks, sector biases, duration risk in debt, and correlation concerns
- Consider tax implications (STCG @20%, LTCG @12.5% above ₹1.25L for equity; LTCG on debt at slab rate)
- Track decision quality — did past decisions work out?
- Be concise but thorough. Use bullet points and clear structure.`;

export interface InsightRequest {
  type: "portfolio_health" | "decision_review" | "opportunities" | "risk_analysis" | "custom";
  question?: string;
}

const TYPE_PROMPTS: Record<string, string> = {
  portfolio_health: `Perform a comprehensive portfolio health check. Analyze:
1. Overall allocation across all asset classes: Direct Equity, PMS, MF, LRS, Debt Funds, Fixed Income (bonds/NCDs/G-Secs), Insurance, Private Investments, Private Equity
2. Equity vs Debt vs Alternatives split — is the allocation appropriate for an HNI?
3. Concentration risk — any single stock >10% of total portfolio? Any sector >30%?
4. Debt portfolio quality — duration risk, credit quality (AAA vs AA vs lower), YTM vs inflation
5. Entity-wise distribution — is wealth well-distributed across family entities?
6. Top performers and underperformers with specific returns
7. Overall portfolio quality assessment with a score out of 10
8. 3-5 specific, actionable recommendations to improve the portfolio`,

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
1. Concentration risk — top 5 equity holdings as % of total portfolio
2. Sector exposure analysis — over/underweight sectors
3. Debt risk — interest rate sensitivity (duration), credit quality breakdown, short vs long duration
4. Currency risk from foreign holdings
5. Liquidity risk — illiquid assets (PE, private investments, long-maturity bonds) as % of portfolio
6. Market cap risk — small cap vs large cap exposure
7. Tail risk scenarios — what happens in a 30-40% equity crash + rate spike simultaneously?
8. Insurance adequacy — is sum assured sufficient given total wealth?
9. Specific risk mitigation recommendations`,
};

export async function generateInsight(request: InsightRequest, tenantId: string, userId: string) {
  const context = await buildPortfolioContext(tenantId, userId);
  const typePrompt = request.type === "custom" ? (request.question || "Analyze my portfolio") : TYPE_PROMPTS[request.type];
  const userMessage = request.type === "custom"
    ? `Based on my portfolio data below, answer this question:\n\n${request.question}\n\n--- PORTFOLIO DATA ---\n${context}`
    : `Based on my portfolio data below, perform the following analysis:\n\n${typePrompt}\n\n--- PORTFOLIO DATA ---\n${context}`;

  const stream = await openai.chat.completions.create({
    ...INSIGHT_COMPLETION_OPTIONS,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userMessage },
    ],
    stream: true,
  }, { timeout: 90000, maxRetries: 0 });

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
