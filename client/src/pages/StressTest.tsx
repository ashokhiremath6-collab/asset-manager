import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle, TrendingDown, Shield, Activity, Play, Plus, Save, Trash2, Pencil } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

interface Scenario {
  id: string;
  name: string;
  period: string;
  description: string;
  equityDrawdown: number;
  sectorDrawdowns?: Record<string, number>;
  mcapDrawdowns?: Record<string, number>;
  classDrawdowns?: Record<string, number>;
  recoveryMonths: number;
  isCustom?: boolean;
}

interface SavedScenario {
  id: string;
  name: string;
  description: string | null;
  equityDrawdown: number;
  sectorDrawdowns: Record<string, number> | null;
  mcapDrawdowns: Record<string, number> | null;
  classDrawdowns: Record<string, number> | null;
  recoveryMonths: number;
  lastCurrentValue: number | null;
  lastStressedValue: number | null;
  lastImpact: number | null;
  lastImpactPct: number | null;
  lastComputedAt: string | null;
}

interface CustomForm {
  id: string | null;
  name: string;
  description: string;
  equityDrawdown: string;
  recoveryMonths: string;
  sectorDrawdowns: Array<{ key: string; value: string }>;
  mcapDrawdowns: Array<{ cap: string; value: string }>;
  classDrawdowns: Array<{ key: string; value: string }>;
}

const emptyForm = (): CustomForm => ({
  id: null,
  name: "",
  description: "",
  equityDrawdown: "-20",
  recoveryMonths: "10",
  sectorDrawdowns: [],
  mcapDrawdowns: [],
  classDrawdowns: [],
});

const SCENARIOS: Scenario[] = [
  {
    id: "covid",
    name: "COVID-19 Crash",
    period: "Mar 2020",
    description: "Pandemic-driven global market selloff with sharp declines across all asset classes",
    equityDrawdown: -38,
    mcapDrawdowns: { "Mid Cap": -25, "Small Cap": -25 },
    recoveryMonths: 5,
  },
  {
    id: "gfc",
    name: "Global Financial Crisis",
    period: "2008",
    description: "Subprime mortgage crisis triggered global recession and banking collapse",
    equityDrawdown: -60,
    mcapDrawdowns: { "Mid Cap": -70, "Small Cap": -70 },
    recoveryMonths: 24,
  },
  {
    id: "demonetization",
    name: "Demonetization",
    period: "Nov 2016",
    description: "India's sudden demonetization of high-value currency notes",
    equityDrawdown: -15,
    recoveryMonths: 3,
  },
  {
    id: "ilfs",
    name: "IL&FS/NBFC Crisis",
    period: "Sep 2018",
    description: "IL&FS default triggered liquidity crisis across Indian financial sector",
    equityDrawdown: -20,
    sectorDrawdowns: { "Financial Services": -35, "Banking": -35, "Finance": -35, "NBFC": -35 },
    recoveryMonths: 12,
  },
  {
    id: "dotcom",
    name: "Dot-com Bust",
    period: "2000",
    description: "Technology bubble burst with massive declines in IT stocks",
    equityDrawdown: -30,
    sectorDrawdowns: { "IT": -50, "Technology": -50, "Software": -50, "Information Technology": -50 },
    recoveryMonths: 36,
  },
];

// How an asset class behaves in a crisis / black-swan event.
type AssetBehavior = "equity" | "debt" | "cash" | "commodity" | "private" | "insurance";

const BEHAVIOR_LABELS: Record<AssetBehavior, string> = {
  equity: "Equity",
  debt: "Debt / Fixed income",
  cash: "Cash",
  commodity: "Commodity",
  private: "Private equity",
  insurance: "Insurance",
};

// Asset classes whose crash behaviour can be overridden per scenario. Equity is
// driven by the main "Equity Drawdown %" field, so it's excluded here.
const CLASS_OPTIONS: { value: AssetBehavior; label: string }[] = [
  { value: "commodity", label: "Commodity" },
  { value: "debt", label: "Debt / Fixed income" },
  { value: "cash", label: "Cash" },
  { value: "private", label: "Private equity" },
  { value: "insurance", label: "Insurance" },
];

// Classify a portfolio line into a crisis behaviour bucket. Server-synthesised entries
// carry an authoritative `type`; user-created manual portfolios (e.g. "LRS – Bank Cash",
// "LRS – Bonds and Debentures") only carry a generic equity-style type, so fall back to
// keyword detection on the portfolio name.
function classifyAsset(type: string, name: string): AssetBehavior {
  const t = (type || "").toUpperCase();
  if (t === "DEBT_FUND" || t === "FIXED_INCOME") return "debt";
  if (t === "INSURANCE") return "insurance";
  if (t === "PRIVATE_INVESTMENT" || t === "PRIVATE_EQUITY") return "private";

  const n = (name || "").toLowerCase();
  if (/\b(cash|savings?|liquid|money\s?market|current account|bank balance|overnight)\b/.test(n)) return "cash";
  // Commodities (incl. gold-linked SGBs) rise in a flight to safety — check before debt
  // so "Sovereign Gold Bond" isn't mis-classified as a plain bond.
  if (/(gold|silver|bullion|commodit|\bsgb\b|sovereign gold|precious metal|platinum)/.test(n)) return "commodity";
  if (/(bond|debenture|\bncd\b|debt|gilt|g-?sec|treasury|fixed deposit|\bfd\b|\bppf\b|\bepf\b|provident|gov(ernment)? securit)/.test(n)) return "debt";
  if (/(insurance|ulip|endowment|term plan|\blic\b|polic(y|ies))/.test(n)) return "insurance";
  return "equity";
}

// In a crash, commodities (gold) typically rally as a flight to safety. Scale the upside
// to ~a quarter of the crash magnitude, capped at +20%.
function commodityMove(equityDrawdown: number): number {
  return Math.min(20, Math.abs(equityDrawdown) * 0.25) / 100;
}

interface StressResult {
  currentValue: number;
  stressedValue: number;
  impact: number;
  impactPct: number;
  recoveryMonths: number;
  portfolioBreakdown: Array<{
    name: string;
    type: string;
    behavior: AssetBehavior;
    currentValue: number;
    stressedValue: number;
    impact: number;
    impactPct: number;
  }>;
  mostVulnerable: string;
  mostVulnerableImpactPct: number;
}

// Pure stress computation — shared by "Run Scenario" (preview) and "Save" (persist snapshot).
function computeStress(
  scenario: Scenario,
  dashboardData: any,
  classData: any,
): StressResult | null {
  if (!dashboardData) return null;

  const portfolioBreakdown = (dashboardData.portfolioBreakdown || []).map((p: any) => {
    const val = p.valueInr || p.value || 0;
    const behavior = classifyAsset(p.type, p.name);
    if (val <= 0) return { name: p.name, type: p.type, behavior, currentValue: 0, stressedValue: 0, impact: 0, impactPct: 0 };

    let drawdown: number;

    // Per-scenario asset-class override (signed %, e.g. commodity +8 or debt -5).
    // When present it replaces the default assumption for that behaviour.
    const cd = scenario.classDrawdowns;
    const override = cd && cd[behavior] !== undefined && isFinite(cd[behavior]) ? cd[behavior] / 100 : undefined;

    if (behavior === "cash" || behavior === "debt" || behavior === "insurance") {
      // Capital-preserving / fixed-value assets hold steady in a crisis (unless overridden).
      drawdown = override ?? 0;
    } else if (behavior === "commodity") {
      // Commodities (gold) rally in a flight to safety (unless overridden).
      drawdown = override ?? commodityMove(scenario.equityDrawdown);
    } else if (behavior === "private") {
      // Private equity is marked down less and more slowly — roughly half the public drop.
      drawdown = override ?? (scenario.equityDrawdown / 100) * 0.5;
    } else {
      // Equities (direct, MF, PMS, foreign): full drawdown, refined by sector / market-cap shocks.
      drawdown = scenario.equityDrawdown / 100;

      if (scenario.sectorDrawdowns && classData?.sectorBreakdown) {
        const sectorTotal = Object.values(classData.sectorBreakdown as Record<string, number>).reduce((s: number, v: number) => s + v, 0);
        if (sectorTotal > 0) {
          let weightedDrawdown = 0;
          for (const [sector, sectorValue] of Object.entries(classData.sectorBreakdown as Record<string, number>)) {
            const weight = sectorValue / sectorTotal;
            const sectorDd = Object.entries(scenario.sectorDrawdowns).find(([key]) =>
              sector.toLowerCase().includes(key.toLowerCase())
            );
            if (sectorDd) {
              weightedDrawdown += weight * (sectorDd[1] / 100);
            } else {
              weightedDrawdown += weight * (scenario.equityDrawdown / 100);
            }
          }
          drawdown = weightedDrawdown;
        }
      }

      if (scenario.mcapDrawdowns && p.type !== "MUTUAL_FUND") {
        const mcapBreakdown = classData?.mcapBreakdown as Record<string, number> | undefined;
        if (mcapBreakdown) {
          const mcapTotal = Object.values(mcapBreakdown).reduce((s: number, v: number) => s + v, 0);
          if (mcapTotal > 0) {
            let weightedDrawdown = 0;
            for (const [cap, capValue] of Object.entries(mcapBreakdown)) {
              const weight = capValue / mcapTotal;
              const capDd = scenario.mcapDrawdowns[cap];
              if (capDd !== undefined) {
                weightedDrawdown += weight * (capDd / 100);
              } else {
                weightedDrawdown += weight * (scenario.equityDrawdown / 100);
              }
            }
            drawdown = weightedDrawdown;
          }
        }
      }
    }

    const stressedValue = val * (1 + drawdown);
    const impact = val - stressedValue;

    return {
      name: p.name,
      type: p.type,
      behavior,
      currentValue: val,
      stressedValue: Math.max(0, stressedValue),
      impact,
      impactPct: val > 0 ? (impact / val) * 100 : 0,
    };
  });

  const totalCurrent = portfolioBreakdown.reduce((s: number, p: any) => s + p.currentValue, 0);
  const totalStressed = portfolioBreakdown.reduce((s: number, p: any) => s + p.stressedValue, 0);
  const totalImpact = totalCurrent - totalStressed;

  const mostVulnerable = portfolioBreakdown.length > 0
    ? portfolioBreakdown.reduce((max: any, p: any) => p.impactPct > max.impactPct ? p : max, portfolioBreakdown[0])
    : null;

  return {
    currentValue: totalCurrent,
    stressedValue: totalStressed,
    impact: totalImpact,
    impactPct: totalCurrent > 0 ? (totalImpact / totalCurrent) * 100 : 0,
    recoveryMonths: scenario.recoveryMonths,
    portfolioBreakdown,
    mostVulnerable: mostVulnerable?.name || "N/A",
    mostVulnerableImpactPct: mostVulnerable?.impactPct || 0,
  };
}

// Convert a persisted saved scenario into the in-memory Scenario shape used by the compute engine.
function savedToScenario(s: SavedScenario): Scenario {
  return {
    id: s.id,
    name: s.name,
    period: "Custom",
    description: s.description || `Custom drawdown of ${s.equityDrawdown}%`,
    equityDrawdown: s.equityDrawdown,
    sectorDrawdowns: s.sectorDrawdowns || undefined,
    mcapDrawdowns: s.mcapDrawdowns || undefined,
    classDrawdowns: s.classDrawdowns || undefined,
    recoveryMonths: s.recoveryMonths,
    isCustom: true,
  };
}

export default function StressTest() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeScenario, setActiveScenario] = useState<Scenario | null>(null);
  const [activeSavedId, setActiveSavedId] = useState<string | null>(null);
  const [result, setResult] = useState<StressResult | null>(null);
  const [showResults, setShowResults] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<CustomForm>(emptyForm());
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const { data: dashboardData, isLoading: dashLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.getDashboard(),
  });

  const { data: portfolios, isLoading: portLoading } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });

  const { data: classData } = useQuery({
    queryKey: ["dashboard-classification"],
    queryFn: () => api.getDashboardClassification(),
    staleTime: 5 * 60 * 1000,
  });

  const { data: savedScenarios = [] } = useQuery<SavedScenario[]>({
    queryKey: ["/api/stress-scenarios"],
    queryFn: api.getStressScenarios,
  });

  const isLoading = dashLoading || portLoading;

  const totalValue = dashboardData?.totalValue || 0;

  const runScenario = (scenario: Scenario, savedId: string | null = null) => {
    if (!dashboardData || !portfolios) return;
    const computed = computeStress(scenario, dashboardData, classData);
    if (!computed) return;
    setResult(computed);
    setActiveScenario(scenario);
    setActiveSavedId(savedId);
    setShowResults(true);
  };

  // Build a scenario definition (payload + in-memory shape) from the custom form.
  const buildFromForm = (): { scenario: Scenario; payload: any } | null => {
    const dd = parseFloat(form.equityDrawdown);
    if (isNaN(dd)) {
      toast({ title: "Invalid drawdown", description: "Enter a numeric equity drawdown %.", variant: "destructive" });
      return null;
    }
    const equityDrawdown = dd > 0 ? -dd : dd;
    const recoveryMonths = Math.max(0, Math.round(parseFloat(form.recoveryMonths) || 0));
    const name = form.name.trim() || `Custom ${equityDrawdown}%`;

    const sectorDrawdowns: Record<string, number> = {};
    for (const { key, value } of form.sectorDrawdowns) {
      const k = key.trim();
      const v = parseFloat(value);
      if (k && !isNaN(v)) sectorDrawdowns[k] = v > 0 ? -v : v;
    }
    const mcapDrawdowns: Record<string, number> = {};
    for (const { cap, value } of form.mcapDrawdowns) {
      const k = cap.trim();
      const v = parseFloat(value);
      if (k && !isNaN(v)) mcapDrawdowns[k] = v > 0 ? -v : v;
    }
    // Asset-class overrides keep the sign the user enters — commodities can rally
    // (positive) in a flight to safety, so we don't force these to be negative.
    const classDrawdowns: Record<string, number> = {};
    for (const { key, value } of form.classDrawdowns) {
      const k = key.trim();
      const v = parseFloat(value);
      if (k && !isNaN(v)) classDrawdowns[k] = v;
    }
    const hasSector = Object.keys(sectorDrawdowns).length > 0;
    const hasMcap = Object.keys(mcapDrawdowns).length > 0;
    const hasClass = Object.keys(classDrawdowns).length > 0;

    const scenario: Scenario = {
      id: form.id || "custom-draft",
      name,
      period: "Custom",
      description: form.description.trim() || `Custom drawdown of ${equityDrawdown}%`,
      equityDrawdown,
      sectorDrawdowns: hasSector ? sectorDrawdowns : undefined,
      mcapDrawdowns: hasMcap ? mcapDrawdowns : undefined,
      classDrawdowns: hasClass ? classDrawdowns : undefined,
      recoveryMonths,
      isCustom: true,
    };
    const payload = {
      name,
      description: form.description.trim() || null,
      equityDrawdown,
      sectorDrawdowns: hasSector ? sectorDrawdowns : null,
      mcapDrawdowns: hasMcap ? mcapDrawdowns : null,
      classDrawdowns: hasClass ? classDrawdowns : null,
      recoveryMonths,
    };
    return { scenario, payload };
  };

  const saveMutation = useMutation({
    mutationFn: async (vars: { id: string | null; payload: any }) => {
      return vars.id
        ? api.updateStressScenario(vars.id, vars.payload)
        : api.createStressScenario(vars.payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/stress-scenarios"] });
      toast({ title: "Scenario saved", description: "Your custom scenario and its computed outcome were saved." });
      setShowForm(false);
      setForm(emptyForm());
    },
    onError: (e: any) => {
      toast({ title: "Save failed", description: e?.message || "Could not save the scenario.", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteStressScenario(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/stress-scenarios"] });
      toast({ title: "Scenario deleted" });
    },
  });

  // Run the custom form (preview only, without saving).
  const handleFormRun = () => {
    const built = buildFromForm();
    if (!built) return;
    runScenario(built.scenario, form.id);
  };

  // Compute the outcome and persist the scenario + its snapshot.
  const handleFormSave = () => {
    const built = buildFromForm();
    if (!built) return;
    const computed = computeStress(built.scenario, dashboardData, classData);
    const payload = {
      ...built.payload,
      lastCurrentValue: computed?.currentValue ?? null,
      lastStressedValue: computed?.stressedValue ?? null,
      lastImpact: computed?.impact ?? null,
      lastImpactPct: computed?.impactPct ?? null,
      lastComputedAt: computed ? new Date().toISOString() : null,
    };
    saveMutation.mutate({ id: form.id, payload });
  };

  // Save (or re-save) the currently displayed result against its saved scenario.
  const handleSaveCurrentResult = () => {
    if (!activeScenario || !result) return;
    const payload = {
      name: activeScenario.name,
      description: activeScenario.description,
      equityDrawdown: activeScenario.equityDrawdown,
      sectorDrawdowns: activeScenario.sectorDrawdowns || null,
      mcapDrawdowns: activeScenario.mcapDrawdowns || null,
      classDrawdowns: activeScenario.classDrawdowns || null,
      recoveryMonths: activeScenario.recoveryMonths,
      lastCurrentValue: result.currentValue,
      lastStressedValue: result.stressedValue,
      lastImpact: result.impact,
      lastImpactPct: result.impactPct,
      lastComputedAt: new Date().toISOString(),
    };
    saveMutation.mutate({ id: activeSavedId, payload });
  };

  const openNewForm = () => {
    setForm(emptyForm());
    setShowForm(true);
  };

  const openEditForm = (s: SavedScenario) => {
    setForm({
      id: s.id,
      name: s.name,
      description: s.description || "",
      equityDrawdown: String(s.equityDrawdown),
      recoveryMonths: String(s.recoveryMonths),
      sectorDrawdowns: Object.entries(s.sectorDrawdowns || {}).map(([key, value]) => ({ key, value: String(value) })),
      mcapDrawdowns: Object.entries(s.mcapDrawdowns || {}).map(([cap, value]) => ({ cap, value: String(value) })),
      classDrawdowns: Object.entries(s.classDrawdowns || {}).map(([key, value]) => ({ key, value: String(value) })),
    });
    setShowForm(true);
  };

  const worstCase = SCENARIOS.reduce((worst, s) =>
    s.equityDrawdown < worst.equityDrawdown ? s : worst, SCENARIOS[0]);
  const worstImpact = totalValue * (Math.abs(worstCase.equityDrawdown) / 100);

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-lg" />)}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-48 w-full rounded-lg" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500" data-testid="page-stress-test">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-stress-test-title">Stress Testing</h2>
        <p className="text-muted-foreground">Model portfolio impact under historical crash scenarios</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card data-testid="card-total-current-value" className="border-primary/20 bg-primary/5">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Current Value</CardTitle>
            <Shield className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-current-value">{formatCurrency(totalValue)}</div>
            <p className="text-xs text-muted-foreground mt-1">Across all portfolios</p>
          </CardContent>
        </Card>

        <Card data-testid="card-worst-case" className="border-red-500/20 bg-red-500/5">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Worst Case Impact</CardTitle>
            <TrendingDown className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono text-red-600 dark:text-red-400" data-testid="text-worst-impact">
              -{formatCurrency(worstImpact)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">{worstCase.name} ({worstCase.equityDrawdown}%)</p>
          </CardContent>
        </Card>

        <Card data-testid="card-most-vulnerable">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Most Vulnerable</CardTitle>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-most-vulnerable">
              {result?.mostVulnerable || "Run a scenario"}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {result ? `${result.mostVulnerableImpactPct.toFixed(2)}% potential loss` : "Click Run Scenario to analyze"}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {SCENARIOS.map((scenario) => (
          <Card key={scenario.id} data-testid={`card-scenario-${scenario.id}`} className="relative overflow-hidden hover:shadow-md transition-shadow">
            <CardHeader>
              <div className="flex items-center justify-between">
                <Badge variant="outline" className="text-xs" data-testid={`badge-period-${scenario.id}`}>{scenario.period}</Badge>
                <Badge variant="destructive" className="text-xs font-mono" data-testid={`badge-drawdown-${scenario.id}`}>
                  {scenario.equityDrawdown}%
                </Badge>
              </div>
              <CardTitle className="text-lg mt-2" data-testid={`text-scenario-name-${scenario.id}`}>{scenario.name}</CardTitle>
              <CardDescription className="text-xs">{scenario.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Equity Drawdown</span>
                  <span className="font-mono">{scenario.equityDrawdown}%</span>
                </div>
                <Progress value={Math.abs(scenario.equityDrawdown)} className="h-2" />
              </div>
              {scenario.mcapDrawdowns && (
                <div className="text-xs text-muted-foreground">
                  {Object.entries(scenario.mcapDrawdowns).map(([cap, dd]) => (
                    <span key={cap} className="mr-2">{cap}: {dd}%</span>
                  ))}
                </div>
              )}
              {scenario.sectorDrawdowns && (
                <div className="text-xs text-muted-foreground">
                  {Object.entries(scenario.sectorDrawdowns).slice(0, 2).map(([sector, dd]) => (
                    <span key={sector} className="mr-2">{sector}: {dd}%</span>
                  ))}
                </div>
              )}
              <div className="text-xs text-muted-foreground flex items-center gap-1">
                <Activity className="size-3" />
                Recovery: ~{scenario.recoveryMonths} months
              </div>
              <Button
                size="sm"
                className="w-full"
                onClick={() => runScenario(scenario)}
                data-testid={`button-run-${scenario.id}`}
              >
                <Play className="size-3 mr-1" /> Run Scenario
              </Button>
            </CardContent>
          </Card>
        ))}

        <Card
          data-testid="card-scenario-custom-new"
          className="relative overflow-hidden border-dashed flex items-center justify-center min-h-[220px] cursor-pointer hover:border-primary/60 hover:bg-muted/30 transition-colors"
          onClick={openNewForm}
        >
          <CardContent className="flex flex-col items-center justify-center gap-2 py-8 text-center">
            <div className="rounded-full bg-primary/10 p-3">
              <Plus className="size-6 text-primary" />
            </div>
            <p className="text-sm font-semibold">Create Custom Scenario</p>
            <p className="text-xs text-muted-foreground">Define your own drawdown, sector &amp; market-cap shocks and save them</p>
            <Button size="sm" variant="outline" className="mt-1" data-testid="button-open-custom-form" onClick={(e) => { e.stopPropagation(); openNewForm(); }}>
              <Plus className="size-3 mr-1" /> New Scenario
            </Button>
          </CardContent>
        </Card>
      </div>

      {savedScenarios.length > 0 && (
        <div className="space-y-4">
          <div>
            <h3 className="text-xl font-semibold tracking-tight" data-testid="text-saved-scenarios-title">Saved Custom Scenarios</h3>
            <p className="text-sm text-muted-foreground">Your saved crash scenarios and their last computed outcome</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {savedScenarios.map((s) => (
              <Card key={s.id} data-testid={`card-saved-${s.id}`} className="relative overflow-hidden hover:shadow-md transition-shadow">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <Badge variant="outline" className="text-xs">Custom</Badge>
                    <Badge variant="destructive" className="text-xs font-mono" data-testid={`badge-saved-drawdown-${s.id}`}>
                      {s.equityDrawdown.toFixed(2)}%
                    </Badge>
                  </div>
                  <CardTitle className="text-lg mt-2" data-testid={`text-saved-name-${s.id}`}>{s.name}</CardTitle>
                  {s.description && <CardDescription className="text-xs">{s.description}</CardDescription>}
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Equity Drawdown</span>
                      <span className="font-mono">{s.equityDrawdown.toFixed(2)}%</span>
                    </div>
                    <Progress value={Math.abs(s.equityDrawdown)} className="h-2" />
                  </div>
                  {s.mcapDrawdowns && Object.keys(s.mcapDrawdowns).length > 0 && (
                    <div className="text-xs text-muted-foreground">
                      {Object.entries(s.mcapDrawdowns).map(([cap, dd]) => (
                        <span key={cap} className="mr-2">{cap}: {dd.toFixed(2)}%</span>
                      ))}
                    </div>
                  )}
                  {s.sectorDrawdowns && Object.keys(s.sectorDrawdowns).length > 0 && (
                    <div className="text-xs text-muted-foreground">
                      {Object.entries(s.sectorDrawdowns).slice(0, 2).map(([sector, dd]) => (
                        <span key={sector} className="mr-2">{sector}: {dd.toFixed(2)}%</span>
                      ))}
                    </div>
                  )}
                  {s.classDrawdowns && Object.keys(s.classDrawdowns).length > 0 && (
                    <div className="text-xs text-muted-foreground">
                      {Object.entries(s.classDrawdowns).map(([cls, dd]) => (
                        <span key={cls} className="mr-2">{BEHAVIOR_LABELS[cls as AssetBehavior] || cls}: {dd > 0 ? "+" : ""}{dd.toFixed(2)}%</span>
                      ))}
                    </div>
                  )}
                  <div className="text-xs text-muted-foreground flex items-center gap-1">
                    <Activity className="size-3" />
                    Recovery: ~{s.recoveryMonths} months
                  </div>
                  {s.lastImpact != null && s.lastImpactPct != null && (
                    <div className="rounded-md bg-muted/50 p-2 text-xs" data-testid={`saved-outcome-${s.id}`}>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Last impact</span>
                        <span className="font-mono text-red-600 dark:text-red-400">
                          -{formatCurrency(Math.abs(s.lastImpact))} ({Math.abs(s.lastImpactPct).toFixed(2)}%)
                        </span>
                      </div>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      className="flex-1"
                      onClick={() => runScenario(savedToScenario(s), s.id)}
                      data-testid={`button-run-saved-${s.id}`}
                    >
                      <Play className="size-3 mr-1" /> Run
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => openEditForm(s)} data-testid={`button-edit-saved-${s.id}`}>
                      <Pencil className="size-3" />
                    </Button>
                    <DeleteActionMenu
                      itemLabel="scenario"
                      onDelete={() => setDeleteId(s.id)}
                      triggerLabel="Scenario actions"
                      triggerTestId={`button-delete-saved-${s.id}`}
                    />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      <Dialog open={showResults} onOpenChange={setShowResults}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2" data-testid="text-result-title">
              <AlertTriangle className="size-5 text-amber-500" />
              {activeScenario?.name} — Stress Test Results
            </DialogTitle>
          </DialogHeader>

          {result && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="rounded-lg border p-4" data-testid="result-current-value">
                  <p className="text-xs text-muted-foreground">Current Portfolio Value</p>
                  <p className="text-xl font-bold font-mono">{formatCurrency(result.currentValue)}</p>
                </div>
                <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900 p-4" data-testid="result-stressed-value">
                  <p className="text-xs text-muted-foreground">Stressed Value</p>
                  <p className="text-xl font-bold font-mono text-red-600 dark:text-red-400">{formatCurrency(result.stressedValue)}</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div className="text-center p-3 rounded-lg bg-muted/50" data-testid="result-total-impact">
                  <p className="text-xs text-muted-foreground">Total Impact</p>
                  <p className={`text-lg font-bold font-mono ${result.impact > 0.5 ? "text-red-600 dark:text-red-400" : result.impact < -0.5 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>
                    {result.impact > 0.5 ? "-" : result.impact < -0.5 ? "+" : ""}{formatCurrency(Math.abs(result.impact))}
                  </p>
                </div>
                <div className="text-center p-3 rounded-lg bg-muted/50" data-testid="result-impact-pct">
                  <p className="text-xs text-muted-foreground">Impact %</p>
                  <p className={`text-lg font-bold font-mono ${result.impactPct > 0.05 ? "text-red-600 dark:text-red-400" : result.impactPct < -0.05 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}>
                    {result.impactPct > 0.05 ? "-" : result.impactPct < -0.05 ? "+" : ""}{Math.abs(result.impactPct).toFixed(2)}%
                  </p>
                </div>
                <div className="text-center p-3 rounded-lg bg-muted/50" data-testid="result-recovery">
                  <p className="text-xs text-muted-foreground">Est. Recovery</p>
                  <p className="text-lg font-bold font-mono">{result.recoveryMonths} months</p>
                </div>
              </div>

              <div>
                <h4 className="text-sm font-semibold mb-3">Per-Portfolio Breakdown</h4>
                <div className="space-y-2">
                  {result.portfolioBreakdown
                    .sort((a, b) => b.impactPct - a.impactPct)
                    .map((p, i) => {
                      const isGain = p.impact < -0.5;
                      const isFlat = !isGain && Math.abs(p.impactPct) < 0.05;
                      const color = isGain
                        ? "text-emerald-600 dark:text-emerald-400"
                        : isFlat
                        ? "text-muted-foreground"
                        : "text-red-600 dark:text-red-400";
                      const sign = isGain ? "+" : isFlat ? "" : "-";
                      return (
                        <div key={i} className="flex items-center justify-between py-2 px-3 rounded-lg border" data-testid={`result-portfolio-${i}`}>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <p className="text-sm font-medium truncate">{p.name}</p>
                              <Badge variant="outline" className="text-[10px] shrink-0">{BEHAVIOR_LABELS[p.behavior]}</Badge>
                            </div>
                            <div className="flex items-center gap-2 mt-1">
                              <Progress value={Math.min(Math.abs(p.impactPct), 100)} className="h-1.5 flex-1 max-w-[120px]" />
                              <span className={`text-xs font-mono ${color}`}>{sign}{Math.abs(p.impactPct).toFixed(2)}%</span>
                            </div>
                          </div>
                          <div className="text-right ml-4">
                            <p className="text-xs text-muted-foreground font-mono">{formatCurrency(p.currentValue)} → {formatCurrency(p.stressedValue)}</p>
                            <p className={`text-xs font-mono ${color}`}>{sign}{formatCurrency(Math.abs(p.impact))}</p>
                          </div>
                        </div>
                      );
                    })}
                </div>
                <div className="mt-3 text-[11px] text-muted-foreground leading-relaxed">
                  <span className="font-medium">Asset-class assumptions:</span> equities take the full
                  scenario drawdown (refined by sector / market-cap shocks); private equity is marked down
                  ~half as much; debt &amp; fixed income, insurance and cash hold their value; commodities
                  rise in a flight to safety. Any asset-class overrides set on this scenario replace these defaults.
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-900 p-4" data-testid="result-recovery-note">
                <div className="flex items-center gap-2 mb-2">
                  <Activity className="size-4 text-amber-600" />
                  <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Recovery Timeline</p>
                </div>
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Based on historical data from the {activeScenario?.name} ({activeScenario?.period}), markets took approximately {result.recoveryMonths} months to recover to pre-crash levels. Individual portfolio recovery may vary based on sector composition and market cap allocation.
                </p>
              </div>

              {activeScenario?.isCustom && (
                <div className="flex justify-end gap-2 pt-2 border-t">
                  <Button
                    variant="outline"
                    onClick={handleSaveCurrentResult}
                    disabled={saveMutation.isPending}
                    data-testid="button-save-result"
                  >
                    <Save className="size-4 mr-1" />
                    {activeSavedId ? "Update Saved Scenario" : "Save This Scenario"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showForm} onOpenChange={(o) => { setShowForm(o); if (!o) setForm(emptyForm()); }}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle data-testid="text-form-title">{form.id ? "Edit Custom Scenario" : "New Custom Scenario"}</DialogTitle>
            <DialogDescription>Define a crash scenario. Run it to preview the impact, then save it to keep it.</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="scenario-name">Name</Label>
              <Input
                id="scenario-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Rate Shock 2026"
                data-testid="input-scenario-name"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="scenario-desc">Description</Label>
              <Textarea
                id="scenario-desc"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Optional notes on assumptions"
                rows={2}
                data-testid="input-scenario-description"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="scenario-drawdown">Equity Drawdown %</Label>
                <Input
                  id="scenario-drawdown"
                  type="number"
                  value={form.equityDrawdown}
                  onChange={(e) => setForm({ ...form, equityDrawdown: e.target.value })}
                  placeholder="-20"
                  className="font-mono"
                  data-testid="input-scenario-drawdown"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="scenario-recovery">Recovery (months)</Label>
                <Input
                  id="scenario-recovery"
                  type="number"
                  value={form.recoveryMonths}
                  onChange={(e) => setForm({ ...form, recoveryMonths: e.target.value })}
                  placeholder="10"
                  className="font-mono"
                  data-testid="input-scenario-recovery"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Sector Drawdowns (optional)</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setForm({ ...form, sectorDrawdowns: [...form.sectorDrawdowns, { key: "", value: "" }] })}
                  data-testid="button-add-sector"
                >
                  <Plus className="size-3 mr-1" /> Add
                </Button>
              </div>
              {form.sectorDrawdowns.map((row, i) => (
                <div key={i} className="flex gap-2">
                  <Input
                    value={row.key}
                    onChange={(e) => {
                      const next = [...form.sectorDrawdowns];
                      next[i] = { ...next[i], key: e.target.value };
                      setForm({ ...form, sectorDrawdowns: next });
                    }}
                    placeholder="Sector (e.g. Technology)"
                    data-testid={`input-sector-key-${i}`}
                  />
                  <Input
                    type="number"
                    value={row.value}
                    onChange={(e) => {
                      const next = [...form.sectorDrawdowns];
                      next[i] = { ...next[i], value: e.target.value };
                      setForm({ ...form, sectorDrawdowns: next });
                    }}
                    placeholder="-30"
                    className="font-mono w-24"
                    data-testid={`input-sector-value-${i}`}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => setForm({ ...form, sectorDrawdowns: form.sectorDrawdowns.filter((_, j) => j !== i) })}
                    data-testid={`button-remove-sector-${i}`}
                  >
                    <Trash2 className="size-4 text-red-500" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Market-Cap Drawdowns (optional)</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setForm({ ...form, mcapDrawdowns: [...form.mcapDrawdowns, { cap: "", value: "" }] })}
                  data-testid="button-add-mcap"
                >
                  <Plus className="size-3 mr-1" /> Add
                </Button>
              </div>
              {form.mcapDrawdowns.map((row, i) => (
                <div key={i} className="flex gap-2">
                  <Input
                    value={row.cap}
                    onChange={(e) => {
                      const next = [...form.mcapDrawdowns];
                      next[i] = { ...next[i], cap: e.target.value };
                      setForm({ ...form, mcapDrawdowns: next });
                    }}
                    placeholder="Cap (e.g. Small Cap)"
                    data-testid={`input-mcap-key-${i}`}
                  />
                  <Input
                    type="number"
                    value={row.value}
                    onChange={(e) => {
                      const next = [...form.mcapDrawdowns];
                      next[i] = { ...next[i], value: e.target.value };
                      setForm({ ...form, mcapDrawdowns: next });
                    }}
                    placeholder="-40"
                    className="font-mono w-24"
                    data-testid={`input-mcap-value-${i}`}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => setForm({ ...form, mcapDrawdowns: form.mcapDrawdowns.filter((_, j) => j !== i) })}
                    data-testid={`button-remove-mcap-${i}`}
                  >
                    <Trash2 className="size-4 text-red-500" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Asset-Class Drawdowns (optional)</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setForm({ ...form, classDrawdowns: [...form.classDrawdowns, { key: "", value: "" }] })}
                  data-testid="button-add-class"
                >
                  <Plus className="size-3 mr-1" /> Add
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Override how a class behaves in this scenario (e.g. Commodity +8 for a gold rally, Debt -5).
                Leave blank to use defaults.
              </p>
              {form.classDrawdowns.map((row, i) => {
                const used = new Set(form.classDrawdowns.map((r) => r.key).filter((_, j) => j !== i));
                return (
                  <div key={i} className="flex gap-2">
                    <Select
                      value={row.key}
                      onValueChange={(val) => {
                        const next = [...form.classDrawdowns];
                        next[i] = { ...next[i], key: val };
                        setForm({ ...form, classDrawdowns: next });
                      }}
                    >
                      <SelectTrigger className="flex-1" data-testid={`select-class-key-${i}`}>
                        <SelectValue placeholder="Asset class" />
                      </SelectTrigger>
                      <SelectContent>
                        {CLASS_OPTIONS.filter((o) => o.value === row.key || !used.has(o.value)).map((o) => (
                          <SelectItem key={o.value} value={o.value} data-testid={`select-class-option-${o.value}-${i}`}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      type="number"
                      value={row.value}
                      onChange={(e) => {
                        const next = [...form.classDrawdowns];
                        next[i] = { ...next[i], value: e.target.value };
                        setForm({ ...form, classDrawdowns: next });
                      }}
                      placeholder="+8"
                      className="font-mono w-24"
                      data-testid={`input-class-value-${i}`}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => setForm({ ...form, classDrawdowns: form.classDrawdowns.filter((_, j) => j !== i) })}
                      data-testid={`button-remove-class-${i}`}
                    >
                      <Trash2 className="size-4 text-red-500" />
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={handleFormRun} data-testid="button-form-run">
              <Play className="size-4 mr-1" /> Run (Preview)
            </Button>
            <Button onClick={handleFormSave} disabled={saveMutation.isPending} data-testid="button-form-save">
              <Save className="size-4 mr-1" /> {form.id ? "Save Changes" : "Compute & Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(o) => { if (!o) setDeleteId(null); }}
        title="Delete scenario?"
        description="This will permanently remove this custom stress scenario."
        confirmLabel="Delete"
        onConfirm={() => { if (deleteId) deleteMutation.mutate(deleteId); setDeleteId(null); }}
      />
    </div>
  );
}