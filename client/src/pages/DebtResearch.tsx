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
  Users, Star, TrendingUp, Loader2, Radio,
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
  "liquid", "ultra-short", "short-duration",
  "medium-duration", "corporate-bond", "banking-psu", "gilt", "credit-risk",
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
  category: "plain" | "alternative";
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
  // NEW: enriched detail fields
  riskProfile: string;
  riskDrivers: string[];
  strategy: string;
  typicalBorrowers: string[];
  fundRatings: RatingBand[];        // Portfolio credit quality mix
  borrowerRatings: string;          // Narrative on borrower credit quality
  exampleFundsOrIssuers: string[];  // Real-world examples
  suitableFor: string;
  keyFeatures: string[];
  taxSummary: string;
  regime: string;
}

// ─── Product Data ─────────────────────────────────────────────────────────────
const PRODUCTS: DebtProduct[] = [
  // ══ PLAIN VANILLA ══════════════════════════════════════════════════════════
  {
    id: "liquid",
    name: "Liquid Funds",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Invest in money market instruments and short-term debt with residual maturity up to 91 days. The safest and most liquid debt MF category — functions as a cash equivalent.",
    yieldMin: 6.8, yieldMax: 7.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate (post Apr 2023 amendment). No LTCG benefit." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    riskProfile: "Extremely low. NAV is virtually stable — maturity is capped at 91 days so interest rate sensitivity is near-zero. Credit risk is minimal because SEBI mandates portfolio credit quality.",
    riskDrivers: ["Credit risk of short-term instruments (T-Bills, CPs, CDs)", "Graded exit load for holding < 7 days (to discourage hot money)", "Rare tail risk: credit event in CP/CD held"],
    strategy: "Buy-and-hold to maturity strategy on Commercial Papers (CPs), Certificates of Deposit (CDs), Treasury Bills (T-Bills), and short-term bank bonds. No active rate calls — pure yield generation with daily accrual.",
    typicalBorrowers: ["Reserve Bank of India / Government of India (T-Bills)", "Public Sector Banks — SBI, PNB, Canara (CDs)", "Top-rated NBFCs — HDFC, LIC Housing, Bajaj Finance (CPs)", "Large corporates — Reliance, TCS, Infosys (CPs)"],
    fundRatings: [
      { rating: "A1+ / Sovereign", pct: 85, color: "bg-emerald-500" },
      { rating: "AA / AA+", pct: 12, color: "bg-teal-500" },
      { rating: "Others / Cash", pct: 3, color: "bg-muted" },
    ],
    borrowerRatings: "Virtually all paper is rated A1+ (highest short-term rating, equivalent to AAA for long-term) or Sovereign (G-Secs & T-Bills). SEBI mandates valuation at amortised cost only for papers maturing within 30 days; otherwise mark-to-market.",
    exampleFundsOrIssuers: ["Nippon Liquid Fund", "HDFC Liquid Fund", "ICICI Pru Liquid Fund", "Axis Liquid Fund", "SBI Liquid Fund"],
    suitableFor: "Parking surplus cash, emergency corpus, sweep account alternative",
    keyFeatures: ["T+1 redemption (instant up to ₹50,000/day on select platforms)", "No exit load after 7 days", "Stable NAV — avg volatility near zero", "Higher post-tax yield than savings account for 20–30% slab investors"],
    taxSummary: "100% at slab rate (no LTCG benefit post Apr 2023)",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "ultra-short",
    name: "Ultra Short Duration",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Invest in instruments with Macaulay duration of 3–6 months. Slightly higher yield than liquid with minimal interest rate risk.",
    yieldMin: 7.0, yieldMax: 7.5, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    riskProfile: "Very low. Duration of 3–6 months means a 100 bps rate move causes only ~0.4% NAV impact. Credit risk is well-managed with a high-quality tilt.",
    riskDrivers: ["Minor interest rate risk from 3–6 month duration", "Credit risk from AA-rated paper that some funds hold", "Exit load (typically 0.5% for < 1 month)"],
    strategy: "Active management of 3–9 month maturity bonds to pick up yield over liquid category. Typical portfolio: mix of CDs, CPs, short-term corporate bonds. Manager may actively roll down maturity curve.",
    typicalBorrowers: ["Scheduled Commercial Banks (CDs)", "AAA/AA+ rated NBFCs — HDFC, Bajaj, Mahindra Finance (CPs)", "PSU companies — NTPC, RECL, PFC", "State government-guaranteed entities"],
    fundRatings: [
      { rating: "A1+ / Sovereign", pct: 60, color: "bg-emerald-500" },
      { rating: "AAA long-term", pct: 25, color: "bg-teal-500" },
      { rating: "AA+ / AA", pct: 12, color: "bg-yellow-500" },
      { rating: "Others", pct: 3, color: "bg-muted" },
    ],
    borrowerRatings: "Predominantly A1+ and AAA-rated issuers. Some funds hold AA+ paper for marginal yield pickup. SEBI allows up to 10% in AA-rated instruments. Fund-level credit quality is typically disclosed monthly in portfolio statements.",
    exampleFundsOrIssuers: ["Aditya Birla SL Savings Fund", "Kotak Savings Fund", "HDFC Ultra Short Term", "ICICI Pru Ultra Short Term", "DSP Ultra Short Fund"],
    suitableFor: "3–9 month investment horizon; better alternative to bank FDs for short parking",
    keyFeatures: ["T+2 redemption", "Low but non-zero rate sensitivity", "Better yield than liquid fund by 20–50 bps", "Some have exit loads for < 1 month"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "short-duration",
    name: "Short Duration Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 1–3 years. Good yield pickup over ultra-short with moderate interest rate sensitivity.",
    yieldMin: 7.3, yieldMax: 8.0, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    riskProfile: "Low-to-medium. A 100 bps rate hike causes ~1.5–2% NAV decline. This is temporary and recovered over 12–18 months from accrual. Credit risk moderate — many funds hold AA/AA+ bonds.",
    riskDrivers: ["Interest rate risk: 1–3 year duration", "Credit migration risk of AA-rated bonds", "Spread widening during risk-off events", "Liquidity risk of corporate bonds in stress"],
    strategy: "Active duration management within the 1–3 year band. Blends AAA corporate bonds, PSU paper, and banking sector bonds. Some managers run barbell strategies (short + medium) or bullet strategies (concentrated maturity).",
    typicalBorrowers: ["Large corporates (HDFC Bank, L&T Finance, Tata Capital)", "PSU entities (NABARD, SIDBI, NHB, RECL, PFC)", "State government-backed entities", "Manufacturing/infrastructure companies with strong balance sheets"],
    fundRatings: [
      { rating: "Sovereign / AAA", pct: 40, color: "bg-emerald-500" },
      { rating: "AA+ / AA", pct: 45, color: "bg-yellow-500" },
      { rating: "AA- / A+", pct: 12, color: "bg-orange-500" },
      { rating: "Others", pct: 3, color: "bg-muted" },
    ],
    borrowerRatings: "Typically 80–90% in AAA and AA+ rated issuers. Some exposure to AA/AA- for yield pickup. Average portfolio rating is usually AA+ equivalent. Fund factsheets disclose full credit quality breakdown monthly.",
    exampleFundsOrIssuers: ["HDFC Short Term Debt Fund", "Axis Short Duration Fund", "ICICI Pru Short Term Fund", "Kotak Bond Short Term", "Nippon Short Duration Fund"],
    suitableFor: "1–3 year horizon; investors comfortable with minor NAV volatility for better yields",
    keyFeatures: ["Good yield pickup over ultra-short (~50–80 bps)", "Some rate sensitivity — avoid before rate hike cycles", "Mix of government and corporate bonds", "T+2 redemption"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "medium-duration",
    name: "Medium Duration Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 3–4 years. Higher accrual yield but meaningfully sensitive to interest rate changes. Best in a falling rate environment.",
    yieldMin: 7.5, yieldMax: 8.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "medium", risk: "medium",
    riskProfile: "Medium. A 100 bps rate increase could cause ~3–4% NAV decline in the short term. In a rate-cut cycle, these funds deliver outsized returns from capital appreciation. Should be held for 3+ years.",
    riskDrivers: ["Significant interest rate risk (duration 3–4 years)", "Credit risk from corporate bond exposure", "Liquidity of corporate bonds in secondary market", "Reinvestment risk at lower rates on maturity"],
    strategy: "Blend of government securities (for rate play) and corporate bonds (for credit premium). Managers actively manage duration — increasing when rates are expected to fall, reducing in rising rate environments. Some use derivatives to hedge.",
    typicalBorrowers: ["Government of India (G-Secs)", "PSU entities (NHAI, REC, PFC, NABARD, IIFCL)", "Large infrastructure companies", "Financial institutions (banks, HFCs)"],
    fundRatings: [
      { rating: "Sovereign / AAA", pct: 55, color: "bg-emerald-500" },
      { rating: "AA+ / AA", pct: 35, color: "bg-yellow-500" },
      { rating: "AA- and below", pct: 10, color: "bg-orange-500" },
    ],
    borrowerRatings: "Typical portfolio has ~50–60% in sovereign/AAA paper and 30–40% in AA+ to AA- corporate bonds. Credit quality is higher than credit risk funds but lower than banking & PSU funds.",
    exampleFundsOrIssuers: ["HDFC Medium Term Debt Fund", "Nippon Medium Duration Fund", "UTI Medium Duration Fund", "Aditya Birla SL Medium Term Plan"],
    suitableFor: "3–5 year horizon; investors who believe interest rates will decline; tactical rate-play",
    keyFeatures: ["Capital appreciation potential in rate-cut cycle", "Higher accrual than short duration", "Active duration management by fund manager", "Not suitable during rising rate periods"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "corporate-bond",
    name: "Corporate Bond Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Minimum 80% in AA+ or higher-rated corporate bonds. Defined credit quality mandate ensures best-in-class borrowers with competitive yields.",
    yieldMin: 7.5, yieldMax: 8.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    riskProfile: "Low-to-medium. Credit risk is well-contained (80%+ in AA+ & above). Rate risk depends on portfolio duration (typically 2–4 years). Spread widening during market stress can cause temporary NAV dips.",
    riskDrivers: ["Interest rate risk from 2–4 year duration", "Spread widening of corporate bonds vs G-Secs", "Liquidity of corporate bonds (thinner than G-Sec market)", "Credit migration from AA+ to AA (small risk)"],
    strategy: "Construct a high-quality corporate bond portfolio targeting AA+ and AAA issuers. Capture the credit premium over G-Secs (~50–80 bps) without taking undue credit risk. Portfolio is typically buy-and-hold with limited trading.",
    typicalBorrowers: ["AAA-rated private sector companies (Reliance, Tata Sons, Larsen & Toubro)", "Top-tier NBFCs (HDFC, Bajaj Finance, Mahindra Finance, Shriram)", "PSU entities (NTPC, IOCL, BPCL, HPCL, GAIL)", "Private sector banks (ICICI, Axis, Kotak — through bonds/debentures)"],
    fundRatings: [
      { rating: "AAA / Sovereign", pct: 55, color: "bg-emerald-500" },
      { rating: "AA+", pct: 30, color: "bg-teal-500" },
      { rating: "AA", pct: 12, color: "bg-yellow-500" },
      { rating: "Others", pct: 3, color: "bg-muted" },
    ],
    borrowerRatings: "SEBI mandates minimum 80% in AA+ and above. Most conservative funds maintain 90%+ in AAA/AA+ issuers. The remaining 10–20% may be AA-rated companies with strong credit fundamentals. Fund fact sheets disclose ISIN-level holdings monthly.",
    exampleFundsOrIssuers: ["Axis Corporate Bond Fund", "Franklin India Corporate Bond Fund", "ICICI Pru Corporate Bond Fund", "Kotak Corporate Bond Fund", "Nippon Corporate Bond Fund"],
    suitableFor: "2–4 year horizon; investors wanting quality corporate exposure without taking credit risk",
    keyFeatures: ["Mandated 80%+ in AA+ and above", "Good secondary market liquidity", "~50–80 bps premium over gilt funds", "Predictable return profile"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "banking-psu",
    name: "Banking & PSU Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Minimum 80% invested in bank and PSU bonds — quasi-sovereign quality with better yields than gilt funds. The sweet spot of safety and yield.",
    yieldMin: 7.3, yieldMax: 8.0, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    riskProfile: "Low. Banks are regulated by RBI; PSUs have implicit government backing. Credit risk is very low — default risk of PSU bonds is near zero. Rate risk moderate (duration 1–4 years depending on fund).",
    riskDrivers: ["Interest rate risk from duration exposure", "Spread widening between PSU/bank bonds and G-Secs during risk-off events", "Regulatory risk for banks (rare)", "Liquidity — PSU/bank bonds are among the most liquid corporate bonds"],
    strategy: "Invest in bonds of scheduled commercial banks (AT1, Tier-2 bonds, senior bonds) and public sector undertakings (NTPC, REC, PFC, NHAI, NABARD). Benefit from liquidity premium and government/RBI oversight of issuers.",
    typicalBorrowers: ["Public Sector Banks: SBI, Bank of Baroda, PNB, Canara, Union Bank", "Private Sector Banks: HDFC Bank, ICICI Bank, Axis Bank (bonds/debentures)", "Top PSUs: NTPC, REC, PFC, NHAI, NABARD, SIDBI, NHB, IIFCL", "Govt-promoted NBFCs: Power Finance Corp, Rural Electrification Corp"],
    fundRatings: [
      { rating: "Sovereign / AAA", pct: 65, color: "bg-emerald-500" },
      { rating: "AA+", pct: 28, color: "bg-teal-500" },
      { rating: "AA", pct: 5, color: "bg-yellow-500" },
      { rating: "Others", pct: 2, color: "bg-muted" },
    ],
    borrowerRatings: "Predominantly AAA/Sovereign-equivalent (PSU bonds have implicit government backing). Bank bonds include Tier-2 and AT1 instruments which carry more risk but are still regulated by RBI Basel III norms. Most portfolios are 90%+ in AAA/AA+ equivalent paper.",
    exampleFundsOrIssuers: ["Kotak Banking & PSU Debt Fund", "Nippon Banking & PSU Debt Fund", "Axis Banking & PSU Debt Fund", "HDFC Banking & PSU Debt Fund", "DSP Banking & PSU Fund"],
    suitableFor: "Conservative investors seeking better yields than gilt with near-sovereign safety",
    keyFeatures: ["80%+ in bank/PSU paper", "Strong secondary market liquidity", "Implicit government support for PSU issuers", "Good risk-adjusted yield vs gilt"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "gilt",
    name: "Gilt Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "100% invested in central/state government securities. Zero credit risk but the highest interest rate sensitivity of all debt funds.",
    yieldMin: 6.9, yieldMax: 7.8, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "medium",
    riskProfile: "Medium — entirely from interest rate risk, not credit risk. Duration of 5–15+ years means a 100 bps rate change causes 5–15% NAV swing. In rate-cut cycles, gilt funds are the best performers. In rising rate cycles, they are the worst performers among debt funds.",
    riskDrivers: ["Duration risk is the ONLY risk — zero credit risk", "Benchmark 10Y G-Sec yield drives NAV directly", "Liquidity is excellent (G-Sec market is India's deepest bond market)", "RBI monetary policy decisions are the primary driver"],
    strategy: "Buy and hold or actively trade Central Government Securities (CGs) and State Development Loans (SDLs) across the maturity curve (5 to 30 years). Long-duration funds aim to maximise capital gain in rate-cut cycles. Constant-maturity gilt funds (10Y) maintain fixed duration.",
    typicalBorrowers: ["Government of India (Central Government Securities — 5Y, 10Y, 14Y, 30Y bonds)", "State Governments (State Development Loans — SDLs, typically 100–150 bps over G-Secs)", "No corporate exposure whatsoever"],
    fundRatings: [
      { rating: "Sovereign (GOI)", pct: 70, color: "bg-emerald-500" },
      { rating: "State Govt (SDLs)", pct: 30, color: "bg-teal-500" },
    ],
    borrowerRatings: "All borrowers are government entities — zero credit risk by definition. The 'risk' is purely interest rate risk. State Development Loans (SDLs) are guaranteed by the respective state governments and are considered fully safe. Both are RBI-managed.",
    exampleFundsOrIssuers: ["ICICI Pru Gilt Fund", "SBI Magnum Gilt Fund", "Nippon Gilt Securities Fund", "Axis Gilt Fund", "DSP Government Securities Fund", "HDFC Gilt Fund"],
    suitableFor: "Tactical rate-cut play; investors with 5+ year horizon; those who believe RBI will cut rates",
    keyFeatures: ["Zero credit risk — sovereign guarantee", "Highest duration risk among debt MFs", "Capital appreciation of 10–20%+ possible in deep rate-cut cycles", "10Y G-Sec yield is the benchmark to track"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "credit-risk",
    name: "Credit Risk Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Minimum 65% in AA and below rated corporate instruments. Earns a credit risk premium of 150–300 bps over AAA bonds. High risk, high reward in debt markets.",
    yieldMin: 8.5, yieldMax: 10.5, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate." }],
    minInvestment: "₹500", lockIn: "None (exit load up to 12 months)", liquidity: "medium", risk: "high",
    riskProfile: "High. Credit events (downgrades, defaults) can cause sudden and large NAV drops. SEBI's side-pocket mechanism can lock part of your investment after a default. In stress events (like IL&FS, DHFL, YES Bank, Vodafone), these funds saw 5–30% sudden NAV drops in specific cases.",
    riskDrivers: ["Credit risk: defaults or downgrades of held bonds", "Liquidity risk: lower-rated bonds have thin secondary markets", "Concentration risk: 10 issuers may be 60–70% of portfolio", "Regulatory/legal risk from insolvency proceedings (NCLT)"],
    strategy: "Lend to mid-market and large companies that are below AAA/AA+ grade. Earn a credit spread premium (carry) over risk-free rates. Strategy requires strong credit research capability. Better managers identify companies that will be upgraded (rising stars). Typically buy-and-hold.",
    typicalBorrowers: ["Mid-size NBFCs (AA- to A rated) — Muthoot, Manappuram, L&T Finance", "Real estate developers (Prestige, Godrej Properties — in better funds)", "Mid-market manufacturing companies", "Renewable energy companies with project finance debt", "Telecom and cable companies"],
    fundRatings: [
      { rating: "AAA / Sovereign", pct: 20, color: "bg-emerald-500" },
      { rating: "AA+ / AA", pct: 30, color: "bg-yellow-500" },
      { rating: "AA- / A+", pct: 30, color: "bg-orange-500" },
      { rating: "A and below", pct: 20, color: "bg-red-500" },
    ],
    borrowerRatings: "SEBI mandates minimum 65% in AA or below. Portfolios often carry a significant chunk in A+/A/BBB rated paper. Unlike other debt funds, this is intentional — the credit spread is the return driver. Past defaults include: IL&FS, DHFL, Vodafone Idea, Yes Bank AT1 bonds. Conduct thorough research before investing.",
    exampleFundsOrIssuers: ["HDFC Credit Risk Debt Fund", "Kotak Credit Risk Fund", "Nippon Credit Risk Fund", "Aditya Birla SL Credit Risk Fund", "Axis Credit Risk Fund"],
    suitableFor: "Sophisticated investors with 3+ year horizon and strong risk tolerance; not suitable for capital preservation goals",
    keyFeatures: ["150–300 bps credit spread premium", "Side-pocket risk in case of credit events", "Exit load typically 1–2% for < 12 months", "SEBI side-pocket mechanism for credit events"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "fmp",
    name: "Fixed Maturity Plans (FMP)",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Close-ended funds that match their maturity to underlying bonds, eliminating both reinvestment risk and mark-to-market NAV volatility.",
    yieldMin: 7.2, yieldMax: 8.0, yieldLabel: "Indicative YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate. Indexation benefit (pre-Apr 2023) is no longer available." }],
    minInvestment: "₹5,000", lockIn: "Until maturity (1–5 years typically)", liquidity: "low",
    risk: "low-medium",
    riskProfile: "Low-to-medium. FMPs essentially lock in the YTM of bonds purchased at inception — there is no mark-to-market risk if held to maturity. The only risk is credit default by underlying issuers, which is managed by investing in high-quality paper.",
    riskDrivers: ["Credit default risk of underlying issuers", "Liquidity: no redemption before maturity (unless listed on exchange — but exchange liquidity is thin)", "Opportunity cost if interest rates rise significantly"],
    strategy: "At NFO, the fund purchases bonds/NCDs/CPs that mature around the same date as the FMP. No trading occurs — returns are fully from coupon accrual. YTM is effectively locked in at purchase. Very low expense ratios (0.20–0.50%) due to passive management.",
    typicalBorrowers: ["AAA-rated PSU companies (matching the FMP tenor)", "Top-tier NBFCs (HDFC, Bajaj Finance — for 1–3 year FMPs)", "State government entities", "Large private sector companies with AAA ratings"],
    fundRatings: [
      { rating: "AAA / Sovereign", pct: 70, color: "bg-emerald-500" },
      { rating: "AA+ / AA", pct: 25, color: "bg-yellow-500" },
      { rating: "Others", pct: 5, color: "bg-muted" },
    ],
    borrowerRatings: "Most FMPs are structured around AAA/AA+ issuers to ensure capital safety. The fund manager locks in the portfolio at launch — investors can verify the holdings immediately after NFO from the portfolio disclosure. Once purchased, the credit quality is static (no trading).",
    exampleFundsOrIssuers: ["HDFC FMP Series", "Nippon FMP Series", "Kotak FMP Series", "ICICI Pru FMP Series", "Axis FMP Series"],
    suitableFor: "Investors with a known investment horizon matching FMP tenor; best for locking in high yields when rates are elevated",
    keyFeatures: ["No reinvestment risk — YTM locked at inception", "No daily mark-to-market NAV volatility", "Very low expense ratios", "Indexation removed post Apr 2023 — tax advantage reduced"],
    taxSummary: "100% at slab rate (indexation removed post Apr 2023)",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "corporate-fd",
    name: "Corporate Fixed Deposits",
    category: "plain",
    subcategory: "Fixed Deposit",
    description: "FDs offered by NBFCs and companies. Higher interest than bank FDs with some credit risk — not covered by DICGC insurance.",
    yieldMin: 7.5, yieldMax: 9.0, yieldLabel: "Interest Rate p.a.",
    taxComponents: [{ name: "Interest Income", proportion: 100, taxType: "slab", description: "Interest taxed fully at slab. TDS @ 10% deducted by issuer if interest > ₹5,000/year. File Form 15G/15H to avoid TDS." }],
    minInvestment: "₹1,000–₹10,000", lockIn: "6 months to 5 years", liquidity: "low",
    risk: "low-medium",
    riskProfile: "Low-to-medium, but meaningfully higher than bank FDs. Not covered by DICGC (deposit insurance covers only bank FDs up to ₹5L). In case of NBFC distress, FD holders are unsecured creditors — recovery may be partial and slow (see: DHFL, Unitech). Best to stick with AAA/AA+ rated company FDs.",
    riskDrivers: ["Credit risk of the NBFC/company offering FD", "No DICGC insurance protection", "Premature withdrawal may not be allowed or carries penalty", "Interest rate risk is zero (fixed rate locked in)"],
    strategy: "No active management — a simple fixed-rate lending product. You lend to the company for a fixed period at a fixed rate. The company uses this to fund its business operations (loans, real estate, etc.). Best strategy: choose companies with CRISIL/ICRA AAA rating for the FD.",
    typicalBorrowers: ["Bajaj Finance FD — rated AAA (the gold standard of NBFC FDs)", "HDFC Ltd FD — rated AAA (pre-merger)", "LIC Housing Finance — rated AAA", "Mahindra Finance — rated AA+", "Shriram Finance — rated AA (higher yield, higher risk)"],
    fundRatings: [
      { rating: "AAA (recommend only these)", pct: 60, color: "bg-emerald-500" },
      { rating: "AA+ / AA", pct: 30, color: "bg-yellow-500" },
      { rating: "A and below (avoid)", pct: 10, color: "bg-red-500" },
    ],
    borrowerRatings: "CRISIL FAA+ (highest FD safety rating) or ICRA MAAA are the safest. Bajaj Finance and HDFC Ltd historically commanded the highest safety ratings. Avoid FDs from unlisted/unknown companies even if they offer 12–15% — these are very high risk.",
    exampleFundsOrIssuers: ["Bajaj Finance FD (AAA/FAAA)", "Shriram Finance FD (AA)", "Mahindra Finance FD (AA+)", "PNB Housing Finance FD (AA)", "Muthoot Finance FD (AA+)"],
    suitableFor: "Investors in 20–30% tax slabs who want predictable income; best for those who can file 15G/15H to avoid TDS",
    keyFeatures: ["Fixed interest rate — no NAV risk", "Higher yield than bank FDs (50–150 bps premium)", "Not insured by DICGC — counterparty risk exists", "TDS @ 10% deducted on interest > ₹5,000/year"],
    taxSummary: "100% interest at slab; TDS @ 10%",
    regime: "Standard",
  },
  {
    id: "sgb",
    name: "Sovereign Gold Bonds (SGB)",
    category: "plain",
    subcategory: "Government Security",
    description: "RBI-issued bonds denominated in grams of gold. Pay 2.5% annual interest + full gold price appreciation. Maturity gains are completely tax-free.",
    yieldMin: 2.5, yieldMax: 2.5, yieldLabel: "Interest (+ gold appreciation)",
    taxComponents: [
      { name: "2.5% p.a. Interest", proportion: 30, taxType: "slab", description: "Semi-annual interest payment taxed at slab rate. No TDS deducted." },
      { name: "Gold Price Appreciation (at maturity)", proportion: 70, taxType: "exempt", description: "Capital gains on redemption at 8-year maturity are COMPLETELY EXEMPT from tax — the single biggest advantage of SGBs over physical gold or Gold ETFs." },
    ],
    minInvestment: "1 gram of gold (≈₹7,000–8,000)", lockIn: "5-year exit window; 8-year maturity", liquidity: "low",
    risk: "medium",
    riskProfile: "Medium. Return is driven by gold prices, which are volatile (10–20% annual swings). However, the 2.5% interest provides a floor. Long-term track record: gold returned ~10–12% CAGR over 10-year periods. Sovereign guarantee eliminates counterparty risk entirely.",
    riskDrivers: ["Gold price risk (driven by USD/INR, global inflation, central bank demand, geopolitics)", "No premature exit before 5 years", "If gold price falls, total returns can be low", "Limited availability (issued only during RBI tranches)"],
    strategy: "The RBI issues SGBs in tranches (typically 4–6 times a year). Investor holds for 8 years to benefit from tax-free maturity redemption. The 2.5% annual interest is a bonus over physical gold (which earns nothing). Alternative to Gold ETF or physical gold with superior tax efficiency.",
    typicalBorrowers: ["Government of India (RBI acts as issuer on behalf of GOI)", "100% sovereign — no corporate borrower exposure whatsoever"],
    fundRatings: [
      { rating: "Sovereign (GOI)", pct: 100, color: "bg-emerald-500" },
    ],
    borrowerRatings: "Completely sovereign — Government of India is the issuer. Zero credit risk. The only risk is gold price risk, which is a commodity risk, not a credit risk.",
    exampleFundsOrIssuers: ["SGB Series I–XII (all tranches 2015–2024)", "Available on NSE/BSE secondary market at discount/premium to NAV", "Can be bought via RBI Retail Direct or through banks"],
    suitableFor: "Long-term gold allocation; tax-efficient alternative to gold ETFs for buy-and-hold investors",
    keyFeatures: ["2.5% annual interest on issue price", "Capital gains COMPLETELY EXEMPT at 8-year maturity", "Sovereign guarantee — zero credit risk", "Can be used as loan collateral", "Exit allowed from Year 5 at prevailing gold price"],
    taxSummary: "Interest at slab; capital gains EXEMPT at maturity — best tax-efficient gold product",
    regime: "Special — Maturity gains tax-free (Sec 47(viic) of Income Tax Act)",
  },

  // ══ ALTERNATIVE PRODUCTS ════════════════════════════════════════════════════
  {
    id: "reit",
    name: "REITs (Real Estate Investment Trusts)",
    category: "alternative",
    subcategory: "SEBI-Regulated Listed Trust",
    description: "Publicly listed trusts that own income-producing commercial real estate (offices, malls, data centres). Must distribute 90%+ of distributable cash flows.",
    yieldMin: 7.5, yieldMax: 9.0, yieldLabel: "Distribution Yield",
    taxComponents: [
      { name: "Interest (from SPV)", proportion: 45, taxType: "slab", description: "Pass-through interest income from subsidiary SPVs — taxed at investor's slab rate." },
      { name: "Dividend (from SPV)", proportion: 30, taxType: "slab", description: "Dividend from subsidiary companies — taxed at slab (not exempt under Sec 10(34))." },
      { name: "Return of Capital (Amortization)", proportion: 15, taxType: "exempt", description: "Repayment of principal — NOT taxable. However, it reduces cost of acquisition for future capital gains calculation." },
      { name: "Capital Gains (on unit sale)", proportion: 10, taxType: "ltcg10", description: "Units held >36 months: 10% LTCG without indexation. <36 months: STCG at slab." },
    ],
    minInvestment: "1 unit (≈₹200–400)", lockIn: "None (listed on NSE/BSE)", liquidity: "medium",
    risk: "medium",
    riskProfile: "Medium. Revenue risk is low (long-term leases with blue-chip tenants, typically 9–15 year leases). Capital risk exists from property valuations and interest rates. Office REITs face vacancy risk from WFH trends. Retail REITs face e-commerce competition. Distributions are generally stable.",
    riskDrivers: ["Vacancy risk (office occupancy depends on corporate hiring)", "Lease renewal risk at lower rates", "Interest rate risk (REITs carry significant debt; high rates increase financing cost)", "Regulatory/SEBI compliance risk", "Currency risk for REITs with dollar-earning tenants"],
    strategy: "SPV (Special Purpose Vehicle) structure: REIT holds 51%+ in SPVs that own individual properties. Rental income flows up through the SPV to the REIT trust, then distributed to unit holders. Manager earns a management fee (typically 1–1.5% of AUM). Leverage capped at 49% of asset value by SEBI.",
    typicalBorrowers: ["Embassy REIT: Embassy Business Parks (Bangalore, Pune, Mumbai) — tenants: Google, Microsoft, JPMorgan, Goldman Sachs", "Mindspace REIT: Mindspace Business Parks (Hyderabad, Mumbai, Pune, Chennai) — tenants: Qualcomm, Accenture, Barclays", "Nexus Select (retail): 17 malls across India — Westend Mall, Centre Square, Nexus Seawoods", "Brookfield India REIT: Candor TechSpace, Brookfield Business Districts — tenants: Barclays, Wipro, Concentrix"],
    fundRatings: [
      { rating: "Listed commercial RE assets", pct: 90, color: "bg-blue-500" },
      { rating: "Cash / Liquid instruments", pct: 10, color: "bg-muted" },
    ],
    borrowerRatings: "REIT tenants are predominantly blue-chip multinationals and Indian listed companies with strong credit profiles. Lease agreements are long-term (9–15 years with 3-year lock-ins). Key risk: tech sector retrenchments reduce office demand. Nexus REIT (retail) is more resilient as consumer spending drives footfalls.",
    exampleFundsOrIssuers: ["Embassy Office Parks REIT (NSE: EMBASSY)", "Mindspace Business Parks REIT (NSE: MINDSPACE)", "Brookfield India Real Estate Trust (NSE: BIRET)", "Nexus Select Trust REIT (NSE: NEXUS)"],
    suitableFor: "Investors seeking stable real estate income with exchange liquidity; HNI alternative to physical real estate",
    keyFeatures: ["Mandatory 90% distribution of distributable cash", "Exposure to Grade-A commercial real estate", "Inflation-linked rent escalations (5–15% every 3 years)", "SEBI regulated — transparent quarterly disclosures"],
    taxSummary: "Mixed: Interest+dividend at slab (75%); amortization tax-free (15%); LTCG 10% on unit sale after 36M",
    regime: "SEBI REIT Regulations, 2014",
  },
  {
    id: "invit",
    name: "InvITs (Infrastructure Investment Trusts)",
    category: "alternative",
    subcategory: "SEBI-Regulated Listed Trust",
    description: "Listed trusts owning operational infrastructure assets — toll roads, power transmission lines, gas pipelines, renewable energy projects. Higher yield than REITs with regulatory revenue visibility.",
    yieldMin: 9.0, yieldMax: 11.5, yieldLabel: "Distribution Yield",
    taxComponents: [
      { name: "Interest Component", proportion: 50, taxType: "slab", description: "Pass-through interest from project SPVs — taxed at investor's slab rate." },
      { name: "Dividend Component", proportion: 25, taxType: "slab", description: "Dividends from SPVs — taxed at slab rate." },
      { name: "Return of Capital", proportion: 15, taxType: "exempt", description: "Amortization of project debt embedded in distributions — not taxable, reduces cost basis." },
      { name: "Capital Gains (on unit sale)", proportion: 10, taxType: "ltcg10", description: "LTCG at 10% after 36 months. STCG at slab rate before 36 months." },
    ],
    minInvestment: "1 unit (≈₹100–150)", lockIn: "None (listed)", liquidity: "medium",
    risk: "medium",
    riskProfile: "Medium. Revenue visibility is strong for operational assets (NHAI toll concessions, long-term power purchase agreements, regulated gas tariffs). Key risk: traffic/volume risk for toll roads; regulatory tariff revision risk for power assets. Balance sheet leverage is typically high.",
    riskDrivers: ["Traffic volume risk for toll roads (economic slowdown reduces toll income)", "Regulatory tariff risk (CERC, NHAI revise rates periodically)", "Construction risk if acquiring under-development assets", "Interest rate risk (InvITs carry project debt; rising rates squeeze distributable cash)", "Management quality and governance"],
    strategy: "Acquire and operate portfolio of infrastructure concessions/projects. Most distributions come from project-level cash flows minus project debt repayment. SEBI allows InvITs to take on project-level debt (leverage up to 49% of asset value). Managers grow AUM by acquiring new projects over time (drop-down strategy).",
    typicalBorrowers: ["IRB InvIT: IRB Infrastructure toll roads — NH48, NH3, NH8 — NHAI concessions", "Highways Infrastructure Trust: National Highways Portfolio (BlackRock/GIC backed)", "India Grid Trust (IndiGrid): Sterlite Power transmission assets — PGCIL/CERC regulated", "PowerGrid InvIT: PGCIL transmission assets — government-grade revenue visibility", "Virescent Renewable Energy Trust: Renewable energy assets (solar/wind PPAs)"],
    fundRatings: [
      { rating: "Operational infra assets (regulated/concession revenue)", pct: 90, color: "bg-blue-500" },
      { rating: "Cash / Liquid buffer", pct: 10, color: "bg-muted" },
    ],
    borrowerRatings: "Project-level debt is typically rated AA or above at SPV level (backed by NHAI/PGCIL concessions). Unit-level trust rating depends on overall leverage. Key credit comfort: government/regulator as the counter-party for revenue (NHAI, CERC) makes default probability very low on operational assets.",
    exampleFundsOrIssuers: ["IRB InvIT Fund (NSE: IRB)", "India Grid Trust InvIT (NSE: INDIGRID)", "PowerGrid Infrastructure InvIT (NSE: POWRINVIT)", "Highways Infrastructure Trust (HIT — private)", "Virescent Renewable Energy Trust (private)"],
    suitableFor: "Long-term income investors; family offices seeking infrastructure yield; portfolio diversification from equity",
    keyFeatures: ["Higher distribution yield than REITs (9–11%)", "Government/regulator as counter-party for revenue", "SEBI regulated with quarterly disclosures", "Can grow portfolio via asset drop-downs from sponsors"],
    taxSummary: "Mixed: Interest+dividend at slab (75%); amortization tax-free (15%); LTCG 10% after 36M on unit sale",
    regime: "SEBI InvIT Regulations, 2014",
  },
  {
    id: "venture-debt",
    name: "Venture Debt Funds",
    category: "alternative",
    subcategory: "Category II AIF",
    description: "Private credit funds lending to VC/PE-backed startups at high interest rates (12–16%), often accompanied by equity warrants for upside. Fills the gap between equity funding rounds.",
    yieldMin: 14.0, yieldMax: 20.0, yieldLabel: "Net IRR (interest + warrant upside)",
    taxComponents: [
      { name: "Interest Income (pass-through)", proportion: 75, taxType: "slab", description: "Category II AIF pass-through: interest income flows directly to investors and is taxed at their slab rate." },
      { name: "Equity Warrant Gains", proportion: 25, taxType: "ltcg10", description: "Warrant conversion and sale: gains taxed at 10% LTCG if held >24 months (listed) or treated as slab income if unlisted." },
    ],
    minInvestment: "₹1 Crore (SEBI Category II AIF minimum)", lockIn: "3–5 years (close-ended fund)", liquidity: "low",
    risk: "high",
    riskProfile: "High. Startups are inherently risky borrowers — business model may not prove out, VC funding may dry up, burning cash. Venture debt default rates are typically 5–15% across portfolios (covered by warrant upside in survivors). Good managers achieve 15–20% net IRR; poor managers may return less than 12%.",
    riskDrivers: ["Startup failure / inability to raise next equity round (venture debt is bridge financing)", "VC funding winter: if equity dries up, startups can't repay debt", "Illiquidity: no secondary market for venture debt units", "Concentration: 15–25 companies; 1–2 large defaults hurt significantly", "Warrant valuation: warrants are illiquid and hard to value until exit"],
    strategy: "Lend ₹5–50 Cr to VC-backed companies between equity rounds at 12–16% interest + warrants (0.5–2% of equity). Typical terms: 12–24 month tenure, monthly interest, bullet principal repayment. Warrants give upside if the startup succeeds. The best venture debt funds achieve 3–5x on warrants from companies like Zomato, Razorpay, etc.",
    typicalBorrowers: ["Series B–D startups (post-product market fit, pre-profitability)", "Consumer tech (food delivery, e-commerce, healthtech, edtech)", "B2B SaaS companies with recurring revenue", "Fintech companies (lending, payments, insurance)", "D2C consumer brands", "Past examples: Zomato, Razorpay, Meesho, CureFit, Bounce, InMobi"],
    fundRatings: [
      { rating: "Unrated startups (Series B–D)", pct: 80, color: "bg-red-500" },
      { rating: "Slightly mature (Series D+)", pct: 20, color: "bg-orange-500" },
    ],
    borrowerRatings: "Startups are not externally rated — this is the key risk. Creditworthiness is assessed by the fund manager based on: VC backing quality (Sequoia, Accel, SoftBank-backed companies are preferred), revenue growth, burn rate, cash runway, and founder credibility. SEBI requires Category II AIFs to provide quarterly performance updates to investors.",
    exampleFundsOrIssuers: ["Trifecta Capital Venture Debt Fund I, II, III", "Alteria Capital Fund I, II", "InnoVen Capital (backed by Temasek/UOB)", "BlackSoil Venture Debt Fund", "Stride Ventures Fund I, II"],
    suitableFor: "UHNIs and family offices with startup ecosystem exposure; diversifier alongside equity PE/VC funds",
    keyFeatures: ["12–16% interest + warrant kicker", "Secured by negative pledge on assets", "Pass-through tax for Category II AIF status", "SEBI regulated — quarterly performance disclosure to investors"],
    taxSummary: "Interest at slab (pass-through AIF); warrant gains as LTCG 10% or slab depending on listing status",
    regime: "Category II AIF — SEBI (Alternative Investment Funds) Regulations, 2012",
  },
  {
    id: "performing-credit",
    name: "Performing Credit / Private Credit Funds",
    category: "alternative",
    subcategory: "Category II AIF",
    description: "Private credit funds targeting mid-market Indian companies (₹500 Cr–₹5,000 Cr revenue) with secured structured credit. Pure debt strategy with 1st/2nd lien on assets.",
    yieldMin: 13.0, yieldMax: 17.0, yieldLabel: "Net IRR",
    taxComponents: [
      { name: "Interest Income (pass-through)", proportion: 95, taxType: "slab", description: "Pure debt AIF: 95%+ return is interest income, flowing to investors as pass-through, taxed at slab." },
      { name: "Processing/Arrangement Fees (shared)", proportion: 5, taxType: "slab", description: "Origination fees shared with investors — taxed as income at slab rate." },
    ],
    minInvestment: "₹1 Crore", lockIn: "3–4 years (close-ended)", liquidity: "low",
    risk: "medium-high",
    riskProfile: "Medium-to-high. Lower than venture debt because borrowers are established companies with track record and hard assets for security. Key risk: borrower distress, economic slowdown, sector-specific issues (real estate, telecom). First-lien security provides recovery in default scenarios (typically 50–90% recovery).",
    riskDrivers: ["Borrower credit deterioration (rating downgrade, covenant breach)", "Sector concentration (some funds heavy on real estate or infra)", "Illiquidity: no secondary exit for 3–4 years", "Economic slowdown impacting borrower cash flows", "Manager quality: credit underwriting and monitoring capability"],
    strategy: "Originate senior secured loans to mid-market companies at 13–18% interest. Typical loan: ₹100–500 Cr, 3–4 year tenure, quarterly interest, amortizing principal. Security: first lien on business assets, pledge of promoter shares, personal guarantee. Quarterly distributions to investors. Better managers have dedicated workout teams for stressed loans.",
    typicalBorrowers: ["Mid-market manufacturing companies (auto ancillaries, chemicals, packaging)", "Renewable energy companies (solar/wind with PPAs)", "Healthcare companies (hospital chains, pharma manufacturers)", "Real estate developers (structured finance for residential/commercial)", "Education companies, logistics firms", "Companies in transition (promoter buyout, pre-IPO bridge, M&A finance)"],
    fundRatings: [
      { rating: "Investment grade (BB to BBB equivalent, internal)", pct: 60, color: "bg-yellow-500" },
      { rating: "Unrated mid-market (manager assessed)", pct: 35, color: "bg-orange-500" },
      { rating: "Below investment grade (special sits)", pct: 5, color: "bg-red-500" },
    ],
    borrowerRatings: "Most mid-market borrowers are unrated in India. Fund managers conduct proprietary credit assessment equivalent to BB–BBB rating. The security package (pledges, mortgages, guarantees) is critical — good managers maintain loan-to-value below 60–70%. Top managers: Vivriti, Northern Arc, Arka, Stride, Incred Capital, Piramal Finance.",
    exampleFundsOrIssuers: ["Vivriti Capital Performing Credit Fund", "Northern Arc Investment Managers", "Arka Fincap (Muthoot Group)", "Stride Ventures Performing Credit", "Blacksoil Capital", "Incred Capital", "IndiaBulls Alternative Assets"],
    suitableFor: "Family offices seeking 13–17% secured yields; diversification from equity; 3–4 year lockup acceptable",
    keyFeatures: ["1st/2nd lien security on assets", "15–25 diversified borrower portfolio", "Monthly/quarterly distributions", "Pass-through AIF tax — no fund-level tax leakage", "SEBI regulated"],
    taxSummary: "100% interest income at slab rate (pass-through Category II AIF — no fund-level tax)",
    regime: "Category II AIF — SEBI (Alternative Investment Funds) Regulations, 2012",
  },
  {
    id: "high-yield-ncd",
    name: "Listed High Yield NCDs / Bonds",
    category: "alternative",
    subcategory: "Non-Convertible Debentures",
    description: "Listed debentures from BBB-to-AA rated companies offering yield premiums of 200–500 bps over AAA bonds. Traded on BSE/NSE but secondary market is thin.",
    yieldMin: 10.0, yieldMax: 13.0, yieldLabel: "Yield to Maturity",
    taxComponents: [
      { name: "Coupon / Interest Income", proportion: 80, taxType: "slab", description: "Periodic coupon taxed at slab. TDS @ 10% deducted by issuer on coupon payments." },
      { name: "Capital Gains (listed, >12M)", proportion: 20, taxType: "ltcg10", description: "If sold in secondary market after 12 months: 10% LTCG. Within 12 months: STCG at slab." },
    ],
    minInvestment: "₹1,000 (face value of 1 debenture)", lockIn: "None (listed but illiquid)", liquidity: "medium",
    risk: "medium-high",
    riskProfile: "Medium-to-high. Higher yield means higher credit risk. BBB/A-rated NCDs have meaningful probability of credit events. Even AA- rated companies can face distress (see: DHFL, IL&FS subsidiaries that were AA-rated before collapse). Liquidity on exchange is poor — bid-ask spreads can be 50–100 bps.",
    riskDrivers: ["Credit default risk from lower-rated issuers", "Illiquidity on secondary market (thin volumes)", "Rating downgrade during holding period", "TDS on interest adds friction for non-corporate investors", "Promoter governance risk for mid-size companies"],
    strategy: "Buy and hold to maturity for best results — relying on coupon as yield. If selling on exchange, face illiquidity discount. Best approach: buy at issue (primary market) for full yield; hold to maturity to avoid mark-to-market risk. Platforms like IndiaBonds, GoldenPi, Wint Wealth facilitate NCD purchases.",
    typicalBorrowers: ["NBFCs: Muthoot Finance (AA+), Manappuram (AA), IIFL Finance (AA-)", "Real estate developers: Prestige, Phoenix (BBB+ to AA-)", "Small finance banks: AU Small Finance, Equitas (raising money via bonds)", "Mid-size manufacturing: Star Health, Inox Leisure bonds", "Microfinance: MFI companies issuing bonds for portfolio funding"],
    fundRatings: [
      { rating: "AA / AA-", pct: 40, color: "bg-yellow-500" },
      { rating: "A+ / A", pct: 40, color: "bg-orange-500" },
      { rating: "BBB / Below", pct: 20, color: "bg-red-500" },
    ],
    borrowerRatings: "Rated by CRISIL, ICRA, CARE, or India Ratings. Read the credit rating rationale carefully — focus on the 'key rating sensitivities' which tells you what would cause a downgrade. Always prefer NCDs with asset backing (secured NCDs) over unsecured ones. Secured NCDs have priority claim on assets in liquidation.",
    exampleFundsOrIssuers: ["Muthoot Finance NCD (AA+)", "Manappuram Finance NCD (AA)", "IIFL Finance NCD (AA-)", "Tata Capital Housing Finance NCD (AAA)", "L&T Finance NCD (AA+)", "Aditya Birla Finance NCD (AAA)"],
    suitableFor: "Yield-seeking investors who can analyse credit; hold-to-maturity strategy preferred; not for capital preservation",
    keyFeatures: ["Higher yield for credit premium", "Listed on BSE/NSE — some secondary tradability", "CRISIL/ICRA rated — read full rating rationale", "Prefer secured NCDs over unsecured"],
    taxSummary: "Coupon at slab; capital gains 10% LTCG if listed & held >12M",
    regime: "SEBI (Issue and Listing of Non-Convertible Securities) Regulations, 2021",
  },
  {
    id: "mld",
    name: "Market Linked Debentures (MLDs)",
    category: "alternative",
    subcategory: "Structured Products",
    description: "Returns linked to a market index (Nifty 50, G-Sec index) rather than fixed coupon. Post-October 2023 budget amendment, all MLD gains are taxed at slab rate — significantly reducing attractiveness.",
    yieldMin: 9.0, yieldMax: 12.0, yieldLabel: "Indicative Gross Yield",
    taxComponents: [
      { name: "All gains (post Oct 2023)", proportion: 100, taxType: "slab", description: "Finance Act 2023 amendment: all MLD gains taxed as STCG at slab rate regardless of holding period. Prior to Oct 2023, MLDs offered 10% LTCG after 12 months — this is now removed." },
    ],
    minInvestment: "₹10 Lakh (₹1L minimum per RBI circular)", lockIn: "1–3 years (illiquid)", liquidity: "low",
    risk: "medium",
    riskProfile: "Medium. The underlying market (Nifty, CRISIL bond index) determines returns. Capital-protected variants ensure return of principal but may deliver zero market-linked gain. Non-capital-protected variants can lose principal. The issuer's credit is also a risk (these are issued by NBFCs/companies).",
    riskDrivers: ["Market risk: if linked index underperforms, returns are low", "Issuer credit risk (typically NBFC/company)", "Liquidity: no secondary market, no premature exit", "Tax treatment worsened dramatically in Oct 2023 — now fully at slab", "Complex payoff structure — difficult to evaluate true yield"],
    strategy: "Structured product where principal is invested in AAA bonds (to protect capital) and residual amount buys index options (for upside). Alternatively, returns are linked to a fixed income index (CRISIL Composite Bond Fund Index) to mimic bond returns with market-linked taxation. Post-Oct 2023 tax change, use cases are limited.",
    typicalBorrowers: ["Issued by NBFCs: Edelweiss, Bajaj Finance, IIFL, Piramal", "Coupon linked to: Nifty 50 performance / BSE 500 / CRISIL Bond Index / G-Sec yields", "Underlying investments: typically AAA-rated bonds + derivatives for market linkage"],
    fundRatings: [
      { rating: "Issuer: AAA–AA rated NBFCs (typically)", pct: 70, color: "bg-yellow-500" },
      { rating: "Market-linked component (derivatives)", pct: 30, color: "bg-blue-500" },
    ],
    borrowerRatings: "The issuer of the MLD (typically a large NBFC) must be carefully evaluated. The structure is rated by the issuer's own credit quality, not the underlying. Post Oct 2023 tax change, MLDs have lost their primary appeal — most wealth managers no longer recommend them for HNI portfolios.",
    exampleFundsOrIssuers: ["Edelweiss MLD (Nifty-linked)", "Bajaj Finance MLD (G-Sec linked)", "IIFL MLD", "Piramal Capital MLD", "Note: post Oct 2023, many issuers have stopped new issuances"],
    suitableFor: "Very limited use cases post-Oct 2023; mostly of historical relevance; evaluate carefully before investing",
    keyFeatures: ["Index-linked returns (capital protection variants available)", "Tax advantage REMOVED Oct 2023 — now fully at slab", "Illiquid — no premature exit", "Complex structure — get full term sheet before investing"],
    taxSummary: "100% at slab rate (LTCG benefit removed Oct 2023 — major disadvantage)",
    regime: "Post Finance Act 2023 (Oct 1, 2023 onwards)",
  },
  {
    id: "p2p",
    name: "P2P Lending Platforms",
    category: "alternative",
    subcategory: "NBFC-P2P (RBI Regulated)",
    description: "RBI-regulated fintech platforms matching retail lenders with personal/MSME borrowers. High stated yields (10–14%) with real default risk. Net yields after defaults are typically 8–10%.",
    yieldMin: 10.0, yieldMax: 14.0, yieldLabel: "Gross Yield (pre-defaults)",
    taxComponents: [
      { name: "Interest Income", proportion: 100, taxType: "slab", description: "All interest income taxed at slab rate. Defaults may be deductible as bad debts (platform-specific conditions apply — consult tax advisor)." },
    ],
    minInvestment: "₹500 per loan (RBI max ₹50L total across all P2P platforms)", lockIn: "Until loan maturity (1–36 months)", liquidity: "low",
    risk: "high",
    riskProfile: "High. Individual borrowers are subprime/near-prime consumers without access to formal bank credit. Default rates across the industry range from 3–10% (best-case) to 15–25% (economic stress periods). Diversification across 200+ loans is essential. The real net yield after defaults is often 2–4% lower than stated gross yield.",
    riskDrivers: ["Borrower default rate (unsecured personal loans to non-prime borrowers)", "Platform-level risk: NBFC-P2P can suspend withdrawals (regulatory action)", "Liquidity: no premature exit once loans are disbursed", "Regulatory risk: RBI tightened norms in 2024 (banned liquidity products, escrow rules)", "Fraud risk: platform level or borrower identity fraud"],
    strategy: "Retail investors select loans (or use auto-invest features) across credit grades (A to E). Repayments (EMIs) of principal + interest flow back monthly. Reinvest EMIs to maintain yield. Key insight: diversification is critical — invest ₹500–₹1,000 per loan across 100–500+ loans. NBFC-P2P platforms must maintain separate escrow for lender/borrower funds.",
    typicalBorrowers: ["Salaried individuals (personal loans for consumption, medical, travel)", "MSME/self-employed entrepreneurs (working capital loans)", "Gig workers (small-ticket short-term credit)", "First-time credit borrowers without CIBIL score history", "Borrowers with CIBIL 600–720 score (banks prefer 750+)"],
    fundRatings: [
      { rating: "A grade borrowers (low default risk)", pct: 30, color: "bg-yellow-500" },
      { rating: "B/C grade (medium risk)", pct: 45, color: "bg-orange-500" },
      { rating: "D/E grade (high risk, high yield)", pct: 25, color: "bg-red-500" },
    ],
    borrowerRatings: "Borrowers are rated by platforms using proprietary credit models (Bureau score, bank statement analysis, digital footprint). CIBIL/Experian scores of borrowers typically range from 550–720. Not externally rated. Key: RBI mandated in 2024 that P2P platforms cannot guarantee returns or offer any liquidity products — they must operate as pure marketplaces.",
    exampleFundsOrIssuers: ["LenDenClub (largest P2P by volume)", "Lendbox (popular for MSME lending)", "Faircent (one of the first P2P platforms)", "RupeeCircle", "Liquiloans (suspended by RBI in 2024 — caution)", "Note: Cred Mint (Cred's P2P product) discontinued 2023"],
    suitableFor: "Small allocation (max 2–5% of portfolio) for risk-tolerant investors; max ₹50L limit per RBI rules",
    keyFeatures: ["RBI NBFC-P2P regulated", "Diversify across 200+ loans minimum", "Net yield after defaults: typically 8–10%", "RBI tightened norms in 2024 — check platform compliance", "Max ₹50L per lender across all P2P platforms"],
    taxSummary: "100% interest at slab rate; defaults may be deductible (platform/product dependent)",
    regime: "NBFC-P2P — RBI Master Directions 2017 (amended 2024)",
  },
  {
    id: "invoice-discounting",
    name: "Invoice Discounting / TReDS",
    category: "alternative",
    subcategory: "Trade Finance (RBI/SEBI)",
    description: "Short-term financing (30–120 days) against verified invoices of large corporates. Very short tenure with annualised yields of 10–13%. Credit risk is of the large anchor corporate, not the MSME seller.",
    yieldMin: 10.0, yieldMax: 13.0, yieldLabel: "Annualised Yield",
    taxComponents: [
      { name: "Discount / Interest Income", proportion: 100, taxType: "slab", description: "Discount earned on invoice purchase is interest income — taxed at slab rate. No TDS typically on exchange-traded TReDS invoices." },
    ],
    minInvestment: "₹50,000 per invoice (platform-dependent)", lockIn: "30–120 days per invoice", liquidity: "low",
    risk: "medium",
    riskProfile: "Medium. The credit risk is on the large anchor corporate (e.g., Tata Motors, ITC, Reliance — large well-rated companies) that owes the invoice, NOT on the MSME supplier. This makes it fundamentally different from P2P — you're effectively lending to large, credit-worthy corporates at short tenure. Key risk: platform fraud/failure, anchor corporate dispute on invoice.",
    riskDrivers: ["Invoice dispute risk: anchor corporate rejects invoice payment", "Platform/marketplace risk (ensure SEBI-registered TReDS or RBI-regulated platform)", "Concentration in one anchor (diversify across multiple anchors)", "Systemic risk: recession causes payment delays from large corporates"],
    strategy: "MSME supplier that sold goods to a large corporate (e.g., TCS ordered parts from a small manufacturer) needs payment 60 days early. They list the invoice on TReDS (M1xchange, RXIL, etc.). Investor buys the invoice at a discount. At maturity (when TCS pays the invoice), investor receives full invoice value. Annualised discount = the yield.",
    typicalBorrowers: ["Anchor corporates (the REAL credit risk): Tata Motors, Mahindra, ITC, Reliance, Maruti, ONGC, large PSUs", "MSME suppliers: Auto ancillary manufacturers, FMCG distributors, pharma raw material suppliers, construction contractors", "Government PSU supply chains (highest safety — government pays the invoice)"],
    fundRatings: [
      { rating: "Anchor: A-rated and above (CRISIL/ICRA)", pct: 75, color: "bg-emerald-500" },
      { rating: "Anchor: BBB to A-", pct: 20, color: "bg-yellow-500" },
      { rating: "Smaller anchors", pct: 5, color: "bg-orange-500" },
    ],
    borrowerRatings: "The credit quality that matters is the anchor corporate — target A-rated and above. On TReDS (RBI/SEBI regulated), invoices are mandatorily insured against anchor default. Non-TReDS platforms (like Kredx, Vayana) are less regulated — exercise more caution. All TReDS invoices are factored (three-party agreement: MSME, anchor, factor/investor).",
    exampleFundsOrIssuers: ["M1xchange (RXIL-backed, promoted by SIDBI/NSE)", "Receivables Exchange of India Ltd (RXIL)", "Invoicemart (A.TREDS, promoted by Axis Bank/mjunction)", "KredX (non-TReDS, higher yield, higher risk)", "Vayana Network (non-TReDS)", "CashE, Drip Capital (invoice financing platforms)"],
    suitableFor: "Short-term surplus deployment (30–120 days); corporate treasuries; investors seeking anchor corporate exposure at MSME yields",
    keyFeatures: ["Anchor corporate bears the credit risk (large companies)", "Very short tenure: 30–120 days", "TReDS platforms: SEBI/RBI regulated with mandatory factoring", "Annualised 10–13% on large corporate credit quality is attractive"],
    taxSummary: "100% interest/discount income at slab rate",
    regime: "TReDS: RBI Circular on TReDS (2015) + SEBI oversight; Non-TReDS: RBI NBFC regulations",
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
const SLAB_RATES = [
  { label: "5%", value: 0.05 },
  { label: "10%", value: 0.10 },
  { label: "20%", value: 0.20 },
  { label: "30%", value: 0.30 },
];
const SURCHARGE_RATES = [
  { label: "None", value: 0 },
  { label: "10% (₹50L–1Cr)", value: 0.10 },
  { label: "15% (₹1Cr–2Cr)", value: 0.15 },
  { label: "25% (₹2Cr–5Cr)", value: 0.25 },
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
  slab:      "At income slab rate",
  ltcg10:    "10% LTCG",
  ltcg20:    "20% LTCG",
  stcg_slab: "STCG (at slab)",
  exempt:    "EXEMPT",
};

// ─── Section Header ───────────────────────────────────────────────────────────
function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-2 pt-1">
      {children}
    </p>
  );
}

// ─── Live Funds Section ───────────────────────────────────────────────────────
function fmtReturn(v: number | null) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  return <span className={cn("font-mono font-semibold", v >= 0 ? "text-emerald-400" : "text-red-400")}>{v >= 0 ? "+" : ""}{v.toFixed(2)}%</span>;
}
function fmtNum(v: number | null, suffix = "", decimals = 1) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  return <span>{v.toFixed(decimals)}{suffix}</span>;
}
function fmtAum(v: number | null) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  if (v >= 100000) return <span>{(v / 100000).toFixed(1)}L Cr</span>;
  if (v >= 1000) return <span>{(v / 1000).toFixed(1)}k Cr</span>;
  return <span>{v.toFixed(0)} Cr</span>;
}

function LiveFundsSection({ categoryId, fetchedAt }: { categoryId: string; fetchedAt: string }) {
  const { data, isLoading, isError } = useQuery<{ funds: LiveFund[]; fetchedAt: string }>({
    queryKey: ["debt-category-funds", categoryId],
    queryFn: () => fetch(`/api/debt-research/category-funds?categoryId=${categoryId}`).then(r => r.json()),
    staleTime: 2 * 60 * 60 * 1000,
    retry: 1,
  });

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-6 text-muted-foreground text-sm">
        <Loader2 className="size-4 animate-spin" />
        Fetching live fund data from mfapi.in…
      </div>
    );
  }
  if (isError || !data?.funds?.length) {
    return <p className="text-xs text-muted-foreground py-2">Live data unavailable — mfapi.in may be slow. Try again shortly.</p>;
  }

  const catAvg1y = data.funds.find(f => f.categoryAvgReturn1y != null)?.categoryAvgReturn1y ?? null;
  const as = data.fetchedAt ? new Date(data.fetchedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between flex-wrap gap-1">
        <div className="flex items-center gap-1.5 text-xs text-emerald-400">
          <Radio className="size-3" />
          Live data · {data.funds.length} funds · Source: mfapi.in
        </div>
        {as && <span className="text-[10px] text-muted-foreground">As of {as}</span>}
      </div>
      {catAvg1y != null && (
        <div className="text-xs text-muted-foreground px-1">
          Category avg 1Y return: <span className="font-semibold text-foreground">{catAvg1y.toFixed(2)}%</span>
        </div>
      )}
      <div className="rounded-lg border border-border/50 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-muted-foreground">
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
                <tr key={f.schemeCode} className={cn("border-t border-border/30", i % 2 === 0 ? "" : "bg-muted/20")}>
                  <td className="px-3 py-2 max-w-[160px]">
                    <div className="font-medium leading-tight truncate" title={f.schemeName}>
                      {f.schemeName.replace(/\s*(Direct|Dir)\s*(Plan|Growth|Plan\s*[-–]\s*Growth)\s*$/i, "").replace(/\s*-\s*Growth\s*$/i, "")}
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
      <p className="text-[10px] text-muted-foreground">Returns are CAGR for 3Y/5Y, absolute for 1Y. Duration in years. Data from mfapi.in + Groww.</p>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────
export default function DebtResearch() {
  const [tab, setTab] = useState<"plain" | "alternative">("plain");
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
            Compare debt products by after-tax yield, risk profile, and borrower quality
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
        {(["plain", "alternative"] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={cn("px-4 py-2 rounded-lg text-sm font-medium border transition-colors",
              tab === t ? "bg-primary text-primary-foreground border-primary"
                : "border-border text-muted-foreground hover:text-foreground")}>
            {t === "plain" ? "Mutual Funds & Bonds" : "Alternative Debt Products"}
          </button>
        ))}
        {tab === "alternative" && (
          <Badge variant="outline" className="text-amber-400 border-amber-400/40 bg-amber-400/10 text-xs ml-1">
            Min ₹1L–₹1Cr investment
          </Badge>
        )}
      </div>

      {/* Notice banner */}
      {tab === "plain" ? (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20">
          <Info className="size-4 text-amber-400 mt-0.5 shrink-0" />
          <p className="text-amber-300/90 text-xs leading-relaxed">
            <strong>Post April 1, 2023:</strong> All debt mutual fund gains are taxed at the investor's income slab rate — LTCG benefit and indexation have been removed. Click any row for detailed risk profile, borrower quality, and tax breakdown.
          </p>
        </div>
      ) : (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-blue-500/10 border border-blue-500/20">
          <Info className="size-4 text-blue-400 mt-0.5 shrink-0" />
          <p className="text-blue-300/90 text-xs leading-relaxed">
            Alternative products have complex tax structures and often higher risk. IRR figures are indicative — actual returns depend on credit performance and manager quality. Click any row for full strategy, borrower profile, and credit rating breakdown.
          </p>
        </div>
      )}

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 text-xs text-muted-foreground">
                  <th className="px-4 py-3 text-left font-medium">Product</th>
                  <th className="px-3 py-3 text-left font-medium">Type</th>
                  <th className="px-3 py-3 text-right font-medium">{tab === "plain" ? "YTM Range" : "IRR Range"}</th>
                  <th className="px-3 py-3 text-right font-medium">After-Tax Yield</th>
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
                  const isMixed = product.taxComponents.length > 1;
                  return (
                    <tr key={product.id} onClick={() => setSelected(product)}
                      className="border-b border-border/30 last:border-0 hover:bg-muted/40 transition-colors cursor-pointer group"
                      data-testid={`row-debt-product-${product.id}`}>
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
                        <span className="font-mono text-sm font-bold text-emerald-400">
                          {atMin === atMax ? `${fmt(atMin)}%` : `${fmt(atMin)}–${fmt(atMax)}%`}
                        </span>
                        <div className="text-xs text-muted-foreground">post-tax</div>
                      </td>
                      <td className="px-3 py-3 text-center">
                        {allSlab ? (
                          <Badge variant="outline" className="text-xs font-normal text-orange-400 border-orange-400/30 bg-orange-400/10">Slab</Badge>
                        ) : isMixed ? (
                          <Badge variant="outline" className="text-xs font-normal text-blue-400 border-blue-400/30 bg-blue-400/10">Mixed</Badge>
                        ) : (
                          <Badge variant="outline" className="text-xs font-normal text-emerald-400 border-emerald-400/30 bg-emerald-400/10">LTCG</Badge>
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
                        <p className="text-xs text-muted-foreground mb-1">After-Tax Yield</p>
                        <p className="text-xl font-bold font-mono text-emerald-400">
                          {atMin === atMax ? `${fmt(atMin)}%` : `${fmt(atMin)}–${fmt(atMax)}%`}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">At {fmt(slab * 100)}% slab</p>
                      </CardContent>
                    </Card>
                  </div>

                  {/* After-tax table */}
                  {selected.yieldMin !== selected.yieldMax && (
                    <>
                      <SectionHeading>After-Tax at Various Yield Points</SectionHeading>
                      <div className="rounded-lg border border-border/50 overflow-hidden -mt-3">
                        <table className="w-full text-xs">
                          <thead className="bg-muted/40">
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

                  {/* ── Live Fund Data (MF categories only) ── */}
                  {LIVE_DATA_CATEGORIES.has(selected.id) && (
                    <>
                      <Separator />
                      <div>
                        <SectionHeading><TrendingUp className="size-3 inline mr-1" />Live Fund Data — Top Funds in This Category</SectionHeading>
                        <LiveFundsSection categoryId={selected.id} fetchedAt="" />
                      </div>
                    </>
                  )}

                  <Separator />

                  {/* ── Risk Profile ── */}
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

                  {/* ── Strategy ── */}
                  <div>
                    <SectionHeading><TrendingUp className="size-3 inline mr-1" />Underlying Strategy</SectionHeading>
                    <p className="text-sm leading-relaxed">{selected.strategy}</p>
                  </div>

                  <Separator />

                  {/* ── Typical Borrowers ── */}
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

                  {/* ── Credit Rating Profile ── */}
                  <div>
                    <SectionHeading><Star className="size-3 inline mr-1" />Portfolio Credit Rating Breakdown</SectionHeading>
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

                  {/* ── Real Examples ── */}
                  <div>
                    <SectionHeading><BarChart2 className="size-3 inline mr-1" />Real-World Examples</SectionHeading>
                    <div className="flex flex-wrap gap-1.5">
                      {selected.exampleFundsOrIssuers.map((e, i) => (
                        <Badge key={i} variant="outline" className="text-xs font-normal">{e}</Badge>
                      ))}
                    </div>
                  </div>

                  <Separator />

                  {/* ── Tax Components ── */}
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
                            Effective rate on this component:{" "}
                            <span className="font-semibold text-foreground">
                              {fmt(effectiveTaxRate(slab, surcharge, comp.taxType) * 100)}%
                            </span>
                            {" "}(incl. surcharge & 4% cess)
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <Separator />

                  {/* ── Quick Facts ── */}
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

                  {/* ── Tax Summary ── */}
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
