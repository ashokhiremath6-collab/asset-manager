import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import {
  Clock, IndianRupee, Info, ChevronRight, Layers, Zap,
  AlertTriangle, CheckCircle2, ShieldAlert, BarChart2,
  Users, Star, TrendingUp, Loader2, Radio, PiggyBank,
} from "lucide-react";

// ─── Types ────────────────────────────────────────────────────────────────────
interface LiveFund {
  schemeCode: string;
  schemeName: string;
  fundHouse: string | null;
  navLatest: number | null;
  navDate: string | null;
  return1y: number | null;
  return3y: number | null;
  return5y: number | null;
  aum: number | null;
  expenseRatio: number | null;
  ytm: number | null;
  modifiedDuration: number | null;
  averageMaturity: number | null;
  categoryAvgReturn1y: number | null;
}

const LIVE_DATA_CATEGORIES = new Set([
  "overnight", "liquid", "money-market", "ultra-short", "low-duration",
  "short-duration", "medium-duration", "medium-long", "long-duration",
  "dynamic-bond", "corporate-bond", "banking-psu", "floater", "gilt", "credit-risk",
]);

interface TaxComponent {
  name: string;
  proportion: number;
  taxType: "slab" | "ltcg10" | "ltcg20" | "stcg_slab" | "exempt";
  description: string;
}

interface RatingBand {
  rating: string;
  pct: number;
  color: string;
}

interface DebtProduct {
  id: string;
  name: string;
  category: "plain" | "alternative" | "small-savings";
  subcategory: string;
  description: string;
  yieldMin: number;
  yieldMax: number;
  yieldLabel: string;
  taxComponents: TaxComponent[];
  minInvestment: string;
  lockIn: string;
  liquidity: "high" | "medium" | "low";
  risk: "low" | "low-medium" | "medium" | "medium-high" | "high";
  riskProfile: string;
  riskDrivers: string[];
  strategy: string;
  typicalBorrowers: string[];
  fundRatings: RatingBand[];
  borrowerRatings: string;
  exampleFundsOrIssuers: string[];
  suitableFor: string;
  keyFeatures: string[];
  taxSummary: string;
  regime: string;
}

// ─── Product Data ─────────────────────────────────────────────────────────────
const PRODUCTS: DebtProduct[] = [

  // ══ PLAIN VANILLA — Debt Mutual Funds ════════════════════════════════════════

  {
    id: "overnight",
    name: "Overnight Funds",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Invest exclusively in securities maturing the next business day (TREPS, reverse repos). Absolute zero credit risk and near-zero interest rate risk. The safest category of all mutual funds.",
    yieldMin: 6.5, yieldMax: 6.9, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    riskProfile: "Effectively zero risk. NAV cannot fall — all securities mature in one business day. Even during credit crises (IL&FS, DHFL), overnight funds were unaffected. The only 'risk' is a RBI repo rate change, which affects new investments the very next day.",
    riskDrivers: ["Repo rate changes affect yield immediately (next day)", "Very marginally lower yield vs liquid funds (the price of zero risk)"],
    strategy: "Invest exclusively in Tri-Party Repo (TREPS) and reverse repos with RBI/banks, all maturing the next business day. Portfolio is completely rolled over every single day. No credit risk, no duration risk. Pure overnight interest rate capture.",
    typicalBorrowers: ["Government of India / RBI (via TREPS collateralised by G-Secs)", "Scheduled Commercial Banks in interbank repo market", "No corporate paper whatsoever"],
    fundRatings: [{ rating: "Sovereign / A1+", pct: 100, color: "bg-emerald-500" }],
    borrowerRatings: "100% Sovereign or A1+ — exclusively RBI repo market participants. The highest possible credit quality across all financial instruments.",
    exampleFundsOrIssuers: ["ICICI Pru Overnight Fund", "Nippon India Overnight Fund", "HDFC Overnight Fund", "Axis Overnight Fund", "SBI Overnight Fund"],
    suitableFor: "Same-day / next-day liquidity; alternative to savings account; institutional cash management",
    keyFeatures: ["T+1 redemption", "No exit load ever", "NAV cannot decline", "Better post-tax yield than savings account for 20–30% slab"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "liquid",
    name: "Liquid Funds",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Invest in money market instruments and short-term debt with residual maturity up to 91 days. The standard cash management instrument for individuals and corporates.",
    yieldMin: 6.8, yieldMax: 7.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate (post Apr 2023 amendment)." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    riskProfile: "Extremely low. Maturity capped at 91 days eliminates meaningful interest rate risk. Credit risk minimal — SEBI mandates portfolio quality. Graded exit load for <7 days holding discourages hot money.",
    riskDrivers: ["Credit risk of CPs/CDs (typically A1+)", "Graded exit load for < 7 days", "Rare tail risk: credit event in CP held"],
    strategy: "Buy-and-hold to maturity on Commercial Papers (CPs), Certificates of Deposit (CDs), Treasury Bills, and short-term bank bonds maturing within 91 days. Daily accrual of interest — pure carry, no rate calls.",
    typicalBorrowers: ["Government of India (T-Bills)", "PSBs: SBI, PNB, Canara (CDs)", "Top NBFCs: HDFC, Bajaj Finance, LIC Housing (CPs)", "Large corporates: Reliance, TCS (CPs)"],
    fundRatings: [{ rating: "A1+ / Sovereign", pct: 85, color: "bg-emerald-500" }, { rating: "AA / AA+", pct: 12, color: "bg-teal-500" }, { rating: "Others", pct: 3, color: "bg-muted" }],
    borrowerRatings: "Virtually all paper is A1+ (highest short-term rating) or Sovereign. SEBI mandates conservative credit standards.",
    exampleFundsOrIssuers: ["HDFC Liquid Fund", "ICICI Pru Liquid Fund", "Nippon India Liquid Fund", "Axis Liquid Fund", "SBI Liquid Fund"],
    suitableFor: "Parking surplus cash, emergency corpus, sweep account alternative",
    keyFeatures: ["T+1 redemption (instant up to ₹50,000/day)", "No exit load after 7 days", "Stable NAV", "Better post-tax than savings account at 20–30% slab"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "money-market",
    name: "Money Market Funds",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Invest in money market instruments with maturity up to 1 year — T-Bills, CDs, CPs, commercial bills. Higher yield than liquid with slightly more rate sensitivity.",
    yieldMin: 7.0, yieldMax: 7.4, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    riskProfile: "Very low. 1-year maturity cap limits rate sensitivity. Credit quality is very high — predominantly A1+ and AAA paper. Slightly higher yield than liquid funds (15–30 bps) for marginal additional duration.",
    riskDrivers: ["Minor interest rate risk from up to 12-month duration", "Credit risk of 6–12 month CPs/CDs", "Exit load if applicable"],
    strategy: "Portfolio of 3-to-12 month maturity instruments — T-Bills, CDs from top banks, CPs from AAA corporates. Manager actively rolls maturities to maintain yield without taking rate risk. Often used by corporates for 3–6 month cash management.",
    typicalBorrowers: ["Government of India (T-Bills: 91-day, 182-day, 364-day)", "Scheduled Commercial Banks (6–12 month CDs)", "AAA/AA+ NBFCs and corporates (6–12 month CPs)"],
    fundRatings: [{ rating: "A1+ / Sovereign", pct: 70, color: "bg-emerald-500" }, { rating: "AAA long-term", pct: 22, color: "bg-teal-500" }, { rating: "AA+", pct: 8, color: "bg-yellow-500" }],
    borrowerRatings: "Predominantly A1+ rated short-term paper. Some exposure to 6–12 month corporate bonds of AAA/AA+ issuers. SEBI mandates maturity cap of 1 year across the portfolio.",
    exampleFundsOrIssuers: ["Aditya Birla SL Money Manager Fund", "HDFC Money Market Fund", "Nippon India Money Market Fund", "UTI Money Market Fund", "Tata Money Market Fund"],
    suitableFor: "3–12 month horizon; slightly better than liquid for modest additional holding period",
    keyFeatures: ["Up to 1-year maturity instruments", "Better yield than liquid by 15–30 bps", "High liquidity — T+1 redemption typically", "Low but non-zero rate sensitivity"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "ultra-short",
    name: "Ultra Short Duration",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 3–6 months. Better yield than liquid/money market with minimal interest rate risk.",
    yieldMin: 7.0, yieldMax: 7.5, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    riskProfile: "Very low. Duration of 3–6 months means a 100 bps rate move causes only ~0.4% NAV impact — recovered quickly through accrual. Credit risk moderate — some funds hold AA paper.",
    riskDrivers: ["Minor interest rate risk from 3–6 month duration", "Credit risk from AA-rated paper", "Exit load (typically 0.5% for < 1 month)"],
    strategy: "Active management of 3–9 month maturity bonds. Blend of CDs, CPs, and short-term corporate bonds. Managers may run barbell or bullet strategies to optimise yield.",
    typicalBorrowers: ["Scheduled Commercial Banks (CDs)", "AAA/AA+ NBFCs (Bajaj, Mahindra Finance)", "PSU companies (NTPC, RECL, PFC)"],
    fundRatings: [{ rating: "A1+ / Sovereign", pct: 60, color: "bg-emerald-500" }, { rating: "AAA long-term", pct: 25, color: "bg-teal-500" }, { rating: "AA+ / AA", pct: 15, color: "bg-yellow-500" }],
    borrowerRatings: "Predominantly A1+ and AAA-rated issuers. SEBI allows up to 10% in AA-rated instruments for yield pickup.",
    exampleFundsOrIssuers: ["Aditya Birla SL Savings Fund", "Kotak Savings Fund", "HDFC Ultra Short Term", "ICICI Pru Ultra Short Term", "DSP Ultra Short Fund"],
    suitableFor: "3–9 month investment horizon; better alternative to bank FDs for short parking",
    keyFeatures: ["T+2 redemption", "Better yield than liquid by 20–50 bps", "Low rate sensitivity", "Some exit loads for < 1 month"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "low-duration",
    name: "Low Duration Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 6–12 months. Good balance of yield pickup over ultra-short with limited interest rate risk.",
    yieldMin: 7.2, yieldMax: 7.8, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    riskProfile: "Low-to-medium. Duration of 6–12 months means a 100 bps rate move causes ~0.8% NAV impact. Recovers through accrual within 6–8 months. Some credit risk from AA-rated paper.",
    riskDrivers: ["Interest rate risk from 6–12 month duration", "Credit quality risk from AA paper", "Potential exit load for short holding periods"],
    strategy: "Portfolio of 6–18 month maturity bonds — mix of CDs, PSU bonds, and short corporate bonds. Actively managed to stay within the SEBI-mandated 6–12 month Macaulay duration band.",
    typicalBorrowers: ["Banks (CDs)", "PSU entities (NABARD, NHB, SIDBI)", "Short-term corporate bonds (AA+ and above)"],
    fundRatings: [{ rating: "A1+ / Sovereign", pct: 45, color: "bg-emerald-500" }, { rating: "AAA long-term", pct: 35, color: "bg-teal-500" }, { rating: "AA+ / AA", pct: 20, color: "bg-yellow-500" }],
    borrowerRatings: "Mostly AAA/AA+ issuers. Some AA paper for yield pickup. Average portfolio rating typically AA+ equivalent.",
    exampleFundsOrIssuers: ["HDFC Low Duration Fund", "ICICI Pru Savings Fund", "Aditya Birla SL Low Duration Fund", "Nippon India Low Duration Fund", "Franklin India Low Duration Fund"],
    suitableFor: "6–12 month investment horizon; slightly higher risk appetite than ultra-short",
    keyFeatures: ["~30–60 bps pickup over ultra-short", "T+2 redemption", "Limited rate sensitivity", "Mix of corporate and PSU paper"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "short-duration",
    name: "Short Duration Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 1–3 years. Good yield pickup with moderate interest rate sensitivity.",
    yieldMin: 7.3, yieldMax: 8.0, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    riskProfile: "Low-to-medium. A 100 bps rate hike causes ~1.5–2% NAV decline, recovered over 12–18 months from accrual. Credit risk moderate.",
    riskDrivers: ["Interest rate risk: 1–3 year duration", "Credit migration risk of AA-rated bonds", "Spread widening during risk-off events"],
    strategy: "Blends AAA corporate bonds, PSU paper, and banking sector bonds within 1–3 year duration. Some managers run barbell strategies.",
    typicalBorrowers: ["Large corporates (HDFC Bank, L&T Finance, Tata Capital)", "PSU entities (NABARD, SIDBI, NHB, RECL, PFC)", "State government-backed entities"],
    fundRatings: [{ rating: "Sovereign / AAA", pct: 40, color: "bg-emerald-500" }, { rating: "AA+ / AA", pct: 45, color: "bg-yellow-500" }, { rating: "AA- / A+", pct: 15, color: "bg-orange-500" }],
    borrowerRatings: "Typically 80–90% in AAA and AA+ rated issuers. Some AA/AA- for yield pickup.",
    exampleFundsOrIssuers: ["HDFC Short Term Debt Fund", "Axis Short Duration Fund", "ICICI Pru Short Term Fund", "Kotak Bond Short Term", "Nippon Short Duration Fund"],
    suitableFor: "1–3 year horizon; investors comfortable with minor NAV volatility for better yields",
    keyFeatures: ["~50–80 bps pickup over ultra-short", "Some rate sensitivity", "Mix of government and corporate bonds", "T+2 redemption"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "medium-duration",
    name: "Medium Duration Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 3–4 years. Higher accrual yield but meaningfully sensitive to interest rate changes. Best in a falling rate environment.",
    yieldMin: 7.5, yieldMax: 8.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "medium", risk: "medium",
    riskProfile: "Medium. A 100 bps rate increase could cause ~3–4% NAV decline short-term. In a rate-cut cycle, these funds deliver outsized returns from capital appreciation.",
    riskDrivers: ["Significant interest rate risk (duration 3–4 years)", "Credit risk from corporate bond exposure", "Liquidity of corporate bonds in stress"],
    strategy: "Blend of G-Secs (for rate play) and corporate bonds (for credit premium). Managers actively manage duration — increasing when rates are expected to fall.",
    typicalBorrowers: ["Government of India (G-Secs)", "PSU entities (NHAI, REC, PFC, NABARD)", "Financial institutions"],
    fundRatings: [{ rating: "Sovereign / AAA", pct: 55, color: "bg-emerald-500" }, { rating: "AA+ / AA", pct: 35, color: "bg-yellow-500" }, { rating: "AA- and below", pct: 10, color: "bg-orange-500" }],
    borrowerRatings: "Typically ~55% sovereign/AAA and 35–40% AA+ to AA-. Active duration management by fund manager.",
    exampleFundsOrIssuers: ["HDFC Medium Term Debt Fund", "Nippon Medium Duration Fund", "UTI Medium Duration Fund", "Aditya Birla SL Medium Term Plan"],
    suitableFor: "3–5 year horizon; investors who believe interest rates will decline; tactical rate-play",
    keyFeatures: ["Capital appreciation potential in rate-cut cycle", "Higher accrual than short duration", "Active duration management", "Not suitable in rising rate periods"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "medium-long",
    name: "Medium to Long Duration Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 4–7 years. High rate sensitivity with meaningful capital appreciation potential in deep rate-cut cycles. For patient investors with rate-call conviction.",
    yieldMin: 7.3, yieldMax: 8.5, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "medium", risk: "medium-high",
    riskProfile: "Medium-to-high — predominantly from interest rate risk. A 100 bps rate hike can cause 4–7% NAV decline in the short term. Over a 5-year period, accrual compensates. Capital appreciation of 15–25% possible in a 200 bps rate-cut cycle.",
    riskDrivers: ["High interest rate risk (duration 4–7 years)", "Reinvestment risk in falling rate environment", "Illiquidity of long corporate bonds in stress", "Duration management calls by fund manager"],
    strategy: "Portfolio of 5–10 year government securities and long corporate bonds. Manager may run concentrated duration bets when they have high conviction on rate direction. Some funds maintain a static duration; others actively adjust.",
    typicalBorrowers: ["Government of India (7–10 year G-Secs)", "State Governments (SDLs)", "PSU entities (10-year NHAI, RECL, PFC bonds)", "Long-duration corporate bonds of AAA entities"],
    fundRatings: [{ rating: "Sovereign / AAA", pct: 65, color: "bg-emerald-500" }, { rating: "AA+ / AA", pct: 30, color: "bg-yellow-500" }, { rating: "Others", pct: 5, color: "bg-muted" }],
    borrowerRatings: "Predominantly sovereign and AAA issuers with long-dated bonds (7–15 year maturities). Secondary market for these bonds is thinner than short bonds.",
    exampleFundsOrIssuers: ["ICICI Pru Long Term Bond Fund", "HDFC Income Fund", "SBI Magnum Income Fund", "Aditya Birla SL Income Fund", "Nippon Income Fund"],
    suitableFor: "5+ year horizon with strong conviction on rate cuts; not for conservative investors",
    keyFeatures: ["High capital appreciation potential in rate-cut cycles", "Duration 4–7 years", "Suited for pre-retirement horizon in a high-rate environment", "Active or passive duration management"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "long-duration",
    name: "Long Duration Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 7+ years. Ultra-high rate sensitivity — the most aggressive rate-play instrument in debt MFs. Potential for very large capital gains in a deep rate-cut cycle.",
    yieldMin: 7.0, yieldMax: 8.2, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "medium", risk: "high",
    riskProfile: "High — entirely interest rate risk, not credit risk. Duration of 7–15+ years means a 100 bps rate move causes 7–15% NAV swing. In a deep rate-cut cycle (200–300 bps), these funds can deliver 20–40% returns. In a rate-hike cycle, they are the worst performers.",
    riskDrivers: ["Extreme interest rate sensitivity", "Policy U-turns can cause sustained NAV drawdowns", "Long holding period required to average out volatility", "RBI policy uncertainty"],
    strategy: "Invest in very long-dated G-Secs (10–30 year bonds). Some funds use the 30-year G-Sec as the primary instrument. Returns driven almost entirely by bond price appreciation from rate cuts — accrual yield is secondary. For investors making a specific macro call on rate direction.",
    typicalBorrowers: ["Government of India exclusively — 10Y, 14Y, 20Y, 30Y G-Secs", "State Government (long SDLs)", "No corporate exposure in most funds"],
    fundRatings: [{ rating: "Sovereign (GOI)", pct: 80, color: "bg-emerald-500" }, { rating: "State Govts (SDLs)", pct: 20, color: "bg-teal-500" }],
    borrowerRatings: "Almost exclusively sovereign. Zero credit risk. All risk is interest rate risk from 30-year bond duration.",
    exampleFundsOrIssuers: ["ICICI Pru Long Duration Fund", "SBI Long Duration Fund", "Nippon India Long Duration Fund", "Aditya Birla SL Long Duration Fund"],
    suitableFor: "Investors making a strong rate-cut macro call; minimum 5–7 year time horizon; not for capital preservation",
    keyFeatures: ["Duration 7–15+ years", "Capital appreciation of 20–40% in deep rate-cut cycles", "Zero credit risk — 100% sovereign", "Should only be held when rate cuts are expected"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "dynamic-bond",
    name: "Dynamic Bond Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Fund manager can shift duration from 0 to 30 years based on interest rate view. All-weather debt fund — depends entirely on manager's macro call quality.",
    yieldMin: 7.0, yieldMax: 9.0, yieldLabel: "YTM (variable)",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "medium", risk: "medium",
    riskProfile: "Medium overall, but can spike to very high or very low depending on where the manager positions duration at any given time. The manager's rate call is the primary risk factor. Best managers have significantly outperformed in rate-cut cycles.",
    riskDrivers: ["Manager quality and rate-call accuracy is the dominant risk", "Duration can shift dramatically (0–30 years) — high NAV volatility possible", "Credit risk depends on where the manager invests", "Tracking the manager's positioning requires active monitoring"],
    strategy: "Fund manager actively moves duration based on interest rate outlook. In anticipated rate-cut environments, extends duration to long-dated G-Secs. In rate-hike environments, shortens to money market. The key differentiator is the quality of the macro research team. SEBI requires no pre-specified duration band.",
    typicalBorrowers: ["Government of India G-Secs (when bullish on rates)", "Money market instruments / T-Bills (when bearish/neutral)", "Corporate bonds at intermediate durations"],
    fundRatings: [{ rating: "Sovereign / AAA (variable)", pct: 60, color: "bg-emerald-500" }, { rating: "AA+ / AA (variable)", pct: 30, color: "bg-yellow-500" }, { rating: "Others", pct: 10, color: "bg-muted" }],
    borrowerRatings: "Changes with fund manager's duration positioning. In risk-off mode, 100% sovereign. In carry-seeking mode, more corporate bonds. Check fund factsheet monthly.",
    exampleFundsOrIssuers: ["ICICI Pru All Seasons Bond Fund", "SBI Dynamic Asset Allocation (Bond)", "Aditya Birla SL Dynamic Bond Fund", "Kotak Dynamic Bond Fund", "IDFC Dynamic Bond Fund"],
    suitableFor: "Investors who trust a specific fund manager's macro view; 3+ year horizon; comfortable with variable NAV",
    keyFeatures: ["No pre-specified duration — pure manager discretion", "Best performance when manager correctly calls rate cycles", "Outperformed gilt funds in some rate-cut cycles", "Requires monitoring — fund style can change"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "corporate-bond",
    name: "Corporate Bond Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Minimum 80% in AA+ or higher-rated corporate bonds. Best-in-class corporate credit quality with competitive yields.",
    yieldMin: 7.5, yieldMax: 8.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    riskProfile: "Low-to-medium. Credit risk well-contained (80%+ in AA+ and above). Rate risk depends on duration (typically 2–4 years). Spread widening during stress causes temporary NAV dips.",
    riskDrivers: ["Interest rate risk from 2–4 year duration", "Spread widening of corporate bonds vs G-Secs", "Liquidity of corporate bonds", "Credit migration from AA+ to AA"],
    strategy: "High-quality corporate bond portfolio targeting AA+ and AAA issuers. Captures credit premium over G-Secs (~50–80 bps) without undue credit risk. Typically buy-and-hold.",
    typicalBorrowers: ["AAA private sector (Reliance, Tata Sons, L&T)", "Top NBFCs (HDFC, Bajaj Finance, Mahindra Finance)", "PSU entities (NTPC, IOCL, BPCL, GAIL)", "Private banks (via bonds/debentures)"],
    fundRatings: [{ rating: "AAA / Sovereign", pct: 55, color: "bg-emerald-500" }, { rating: "AA+", pct: 30, color: "bg-teal-500" }, { rating: "AA", pct: 12, color: "bg-yellow-500" }, { rating: "Others", pct: 3, color: "bg-muted" }],
    borrowerRatings: "SEBI mandates minimum 80% in AA+ and above. Most conservative funds maintain 90%+ in AAA/AA+.",
    exampleFundsOrIssuers: ["Axis Corporate Bond Fund", "ICICI Pru Corporate Bond Fund", "Kotak Corporate Bond Fund", "Nippon Corporate Bond Fund", "Franklin India Corporate Bond Fund"],
    suitableFor: "2–4 year horizon; quality corporate exposure without credit risk",
    keyFeatures: ["Mandated 80%+ in AA+ and above", "~50–80 bps premium over gilt", "Good secondary market liquidity", "Predictable return profile"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "banking-psu",
    name: "Banking & PSU Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Minimum 80% in bank and PSU bonds — quasi-sovereign quality with better yields than gilt funds.",
    yieldMin: 7.3, yieldMax: 8.0, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    riskProfile: "Low. Banks are RBI-regulated; PSUs have implicit government backing. Credit risk very low. Rate risk moderate (duration 1–4 years). PSU bonds are among India's most liquid corporate bonds.",
    riskDrivers: ["Interest rate risk from duration exposure", "Spread widening between PSU/bank bonds and G-Secs", "AT1 bonds (some funds hold them) carry bail-in risk"],
    strategy: "Invest in bonds of scheduled commercial banks and PSUs. Benefits from liquidity premium and government/RBI oversight of issuers.",
    typicalBorrowers: ["PSBs: SBI, Bank of Baroda, PNB, Canara, Union Bank", "Private Banks: HDFC Bank, ICICI Bank (bonds/debentures)", "PSUs: NTPC, REC, PFC, NHAI, NABARD, SIDBI, NHB"],
    fundRatings: [{ rating: "Sovereign / AAA", pct: 65, color: "bg-emerald-500" }, { rating: "AA+", pct: 28, color: "bg-teal-500" }, { rating: "AA", pct: 7, color: "bg-yellow-500" }],
    borrowerRatings: "Predominantly AAA/Sovereign-equivalent. Most portfolios are 90%+ in AAA/AA+ equivalent paper with implicit government support for PSU issuers.",
    exampleFundsOrIssuers: ["Kotak Banking & PSU Debt Fund", "Nippon Banking & PSU Debt Fund", "Axis Banking & PSU Debt Fund", "HDFC Banking and PSU Debt Fund", "DSP Banking & PSU Fund"],
    suitableFor: "Conservative investors seeking better yields than gilt with near-sovereign safety",
    keyFeatures: ["80%+ in bank/PSU paper", "Strong secondary market liquidity", "Implicit government support for PSU issuers", "Better risk-adjusted yield vs gilt"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "floater",
    name: "Floater Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Minimum 65% in floating rate instruments. Returns rise automatically when interest rates rise — the natural hedge against rising rates in a debt portfolio.",
    yieldMin: 7.2, yieldMax: 7.8, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    riskProfile: "Low-to-medium. Rate risk is structurally minimised — floating rate bonds reprice upward when rates rise, protecting NAV. Credit risk depends on portfolio composition. In a rising rate environment, floaters outperform fixed-rate funds significantly.",
    riskDrivers: ["Credit risk of floating rate bond issuers", "Spread risk (floating rate spread over benchmark can change)", "In falling rate environments, floaters underperform fixed-rate funds", "Benchmark rate changes (MIBOR, repo-linked)"],
    strategy: "Invest in floating rate government securities (GOI FRBs), floating rate corporate bonds, and fixed-rate bonds converted to floating via interest rate swaps. When RBI raises rates, the coupon on floating rate instruments resets upward — protecting the portfolio. Minimum 65% in floating rate instruments by SEBI mandate.",
    typicalBorrowers: ["Government of India (Floating Rate Bonds — repo-linked)", "Banks issuing floating rate CDs and bonds", "PSU entities with floating rate NCD issuances", "Corporate bond issuers using IRS to synthetically create floating rate exposure"],
    fundRatings: [{ rating: "Sovereign / AAA", pct: 60, color: "bg-emerald-500" }, { rating: "AA+ / AA", pct: 30, color: "bg-teal-500" }, { rating: "Others", pct: 10, color: "bg-muted" }],
    borrowerRatings: "Primarily sovereign and AAA issuers for the floating rate component. Credit quality is typically similar to short/medium duration funds but with the structural rate protection of floating coupons.",
    exampleFundsOrIssuers: ["Nippon India Floating Rate Fund", "HDFC Floating Rate Debt Fund", "Aditya Birla SL Floating Rate Fund", "ICICI Pru Floating Interest Fund", "Franklin India Floating Rate Fund"],
    suitableFor: "Rising interest rate environments; investors wanting protection against rate hikes; 2–4 year horizon",
    keyFeatures: ["65%+ in floating rate instruments — natural rate hedge", "Outperforms fixed-rate funds when rates rise", "Good alternative to short duration when rate uncertainty is high", "Coupons reset periodically with benchmark rate"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "gilt",
    name: "Gilt Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "100% in government securities. Zero credit risk but the highest interest rate sensitivity of all debt funds.",
    yieldMin: 6.9, yieldMax: 7.8, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "medium",
    riskProfile: "Medium — entirely from interest rate risk, not credit risk. Duration of 5–15+ years means a 100 bps rate change causes 5–15% NAV swing. In rate-cut cycles, gilt funds are the best performers.",
    riskDrivers: ["Duration risk is the ONLY risk — zero credit risk", "Benchmark 10Y G-Sec yield drives NAV directly", "RBI monetary policy decisions are the primary driver"],
    strategy: "Buy and hold or actively trade Central Government Securities (CGs) and State Development Loans (SDLs) across the maturity curve (5 to 30 years). Constant-maturity gilt funds (10Y) maintain fixed duration.",
    typicalBorrowers: ["Government of India (5Y, 10Y, 14Y, 30Y G-Secs)", "State Governments (SDLs — 100–150 bps over G-Secs)"],
    fundRatings: [{ rating: "Sovereign (GOI)", pct: 70, color: "bg-emerald-500" }, { rating: "State Govt (SDLs)", pct: 30, color: "bg-teal-500" }],
    borrowerRatings: "All borrowers are government entities — zero credit risk by definition.",
    exampleFundsOrIssuers: ["ICICI Pru Gilt Fund", "SBI Magnum Gilt Fund", "Nippon India Gilt Securities Fund", "Axis Gilt Fund", "DSP Government Securities Fund"],
    suitableFor: "Tactical rate-cut play; investors with 5+ year horizon; those who believe RBI will cut rates",
    keyFeatures: ["Zero credit risk — sovereign guarantee", "Highest duration risk among debt MFs", "Capital appreciation of 10–20%+ possible in deep rate-cut cycles", "10Y G-Sec yield is the benchmark"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "credit-risk",
    name: "Credit Risk Fund",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Minimum 65% in AA and below rated instruments. Earns a credit risk premium of 150–300 bps over AAA bonds. High risk by debt fund standards.",
    yieldMin: 8.5, yieldMax: 10.5, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None (exit load up to 12 months)", liquidity: "medium", risk: "high",
    riskProfile: "High. Credit events (downgrades, defaults) can cause sudden large NAV drops. SEBI's side-pocket mechanism can lock part of your investment after a default. Past events: IL&FS, DHFL, YES Bank AT1 bonds caused 5–30% sudden NAV drops in specific funds.",
    riskDrivers: ["Credit default risk of held bonds", "Illiquidity of lower-rated bonds in secondary market", "Concentration risk: 10 issuers may be 60–70% of portfolio", "Regulatory/legal risk from insolvency proceedings"],
    strategy: "Lend to mid-market and large companies below AAA/AA+ grade. Earn credit spread premium (carry) over risk-free rates. Better managers identify companies that will be upgraded (rising stars). Typically buy-and-hold.",
    typicalBorrowers: ["Mid-size NBFCs (AA- to A): Muthoot, Manappuram, L&T Finance", "Real estate developers (better funds)", "Mid-market manufacturing companies", "Renewable energy companies with project finance debt"],
    fundRatings: [{ rating: "AAA / Sovereign", pct: 20, color: "bg-emerald-500" }, { rating: "AA+ / AA", pct: 30, color: "bg-yellow-500" }, { rating: "AA- / A+", pct: 30, color: "bg-orange-500" }, { rating: "A and below", pct: 20, color: "bg-red-500" }],
    borrowerRatings: "SEBI mandates minimum 65% in AA or below. Portfolios often carry significant A+/A/BBB rated paper intentionally — the credit spread is the return driver.",
    exampleFundsOrIssuers: ["HDFC Credit Risk Debt Fund", "Kotak Credit Risk Fund", "Nippon Credit Risk Fund", "Aditya Birla SL Credit Risk Fund"],
    suitableFor: "Sophisticated investors with 3+ year horizon and strong risk tolerance; not for capital preservation",
    keyFeatures: ["150–300 bps credit spread premium", "Side-pocket risk in case of credit events", "Exit load typically 1–2% for < 12 months", "SEBI side-pocket mechanism for credit events"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "fmp",
    name: "Fixed Maturity Plans (FMP)",
    category: "plain", subcategory: "Debt Mutual Fund",
    description: "Close-ended funds matching maturity to underlying bonds. Predictable return, no reinvestment risk, no mark-to-market NAV volatility.",
    yieldMin: 7.2, yieldMax: 8.0, yieldLabel: "Indicative YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate. Indexation benefit removed post Apr 2023." }],
    minInvestment: "₹5,000", lockIn: "Until maturity (1–5 years typically)", liquidity: "low", risk: "low-medium",
    riskProfile: "Low-to-medium. FMPs lock in the YTM of bonds purchased at inception — no mark-to-market risk if held to maturity. Only risk: credit default by underlying issuers.",
    riskDrivers: ["Credit default risk of underlying issuers", "Liquidity: no redemption before maturity (thin exchange liquidity)", "Opportunity cost if rates rise significantly"],
    strategy: "At NFO, purchase bonds/NCDs/CPs maturing around the same date as the FMP. No trading occurs — returns from coupon accrual only. YTM locked at purchase.",
    typicalBorrowers: ["AAA-rated PSU companies (matching tenor)", "Top NBFCs (HDFC, Bajaj Finance)", "State government entities"],
    fundRatings: [{ rating: "AAA / Sovereign", pct: 70, color: "bg-emerald-500" }, { rating: "AA+ / AA", pct: 25, color: "bg-yellow-500" }, { rating: "Others", pct: 5, color: "bg-muted" }],
    borrowerRatings: "Most FMPs are structured around AAA/AA+ issuers. Holdings are static after NFO — verify at launch.",
    exampleFundsOrIssuers: ["HDFC FMP Series", "Nippon FMP Series", "Kotak FMP Series", "ICICI Pru FMP Series"],
    suitableFor: "Investors with a known investment horizon matching FMP tenor; best for locking in high yields",
    keyFeatures: ["No reinvestment risk — YTM locked at inception", "No daily NAV volatility", "Very low expense ratios", "Indexation removed post Apr 2023"],
    taxSummary: "100% at slab rate (indexation removed post Apr 2023)",
    regime: "Post Apr 1, 2023",
  },

  // ══ SMALL SAVINGS & DIRECT INSTRUMENTS ══════════════════════════════════════

  {
    id: "bank-fd",
    name: "Bank Fixed Deposits",
    category: "small-savings", subcategory: "Bank Deposit",
    description: "The most widely held debt instrument in India. Fixed interest rate for a fixed tenure from a scheduled commercial bank. Insured by DICGC up to ₹5 lakh per depositor per bank.",
    yieldMin: 6.5, yieldMax: 8.25, yieldLabel: "Interest Rate p.a.",
    taxComponents: [{ name: "Interest Income", proportion: 100, taxType: "slab", description: "Interest taxed at slab rate. TDS @ 10% by bank if interest > ₹40,000/year (₹50,000 for senior citizens). File 15G/15H to avoid TDS if income below taxable limit." }],
    minInvestment: "₹1,000", lockIn: "7 days to 10 years", liquidity: "medium", risk: "low",
    riskProfile: "Very low for scheduled commercial banks. DICGC insures up to ₹5 lakh per depositor per bank. SFBs (Small Finance Banks) offer highest rates (8–9%) and are also DICGC-insured. Premature withdrawal allowed with penalty (typically 0.5–1% below contracted rate).",
    riskDrivers: ["Credit risk capped at ₹5L by DICGC insurance (above that, limited recourse)", "Reinvestment risk — locked rate may be unfavourable vs market at maturity", "Premature withdrawal penalty"],
    strategy: "Simple fixed-rate deposit. Lock in current rate for 1–5 years. Senior citizens get 0.25–0.75% extra rate. Tax-saving FDs (5-year lock-in) qualify for 80C deduction up to ₹1.5L. Small Finance Banks offer the highest rates — consider laddering across multiple banks to stay within ₹5L DICGC limit per bank.",
    typicalBorrowers: ["SBI, HDFC Bank, ICICI Bank, Axis Bank, Kotak Bank (mainstream)", "Small Finance Banks: AU SFB (8.0%), ESAF SFB (8.25%), Ujjivan SFB (8.0%), Jana SFB (8.25%)", "Post Office (covered separately — sovereign guarantee instead of DICGC)"],
    fundRatings: [{ rating: "DICGC insured (up to ₹5L)", pct: 70, color: "bg-emerald-500" }, { rating: "Above ₹5L — bank credit risk", pct: 30, color: "bg-yellow-500" }],
    borrowerRatings: "Regulated by RBI; DICGC insurance provides safety net up to ₹5L. SFBs are higher-yielding but smaller banks — spread deposits across banks to stay within insurance limit.",
    exampleFundsOrIssuers: ["SBI FD (7.1–7.5%)", "HDFC Bank FD (7.0–7.4%)", "AU Small Finance Bank FD (8.0%)", "Jana Small Finance Bank FD (8.25%)", "Ujjivan SFB FD (8.0%)"],
    suitableFor: "Conservative investors of all ages; emergency fund allocation; retirees; 5-year tax-saving FD for 80C benefit",
    keyFeatures: ["DICGC insured up to ₹5L per bank", "Senior citizens get 0.25–0.75% extra rate", "5-year tax-saving FD eligible for Sec 80C", "Premature withdrawal with penalty possible", "TDS @10% if interest >₹40,000/year"],
    taxSummary: "100% interest at slab; TDS @ 10%; 5-yr FD eligible for 80C deduction",
    regime: "Banking Regulation Act / DICGC Act",
  },
  {
    id: "ppf",
    name: "Public Provident Fund (PPF)",
    category: "small-savings", subcategory: "Small Savings Scheme",
    description: "Sovereign-guaranteed long-term savings scheme with complete EEE tax exemption. Contribution deductible u/s 80C, interest exempt, maturity fully exempt. The most tax-efficient debt instrument in India.",
    yieldMin: 7.1, yieldMax: 7.1, yieldLabel: "Interest Rate p.a.",
    taxComponents: [
      { name: "Annual Contribution", proportion: 30, taxType: "exempt", description: "Eligible for Sec 80C deduction up to ₹1.5L — effectively reduces your taxable income." },
      { name: "Interest Earned", proportion: 40, taxType: "exempt", description: "Interest is completely exempt from income tax under Sec 10(11). No TDS." },
      { name: "Maturity Amount", proportion: 30, taxType: "exempt", description: "Entire maturity amount (principal + accumulated interest) is completely exempt from tax." },
    ],
    minInvestment: "₹500/year (max ₹1.5L/year)", lockIn: "15 years (extendable in 5-year blocks)", liquidity: "low", risk: "low",
    riskProfile: "Virtually zero. Sovereign guarantee from Government of India. Interest rate is declared quarterly by Ministry of Finance. Rate has historically ranged 7.1–12% — currently 7.1% since Apr 2020 (unchanged). The only risk is a rate reduction by the government (which it can do quarterly).",
    riskDrivers: ["Government can reduce the interest rate quarterly (has reduced from 8%+ in 2016 to 7.1% now)", "15-year lock-in reduces flexibility", "Partial withdrawal allowed from year 7; loans against PPF balance available from year 3"],
    strategy: "Invest ₹1.5L on April 1 each year to maximise interest (calculated on minimum balance between 5th and last day of month). Compounding over 15 years at 7.1% grows ₹1.5L/year to ~₹40–43L (fully tax-free). Can extend in 5-year blocks indefinitely post maturity.",
    typicalBorrowers: ["Government of India — all PPF deposits are part of the National Small Savings Fund (NSSF) which funds government borrowings"],
    fundRatings: [{ rating: "Sovereign — Government of India", pct: 100, color: "bg-emerald-500" }],
    borrowerRatings: "100% sovereign — Government of India guarantee. No credit risk whatsoever. Interest rate risk (reduction) is managed by the government and has historically been gradual.",
    exampleFundsOrIssuers: ["SBI PPF Account", "Post Office PPF Account", "HDFC Bank PPF Account", "ICICI Bank PPF Account", "Axis Bank PPF Account"],
    suitableFor: "Long-term wealth building for all taxpayers; retirement corpus; children's education fund; best 80C option for 30% slab taxpayers",
    keyFeatures: ["EEE tax status — 80C deduction + interest exempt + maturity exempt", "7.1% tax-free ≡ ~10.3% pre-tax equivalent at 30% slab", "15-year lock-in with 5-year extensions", "Partial withdrawal from year 7", "Loan against PPF from year 3 at 1% interest"],
    taxSummary: "EEE — Exempt on investment (80C), Exempt on interest, Exempt on maturity. Most tax-efficient debt product in India.",
    regime: "PPF Act 1968; National Small Savings Fund",
  },
  {
    id: "scss",
    name: "Senior Citizens Savings Scheme (SCSS)",
    category: "small-savings", subcategory: "Small Savings Scheme",
    description: "Highest-yielding sovereign scheme — exclusively for individuals 60+ years. 8.2% quarterly interest payment with 80C deduction on investment.",
    yieldMin: 8.2, yieldMax: 8.2, yieldLabel: "Interest Rate p.a.",
    taxComponents: [
      { name: "Quarterly Interest", proportion: 100, taxType: "slab", description: "Interest paid quarterly is taxable at slab rate. TDS @ 10% if interest exceeds ₹50,000/year (special higher limit for senior citizens)." },
    ],
    minInvestment: "₹1,000 (max ₹30L per individual)", lockIn: "5 years (extendable by 3 years)", liquidity: "medium", risk: "low",
    riskProfile: "Virtually zero — sovereign guarantee from Government of India. Rate can change quarterly but existing deposits are locked at the rate at the time of opening. Unlike PPF, you know your income upfront. The only risk is rate cut on renewal.",
    riskDrivers: ["Rate may be lower on 3-year extension", "TDS on interest if > ₹50,000/year", "Premature closure allowed after 1 year (with penalty)"],
    strategy: "Open account immediately on turning 60 (or on early retirement from age 55). Invest up to ₹30L per person (₹60L for couple). Receive 8.2% quarterly — ₹41,000/quarter on ₹20L invested. Investment qualifies for 80C deduction (up to ₹1.5L). Best regular income product for retirees.",
    typicalBorrowers: ["Government of India (National Small Savings Fund)"],
    fundRatings: [{ rating: "Sovereign — Government of India", pct: 100, color: "bg-emerald-500" }],
    borrowerRatings: "100% sovereign guarantee. All deposits in the National Small Savings Fund, which is part of government borrowing. Highest safety available in India.",
    exampleFundsOrIssuers: ["Post Office SCSS (most widespread)", "SBI SCSS", "HDFC Bank SCSS", "ICICI Bank SCSS", "Axis Bank SCSS"],
    suitableFor: "Retirees and individuals 60+ years; best regular income product at current 8.2% rate; couples can invest up to ₹60L combined",
    keyFeatures: ["8.2% — highest rate among government schemes", "Quarterly interest payout — regular income", "80C deduction on investment", "Max ₹30L per individual; ₹60L for joint (couple)", "TDS @ 10% if interest > ₹50,000/year (senior citizen limit)"],
    taxSummary: "Interest taxable at slab; TDS @ 10% above ₹50,000/year; 80C deduction on investment",
    regime: "SCSS Rules 2004; National Small Savings Fund",
  },
  {
    id: "ssy",
    name: "Sukanya Samriddhi Yojana (SSY)",
    category: "small-savings", subcategory: "Small Savings Scheme",
    description: "EEE tax benefit scheme exclusively for the girl child (below 10 years). 8.2% interest, completely tax-free at all stages. Best savings vehicle for daughters' education/marriage.",
    yieldMin: 8.2, yieldMax: 8.2, yieldLabel: "Interest Rate p.a.",
    taxComponents: [
      { name: "Annual Contribution", proportion: 30, taxType: "exempt", description: "Eligible for Sec 80C deduction up to ₹1.5L — reduces taxable income." },
      { name: "Interest Earned", proportion: 40, taxType: "exempt", description: "8.2% interest is completely tax-free throughout the tenure." },
      { name: "Maturity Amount", proportion: 30, taxType: "exempt", description: "Entire maturity amount (age 21 of girl child) is completely exempt from tax." },
    ],
    minInvestment: "₹250/year (max ₹1.5L/year)", lockIn: "Until girl child turns 21 (contributions for first 15 years)", liquidity: "low", risk: "low",
    riskProfile: "Zero — sovereign guarantee. Can open up to 2 accounts (one per girl child). Rate declared quarterly. Currently 8.2% since Jan 2024. The EEE status + 8.2% rate makes this the best risk-free long-term investment available in India.",
    riskDrivers: ["Long lock-in (until girl child is 21)", "Government can change rate quarterly", "Partial withdrawal allowed at 50% after girl child turns 18"],
    strategy: "Open immediately for each girl child (before she turns 10). Invest ₹1.5L/year for 15 years. At 8.2% compounding, ₹22.5L invested grows to ~₹65L+ at maturity — completely tax-free. Partial withdrawal (50%) allowed at 18 for education. Account matures at 21.",
    typicalBorrowers: ["Government of India (National Small Savings Fund)"],
    fundRatings: [{ rating: "Sovereign — Government of India", pct: 100, color: "bg-emerald-500" }],
    borrowerRatings: "100% sovereign guarantee. Part of the Beti Bachao Beti Padhao initiative — government priority scheme.",
    exampleFundsOrIssuers: ["Post Office SSY Account", "SBI SSY Account", "HDFC Bank SSY Account", "ICICI Bank SSY Account", "Any authorised bank"],
    suitableFor: "Parents/guardians of girl children below 10 years; building corpus for daughter's education and marriage",
    keyFeatures: ["EEE tax status — contribution + interest + maturity all exempt", "8.2% — highest EEE return available", "80C deduction up to ₹1.5L/year", "Up to 2 accounts (one per girl child)", "Partial withdrawal at 50% after age 18"],
    taxSummary: "EEE — Best after-tax return among all sovereign debt instruments at 8.2% fully tax-free",
    regime: "Sukanya Samriddhi Account Rules 2016; National Small Savings Fund",
  },
  {
    id: "nsc",
    name: "National Savings Certificate (NSC)",
    category: "small-savings", subcategory: "Small Savings Scheme",
    description: "5-year Post Office savings instrument with 7.7% annual interest. Investment qualifies for 80C. Interest is accrued annually and deemed reinvested (itself qualifying for 80C each year).",
    yieldMin: 7.7, yieldMax: 7.7, yieldLabel: "Interest Rate p.a.",
    taxComponents: [
      { name: "Interest (years 1–4, deemed reinvested)", proportion: 80, taxType: "slab", description: "Interest is accrued annually and deemed reinvested — qualifies for 80C each year as reinvestment. Effectively deferred tax." },
      { name: "Interest (year 5, actually received)", proportion: 20, taxType: "slab", description: "Final year interest is actually received — taxable at slab in the year of maturity. No TDS by post office." },
    ],
    minInvestment: "₹1,000 (no maximum)", lockIn: "5 years (no premature withdrawal except on death/court order)", liquidity: "low", risk: "low",
    riskProfile: "Zero credit risk — sovereign guarantee. Rate declared quarterly for new investments but locked for the 5-year period at purchase. The interest reinvestment feature (deemed reinvested → 80C) makes NSC very tax-efficient for 80C quota utilisation.",
    riskDrivers: ["No premature withdrawal (lower liquidity than other small savings)", "Fixed rate locked at purchase — opportunity cost if rates rise", "No TDS from post office — investor must declare interest self-assessment"],
    strategy: "Buy NSC certificates in multiples of ₹1,000. Interest accrues annually and is reinvested. Each year's accrued interest qualifies for 80C (up to ₹1.5L). At maturity, receive principal + compound interest. Unlike PPF, no limit on investment amount. Can pledge NSC as collateral for bank loans.",
    typicalBorrowers: ["Government of India (National Small Savings Fund)"],
    fundRatings: [{ rating: "Sovereign — Government of India", pct: 100, color: "bg-emerald-500" }],
    borrowerRatings: "100% sovereign guarantee. Available at any post office across India.",
    exampleFundsOrIssuers: ["Post Office NSC (VIII Issue) — 5 year", "Can be bought at any India Post office or through internet banking of authorised banks"],
    suitableFor: "Taxpayers who have exhausted PPF/ELSS 80C limit; investors wanting fixed-rate sovereign instrument; no upper investment limit is useful for large amounts",
    keyFeatures: ["7.7% compounded annually — locked at purchase", "No maximum investment limit", "80C on contribution + on annual reinvested interest", "No TDS — self-declare in ITR", "Can pledge as collateral for bank loans"],
    taxSummary: "Interest taxable at slab (but years 1–4 deemed reinvested and qualify for 80C); Year 5 interest taxable on receipt",
    regime: "NSC Rules 2019; National Small Savings Fund",
  },
  {
    id: "rbi-frsb",
    name: "RBI Floating Rate Savings Bonds (FRSB)",
    category: "small-savings", subcategory: "Government Bond",
    description: "RBI-issued bonds with floating rate linked to NSC rate + 35 bps. Currently paying 8.05% (reset every 6 months, Jan and Jul). 7-year lock-in with full sovereign guarantee.",
    yieldMin: 7.7, yieldMax: 8.4, yieldLabel: "Interest Rate p.a. (floating)",
    taxComponents: [
      { name: "Semi-annual Interest", proportion: 100, taxType: "slab", description: "Interest paid every 6 months (Jan and Jul) is taxable at slab rate. TDS @ 10% deducted by RBI Retail Direct/bank." },
    ],
    minInvestment: "₹1,000 (no maximum)", lockIn: "7 years (premature allowed for seniors after 4–6 years)", liquidity: "low", risk: "low",
    riskProfile: "Zero credit risk — direct obligation of Government of India managed by RBI. Rate risk is upside: when NSC rate rises, FRSB rate rises too. Senior citizens (70+) can exit after 4 years; 60–70 after 5 years; 50–60 after 6 years.",
    riskDrivers: ["Rate falls if government cuts NSC rate (currently stable)", "7-year lock-in — lower liquidity than bank FDs", "TDS on semi-annual interest"],
    strategy: "Buy directly via RBI Retail Direct (www.rbiretaildirect.org.in) or through HDFC/ICICI/SBI/Axis banks. No secondary market — must hold to maturity or use premature exit (with penalty). Rate resets every January and July. In rising rate environments, FRSB rate rises automatically (unlike fixed-rate FDs).",
    typicalBorrowers: ["Reserve Bank of India / Government of India — direct sovereign instrument"],
    fundRatings: [{ rating: "Sovereign — Reserve Bank of India", pct: 100, color: "bg-emerald-500" }],
    borrowerRatings: "Direct RBI obligation — highest possible credit quality. Backed by the full faith and credit of the Government of India.",
    exampleFundsOrIssuers: ["RBI Retail Direct Portal (rbiretaildirect.org.in)", "SBI (authorised distributor)", "HDFC Bank (authorised distributor)", "ICICI Bank (authorised distributor)"],
    suitableFor: "Retirees and conservative investors wanting sovereign safety with floating rate protection; alternatives to SCSS for amounts above ₹30L",
    keyFeatures: ["Floating rate: NSC + 35 bps (currently 8.05%)", "Resets every 6 months (Jan/Jul) — rises if rates rise", "No secondary market — buy and hold to 7 years", "No maximum investment limit", "TDS @ 10% on semi-annual interest"],
    taxSummary: "Interest at slab; TDS @ 10%; no 80C deduction; no secondary market",
    regime: "RBI Floating Rate Savings Bonds 2020 (Taxable)",
  },
  {
    id: "po-td",
    name: "Post Office Time Deposits",
    category: "small-savings", subcategory: "Small Savings Scheme",
    description: "Fixed-rate government-guaranteed deposits at Post Office. Rates marginally higher than most bank FDs. 5-year POTD qualifies for 80C. Full sovereign guarantee (unlike bank FDs capped at ₹5L DICGC).",
    yieldMin: 6.9, yieldMax: 7.5, yieldLabel: "Interest Rate p.a.",
    taxComponents: [
      { name: "Annual Interest", proportion: 100, taxType: "slab", description: "Interest accrues annually and is taxable at slab rate in the year of accrual (not receipt). No TDS deducted by Post Office — self-declare in ITR." },
    ],
    minInvestment: "₹1,000 (no maximum)", lockIn: "1, 2, 3, or 5 years", liquidity: "medium", risk: "low",
    riskProfile: "Zero — sovereign guarantee from Government of India. Unlike bank FDs (DICGC limit ₹5L), Post Office TDs have unlimited sovereign guarantee. Higher safety than bank FDs for deposits above ₹5L. Rate locked at opening for the chosen tenure.",
    riskDrivers: ["Rate locked at opening — opportunity cost if rates rise", "Premature closure with penalty (after 6 months)", "Interest taxable even before receipt (accrual basis) — cash flow timing issue for non-earning depositors"],
    strategy: "1-year POTD: 6.9%; 2-year: 7.0%; 3-year: 7.1%; 5-year: 7.5% (eligible for 80C). Use 5-year POTD as a high-safety alternative to bank tax-saving FD with sovereign guarantee instead of DICGC limit.",
    typicalBorrowers: ["Government of India (National Small Savings Fund)"],
    fundRatings: [{ rating: "Sovereign — Government of India", pct: 100, color: "bg-emerald-500" }],
    borrowerRatings: "100% sovereign — no DICGC cap — unlimited government guarantee. Available at 155,000+ post offices across India.",
    exampleFundsOrIssuers: ["India Post (any post office)", "Post Office Mobile App", "DOP Internet Banking (dopinternetbanking.gov.in)"],
    suitableFor: "Deposits above ₹5L wanting full sovereign guarantee; conservative investors; 5-year POTD as 80C alternative to bank tax-saving FD",
    keyFeatures: ["Unlimited sovereign guarantee (no ₹5L DICGC cap)", "5-year POTD eligible for Sec 80C deduction", "No TDS — self-declare in ITR", "Interest taxable on accrual basis", "1/2/3/5 year tenures available"],
    taxSummary: "Interest at slab (accrual basis); no TDS; 5-year POTD eligible for 80C",
    regime: "Post Office Time Deposit Rules 1981; National Small Savings Fund",
  },
  {
    id: "sgb",
    name: "Sovereign Gold Bonds (SGB)",
    category: "small-savings", subcategory: "Government Security",
    description: "RBI-issued bonds denominated in grams of gold. Pay 2.5% annual interest + full gold price appreciation. Maturity gains completely tax-free — the most tax-efficient gold investment.",
    yieldMin: 2.5, yieldMax: 2.5, yieldLabel: "Interest (+ gold appreciation)",
    taxComponents: [
      { name: "2.5% p.a. Interest", proportion: 30, taxType: "slab", description: "Semi-annual interest taxed at slab. No TDS." },
      { name: "Gold Price Appreciation (maturity)", proportion: 70, taxType: "exempt", description: "Capital gains at 8-year maturity: COMPLETELY EXEMPT from tax under Sec 47(viic)." },
    ],
    minInvestment: "1 gram of gold (≈₹7,000–8,000)", lockIn: "5-year exit; 8-year maturity", liquidity: "low", risk: "medium",
    riskProfile: "Medium — driven by gold price volatility. However, 2.5% interest provides a floor return. Long-term gold CAGR: ~10–12% over 10-year periods. Sovereign guarantee eliminates counterparty risk.",
    riskDrivers: ["Gold price risk (USD/INR, global inflation, central bank demand)", "No premature exit before 5 years", "Limited availability (issued only during RBI tranches)", "Secondary market liquidity on NSE/BSE (thin)"],
    strategy: "Hold for 8 years for complete capital gains tax exemption. The 2.5% annual interest is a bonus yield over physical gold (which earns nothing). Alternative to Gold ETF with superior tax efficiency at maturity.",
    typicalBorrowers: ["Government of India / RBI — 100% sovereign"],
    fundRatings: [{ rating: "Sovereign (GOI)", pct: 100, color: "bg-emerald-500" }],
    borrowerRatings: "Completely sovereign. Zero credit risk. Only risk is gold price movement.",
    exampleFundsOrIssuers: ["SGB Series I–XIV (all RBI tranches)", "Available on NSE/BSE secondary market", "RBI Retail Direct", "Through banks and post offices"],
    suitableFor: "Long-term gold allocation; tax-efficient alternative to gold ETFs",
    keyFeatures: ["EEE for maturity gains — capital appreciation COMPLETELY EXEMPT at 8 years", "2.5% annual interest (taxable)", "Sovereign guarantee", "Can be used as loan collateral"],
    taxSummary: "Interest at slab; capital gains EXEMPT at maturity (8 years) — best tax-efficient gold product",
    regime: "Special — Maturity gains exempt u/s 47(viic) of Income Tax Act",
  },
  {
    id: "corp-fd",
    name: "Corporate Fixed Deposits (NBFC FDs)",
    category: "small-savings", subcategory: "NBFC Deposit",
    description: "FDs offered by NBFCs and companies. Higher interest than bank FDs with some credit risk — NOT covered by DICGC insurance.",
    yieldMin: 7.5, yieldMax: 9.0, yieldLabel: "Interest Rate p.a.",
    taxComponents: [
      { name: "Interest Income", proportion: 100, taxType: "slab", description: "Interest taxed fully at slab. TDS @ 10% deducted by NBFC if interest > ₹5,000/year. File 15G/15H to avoid TDS." },
    ],
    minInvestment: "₹1,000–₹10,000", lockIn: "6 months to 5 years", liquidity: "low", risk: "low-medium",
    riskProfile: "Low-to-medium — meaningfully higher than bank FDs. NOT covered by DICGC. In NBFC distress, FD holders are unsecured creditors. Stick to AAA/FAAA-rated company FDs only. Past failures: DHFL FDs resulted in partial recovery after NCLT proceedings over 3+ years.",
    riskDrivers: ["Credit risk of the NBFC (no DICGC insurance)", "Premature withdrawal may not be allowed", "Recovery risk in default — unsecured creditor status"],
    strategy: "Invest only in NBFCs with CRISIL FAAA or ICRA MAAA rating (highest FD safety rating). Bajaj Finance is the gold standard. Stagger maturities for liquidity. TDS manageable via 15G/15H for lower income brackets.",
    typicalBorrowers: ["Bajaj Finance FD (FAAA — gold standard)", "HDFC Ltd FD (AAA — pre-merger)", "Mahindra Finance FD (AA+)", "Shriram Finance FD (AA)", "PNB Housing Finance FD (AA)"],
    fundRatings: [{ rating: "FAAA / AAA (recommend only these)", pct: 60, color: "bg-emerald-500" }, { rating: "AA+ / AA", pct: 30, color: "bg-yellow-500" }, { rating: "A and below (avoid)", pct: 10, color: "bg-red-500" }],
    borrowerRatings: "Only invest in CRISIL FAAA or ICRA MAAA rated NBFCs. Avoid unknown companies offering 12%+ — extremely high risk. Check CRISIL/ICRA rating validity date before investing.",
    exampleFundsOrIssuers: ["Bajaj Finance FD (FAAA/AAA)", "Shriram Finance FD (AA)", "Mahindra Finance FD (AA+)", "PNB Housing Finance FD (AA)", "Muthoot Finance FD (AA+)"],
    suitableFor: "Investors in lower tax slabs; stable income seekers; hold-to-maturity approach",
    keyFeatures: ["Higher yield than bank FDs (50–150 bps premium)", "Not DICGC insured — counterparty risk exists", "TDS @ 10% on interest > ₹5,000/year", "CRISIL/ICRA rated — always verify rating"],
    taxSummary: "100% interest at slab; TDS @ 10%; no DICGC protection",
    regime: "RBI NBFC Regulations; Companies Act 2013",
  },

  // ══ ALTERNATIVE PRODUCTS ════════════════════════════════════════════════════

  {
    id: "reit",
    name: "REITs (Real Estate Investment Trusts)",
    category: "alternative", subcategory: "SEBI-Regulated Listed Trust",
    description: "Publicly listed trusts owning income-producing commercial real estate. Must distribute 90%+ of cash flows. Provides exposure to Grade-A office and retail real estate with exchange liquidity.",
    yieldMin: 7.5, yieldMax: 9.0, yieldLabel: "Distribution Yield",
    taxComponents: [
      { name: "Interest (from SPV)", proportion: 45, taxType: "slab", description: "Pass-through interest from subsidiary SPVs — taxed at investor's slab rate." },
      { name: "Dividend (from SPV)", proportion: 30, taxType: "slab", description: "Dividend from subsidiary companies — taxed at slab." },
      { name: "Return of Capital (Amortization)", proportion: 15, taxType: "exempt", description: "Repayment of principal — NOT taxable, but reduces cost of acquisition." },
      { name: "Capital Gains (on unit sale)", proportion: 10, taxType: "ltcg10", description: "Units held >36 months: 10% LTCG. <36 months: STCG at slab." },
    ],
    minInvestment: "1 unit (≈₹200–400)", lockIn: "None (listed)", liquidity: "medium", risk: "medium",
    riskProfile: "Medium. Revenue risk is low (long-term leases with blue-chip tenants, 9–15 year leases). Capital risk from property valuations and interest rate changes. Office REITs face vacancy risk from WFH trends.",
    riskDrivers: ["Vacancy risk (office occupancy depends on corporate hiring)", "Lease renewal risk at lower rates", "Interest rate risk (REITs carry debt)", "WFH trends reducing office demand"],
    strategy: "SPV structure: REIT holds 51%+ in SPVs owning individual properties. Rental income flows up to REIT trust, then distributed to unit holders. Leverage capped at 49% by SEBI.",
    typicalBorrowers: ["Embassy REIT: Google, Microsoft, JPMorgan tenants", "Mindspace REIT: Qualcomm, Accenture, Barclays tenants", "Nexus Select (retail): 17 malls across India", "Brookfield India REIT: Barclays, Wipro tenants"],
    fundRatings: [{ rating: "Listed commercial RE assets", pct: 90, color: "bg-blue-500" }, { rating: "Cash / Liquid instruments", pct: 10, color: "bg-muted" }],
    borrowerRatings: "REIT tenants are predominantly blue-chip multinationals with long-term leases (9–15 years with 3-year lock-ins). Key risk: tech sector retrenchments reduce office demand.",
    exampleFundsOrIssuers: ["Embassy Office Parks REIT (NSE: EMBASSY)", "Mindspace Business Parks REIT (NSE: MINDSPACE)", "Brookfield India Real Estate Trust (NSE: BIRET)", "Nexus Select Trust REIT (NSE: NEXUS)"],
    suitableFor: "Investors seeking stable real estate income with exchange liquidity",
    keyFeatures: ["Mandatory 90% distribution", "Grade-A commercial real estate exposure", "Inflation-linked rent escalations", "SEBI regulated"],
    taxSummary: "Mixed: Interest+dividend at slab (75%); amortization tax-free (15%); LTCG 10% on unit sale after 36M",
    regime: "SEBI REIT Regulations, 2014",
  },
  {
    id: "invit",
    name: "InvITs (Infrastructure Investment Trusts)",
    category: "alternative", subcategory: "SEBI-Regulated Listed Trust",
    description: "Listed trusts owning operational infrastructure — toll roads, power transmission, gas pipelines, renewable energy. Higher yield than REITs with regulatory revenue visibility.",
    yieldMin: 9.0, yieldMax: 11.5, yieldLabel: "Distribution Yield",
    taxComponents: [
      { name: "Interest Component", proportion: 50, taxType: "slab", description: "Pass-through interest from project SPVs — taxed at investor's slab rate." },
      { name: "Dividend Component", proportion: 25, taxType: "slab", description: "Dividends from SPVs — taxed at slab rate." },
      { name: "Return of Capital", proportion: 15, taxType: "exempt", description: "Amortization — not taxable, reduces cost basis." },
      { name: "Capital Gains (on unit sale)", proportion: 10, taxType: "ltcg10", description: "LTCG at 10% after 36 months. STCG at slab before 36 months." },
    ],
    minInvestment: "1 unit (≈₹100–150)", lockIn: "None (listed)", liquidity: "medium", risk: "medium",
    riskProfile: "Medium. Revenue visibility strong for operational assets (NHAI tolls, regulated power tariffs). Key risk: traffic volume, regulatory tariff changes, high project leverage.",
    riskDrivers: ["Traffic volume risk for toll roads", "Regulatory tariff revision risk", "High project-level debt (rising rates squeeze cash)", "Management quality"],
    strategy: "Acquire and operate infrastructure concessions. Most distributions come from project-level cash flows. SEBI allows project-level leverage up to 49% of asset value.",
    typicalBorrowers: ["IRB InvIT: NH48, NH3, NH8 toll roads (NHAI)", "India Grid Trust: Sterlite Power transmission (PGCIL-regulated)", "PowerGrid InvIT: PGCIL transmission assets", "Virescent: Solar/wind assets with PPAs"],
    fundRatings: [{ rating: "Operational infra (regulated/concession revenue)", pct: 90, color: "bg-blue-500" }, { rating: "Cash / Liquid buffer", pct: 10, color: "bg-muted" }],
    borrowerRatings: "Project-level debt typically AA or above (backed by NHAI/PGCIL concessions). Government/regulator as counter-party for revenue makes default probability very low on operational assets.",
    exampleFundsOrIssuers: ["IRB InvIT Fund (NSE: IRB)", "India Grid Trust InvIT (NSE: INDIGRID)", "PowerGrid Infrastructure InvIT (NSE: POWRINVIT)", "Highways Infrastructure Trust (private)"],
    suitableFor: "Long-term income investors; family offices; infrastructure yield seeker",
    keyFeatures: ["Higher yield than REITs (9–11%)", "Government/regulator as revenue counter-party", "SEBI regulated", "Can grow via asset drop-downs from sponsors"],
    taxSummary: "Mixed: Interest+dividend at slab (75%); amortization tax-free (15%); LTCG 10% after 36M",
    regime: "SEBI InvIT Regulations, 2014",
  },
  {
    id: "at1-bonds",
    name: "AT1 / Perpetual Bonds (Bank Bonds)",
    category: "alternative", subcategory: "Regulatory Capital Instrument",
    description: "Additional Tier 1 bonds issued by banks under Basel III to meet regulatory capital requirements. No fixed maturity (perpetual), callable after 5 years. High coupon with unique bail-in risk.",
    yieldMin: 9.0, yieldMax: 12.0, yieldLabel: "Yield to Call",
    taxComponents: [
      { name: "Coupon / Interest", proportion: 85, taxType: "slab", description: "Semi-annual coupon taxed at slab rate. TDS @ 10% by issuer." },
      { name: "Capital Gains (on sale)", proportion: 15, taxType: "ltcg10", description: "Listed AT1 bonds held > 12 months: 10% LTCG. < 12 months: STCG at slab." },
    ],
    minInvestment: "₹10 lakh (minimum lot for institutional; ₹1,000 face value on BSE/NSE)", lockIn: "None (listed) but illiquid", liquidity: "low", risk: "medium-high",
    riskProfile: "Medium-to-high. Basel III mandates that AT1 bonds can be written down to zero or converted to equity if the bank's Common Equity Tier 1 (CET1) ratio falls below a trigger level (typically 5.5–6.125%). This is the 'bail-in' risk. RBI used this in 2021 when YES Bank AT1 bonds (₹8,415 Cr) were written down to zero — wiping out all holders. SEBI subsequently mandated these cannot be sold to retail investors (only to qualified investors).",
    riskDrivers: ["Bail-in risk: write-down to zero if bank's CET1 falls below trigger", "Extension risk: bank may skip call date and not redeem", "Liquidity risk: thin secondary market", "Regulatory risk: RBI can invoke write-down without court approval", "Dividend stopper: if bank skips dividend, AT1 coupon may also be skipped"],
    strategy: "Banks issue AT1 bonds to shore up regulatory capital (Tier 1). Higher coupon than senior bonds (150–300 bps premium). Callable after 5 years — market prices assume this call. If call is skipped, yield falls significantly. Best approach: buy only AT1 bonds of the strongest banks (SBI, HDFC Bank, ICICI) where bail-in risk is near-zero.",
    typicalBorrowers: ["SBI AT1 Bonds (9.0–9.5% — safest)", "HDFC Bank Perpetual Bonds (9.0–9.5%)", "ICICI Bank AT1 Bonds (9.2–9.8%)", "Axis Bank AT1 Bonds (9.5–10.0%)", "Avoid: AT1 bonds of mid-sized/stressed banks"],
    fundRatings: [{ rating: "SBI / HDFC Bank (AAA/AA+)", pct: 40, color: "bg-emerald-500" }, { rating: "Large private banks (AA)", pct: 35, color: "bg-yellow-500" }, { rating: "Mid-size / SFB banks (A+ and below)", pct: 25, color: "bg-red-500" }],
    borrowerRatings: "Rating agencies rate AT1 bonds 1–3 notches below the bank's senior bond rating to reflect bail-in risk. SBI's AT1 bonds are rated AA+ (vs SBI's AAA senior rating). Always check the AT1-specific rating, not the bank's main rating. YES Bank AT1 bonds were AA- rated when written down to zero.",
    exampleFundsOrIssuers: ["SBI Perpetual Bond (ISIN: INE062A08017)", "HDFC Bank AT1 Bond", "ICICI Bank Perpetual Bonds", "Mutual funds with AT1 exposure: Kotak Banking & PSU (has limited AT1)", "Note: Retail investors cannot buy directly; must be QIB/HNI via debt market"],
    suitableFor: "Sophisticated HNIs and family offices; only for banks with very strong capital ratios; small allocation within debt portfolio",
    keyFeatures: ["150–300 bps premium over senior bank bonds", "Perpetual but callable after 5 years", "Bail-in risk: can be written down to zero by RBI", "SEBI restricts direct retail purchase — via secondary market or debt funds only", "YES Bank 2021 write-down: ₹8,415 Cr wiped out"],
    taxSummary: "Coupon at slab; LTCG 10% if listed & held >12M; TDS @ 10%",
    regime: "RBI Basel III Capital Regulations; SEBI (Issue and Listing of Non-Convertible Securities) Regulations",
  },
  {
    id: "venture-debt",
    name: "Venture Debt Funds",
    category: "alternative", subcategory: "Category II AIF",
    description: "Private credit funds lending to VC/PE-backed startups at 12–16% interest, often with equity warrants for upside participation.",
    yieldMin: 14.0, yieldMax: 20.0, yieldLabel: "Net XIRR (interest + warrant)",
    taxComponents: [
      { name: "Interest (pass-through)", proportion: 75, taxType: "slab", description: "Category II AIF pass-through: interest flows to investors and is taxed at their slab rate." },
      { name: "Equity Warrant Gains", proportion: 25, taxType: "ltcg10", description: "Warrant gains taxed at 10% LTCG if held >24 months (listed) or at slab if unlisted." },
    ],
    minInvestment: "₹1 Crore (SEBI minimum)", lockIn: "3–5 years", liquidity: "low", risk: "high",
    riskProfile: "High. Startups are inherently risky borrowers — default rates of 5–15% across portfolios. Good managers achieve 15–20% net XIRR; poor managers may return less than 12%.",
    riskDrivers: ["Startup failure / inability to raise next equity round", "VC funding winter: if equity dries up, startups can't repay", "Concentration: 1–2 large defaults hurt significantly", "Warrant valuation: illiquid and hard to value"],
    strategy: "Lend ₹5–50 Cr to VC-backed companies between equity rounds at 12–16% interest + warrants. Typical terms: 12–24 month tenure, monthly interest, bullet principal. Warrants give upside if startup succeeds.",
    typicalBorrowers: ["Series B–D startups (post-PMF, pre-profitability)", "Consumer tech (food, health, edtech)", "B2B SaaS, Fintech, D2C brands", "Past examples: Zomato, Razorpay, Meesho, CureFit"],
    fundRatings: [{ rating: "Unrated startups (Series B–D)", pct: 80, color: "bg-red-500" }, { rating: "Mature stage (Series D+)", pct: 20, color: "bg-orange-500" }],
    borrowerRatings: "Startups are unrated. Creditworthiness assessed by fund manager based on VC backing quality, revenue growth, burn rate, cash runway, and founder credibility.",
    exampleFundsOrIssuers: ["Trifecta Capital Fund I, II, III", "Alteria Capital Fund I, II", "InnoVen Capital (Temasek/UOB backed)", "BlackSoil Venture Debt", "Stride Ventures Fund I, II"],
    suitableFor: "UHNIs and family offices with startup ecosystem exposure; diversifier alongside PE/VC equity funds",
    keyFeatures: ["12–16% interest + warrant kicker", "Secured by negative pledge", "Pass-through tax for Category II AIF", "SEBI regulated"],
    taxSummary: "Interest at slab (pass-through); warrant gains as LTCG 10% or slab (listing status dependent)",
    regime: "Category II AIF — SEBI (Alternative Investment Funds) Regulations, 2012",
  },
  {
    id: "performing-credit",
    name: "Performing Credit / Private Credit Funds",
    category: "alternative", subcategory: "Category II AIF",
    description: "Private credit funds targeting mid-market Indian companies with secured structured credit. Pure debt strategy with 1st/2nd lien on assets.",
    yieldMin: 13.0, yieldMax: 17.0, yieldLabel: "Net XIRR",
    taxComponents: [
      { name: "Interest (pass-through)", proportion: 95, taxType: "slab", description: "Pure debt AIF: 95%+ return is interest income, taxed at investor's slab as pass-through." },
      { name: "Processing Fees (shared)", proportion: 5, taxType: "slab", description: "Fee income shared with investors — taxed as income at slab rate." },
    ],
    minInvestment: "₹1 Crore", lockIn: "3–4 years", liquidity: "low", risk: "medium-high",
    riskProfile: "Medium-to-high. Lower than venture debt because borrowers are established companies with hard asset security. First-lien security provides recovery of 50–90% in default scenarios.",
    riskDrivers: ["Borrower credit deterioration", "Sector concentration (real estate, infra)", "Illiquidity: no secondary exit for 3–4 years", "Economic slowdown impacting borrower cash flows"],
    strategy: "Originate senior secured loans to mid-market companies at 13–18% interest. Typical loan: ₹100–500 Cr, 3–4 year tenure. Security: first lien on assets, pledge of promoter shares, personal guarantee.",
    typicalBorrowers: ["Mid-market manufacturing (auto ancillaries, chemicals, packaging)", "Renewable energy (solar/wind with PPAs)", "Healthcare (hospital chains)", "Real estate developers (structured finance)", "Pre-IPO bridge financing"],
    fundRatings: [{ rating: "Investment grade equivalent (BB–BBB, internal)", pct: 60, color: "bg-yellow-500" }, { rating: "Unrated mid-market (manager assessed)", pct: 35, color: "bg-orange-500" }, { rating: "Special situations", pct: 5, color: "bg-red-500" }],
    borrowerRatings: "Most mid-market borrowers are unrated. Fund managers conduct proprietary credit assessment. Good managers maintain loan-to-value below 60–70%. Top managers: Vivriti, Northern Arc, Arka, Stride, Incred, Piramal Finance.",
    exampleFundsOrIssuers: ["Vivriti Capital Performing Credit Fund", "Northern Arc Investment Managers", "Arka Fincap (Muthoot Group)", "Stride Ventures Performing Credit", "Blacksoil Capital", "Incred Capital"],
    suitableFor: "Family offices seeking 13–17% secured yields; 3–4 year lockup acceptable",
    keyFeatures: ["1st/2nd lien security on assets", "15–25 diversified borrower portfolio", "Monthly/quarterly distributions", "Pass-through AIF tax — no fund-level tax leakage"],
    taxSummary: "100% interest income at slab rate (pass-through Category II AIF)",
    regime: "Category II AIF — SEBI (Alternative Investment Funds) Regulations, 2012",
  },
  {
    id: "high-yield-ncd",
    name: "Listed High Yield NCDs / Bonds",
    category: "alternative", subcategory: "Non-Convertible Debentures",
    description: "Listed debentures from BBB-to-AA rated companies offering yield premiums of 200–500 bps over AAA bonds. Traded on BSE/NSE but secondary market is thin.",
    yieldMin: 10.0, yieldMax: 13.0, yieldLabel: "Yield to Maturity",
    taxComponents: [
      { name: "Coupon / Interest", proportion: 80, taxType: "slab", description: "Periodic coupon taxed at slab. TDS @ 10% deducted by issuer." },
      { name: "Capital Gains (listed, >12M)", proportion: 20, taxType: "ltcg10", description: "Sold after 12 months on exchange: 10% LTCG. Within 12 months: STCG at slab." },
    ],
    minInvestment: "₹1,000 (face value of 1 debenture)", lockIn: "None (listed but illiquid)", liquidity: "medium", risk: "medium-high",
    riskProfile: "Medium-to-high. Higher yield means higher credit risk. Even AA- rated companies can face distress. Liquidity on exchange is poor — bid-ask spreads can be 50–100 bps.",
    riskDrivers: ["Credit default risk from lower-rated issuers", "Illiquidity on secondary market", "Rating downgrade during holding period", "Promoter governance risk"],
    strategy: "Buy and hold to maturity. Best approach: buy at primary issue for full yield; hold to maturity to avoid mark-to-market. Platforms: IndiaBonds, GoldenPi, Wint Wealth.",
    typicalBorrowers: ["NBFCs: Muthoot Finance (AA+), Manappuram (AA), IIFL Finance (AA-)", "Real estate: Prestige, Phoenix (BBB+ to AA-)", "Small Finance Banks (AA-rated bonds)", "Mid-size manufacturing companies"],
    fundRatings: [{ rating: "AA / AA-", pct: 40, color: "bg-yellow-500" }, { rating: "A+ / A", pct: 40, color: "bg-orange-500" }, { rating: "BBB / Below", pct: 20, color: "bg-red-500" }],
    borrowerRatings: "Rated by CRISIL, ICRA, CARE, India Ratings. Read the full credit rating rationale — focus on 'key rating sensitivities'. Prefer secured NCDs over unsecured.",
    exampleFundsOrIssuers: ["Muthoot Finance NCD (AA+)", "Manappuram Finance NCD (AA)", "IIFL Finance NCD (AA-)", "Tata Capital Housing NCD (AAA)", "L&T Finance NCD (AA+)"],
    suitableFor: "Yield-seeking investors who can analyse credit; hold-to-maturity preferred",
    keyFeatures: ["Higher yield for credit premium", "Listed on BSE/NSE", "CRISIL/ICRA rated — read full rationale", "Prefer secured over unsecured NCDs"],
    taxSummary: "Coupon at slab; capital gains 10% LTCG if listed & held >12M",
    regime: "SEBI (Issue and Listing of Non-Convertible Securities) Regulations, 2021",
  },
  {
    id: "distressed-debt",
    name: "Special Situations / Distressed Debt Funds",
    category: "alternative", subcategory: "Category II AIF",
    description: "AIFs investing in stressed, NPA, or NCLT-admitted assets at deep discounts to face value. Very high potential returns (20–35% XIRR) with commensurately high risk of principal loss. Requires deep expertise.",
    yieldMin: 18.0, yieldMax: 35.0, yieldLabel: "Target Net XIRR",
    taxComponents: [
      { name: "Interest / Coupon Recovery", proportion: 60, taxType: "slab", description: "Interest recovered from restructured assets — pass-through, taxed at slab for investors." },
      { name: "Capital Gains on Asset Sale", proportion: 40, taxType: "ltcg10", description: "Gains from resolution of assets (NCLT/sale): LTCG 10% if held >24 months, else slab rate." },
    ],
    minInvestment: "₹1 Crore (SEBI minimum for AIF)", lockIn: "5–8 years (close-ended)", liquidity: "low", risk: "high",
    riskProfile: "Very high. Investing in companies in financial distress — NCLT resolution, NPA pools, and stressed balance sheets. Principal loss of 20–50% is possible if resolution fails. IBC process can take 3–7 years. Returns are asymmetric: either 0 or very high (3–5x MOIC). Not suitable for any investor who cannot afford to lose the entire investment.",
    riskDrivers: ["Resolution failure — asset written off to zero in liquidation", "NCLT/IBC process delays (3–7 years)", "Promoter litigation and stay orders", "Asset deterioration during resolution (working capital collapse)", "Regulatory changes to IBC framework", "Competition from other ARCs and investors (bid-up prices)"],
    strategy: "Acquire stressed loans from banks (NPA portfolios), invest in NCLT-admitted companies, buy bonds of distressed firms at 40–60% of face value. Profit from recovery through resolution plan, asset sale, or debt restructuring. Requires dedicated legal team and operational expertise to manage resolution.",
    typicalBorrowers: ["NCLT-admitted companies (IBC resolution process)", "Banks' NPA portfolios (mid-market loans)", "Stressed real estate developers", "Over-leveraged infrastructure companies", "Distressed MSME pools"],
    fundRatings: [{ rating: "Distressed / NPA (sub-investment grade)", pct: 80, color: "bg-red-500" }, { rating: "Near-distressed (CCC equivalent)", pct: 20, color: "bg-orange-500" }],
    borrowerRatings: "Borrowers are by definition in financial distress — rated D (Default) or NPA. The fund's return depends on recovery from resolution, not creditworthiness. Deep credit and legal due diligence is essential. ARCs (Edelweiss ARC, JM Financial ARC, Arcil) compete in this space.",
    exampleFundsOrIssuers: ["Edelweiss Special Opportunities Fund", "JM Financial Credit Solutions", "Kotak Special Situations Fund", "Piramal Capital Special Situations", "AION Capital Partners (India-focused special situations)"],
    suitableFor: "Sophisticated family offices with very long time horizon; 5% allocation maximum; full capital loss risk must be accepted",
    keyFeatures: ["20–35% XIRR target — highest in debt space", "NCLT/IBC expertise critical for manager selection", "5–8 year fund lifecycle", "Illiquid — no secondary market", "Principal loss risk is real and significant"],
    taxSummary: "Interest recovery at slab; capital gains on asset resolution at LTCG 10% (>24M) or slab",
    regime: "Category II AIF; Insolvency and Bankruptcy Code 2016; SEBI AIF Regulations",
  },
  {
    id: "securitised-debt",
    name: "Securitised Debt / Pass-Through Certificates (PTCs)",
    category: "alternative", subcategory: "Securitisation",
    description: "Pools of MFI/NBFC loans packaged into tradeable securities (PTCs). Investors receive periodic cash flows from the underlying loan pool. High yield with pool-level credit support.",
    yieldMin: 10.0, yieldMax: 14.0, yieldLabel: "Yield to Maturity",
    taxComponents: [
      { name: "Pass-Through Interest", proportion: 85, taxType: "slab", description: "Interest from the underlying loan pool passed through to PTC holders — taxed at slab rate." },
      { name: "Capital Gains (on sale)", proportion: 15, taxType: "ltcg10", description: "If sold before maturity: LTCG at 10% if listed and held >12 months." },
    ],
    minInvestment: "₹1 lakh (institutional minimum; retail via debt MFs only)", lockIn: "12–36 months (pool tenure)", liquidity: "low", risk: "medium",
    riskProfile: "Medium. Credit risk is on the underlying borrower pool (microfinance, vehicle loans, home loans), not a single entity. Senior tranche PTCs have first claim on principal/interest — buffer provided by junior tranches (subordination). Senior tranche of an MFI pool typically rated AA/AA+ due to credit enhancement.",
    riskDrivers: ["Borrower default risk from the underlying pool (MFI, vehicle, home loans)", "Servicer risk (NBFC managing collections must remain solvent)", "Prepayment risk (borrowers repay early — lowers yield)", "Concentration in specific geographies (flood/drought increases regional defaults)", "COVID-type events that freeze MFI collections"],
    strategy: "NBFCs/MFIs originate loans, pool them, and sell the pool to a Special Purpose Entity (SPE). SPE issues PTCs (senior and junior tranches). Senior tranche buyers (pension funds, MFs, HNIs) receive regular pass-through of principal + interest. Junior tranche acts as first-loss buffer. Rated PTCs provide transparency on credit quality.",
    typicalBorrowers: ["MFI (microfinance) loan pools: Bandhan, Creditaccess Grameen, Spandana", "Vehicle finance pools: Shriram Transport, Mahindra Finance, Chola Finance", "Home loan pools: Aavas Financiers, Home First Finance", "Gold loan pools: Muthoot, Manappuram", "MSME loan pools: AU SFB, Ugro Capital"],
    fundRatings: [{ rating: "Senior tranche: AA / AA+ (credit enhanced)", pct: 70, color: "bg-emerald-500" }, { rating: "Mezzanine tranche: A+/A", pct: 20, color: "bg-yellow-500" }, { rating: "Junior/Equity tranche (first loss)", pct: 10, color: "bg-red-500" }],
    borrowerRatings: "Senior PTC ratings reflect credit enhancement from subordination. The underlying borrowers are typically individuals (MFI women borrowers, vehicle buyers, home buyers) whose individual creditworthiness varies widely but pool-level performance is statistically predictable. COVID-19 demonstrated this risk when MFI collections collapsed in 2020.",
    exampleFundsOrIssuers: ["Northern Arc (originator/arranger of MFI PTCs)", "Vivriti Capital PTCs", "Incred Capital securitisation products", "Mutual funds holding PTCs: certain debt MFs invest in PTCs as part of their portfolio", "ICICI Bank, HDFC Bank (major PTC investors institutionally)"],
    suitableFor: "HNIs and family offices seeking diversified credit exposure; understanding of underlying pool required; via debt MFs for retail investors",
    keyFeatures: ["Pool-level credit diversification reduces single-name risk", "Credit enhancement through subordination — senior tranche protected", "Regular principal + interest pass-through", "SEBI RBI regulated securitisation framework", "COVID showed MFI pool performance can be severely stressed"],
    taxSummary: "Pass-through interest at slab; capital gains LTCG 10% if listed and sold after 12M",
    regime: "RBI Securitisation Guidelines 2021; SEBI (Issue and Listing of Securitised Debt Instruments) Regulations",
  },
  {
    id: "lrd",
    name: "Lease Rental Discounting (LRD)",
    category: "alternative", subcategory: "Structured Real Estate Finance",
    description: "Loans against rental receivables of commercial properties (offices, malls, warehouses). The rental cash flow from blue-chip tenants is the primary repayment source — structured like an annuity.",
    yieldMin: 10.0, yieldMax: 12.5, yieldLabel: "Yield / XIRR",
    taxComponents: [
      { name: "Interest Income", proportion: 100, taxType: "slab", description: "Interest from LRD lending — taxed at slab. Available via AIFs or directly structured with banks/NBFCs." },
    ],
    minInvestment: "₹50 lakh–₹5 Crore (directly; via AIF at ₹1 Cr)", lockIn: "3–8 years (matches rental tenure)", liquidity: "low", risk: "medium",
    riskProfile: "Medium. Credit risk is effectively on the anchor tenant (large corporate paying rent), not the property owner. If Infosys/TCS/Google is the tenant, the effective credit quality is AA+ or above — much better than the real estate developer's own credit. Risk escalates if tenant vacates before loan maturity.",
    riskDrivers: ["Tenant vacating before loan maturity — rental cash flow disappears", "Tenant credit deterioration (especially in economic downturns)", "Property valuation decline (affects collateral coverage)", "Real estate developer defaults on other obligations (creates legal complications)", "Interest rate risk if floating rate LRD"],
    strategy: "A commercial property owner (developer or REIT) raises a loan from a bank/NBFC/HNI against future rental receivables. The lender gets an assignment of rentals (first charge on rental income from specific tenants). Loan repayment is structured as EMIs matching rental cash flows. Property and lease agreement serve as additional security.",
    typicalBorrowers: ["Office park owners leasing to IT/BFSI companies", "Mall owners with anchor tenants (Reliance Retail, D-Mart, PVR)", "Warehouse/logistics park owners leasing to e-commerce companies (Amazon, Flipkart)", "Hotel properties with long-term management contracts"],
    fundRatings: [{ rating: "Anchor tenant: AA and above (typical)", pct: 65, color: "bg-emerald-500" }, { rating: "A+ / A rated tenants", pct: 25, color: "bg-yellow-500" }, { rating: "Below A (avoid)", pct: 10, color: "bg-orange-500" }],
    borrowerRatings: "Focus on the anchor tenant's credit quality, not just the property developer. Best LRD deals have AAA/AA+ tenants (Infosys, Wipro, TCS, HDFC Bank) on long leases (9–15 years) with limited exit clauses. Title clearance and legal due diligence on the property is essential.",
    exampleFundsOrIssuers: ["Structured by: HDFC Capital, Piramal Capital, Kotak Mahindra Bank (private)", "Via AIFs: Piramal Capital & Housing Finance LRD Fund, Tata Capital Real Estate Debt Fund", "Institutional buyers: Insurance companies, pension funds are the primary investors", "Platform: HDFC Property Fund, ASK Property Fund"],
    suitableFor: "Family offices seeking real estate yield without equity risk; stable income from blue-chip tenant cash flows; 3–8 year horizon",
    keyFeatures: ["Effective credit quality linked to blue-chip tenant, not developer", "Rental cash flow is the primary repayment — predictable", "Property + rental assignment as dual security", "10–12.5% yield for high-quality anchor tenants"],
    taxSummary: "100% interest income at slab rate",
    regime: "RBI Guidelines on Loan Against Lease Rentals; SEBI AIF Regulations (if via AIF structure)",
  },
  {
    id: "real-estate-debt",
    name: "Real Estate Debt Funds",
    category: "alternative", subcategory: "Category II AIF",
    description: "AIFs providing senior/mezzanine debt to real estate developers for under-construction residential and commercial projects. High yield but illiquid, with meaningful developer credit and construction risk.",
    yieldMin: 16.0, yieldMax: 22.0, yieldLabel: "Target Net XIRR",
    taxComponents: [
      { name: "Interest Income (pass-through)", proportion: 90, taxType: "slab", description: "Predominantly interest income — Category II AIF pass-through, taxed at investor's slab." },
      { name: "Equity-linked / Fee income", proportion: 10, taxType: "slab", description: "Arrangement fees, upside participation — treated as income at slab." },
    ],
    minInvestment: "₹1 Crore (SEBI AIF minimum)", lockIn: "4–6 years", liquidity: "low", risk: "high",
    riskProfile: "High. Real estate development carries inherent construction risk, sales velocity risk, regulatory risk (RERA compliance), and developer financial health risk. Several real estate debt funds faced issues during 2018–2022 as real estate sector underwent a structural correction. RERA (2017) improved creditor rights significantly.",
    riskDrivers: ["Construction delay or cost overrun", "Slow project sales — developer unable to service debt", "Developer diverting funds to other projects", "RERA registration and compliance issues", "Land title disputes", "Interest rates: rising rates increase developer burden"],
    strategy: "Fund provides senior secured debt (first charge on land/project assets) or mezzanine debt to residential/commercial developers. Debt is typically backed by: first charge on project land, assignment of future receivables (home buyer payments), promoter personal guarantee. Returns come from quarterly interest payments and principal repayment on project completion.",
    typicalBorrowers: ["Tier-1 residential developers: Godrej Properties, Prestige, Sobha, Brigade", "Commercial developers (office/retail): DLF, Navi Mumbai developers", "Tier-2 city residential projects in cities with strong demand", "Avoid: Developers with multiple stressed projects, low promoter equity contribution"],
    fundRatings: [{ rating: "Tier-1 developers with strong presales (internal AA equivalent)", pct: 40, color: "bg-yellow-500" }, { rating: "Mid-tier developers (internal A/BBB equivalent)", pct: 40, color: "bg-orange-500" }, { rating: "Stressed/Special situations", pct: 20, color: "bg-red-500" }],
    borrowerRatings: "Real estate developers are generally not externally rated. Fund manager's proprietary underwriting is critical. Key metrics: pre-sales coverage (loan amount vs contracted receivables should be 1.5–2x), land ownership (free from encumbrances), promoter equity (min 20–25% contribution), RERA registration status.",
    exampleFundsOrIssuers: ["Piramal Fund Management Real Estate Debt", "Motilal Oswal Real Estate Fund (IREF)", "ASK Real Estate Special Opportunities Fund", "Kotak Real Estate Fund", "HDFC Capital Affordable Real Estate Fund"],
    suitableFor: "Family offices with real estate sector knowledge; willing to accept illiquidity for 16–22% XIRR; max 10% of portfolio",
    keyFeatures: ["16–22% XIRR target from quality projects", "Senior secured position — first charge on land/assets", "RERA 2017 strengthened creditor rights significantly", "Quarterly interest distributions (on performing loans)", "4–6 year fund lifecycle — illiquid"],
    taxSummary: "90% interest at slab (pass-through AIF); balance as income at slab",
    regime: "Category II AIF — SEBI Regulations; RERA 2016",
  },
  {
    id: "mld",
    name: "Market Linked Debentures (MLDs)",
    category: "alternative", subcategory: "Structured Products",
    description: "Returns linked to a market index. Post-October 2023 Finance Act amendment, all MLD gains taxed at slab rate — significantly reducing their primary appeal.",
    yieldMin: 9.0, yieldMax: 12.0, yieldLabel: "Indicative Gross Yield",
    taxComponents: [
      { name: "All gains (post Oct 2023)", proportion: 100, taxType: "slab", description: "Finance Act 2023: all MLD gains now taxed as STCG at slab rate regardless of holding period. Prior to Oct 2023, MLDs offered 10% LTCG after 12 months — this benefit is removed." },
    ],
    minInvestment: "₹10 Lakh", lockIn: "1–3 years", liquidity: "low", risk: "medium",
    riskProfile: "Medium. Return is market-linked. Issuer credit risk also applies. The Oct 2023 tax change removed their primary advantage — now mostly of historical relevance.",
    riskDrivers: ["Market index underperformance", "Issuer credit risk (NBFC)", "Tax treatment worsened dramatically Oct 2023", "Illiquid — no premature exit"],
    strategy: "Principal invested in AAA bonds (capital protection) + residual buys index options (upside). Post-Oct 2023 tax change, most issuers stopped new issuances.",
    typicalBorrowers: ["Issued by NBFCs: Edelweiss, Bajaj Finance, IIFL, Piramal", "Returns linked to: Nifty 50 / G-Sec index"],
    fundRatings: [{ rating: "Issuer: AAA–AA rated NBFCs", pct: 70, color: "bg-yellow-500" }, { rating: "Market-linked derivative component", pct: 30, color: "bg-blue-500" }],
    borrowerRatings: "Evaluate issuer's own credit quality. Post Oct 2023 tax change, MLDs have lost most appeal. Most wealth managers no longer recommend them.",
    exampleFundsOrIssuers: ["Edelweiss MLD", "Bajaj Finance MLD", "Note: most issuers have stopped new issuances post Oct 2023"],
    suitableFor: "Very limited use cases post-Oct 2023; mostly historical relevance",
    keyFeatures: ["Tax advantage REMOVED Oct 2023 — now fully at slab", "Illiquid", "Complex structure", "Most new issuances have stopped"],
    taxSummary: "100% at slab rate (LTCG benefit removed Oct 2023)",
    regime: "Post Finance Act 2023 (Oct 1, 2023 onwards)",
  },
  {
    id: "p2p",
    name: "P2P Lending Platforms",
    category: "alternative", subcategory: "NBFC-P2P (RBI Regulated)",
    description: "RBI-regulated fintech platforms matching retail lenders with personal/MSME borrowers. High stated yields with real default risk. Net yields after defaults typically 8–10%.",
    yieldMin: 10.0, yieldMax: 14.0, yieldLabel: "Gross Yield (pre-defaults)",
    taxComponents: [
      { name: "Interest Income", proportion: 100, taxType: "slab", description: "All interest income taxed at slab rate. Defaults may be deductible (platform-specific conditions)." },
    ],
    minInvestment: "₹500 per loan (RBI max ₹50L across all P2P)", lockIn: "Until loan maturity (1–36 months)", liquidity: "low", risk: "high",
    riskProfile: "High. Borrowers are subprime/near-prime individuals without formal bank credit. Default rates 3–25% depending on economic conditions. RBI tightened norms in 2024.",
    riskDrivers: ["Borrower default rate (unsecured personal loans to non-prime borrowers)", "Platform suspension risk (RBI action)", "Liquidity: no premature exit once disbursed", "Fraud risk"],
    strategy: "Diversify across 200+ loans at ₹500–₹1,000 each. Reinvest EMI repayments. NBFC-P2P platforms maintain escrow for lender/borrower funds.",
    typicalBorrowers: ["Salaried individuals (personal loans for consumption)", "MSME/self-employed entrepreneurs (working capital)", "First-time credit borrowers (CIBIL 600–720)"],
    fundRatings: [{ rating: "A grade borrowers (low default)", pct: 30, color: "bg-yellow-500" }, { rating: "B/C grade (medium risk)", pct: 45, color: "bg-orange-500" }, { rating: "D/E grade (high risk)", pct: 25, color: "bg-red-500" }],
    borrowerRatings: "Rated by platforms using proprietary models (Bureau score, bank statements). Not externally rated. RBI mandated in 2024 that P2P platforms cannot guarantee returns or offer liquidity products.",
    exampleFundsOrIssuers: ["LenDenClub", "Lendbox", "Faircent", "RupeeCircle", "Note: Cred Mint discontinued 2023; Liquiloans suspended by RBI 2024"],
    suitableFor: "Small allocation (max 2–5% of portfolio) for risk-tolerant investors",
    keyFeatures: ["RBI NBFC-P2P regulated", "Diversify across 200+ loans minimum", "Net yield after defaults: 8–10% typically", "Max ₹50L per lender across all P2P (RBI rule)"],
    taxSummary: "100% interest at slab rate; defaults may be deductible",
    regime: "NBFC-P2P — RBI Master Directions 2017 (amended 2024)",
  },
  {
    id: "invoice-discounting",
    name: "Invoice Discounting / TReDS",
    category: "alternative", subcategory: "Trade Finance",
    description: "Short-term financing (30–120 days) against verified invoices of large corporates. Very short tenure. Credit risk is of the large anchor corporate, not the MSME seller.",
    yieldMin: 10.0, yieldMax: 13.0, yieldLabel: "Annualised Yield",
    taxComponents: [
      { name: "Discount / Interest Income", proportion: 100, taxType: "slab", description: "Discount earned on invoice purchase is interest income — taxed at slab rate." },
    ],
    minInvestment: "₹50,000 per invoice", lockIn: "30–120 days per invoice", liquidity: "low", risk: "medium",
    riskProfile: "Medium. Credit risk is on the large anchor corporate (Tata Motors, ITC, Reliance), not the MSME supplier. This makes it fundamentally different from P2P.",
    riskDrivers: ["Invoice dispute risk: anchor corporate rejects payment", "Platform/marketplace failure", "Concentration in one anchor"],
    strategy: "MSME supplier lists invoice on TReDS (M1xchange, RXIL). Investor buys invoice at discount. At maturity, large corporate pays full invoice value to investor.",
    typicalBorrowers: ["Anchor corporates (the real credit risk): Tata Motors, Mahindra, ITC, Reliance, ONGC, large PSUs", "MSME suppliers: Auto ancillary, FMCG distributors, pharma raw material suppliers"],
    fundRatings: [{ rating: "Anchor: A-rated and above", pct: 75, color: "bg-emerald-500" }, { rating: "Anchor: BBB to A-", pct: 20, color: "bg-yellow-500" }, { rating: "Smaller anchors", pct: 5, color: "bg-orange-500" }],
    borrowerRatings: "Credit quality of anchor corporate matters. TReDS platforms (RBI/SEBI regulated) provide invoice insurance against anchor default. Non-TReDS platforms (Kredx, Vayana) are less regulated.",
    exampleFundsOrIssuers: ["M1xchange (RXIL-backed, promoted by SIDBI/NSE)", "Receivables Exchange of India (RXIL)", "Invoicemart (A.TREDS, Axis Bank)", "KredX (non-TReDS)", "Vayana Network"],
    suitableFor: "Short-term surplus deployment (30–120 days); corporate treasuries; anchor corporate credit exposure at MSME yields",
    keyFeatures: ["Anchor corporate bears the credit risk", "Very short tenure: 30–120 days", "TReDS: SEBI/RBI regulated", "Annualised 10–13% on large corporate credit quality"],
    taxSummary: "100% interest/discount income at slab rate",
    regime: "TReDS: RBI Circular 2015 + SEBI oversight",
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
const SLAB_RATES = [
  { label: "5%", value: 0.05 }, { label: "10%", value: 0.10 },
  { label: "20%", value: 0.20 }, { label: "30%", value: 0.30 },
];
const SURCHARGE_RATES = [
  { label: "None", value: 0 }, { label: "10% (₹50L–1Cr)", value: 0.10 },
  { label: "15% (₹1Cr–2Cr)", value: 0.15 }, { label: "25% (₹2Cr–5Cr)", value: 0.25 },
];
const CESS = 0.04;

function effectiveTaxRate(slab: number, surcharge: number, type: TaxComponent["taxType"]): number {
  if (type === "exempt") return 0;
  if (type === "ltcg10") return 0.10 * (1 + surcharge) * (1 + CESS);
  if (type === "ltcg20") return 0.20 * (1 + surcharge) * (1 + CESS);
  return slab * (1 + surcharge) * (1 + CESS);
}

function calcAfterTaxYield(grossYield: number, product: DebtProduct, slab: number, surcharge: number) {
  return product.taxComponents.reduce((sum, comp) => {
    const rate = effectiveTaxRate(slab, surcharge, comp.taxType);
    return sum + (comp.proportion / 100) * grossYield * (1 - rate);
  }, 0);
}

function fmt(n: number) { return n.toFixed(2); }

const RISK_CONFIG: Record<string, { label: string; color: string }> = {
  "low":         { label: "Low",      color: "text-emerald-400 bg-emerald-400/10 border-emerald-400/30" },
  "low-medium":  { label: "Low–Med",  color: "text-teal-400   bg-teal-400/10   border-teal-400/30"   },
  "medium":      { label: "Medium",   color: "text-amber-400  bg-amber-400/10  border-amber-400/30"  },
  "medium-high": { label: "Med–High", color: "text-orange-400 bg-orange-400/10 border-orange-400/30" },
  "high":        { label: "High",     color: "text-red-400    bg-red-400/10    border-red-400/30"    },
};
const LIQUIDITY_CONFIG: Record<string, { label: string; icon: React.ReactNode }> = {
  "high":   { label: "High",   icon: <Zap className="size-3" /> },
  "medium": { label: "Medium", icon: <Clock className="size-3" /> },
  "low":    { label: "Low",    icon: <AlertTriangle className="size-3" /> },
};
const TAX_TYPE_LABELS: Record<TaxComponent["taxType"], string> = {
  slab: "At slab rate", ltcg10: "10% LTCG", ltcg20: "20% LTCG", stcg_slab: "STCG (slab)", exempt: "EXEMPT",
};

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-2 pt-1">{children}</p>;
}

// ─── Live Funds Section ───────────────────────────────────────────────────────
function fmtReturn(v: number | null) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  return <span className={cn("font-mono font-semibold", v >= 0 ? "text-emerald-400" : "text-red-400")}>{v >= 0 ? "+" : ""}{v.toFixed(2)}%</span>;
}
function fmtNum(v: number | null, suffix = "", dec = 1) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  return <span>{v.toFixed(dec)}{suffix}</span>;
}
function fmtAum(v: number | null) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  if (v >= 100000) return <span>{(v / 100000).toFixed(2)}L Cr</span>;
  if (v >= 1000) return <span>{(v / 1000).toFixed(2)}k Cr</span>;
  return <span>{v.toFixed(2)} Cr</span>;
}

function LiveFundsSection({ categoryId }: { categoryId: string }) {
  const { data, isLoading, isError } = useQuery<{ funds: LiveFund[]; fetchedAt: string }>({
    queryKey: ["debt-category-funds", categoryId],
    queryFn: () => fetch(`/api/debt-research/category-funds?categoryId=${categoryId}`).then(r => r.json()),
    staleTime: 2 * 60 * 60 * 1000,
    retry: 1,
  });

  if (isLoading) return (
    <div className="flex items-center gap-2 py-5 text-muted-foreground text-sm">
      <Loader2 className="size-4 animate-spin" />Fetching live data from mfapi.in…
    </div>
  );
  if (isError || !data?.funds?.length) return (
    <p className="text-xs text-muted-foreground py-2">Live data unavailable — mfapi.in may be slow. Try again shortly.</p>
  );

  const catAvg1y = data.funds.find(f => f.categoryAvgReturn1y != null)?.categoryAvgReturn1y ?? null;
  const asOf = data.fetchedAt ? new Date(data.fetchedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between flex-wrap gap-1">
        <div className="flex items-center gap-1.5 text-xs text-emerald-400">
          <Radio className="size-3" />Live data · {data.funds.length} funds · Source: mfapi.in + Groww
        </div>
        {asOf && <span className="text-[10px] text-muted-foreground">As of {asOf}</span>}
      </div>
      {catAvg1y != null && (
        <p className="text-xs text-muted-foreground px-1">Category avg 1Y: <span className="font-semibold text-foreground">{catAvg1y.toFixed(2)}%</span></p>
      )}
      <div className="rounded-lg border border-border/50 overflow-hidden">
        <div className="overflow-x-auto md:overflow-x-visible">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-20 bg-muted text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Fund</th>
                <th className="px-2 py-2 text-right font-medium">1Y</th>
                <th className="px-2 py-2 text-right font-medium">3Y</th>
                <th className="px-2 py-2 text-right font-medium">5Y</th>
                <th className="px-2 py-2 text-right font-medium">YTM</th>
                <th className="px-2 py-2 text-right font-medium">Dur</th>
                <th className="px-2 py-2 text-right font-medium">AUM</th>
                <th className="px-2 py-2 text-right font-medium">ER</th>
              </tr>
            </thead>
            <tbody>
              {data.funds.map((f, i) => (
                <tr key={f.schemeCode} className={cn("border-t border-border/30", i % 2 !== 0 && "bg-muted/20")}>
                  <td className="px-3 py-2 max-w-[165px]">
                    <div className="font-medium leading-tight truncate" title={f.schemeName}>
                      {f.schemeName.replace(/\s*(Direct|Dir\.?)\s*(Plan\s*[-–]\s*)?Growth\s*$/i, "").replace(/\s*[-–]\s*Growth\s*$/i, "")}
                    </div>
                    {f.fundHouse && <div className="text-muted-foreground text-[10px] truncate">{f.fundHouse}</div>}
                  </td>
                  <td className="px-2 py-2 text-right">{fmtReturn(f.return1y)}</td>
                  <td className="px-2 py-2 text-right">{fmtReturn(f.return3y)}</td>
                  <td className="px-2 py-2 text-right">{fmtReturn(f.return5y)}</td>
                  <td className="px-2 py-2 text-right">{f.ytm != null ? <span className="font-mono">{f.ytm.toFixed(2)}%</span> : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-2 py-2 text-right">{fmtNum(f.modifiedDuration, "y")}</td>
                  <td className="px-2 py-2 text-right">{fmtAum(f.aum)}</td>
                  <td className="px-2 py-2 text-right">{fmtNum(f.expenseRatio, "%", 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[10px] text-muted-foreground">Returns: CAGR for 3Y/5Y, absolute for 1Y. Duration in years.</p>
    </div>
  );
}

// ─── Tabs config ──────────────────────────────────────────────────────────────
const TABS = [
  { id: "plain" as const,         label: "Debt Mutual Funds",             icon: TrendingUp },
  { id: "small-savings" as const, label: "Small Savings & Direct Bonds",  icon: PiggyBank  },
  { id: "alternative" as const,   label: "Alternative Debt Products",     icon: Layers     },
] as const;
type TabId = typeof TABS[number]["id"];

// ─── Main Component ───────────────────────────────────────────────────────────
export default function DebtResearch() {
  const [tab, setTab] = useState<TabId>("plain");
  const [slab, setSlab] = useState(0.30);
  const [surcharge, setSurcharge] = useState(0);
  const [selected, setSelected] = useState<DebtProduct | null>(null);

  const filtered = useMemo(() => PRODUCTS.filter(p => p.category === tab), [tab]);

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Debt Research</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Compare all debt products by after-tax yield, risk profile, and borrower quality
          </p>
        </div>
        {/* Tax bracket */}
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="pt-4 pb-3 px-4">
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-2">Your Tax Profile</p>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Income Tax Slab</p>
                <div className="flex gap-1">
                  {SLAB_RATES.map(r => (
                    <button key={r.value} onClick={() => setSlab(r.value)}
                      className={cn("px-2.5 py-1 rounded text-xs font-medium border transition-colors",
                        slab === r.value ? "bg-primary text-primary-foreground border-primary"
                          : "border-border text-muted-foreground hover:text-foreground hover:border-primary/50")}>
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
              <Separator orientation="vertical" className="h-10 hidden sm:block" />
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Surcharge</p>
                <Select value={String(surcharge)} onValueChange={v => setSurcharge(Number(v))}>
                  <SelectTrigger className="h-7 text-xs w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SURCHARGE_RATES.map(r => <SelectItem key={r.value} value={String(r.value)}>{r.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="text-center px-3 py-1.5 rounded-lg bg-background border">
                <p className="text-xs text-muted-foreground">Effective Rate</p>
                <p className="text-base font-bold text-primary">{fmt(slab * (1 + surcharge) * (1 + CESS) * 100)}%</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 flex-wrap">
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={cn("flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium border transition-colors",
              tab === t.id ? "bg-primary text-primary-foreground border-primary"
                : "border-border text-muted-foreground hover:text-foreground")}>
            <t.icon className="size-3.5" />
            {t.label}
          </button>
        ))}
        {tab === "alternative" && (
          <Badge variant="outline" className="text-amber-400 border-amber-400/40 bg-amber-400/10 text-xs">Min ₹1L–₹1Cr</Badge>
        )}
      </div>

      {/* Notice banners */}
      {tab === "plain" && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/25">
          <Info className="size-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
          <p className="text-amber-900 dark:text-amber-100 text-xs leading-relaxed">
            <strong className="text-amber-700 dark:text-amber-300">Post April 1, 2023:</strong> All debt mutual fund gains are taxed at the investor's income slab rate — LTCG and indexation benefits have been removed. Click any row for risk profile, borrower quality, and live fund data.
          </p>
        </div>
      )}
      {tab === "small-savings" && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25">
          <Info className="size-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
          <p className="text-emerald-900 dark:text-emerald-100 text-xs leading-relaxed">
            Small savings rates are declared by the Ministry of Finance quarterly. Rates shown are current as of Q1 FY2025–26. <strong className="text-emerald-700 dark:text-emerald-300">PPF and SSY are EEE</strong> — fully tax-free at all stages.
          </p>
        </div>
      )}
      {tab === "alternative" && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-blue-500/10 border border-blue-500/25">
          <Info className="size-4 text-blue-600 dark:text-blue-300 mt-0.5 shrink-0" />
          <p className="text-blue-900 dark:text-blue-100 text-xs leading-relaxed">
            Alternative products have complex tax structures and higher risk. XIRR figures are indicative. Click any row for full strategy, borrower profile, and credit rating breakdown.
          </p>
        </div>
      )}

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto md:overflow-x-visible">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-20 bg-card">
                <tr className="border-b border-border/60 text-xs text-muted-foreground">
                  <th className="px-4 py-3 text-left font-medium">Product</th>
                  <th className="px-3 py-3 text-left font-medium">Type</th>
                  <th className="px-3 py-3 text-right font-medium">Yield / Rate</th>
                  <th className="px-3 py-3 text-right font-medium">After-Tax</th>
                  <th className="px-3 py-3 text-center font-medium">Tax</th>
                  <th className="px-3 py-3 text-center font-medium">Risk</th>
                  <th className="px-3 py-3 text-center font-medium">Liquidity</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {filtered.map(product => {
                  const atMin = calcAfterTaxYield(product.yieldMin, product, slab, surcharge);
                  const atMax = calcAfterTaxYield(product.yieldMax, product, slab, surcharge);
                  const allSlab = product.taxComponents.every(c => c.taxType === "slab");
                  const allExempt = product.taxComponents.every(c => c.taxType === "exempt");
                  const isMixed = product.taxComponents.length > 1;
                  return (
                    <tr key={product.id} onClick={() => setSelected(product)}
                      className="border-b border-border/30 last:border-0 hover:bg-muted/40 transition-colors cursor-pointer group"
                      data-testid={`row-debt-${product.id}`}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-sm">{product.name}</div>
                        <div className="text-xs text-muted-foreground mt-0.5 max-w-xs line-clamp-1">{product.description.split(".")[0]}.</div>
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant="outline" className="text-xs font-normal whitespace-nowrap">{product.subcategory}</Badge>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <span className="font-mono text-sm font-medium">
                          {product.yieldMin === product.yieldMax ? `${product.yieldMin}%` : `${product.yieldMin}–${product.yieldMax}%`}
                        </span>
                        <div className="text-xs text-muted-foreground">{product.yieldLabel}</div>
                      </td>
                      <td className="px-3 py-3 text-right">
                        {allExempt ? (
                          <span className="font-mono text-sm font-bold text-emerald-400">EEE ★</span>
                        ) : (
                          <span className="font-mono text-sm font-bold text-emerald-400">
                            {atMin === atMax ? `${fmt(atMin)}%` : `${fmt(atMin)}–${fmt(atMax)}%`}
                          </span>
                        )}
                        <div className="text-xs text-muted-foreground">post-tax</div>
                      </td>
                      <td className="px-3 py-3 text-center">
                        {allExempt ? (
                          <Badge variant="outline" className="text-xs font-normal text-emerald-400 border-emerald-400/30 bg-emerald-400/10">EEE</Badge>
                        ) : allSlab ? (
                          <Badge variant="outline" className="text-xs font-normal text-orange-400 border-orange-400/30 bg-orange-400/10">Slab</Badge>
                        ) : isMixed ? (
                          <Badge variant="outline" className="text-xs font-normal text-blue-400 border-blue-400/30 bg-blue-400/10">Mixed</Badge>
                        ) : (
                          <Badge variant="outline" className="text-xs font-normal text-violet-400 border-violet-400/30 bg-violet-400/10">LTCG</Badge>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center">
                        <Badge variant="outline" className={cn("text-xs font-normal", RISK_CONFIG[product.risk]?.color)}>
                          {RISK_CONFIG[product.risk]?.label}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span className={cn("inline-flex items-center gap-1 text-xs",
                          product.liquidity === "high" ? "text-emerald-400" : product.liquidity === "medium" ? "text-amber-400" : "text-red-400")}>
                          {LIQUIDITY_CONFIG[product.liquidity]?.icon}
                          {LIQUIDITY_CONFIG[product.liquidity]?.label}
                        </span>
                      </td>
                      <td className="pr-3 py-3">
                        <ChevronRight className="size-4 text-muted-foreground group-hover:text-primary transition-colors" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ── Detail Sheet ─────────────────────────────────────────────────── */}
      <Sheet open={!!selected} onOpenChange={open => { if (!open) setSelected(null); }}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto pb-10">
          {selected && (() => {
            const allExempt = selected.taxComponents.every(c => c.taxType === "exempt");
            const atMin = calcAfterTaxYield(selected.yieldMin, selected, slab, surcharge);
            const atMax = calcAfterTaxYield(selected.yieldMax, selected, slab, surcharge);
            return (
              <>
                <SheetHeader className="pb-4">
                  <div className="flex items-start gap-3">
                    <div className="size-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
                      <Layers className="size-5 text-primary" />
                    </div>
                    <div>
                      <SheetTitle className="text-left leading-tight">{selected.name}</SheetTitle>
                      <p className="text-xs text-muted-foreground mt-0.5">{selected.subcategory} · {selected.regime}</p>
                    </div>
                  </div>
                </SheetHeader>

                <div className="space-y-5">
                  <p className="text-sm text-muted-foreground leading-relaxed">{selected.description}</p>

                  {/* Yield summary */}
                  <div className="grid grid-cols-2 gap-3">
                    <Card className="border-border/50">
                      <CardContent className="pt-3 pb-3 px-4">
                        <p className="text-xs text-muted-foreground mb-1">{selected.yieldLabel}</p>
                        <p className="text-xl font-bold font-mono">
                          {selected.yieldMin === selected.yieldMax ? `${selected.yieldMin}%` : `${selected.yieldMin}–${selected.yieldMax}%`}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">Gross / Pre-tax</p>
                      </CardContent>
                    </Card>
                    <Card className="border-emerald-500/30 bg-emerald-500/5">
                      <CardContent className="pt-3 pb-3 px-4">
                        <p className="text-xs text-muted-foreground mb-1">After-Tax</p>
                        {allExempt ? (
                          <p className="text-xl font-bold font-mono text-emerald-400">EEE ★</p>
                        ) : (
                          <p className="text-xl font-bold font-mono text-emerald-400">
                            {atMin === atMax ? `${fmt(atMin)}%` : `${fmt(atMin)}–${fmt(atMax)}%`}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {allExempt ? "Fully exempt — best tax status" : `At ${fmt(slab * 100)}% slab`}
                        </p>
                      </CardContent>
                    </Card>
                  </div>

                  {/* After-tax table */}
                  {!allExempt && selected.yieldMin !== selected.yieldMax && (
                    <>
                      <SectionHeading>After-Tax at Various Yield Points</SectionHeading>
                      <div className="rounded-lg border border-border/50 overflow-hidden -mt-3">
                        <table className="w-full text-xs">
                          <thead className="sticky top-0 z-20 bg-muted">
                            <tr>
                              <th className="px-3 py-2 text-left font-medium text-muted-foreground">Gross Yield</th>
                              <th className="px-3 py-2 text-right font-medium text-muted-foreground">Tax</th>
                              <th className="px-3 py-2 text-right font-medium text-muted-foreground">After-Tax</th>
                            </tr>
                          </thead>
                          <tbody>
                            {Array.from({ length: 5 }, (_, i) => {
                              const g = selected.yieldMin + (i / 4) * (selected.yieldMax - selected.yieldMin);
                              const at = calcAfterTaxYield(g, selected, slab, surcharge);
                              return (
                                <tr key={i} className="border-t border-border/30">
                                  <td className="px-3 py-2 font-mono">{fmt(g)}%</td>
                                  <td className="px-3 py-2 text-right font-mono text-red-400">−{fmt(g - at)}%</td>
                                  <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-400">{fmt(at)}%</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}

                  {/* Live Fund Data */}
                  {LIVE_DATA_CATEGORIES.has(selected.id) && (
                    <>
                      <Separator />
                      <div>
                        <SectionHeading><TrendingUp className="size-3 inline mr-1" />Live Fund Data — Top Funds in This Category</SectionHeading>
                        <LiveFundsSection categoryId={selected.id} />
                      </div>
                    </>
                  )}

                  <Separator />

                  {/* Risk Profile */}
                  <div>
                    <SectionHeading><ShieldAlert className="size-3 inline mr-1" />Risk Profile</SectionHeading>
                    <p className="text-sm leading-relaxed mb-3">{selected.riskProfile}</p>
                    <div className="space-y-1.5">
                      {selected.riskDrivers.map((d, i) => (
                        <div key={i} className="flex items-start gap-2 text-xs text-muted-foreground">
                          <AlertTriangle className="size-3 text-amber-400 mt-0.5 shrink-0" />
                          <span>{d}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <Separator />

                  {/* Strategy */}
                  <div>
                    <SectionHeading><TrendingUp className="size-3 inline mr-1" />Underlying Strategy</SectionHeading>
                    <p className="text-sm leading-relaxed">{selected.strategy}</p>
                  </div>

                  <Separator />

                  {/* Typical Borrowers */}
                  <div>
                    <SectionHeading><Users className="size-3 inline mr-1" />Typical Borrowers / Investee Companies</SectionHeading>
                    <ul className="space-y-1.5">
                      {selected.typicalBorrowers.map((b, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm">
                          <CheckCircle2 className="size-3.5 text-primary mt-0.5 shrink-0" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Separator />

                  {/* Credit Rating Breakdown */}
                  <div>
                    <SectionHeading><Star className="size-3 inline mr-1" />Credit Rating Breakdown</SectionHeading>
                    <div className="space-y-2 mb-3">
                      {selected.fundRatings.map((r, i) => (
                        <div key={i}>
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="text-muted-foreground">{r.rating}</span>
                            <span className="font-medium">{r.pct}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                            <div className={cn("h-full rounded-full transition-all", r.color)} style={{ width: `${r.pct}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">{selected.borrowerRatings}</p>
                  </div>

                  <Separator />

                  {/* Real Examples */}
                  <div>
                    <SectionHeading><BarChart2 className="size-3 inline mr-1" />Real-World Examples</SectionHeading>
                    <div className="flex flex-wrap gap-1.5">
                      {selected.exampleFundsOrIssuers.map((e, i) => (
                        <Badge key={i} variant="outline" className="text-xs font-normal">{e}</Badge>
                      ))}
                    </div>
                  </div>

                  <Separator />

                  {/* Tax Components */}
                  <div>
                    <SectionHeading><IndianRupee className="size-3 inline mr-1" />Tax Treatment Breakdown</SectionHeading>
                    <div className="space-y-2">
                      {selected.taxComponents.map((comp, i) => (
                        <div key={i} className="rounded-lg border border-border/40 p-3 space-y-1">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-sm font-medium">{comp.name}</span>
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-muted-foreground">{comp.proportion}% of return</span>
                              <Badge variant="outline" className={cn("text-xs font-normal",
                                comp.taxType === "exempt" ? "text-emerald-400 border-emerald-400/30" : "text-orange-400 border-orange-400/30")}>
                                {TAX_TYPE_LABELS[comp.taxType]}
                              </Badge>
                            </div>
                          </div>
                          <p className="text-xs text-muted-foreground leading-relaxed">{comp.description}</p>
                          <p className="text-xs text-muted-foreground pt-1">
                            Effective rate: <span className="font-semibold text-foreground">
                              {fmt(effectiveTaxRate(slab, surcharge, comp.taxType) * 100)}%
                            </span> (incl. surcharge & 4% cess)
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <Separator />

                  {/* Quick Facts */}
                  <div>
                    <SectionHeading>Quick Facts</SectionHeading>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm mb-3">
                      <div>
                        <p className="text-xs text-muted-foreground">Min Investment</p>
                        <p className="font-medium mt-0.5">{selected.minInvestment}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Lock-in / Tenure</p>
                        <p className="font-medium mt-0.5">{selected.lockIn}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Risk Level</p>
                        <Badge variant="outline" className={cn("mt-0.5 text-xs font-normal", RISK_CONFIG[selected.risk]?.color)}>
                          {RISK_CONFIG[selected.risk]?.label}
                        </Badge>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Liquidity</p>
                        <span className={cn("inline-flex items-center gap-1 text-sm font-medium mt-0.5",
                          selected.liquidity === "high" ? "text-emerald-400" : selected.liquidity === "medium" ? "text-amber-400" : "text-red-400")}>
                          {LIQUIDITY_CONFIG[selected.liquidity]?.icon}
                          {LIQUIDITY_CONFIG[selected.liquidity]?.label}
                        </span>
                      </div>
                    </div>
                    <div className="mb-3">
                      <p className="text-xs text-muted-foreground mb-1">Best Suited For</p>
                      <p className="text-sm">{selected.suitableFor}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground mb-1.5">Key Features</p>
                      <ul className="space-y-1">
                        {selected.keyFeatures.map((f, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm">
                            <CheckCircle2 className="size-3.5 text-primary mt-0.5 shrink-0" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Tax Summary */}
                  <div className="rounded-lg bg-muted/40 border border-border/40 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Tax Summary</p>
                    <p className="text-sm">{selected.taxSummary}</p>
                    <p className="text-xs text-muted-foreground mt-1">Regime: {selected.regime}</p>
                  </div>
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>
    </div>
  );
}
