import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import {
  TrendingUp, Shield, Clock, IndianRupee, Info, ChevronRight,
  Layers, Zap, Building2, AlertTriangle, CheckCircle2, XCircle,
} from "lucide-react";

// ─── Types ────────────────────────────────────────────────────────────────────
interface TaxComponent {
  name: string;
  proportion: number;
  taxType: "slab" | "ltcg10" | "ltcg20" | "stcg_slab" | "exempt";
  description: string;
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
  suitableFor: string;
  keyFeatures: string[];
  taxSummary: string;
  regime: string;
}

// ─── Product Data ─────────────────────────────────────────────────────────────
const PRODUCTS: DebtProduct[] = [
  // ── Plain Vanilla ──
  {
    id: "liquid",
    name: "Liquid Funds",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Invest in money market instruments and short-term debt with maturity up to 91 days. The safest debt MF category.",
    yieldMin: 6.8, yieldMax: 7.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate (post Apr 2023 amendment)" }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    suitableFor: "Parking surplus cash, emergency funds",
    keyFeatures: ["T+1 redemption", "No exit load after 7 days", "Very stable NAV", "Better than savings account"],
    taxSummary: "100% at slab rate (no LTCG benefit)",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "ultra-short",
    name: "Ultra Short Duration",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Invest in instruments with Macaulay duration of 3–6 months. Slightly higher yield than liquid with minimal rate risk.",
    yieldMin: 7.0, yieldMax: 7.5, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    suitableFor: "3–6 month investment horizon",
    keyFeatures: ["T+1 to T+2 redemption", "Low interest rate sensitivity", "Moderate liquidity"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "low-duration",
    name: "Low Duration Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Portfolio duration of 6–12 months. Good balance of yield pickup over ultra-short with limited rate risk.",
    yieldMin: 7.2, yieldMax: 7.8, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    suitableFor: "6–12 month investment horizon",
    keyFeatures: ["Moderate credit risk exposure", "Better yields than ultra-short", "T+2 settlement"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "short-duration",
    name: "Short Duration Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Macaulay duration of 1–3 years. Suitable for investors comfortable with moderate interest rate risk.",
    yieldMin: 7.3, yieldMax: 8.0, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    suitableFor: "1–3 year horizon, moderate risk appetite",
    keyFeatures: ["Good yield pickup", "Some rate sensitivity", "Mix of AAA & AA bonds"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "medium-duration",
    name: "Medium Duration Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Duration of 3–4 years. Higher yield but meaningfully sensitive to interest rate changes.",
    yieldMin: 7.5, yieldMax: 8.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹500", lockIn: "None", liquidity: "medium", risk: "medium",
    suitableFor: "3–5 year horizon, rate-decline environment",
    keyFeatures: ["High rate sensitivity (capital gains potential)", "Mix of government & corporate bonds"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "corporate-bond",
    name: "Corporate Bond Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Min 80% in AA+ or higher rated corporate bonds. Best-in-class credit with competitive yields.",
    yieldMin: 7.5, yieldMax: 8.3, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low-medium",
    suitableFor: "2–4 year horizon, seeking high-grade corporate exposure",
    keyFeatures: ["Min 80% in AA+ & above", "Good liquidity", "Predictable returns"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "banking-psu",
    name: "Banking & PSU Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "80%+ invested in bank and PSU bonds (quasi-sovereign quality). Excellent risk-adjusted yields.",
    yieldMin: 7.3, yieldMax: 8.0, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "low",
    suitableFor: "Conservative investors seeking higher yield than gilt",
    keyFeatures: ["Implicit sovereign backing for PSUs", "High liquidity", "Better than FDs post-tax at lower slabs"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "gilt",
    name: "Gilt Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "100% in government securities. Zero credit risk but high interest rate sensitivity.",
    yieldMin: 6.9, yieldMax: 7.8, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹500", lockIn: "None", liquidity: "high", risk: "medium",
    suitableFor: "Tactical play on rate cuts; 5+ year horizon",
    keyFeatures: ["Zero credit risk", "High duration risk", "Capital appreciation in rate-cut cycle", "10Y g-sec exposure"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "credit-risk",
    name: "Credit Risk Fund",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Min 65% in AA and below rated instruments. Higher yield in exchange for credit risk.",
    yieldMin: 8.5, yieldMax: 10.5, yieldLabel: "YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹500", lockIn: "None (but exit load for 12 months)", liquidity: "medium", risk: "high",
    suitableFor: "Sophisticated investors with 3+ year horizon and high risk tolerance",
    keyFeatures: ["Higher yield from credit premium", "Illiquidity risk in stress events", "Potential credit events"],
    taxSummary: "100% at slab rate",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "fmp",
    name: "Fixed Maturity Plans (FMP)",
    category: "plain",
    subcategory: "Debt Mutual Fund",
    description: "Close-ended funds with fixed maturity matching underlying bonds. Predictable return profile.",
    yieldMin: 7.2, yieldMax: 8.0, yieldLabel: "Indicative YTM",
    taxComponents: [{ name: "All gains", proportion: 100, taxType: "slab", description: "Entire return taxed at income slab rate" }],
    minInvestment: "₹5,000", lockIn: "Until maturity (1–3 years typically)", liquidity: "low",
    risk: "low-medium",
    suitableFor: "Investors with known investment horizon matching FMP tenor",
    keyFeatures: ["Predictable return", "No exit before maturity (unless listed)", "Lower expense ratio", "No reinvestment risk"],
    taxSummary: "100% at slab rate (indexation removed post Apr 2023)",
    regime: "Post Apr 1, 2023",
  },
  {
    id: "corporate-fd",
    name: "Corporate Fixed Deposits",
    category: "plain",
    subcategory: "Fixed Deposit",
    description: "FDs offered by NBFCs and companies. Higher interest than bank FDs with some credit risk.",
    yieldMin: 7.5, yieldMax: 9.0, yieldLabel: "Interest Rate",
    taxComponents: [{ name: "Interest Income", proportion: 100, taxType: "slab", description: "Interest taxed at slab. TDS deducted @ 10% by issuer if interest exceeds ₹5,000/year." }],
    minInvestment: "₹1,000–10,000", lockIn: "6 months to 5 years", liquidity: "low",
    risk: "low-medium",
    suitableFor: "Investors in low tax brackets seeking predictable income",
    keyFeatures: ["Higher yield than bank FDs", "DICGC not applicable (not insured)", "TDS at 10% on interest", "Interest can be cumulative or periodic"],
    taxSummary: "100% interest at slab; TDS @ 10%",
    regime: "Standard",
  },
  {
    id: "sgb",
    name: "Sovereign Gold Bonds (SGB)",
    category: "plain",
    subcategory: "Government Security",
    description: "RBI-issued bonds denominated in grams of gold. Pay 2.5% annual interest + gold price appreciation.",
    yieldMin: 2.5, yieldMax: 2.5, yieldLabel: "Interest (+ gold appreciation)",
    taxComponents: [
      { name: "2.5% Interest", proportion: 30, taxType: "slab", description: "Semi-annual interest taxed at slab rate. TDS not applicable." },
      { name: "Capital Appreciation (held to 8yr maturity)", proportion: 70, taxType: "exempt", description: "Redemption at maturity is completely exempt from capital gains tax — the biggest advantage of SGBs." },
    ],
    minInvestment: "1 gram (≈₹7,000)", lockIn: "5 year lock-in; 8 year maturity", liquidity: "low",
    risk: "medium",
    suitableFor: "Long-term gold allocation with tax efficiency at maturity",
    keyFeatures: ["2.5% guaranteed interest + gold returns", "Capital gains EXEMPT at maturity", "Sovereign guarantee", "Can be used as collateral"],
    taxSummary: "Interest at slab; capital gains EXEMPT at maturity",
    regime: "Special — Maturity gains tax-free",
  },

  // ── Alternative Products ──
  {
    id: "reit",
    name: "REITs (Real Estate Investment Trusts)",
    category: "alternative",
    subcategory: "Regulated Alternative",
    description: "Publicly listed trusts owning income-producing real estate assets (offices, malls). Pay 90%+ of distributable cash as distributions.",
    yieldMin: 7.5, yieldMax: 9.0, yieldLabel: "Distribution Yield",
    taxComponents: [
      { name: "Interest (from SPV)", proportion: 45, taxType: "slab", description: "Pass-through interest from subsidiaries — taxed at investor's slab rate." },
      { name: "Dividend (from SPV)", proportion: 30, taxType: "slab", description: "Dividend income from subsidiaries — taxed at slab (not exempt under 10(34))." },
      { name: "Return of Capital (Amortization)", proportion: 15, taxType: "exempt", description: "Repayment of principal — NOT taxable, but reduces cost of acquisition for future gains." },
      { name: "Capital Gains (on sale of units)", proportion: 10, taxType: "ltcg10", description: "Units held >36 months: 10% LTCG without indexation. Units held <36 months: STCG at slab." },
    ],
    minInvestment: "1 unit (≈₹200–350)", lockIn: "None (listed)", liquidity: "medium",
    risk: "medium",
    suitableFor: "Investors seeking real estate income with liquidity and tax efficiency",
    keyFeatures: ["Mandatory 90% distribution", "Embassy, Mindspace, Nexus, Brookfield listed in India", "Inflation-linked rent escalations", "No stamp duty on transfer"],
    taxSummary: "Mixed: Interest+dividend at slab; amortization tax-free; LTCG 10% after 36M",
    regime: "SEBI Regulated REIT",
  },
  {
    id: "invit",
    name: "InvITs (Infrastructure Investment Trusts)",
    category: "alternative",
    subcategory: "Regulated Alternative",
    description: "Listed trusts owning operational infrastructure assets (roads, power lines, pipelines). Distributions include interest, dividend, and return of capital.",
    yieldMin: 9.0, yieldMax: 11.0, yieldLabel: "Distribution Yield",
    taxComponents: [
      { name: "Interest Component", proportion: 50, taxType: "slab", description: "Pass-through interest from subsidiary SPVs — taxed at investor slab." },
      { name: "Dividend Component", proportion: 25, taxType: "slab", description: "Dividends from subsidiaries — taxed at slab rate." },
      { name: "Return of Capital", proportion: 15, taxType: "exempt", description: "Amortization of debt — not taxable, reduces cost basis." },
      { name: "Capital Gains", proportion: 10, taxType: "ltcg10", description: "LTCG at 10% after 36 months holding. STCG at slab before 36 months." },
    ],
    minInvestment: "1 unit (≈₹100–150)", lockIn: "None (listed)", liquidity: "medium",
    risk: "medium",
    suitableFor: "Long-term income investors comfortable with infrastructure sector risk",
    keyFeatures: ["Higher yield than REITs", "Regulatory revenue visibility", "IRB, Highways InvIT, India Grid Trust, PowerGrid InvIT", "Leverage caps regulated by SEBI"],
    taxSummary: "Mixed: Interest+dividend at slab; amortization tax-free; LTCG 10% after 36M",
    regime: "SEBI Regulated InvIT",
  },
  {
    id: "venture-debt",
    name: "Venture Debt / Performing Credit Funds",
    category: "alternative",
    subcategory: "Category II AIF",
    description: "Private credit funds lending to growth-stage startups and mid-market companies at high interest rates, often with equity warrants for upside participation.",
    yieldMin: 14.0, yieldMax: 20.0, yieldLabel: "Net IRR",
    taxComponents: [
      { name: "Interest Income (pass-through)", proportion: 75, taxType: "slab", description: "AIF Category II: pass-through taxation. Interest component flows to investors and is taxed at their slab rate." },
      { name: "Equity/Warrant Upside", proportion: 25, taxType: "ltcg10", description: "Gains from equity warrants held >24 months: 10% LTCG. Shorter: 15% STCG (listed) or slab (unlisted)." },
    ],
    minInvestment: "₹1 Cr (SEBI minimum)", lockIn: "3–5 years (close-ended)", liquidity: "low",
    risk: "high",
    suitableFor: "HNI/Family offices seeking high-yield with startup ecosystem exposure",
    keyFeatures: ["10–15% interest + warrant kicker", "Portfolio diversification across 15–25 companies", "Category II AIF — no leverage", "Typical 3-year funds with 1-year extensions"],
    taxSummary: "Interest at slab (pass-through); warrant gains as capital gains",
    regime: "Category II AIF",
  },
  {
    id: "high-yield-ncd",
    name: "Listed High Yield NCDs / Bonds",
    category: "alternative",
    subcategory: "Non-Convertible Debentures",
    description: "Listed debentures issued by lower-rated (BBB to AA-) companies offering premium yields. Traded on BSE/NSE.",
    yieldMin: 10.0, yieldMax: 13.0, yieldLabel: "Yield to Maturity",
    taxComponents: [
      { name: "Interest Income", proportion: 80, taxType: "slab", description: "Coupon interest taxed at slab rate. TDS @ 10% deducted by issuer." },
      { name: "Capital Gains (listed, held >12M)", proportion: 20, taxType: "ltcg10", description: "Listed NCDs held >12 months: 10% LTCG without indexation. <12 months: STCG at slab." },
    ],
    minInvestment: "₹1,000 (1 debenture)", lockIn: "None (listed)", liquidity: "medium",
    risk: "medium-high",
    suitableFor: "Yield-seeking investors comfortable with credit analysis",
    keyFeatures: ["Higher yield for credit risk premium", "Tradeable on exchange", "Rating from CRISIL/ICRA", "Default risk higher than bank bonds"],
    taxSummary: "Interest at slab; capital gains 10% LTCG (listed, >12M)",
    regime: "Listed Securities",
  },
  {
    id: "performing-credit",
    name: "Performing Credit Funds",
    category: "alternative",
    subcategory: "Category II AIF",
    description: "Private credit funds targeting mid-market Indian companies via secured structured credit. Typically 100% debt, no equity warrants.",
    yieldMin: 13.0, yieldMax: 17.0, yieldLabel: "Net IRR",
    taxComponents: [
      { name: "Interest (pass-through)", proportion: 95, taxType: "slab", description: "Pure debt Category II AIF: entire return is interest income, taxed at investor slab." },
      { name: "Arrangement / Processing Fees", proportion: 5, taxType: "slab", description: "Fee income shared with investors — treated as income at slab." },
    ],
    minInvestment: "₹1 Cr", lockIn: "3–4 years", liquidity: "low",
    risk: "medium-high",
    suitableFor: "Family offices seeking secured private credit returns",
    keyFeatures: ["1st/2nd lien security on assets", "15–25 portfolio companies", "Monthly/quarterly interest distributions", "Managers: Vivriti, Arka, Northern Arc, Stride"],
    taxSummary: "100% interest income at slab (pass-through Category II AIF)",
    regime: "Category II AIF",
  },
  {
    id: "mld",
    name: "Market Linked Debentures (MLDs)",
    category: "alternative",
    subcategory: "Structured Products",
    description: "Returns linked to a market index or rate. Post-October 2023 amendment, all MLD gains taxed at slab rate (LTCG benefit removed).",
    yieldMin: 9.0, yieldMax: 12.0, yieldLabel: "Indicative IRR",
    taxComponents: [
      { name: "All returns", proportion: 100, taxType: "slab", description: "Post Oct 1, 2023: All MLD gains taxed as short-term capital gains at slab rate regardless of holding period." },
    ],
    minInvestment: "₹10 Lakh", lockIn: "1–3 years", liquidity: "low",
    risk: "medium",
    suitableFor: "Reduced attractiveness post-Oct 2023 tax change; limited use cases remain",
    keyFeatures: ["Capital protection variants available", "Return linked to Nifty 50 or G-Sec index", "Tax treatment changed Oct 2023 — now fully at slab", "Issued by NBFCs & corporates"],
    taxSummary: "100% at slab rate (post Oct 2023 — LTCG benefit removed)",
    regime: "Post Oct 1, 2023 Amendment",
  },
  {
    id: "p2p",
    name: "P2P Lending Platforms",
    category: "alternative",
    subcategory: "Fintech Credit",
    description: "RBI-regulated platforms connecting retail lenders with borrowers. High stated yields with meaningful default risk.",
    yieldMin: 10.0, yieldMax: 14.0, yieldLabel: "Gross Yield (pre-defaults)",
    taxComponents: [
      { name: "Interest Income", proportion: 100, taxType: "slab", description: "All interest income taxed at slab. Defaults are deductible against interest income in same year (subject to conditions)." },
    ],
    minInvestment: "₹500 per loan", lockIn: "Until loan maturity", liquidity: "low",
    risk: "high",
    suitableFor: "Risk-tolerant investors who understand default risk; small allocation only",
    keyFeatures: ["RBI NBFC-P2P regulated", "Diversify across 100+ loans", "Net yield after defaults often 8–10%", "Platforms: Lendbox, Faircent, LenDenClub", "Max ₹50L across all P2P platforms per lender"],
    taxSummary: "100% interest at slab; defaults potentially deductible",
    regime: "NBFC-P2P (RBI)",
  },
  {
    id: "invoice-discounting",
    name: "Invoice Discounting / TReDS",
    category: "alternative",
    subcategory: "Trade Finance",
    description: "Short-term financing against verified invoices of large corporates. Very short tenure (30–120 days) with high annualized yields.",
    yieldMin: 10.0, yieldMax: 13.0, yieldLabel: "Annualized Yield",
    taxComponents: [
      { name: "Discounting Income", proportion: 100, taxType: "slab", description: "Discount earned on invoice is interest income — taxed at slab rate." },
    ],
    minInvestment: "₹50,000", lockIn: "30–120 days", liquidity: "low",
    risk: "medium",
    suitableFor: "Short-term deployment with acceptable credit quality from anchor corporates",
    keyFeatures: ["Anchor: large creditworthy corporates (CRISIL A+ and above)", "Very short tenure", "TReDS platforms: M1xchange, Receivables Exchange, RXIL", "Lower risk than P2P due to corporate anchoring"],
    taxSummary: "100% interest income at slab",
    regime: "RBI / SEBI TReDS",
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
  if (type === "stcg_slab" || type === "slab") return slab * (1 + surcharge) * (1 + CESS);
  return 0;
}

function calcAfterTaxYield(grossYield: number, product: DebtProduct, slab: number, surcharge: number) {
  let afterTax = 0;
  for (const comp of product.taxComponents) {
    const rate = effectiveTaxRate(slab, surcharge, comp.taxType);
    afterTax += (comp.proportion / 100) * grossYield * (1 - rate);
  }
  return afterTax;
}

function fmt(n: number) { return n.toFixed(2); }

const RISK_CONFIG: Record<string, { label: string; color: string }> = {
  "low": { label: "Low", color: "text-emerald-400 bg-emerald-400/10 border-emerald-400/30" },
  "low-medium": { label: "Low–Med", color: "text-teal-400 bg-teal-400/10 border-teal-400/30" },
  "medium": { label: "Medium", color: "text-amber-400 bg-amber-400/10 border-amber-400/30" },
  "medium-high": { label: "Med–High", color: "text-orange-400 bg-orange-400/10 border-orange-400/30" },
  "high": { label: "High", color: "text-red-400 bg-red-400/10 border-red-400/30" },
};

const LIQUIDITY_CONFIG: Record<string, { label: string; icon: React.ReactNode }> = {
  "high": { label: "High", icon: <Zap className="size-3" /> },
  "medium": { label: "Medium", icon: <Clock className="size-3" /> },
  "low": { label: "Low", icon: <AlertTriangle className="size-3" /> },
};

const TAX_TYPE_LABELS: Record<TaxComponent["taxType"], string> = {
  slab: "At income slab rate",
  ltcg10: "10% LTCG",
  ltcg20: "20% LTCG",
  stcg_slab: "STCG (at slab)",
  exempt: "EXEMPT",
};

// ─── Main Component ───────────────────────────────────────────────────────────
export default function DebtResearch() {
  const [tab, setTab] = useState<"plain" | "alternative">("plain");
  const [slab, setSlab] = useState(0.30);
  const [surcharge, setSurcharge] = useState(0);
  const [selected, setSelected] = useState<DebtProduct | null>(null);

  const filtered = useMemo(() => PRODUCTS.filter(p => p.category === tab), [tab]);

  const midYield = (p: DebtProduct) => (p.yieldMin + p.yieldMax) / 2;

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Debt Research</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Compare debt products by after-tax yield — personalised to your tax bracket
          </p>
        </div>

        {/* Tax bracket controls */}
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="pt-4 pb-3 px-4">
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-2">Your Tax Profile</p>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Income Tax Slab</p>
                <div className="flex gap-1">
                  {SLAB_RATES.map(r => (
                    <button
                      key={r.value}
                      onClick={() => setSlab(r.value)}
                      className={cn(
                        "px-2.5 py-1 rounded text-xs font-medium border transition-colors",
                        slab === r.value
                          ? "bg-primary text-primary-foreground border-primary"
                          : "border-border text-muted-foreground hover:text-foreground hover:border-primary/50"
                      )}
                    >{r.label}</button>
                  ))}
                </div>
              </div>
              <Separator orientation="vertical" className="h-10 hidden sm:block" />
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Surcharge</p>
                <Select value={String(surcharge)} onValueChange={v => setSurcharge(Number(v))}>
                  <SelectTrigger className="h-7 text-xs w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SURCHARGE_RATES.map(r => (
                      <SelectItem key={r.value} value={String(r.value)}>{r.label}</SelectItem>
                    ))}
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
      <div className="flex items-center gap-2">
        <button
          onClick={() => setTab("plain")}
          className={cn(
            "px-4 py-2 rounded-lg text-sm font-medium border transition-colors",
            tab === "plain"
              ? "bg-primary text-primary-foreground border-primary"
              : "border-border text-muted-foreground hover:text-foreground"
          )}
        >Mutual Funds & Bonds</button>
        <button
          onClick={() => setTab("alternative")}
          className={cn(
            "px-4 py-2 rounded-lg text-sm font-medium border transition-colors",
            tab === "alternative"
              ? "bg-primary text-primary-foreground border-primary"
              : "border-border text-muted-foreground hover:text-foreground"
          )}
        >Alternative Debt Products</button>
        {tab === "alternative" && (
          <Badge variant="outline" className="text-amber-400 border-amber-400/40 bg-amber-400/10 text-xs ml-1">
            Min ₹1L–₹1Cr investment
          </Badge>
        )}
      </div>

      {/* Notice for plain vanilla post-2023 */}
      {tab === "plain" && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-sm">
          <Info className="size-4 text-amber-400 mt-0.5 shrink-0" />
          <p className="text-amber-300/90 text-xs leading-relaxed">
            <strong>Post April 1, 2023:</strong> All debt mutual fund gains are taxed at the investor's income slab rate — LTCG benefit and indexation have been removed. Tax efficiency now depends solely on your income slab vs. FD/bond alternatives.
          </p>
        </div>
      )}
      {tab === "alternative" && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-blue-500/10 border border-blue-500/20 text-sm">
          <Info className="size-4 text-blue-400 mt-0.5 shrink-0" />
          <p className="text-blue-300/90 text-xs leading-relaxed">
            Alternative products carry complex tax structures and often higher risk. IRR figures are indicative — actual returns depend on credit performance, hold period, and manager skill. Click any row for detailed tax breakdown.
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
                  <th className="px-3 py-3 text-center font-medium">Tax Treatment</th>
                  <th className="px-3 py-3 text-center font-medium">Risk</th>
                  <th className="px-3 py-3 text-center font-medium">Liquidity</th>
                  <th className="w-8 py-3" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((product, idx) => {
                  const atMin = calcAfterTaxYield(product.yieldMin, product, slab, surcharge);
                  const atMax = calcAfterTaxYield(product.yieldMax, product, slab, surcharge);
                  const isMixed = product.taxComponents.length > 1;
                  const allExempt = product.taxComponents.every(c => c.taxType === "exempt");
                  const allSlab = product.taxComponents.every(c => c.taxType === "slab");
                  return (
                    <tr
                      key={product.id}
                      className="border-b border-border/30 last:border-0 hover:bg-muted/40 transition-colors cursor-pointer group"
                      onClick={() => setSelected(product)}
                      data-testid={`row-debt-product-${product.id}`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-sm">{product.name}</div>
                        <div className="text-xs text-muted-foreground mt-0.5 line-clamp-1 max-w-xs">{product.description.split(".")[0]}.</div>
                      </td>

                      <td className="px-3 py-3">
                        <Badge variant="outline" className="text-xs font-normal whitespace-nowrap">{product.subcategory}</Badge>
                      </td>

                      <td className="px-3 py-3 text-right">
                        <span className="font-mono text-sm font-medium">
                          {product.yieldMin === product.yieldMax
                            ? `${product.yieldMin}%`
                            : `${product.yieldMin}–${product.yieldMax}%`}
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
                          <Badge variant="outline" className="text-xs font-normal text-orange-400 border-orange-400/30 bg-orange-400/10">Slab Rate</Badge>
                        ) : isMixed ? (
                          <Badge variant="outline" className="text-xs font-normal text-blue-400 border-blue-400/30 bg-blue-400/10">Mixed</Badge>
                        ) : allExempt ? (
                          <Badge variant="outline" className="text-xs font-normal text-emerald-400 border-emerald-400/30 bg-emerald-400/10">Exempt</Badge>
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
                        <span className={cn(
                          "inline-flex items-center gap-1 text-xs",
                          product.liquidity === "high" ? "text-emerald-400" : product.liquidity === "medium" ? "text-amber-400" : "text-red-400"
                        )}>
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

      {/* Detail Sheet */}
      <Sheet open={!!selected} onOpenChange={open => { if (!open) setSelected(null); }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          {selected && (
            <>
              <SheetHeader className="pb-4">
                <div className="flex items-start gap-3">
                  <div className="size-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
                    <Layers className="size-5 text-primary" />
                  </div>
                  <div>
                    <SheetTitle className="text-left">{selected.name}</SheetTitle>
                    <p className="text-xs text-muted-foreground mt-0.5">{selected.subcategory} · {selected.regime}</p>
                  </div>
                </div>
              </SheetHeader>

              <div className="space-y-5">
                {/* Description */}
                <p className="text-sm text-muted-foreground leading-relaxed">{selected.description}</p>

                {/* Yield & After-Tax Summary */}
                <div className="grid grid-cols-2 gap-3">
                  <Card className="border-border/50">
                    <CardContent className="pt-3 pb-3 px-4">
                      <p className="text-xs text-muted-foreground mb-1">{selected.yieldLabel}</p>
                      <p className="text-xl font-bold font-mono">
                        {selected.yieldMin === selected.yieldMax
                          ? `${selected.yieldMin}%`
                          : `${selected.yieldMin}–${selected.yieldMax}%`}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">Gross / Pre-tax</p>
                    </CardContent>
                  </Card>
                  <Card className="border-emerald-500/30 bg-emerald-500/5">
                    <CardContent className="pt-3 pb-3 px-4">
                      <p className="text-xs text-muted-foreground mb-1">After-Tax Yield</p>
                      <p className="text-xl font-bold font-mono text-emerald-400">
                        {(() => {
                          const atMin = calcAfterTaxYield(selected.yieldMin, selected, slab, surcharge);
                          const atMax = calcAfterTaxYield(selected.yieldMax, selected, slab, surcharge);
                          return atMin === atMax ? `${fmt(atMin)}%` : `${fmt(atMin)}–${fmt(atMax)}%`;
                        })()}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">At {fmt(slab * 100)}% slab</p>
                    </CardContent>
                  </Card>
                </div>

                {/* IRR at different yields (if range exists) */}
                {selected.yieldMin !== selected.yieldMax && (
                  <div>
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">After-Tax at Various Yield Points</p>
                    <div className="rounded-lg border border-border/50 overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-muted/40">
                          <tr>
                            <th className="px-3 py-2 text-left font-medium text-muted-foreground">Gross Yield</th>
                            <th className="px-3 py-2 text-right font-medium text-muted-foreground">Tax Amount</th>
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
                  </div>
                )}

                {/* Tax Components */}
                <div>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Tax Treatment Breakdown</p>
                  <div className="space-y-2">
                    {selected.taxComponents.map((comp, i) => (
                      <div key={i} className="rounded-lg border border-border/40 p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium">{comp.name}</span>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-muted-foreground">{comp.proportion}% of return</span>
                            <Badge variant="outline" className={cn("text-xs font-normal", comp.taxType === "exempt" ? "text-emerald-400 border-emerald-400/30" : "text-orange-400 border-orange-400/30")}>
                              {TAX_TYPE_LABELS[comp.taxType]}
                            </Badge>
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">{comp.description}</p>
                        <div className="flex items-center gap-1.5 pt-1">
                          {comp.taxType === "exempt" ? (
                            <CheckCircle2 className="size-3 text-emerald-400" />
                          ) : (
                            <IndianRupee className="size-3 text-amber-400" />
                          )}
                          <span className="text-xs text-muted-foreground">
                            Effective rate on this component:{" "}
                            <span className="font-semibold text-foreground">
                              {fmt(effectiveTaxRate(slab, surcharge, comp.taxType) * 100)}%
                            </span>
                            {" "}(incl. surcharge & 4% cess)
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <Separator />

                {/* Product Details */}
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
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
                    <span className={cn(
                      "inline-flex items-center gap-1 text-sm font-medium mt-0.5",
                      selected.liquidity === "high" ? "text-emerald-400" : selected.liquidity === "medium" ? "text-amber-400" : "text-red-400"
                    )}>
                      {LIQUIDITY_CONFIG[selected.liquidity]?.icon}
                      {LIQUIDITY_CONFIG[selected.liquidity]?.label}
                    </span>
                  </div>
                </div>

                <div>
                  <p className="text-xs text-muted-foreground mb-1">Best Suited For</p>
                  <p className="text-sm">{selected.suitableFor}</p>
                </div>

                {/* Key Features */}
                <div>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Key Features</p>
                  <ul className="space-y-1.5">
                    {selected.keyFeatures.map((f, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm">
                        <CheckCircle2 className="size-3.5 text-primary mt-0.5 shrink-0" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Tax Summary box */}
                <div className="rounded-lg bg-muted/40 border border-border/40 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Tax Summary</p>
                  <p className="text-sm">{selected.taxSummary}</p>
                  <p className="text-xs text-muted-foreground mt-1">Regime: {selected.regime}</p>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
