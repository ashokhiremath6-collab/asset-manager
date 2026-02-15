import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatCurrency, formatCurrencyPlain } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Calculator, TrendingDown, IndianRupee, AlertTriangle } from "lucide-react";

const STCG_RATE = 0.20;
const LTCG_RATE = 0.125;
const LTCG_EXEMPTION = 125000;

const FY_OPTIONS = [
  { value: "FY2024-25", label: "FY 2024-25" },
  { value: "FY2025-26", label: "FY 2025-26" },
];

interface TaxPosition {
  id: string;
  companyName: string;
  ticker: string | null;
  portfolioName: string;
  portfolioType: string;
  quantity: number;
  avgCost: number;
  purchaseValue: number;
  currentValue: number;
  gainLoss: number;
  gainPct: number;
  classification: "STCG" | "LTCG";
  taxImpact: number;
}

interface LossPosition {
  id: string;
  companyName: string;
  ticker: string | null;
  portfolioName: string;
  portfolioType: string;
  avgCost: number;
  currentPrice: number;
  unrealizedLoss: number;
  lossPct: number;
  classification: "STCG" | "LTCG";
  quantity: number;
}

function portfolioTypeLabel(type: string): string {
  switch (type) {
    case "DIRECT_EQUITY": return "Direct Equity";
    case "FOREIGN_STOCKS": return "US Stocks";
    case "PMS": return "PMS";
    default: return type;
  }
}

function portfolioTypeSortOrder(type: string): number {
  switch (type) {
    case "DIRECT_EQUITY": return 0;
    case "FOREIGN_STOCKS": return 1;
    case "PMS": return 2;
    default: return 3;
  }
}

function isElnHolding(name: string): boolean {
  const lower = (name || "").toLowerCase();
  return lower.includes("eln") || lower.includes("equity linked note");
}

function formatInr(value: number): string {
  if (value === 0) return "₹0";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  return `${sign}₹${abs.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

export default function TaxCenter() {
  const [selectedFy, setSelectedFy] = useState("FY2025-26");
  const [classificationOverrides, setClassificationOverrides] = useState<Record<string, "STCG" | "LTCG">>({});

  const { data: portfolios, isLoading: loadingPortfolios } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });

  const equityPortfolios = useMemo(() => {
    if (!portfolios) return [];
    return portfolios.filter((p: any) =>
      p.type === "DIRECT_EQUITY" || p.type === "PMS" || p.type === "FOREIGN_STOCKS"
    );
  }, [portfolios]);

  const snapshotQueries = useQuery({
    queryKey: ["tax-center-snapshots", equityPortfolios.map((p: any) => p.id).join(",")],
    queryFn: async () => {
      const results: any[] = [];
      for (const portfolio of equityPortfolios) {
        try {
          const snapshots = await api.getPortfolioSnapshots(portfolio.id);
          if (snapshots && snapshots.length > 0) {
            const latestSnapshot = snapshots[0];
            const holdings = await api.getSnapshotHoldings(latestSnapshot.id);
            results.push({
              portfolio,
              snapshot: latestSnapshot,
              holdings: holdings || [],
            });
          }
        } catch {
          // skip
        }
      }
      return results;
    },
    enabled: equityPortfolios.length > 0,
  });

  const allHoldings = useMemo(() => {
    if (!snapshotQueries.data) return [];
    const holdings: any[] = [];
    for (const result of snapshotQueries.data) {
      for (const h of result.holdings) {
        if (h.companyName?.toLowerCase() === "cash") continue;
        if (!h.avgCost || !h.currentValue) continue;
        holdings.push({
          ...h,
          portfolioName: result.portfolio.name,
          portfolioType: result.portfolio.type,
        });
      }
    }
    return holdings;
  }, [snapshotQueries.data]);

  const taxPositions: TaxPosition[] = useMemo(() => {
    return allHoldings.map((h: any) => {
      const purchaseValue = h.purchaseValue ?? (h.quantity * h.avgCost);
      const eln = isElnHolding(h.companyName);
      const currentValue = eln && h.avgCost > 0
        ? purchaseValue * (h.marketPrice / h.avgCost)
        : h.currentValue;
      const gainLoss = currentValue - purchaseValue;
      const gainPct = purchaseValue > 0 ? (gainLoss / purchaseValue) * 100 : 0;
      const classification = classificationOverrides[h.id] || "LTCG";
      return {
        id: h.id,
        companyName: h.companyName,
        ticker: h.ticker,
        portfolioName: h.portfolioName,
        portfolioType: h.portfolioType ?? "",
        quantity: h.quantity,
        avgCost: h.avgCost,
        purchaseValue,
        currentValue,
        gainLoss,
        gainPct,
        classification,
        taxImpact: 0,
      };
    });
  }, [allHoldings, classificationOverrides]);

  const taxSummary = useMemo(() => {
    const stcgPositions = taxPositions.filter((p) => p.classification === "STCG");
    const ltcgPositions = taxPositions.filter((p) => p.classification === "LTCG");

    const stcgGains = stcgPositions.reduce((sum, p) => sum + Math.max(0, p.gainLoss), 0);
    const ltcgGains = ltcgPositions.reduce((sum, p) => sum + Math.max(0, p.gainLoss), 0);
    const totalGains = stcgGains + ltcgGains;

    const stcgTax = stcgGains * STCG_RATE;
    const ltcgTaxable = Math.max(0, ltcgGains - LTCG_EXEMPTION);
    const ltcgTax = ltcgTaxable * LTCG_RATE;
    const totalTax = stcgTax + ltcgTax;

    const positionsWithTax = taxPositions
      .map((p) => {
        let taxImpact = 0;
        if (p.gainLoss > 0) {
          if (p.classification === "STCG") {
            taxImpact = p.gainLoss * STCG_RATE;
          } else {
            taxImpact = p.gainLoss * LTCG_RATE;
          }
        }
        return { ...p, taxImpact };
      })
      .sort((a, b) => {
        const typeA = portfolioTypeSortOrder(a.portfolioType);
        const typeB = portfolioTypeSortOrder(b.portfolioType);
        if (typeA !== typeB) return typeA - typeB;
        const nameCompare = a.portfolioName.localeCompare(b.portfolioName);
        if (nameCompare !== 0) return nameCompare;
        return b.gainLoss - a.gainLoss;
      });

    return { stcgGains, ltcgGains, totalGains, stcgTax, ltcgTax, totalTax, positionsWithTax };
  }, [taxPositions]);

  const lossPositions: LossPosition[] = useMemo(() => {
    return allHoldings
      .filter((h: any) => {
        const purchaseValue = h.purchaseValue ?? (h.quantity * h.avgCost);
        const eln = isElnHolding(h.companyName);
        const currentValue = eln && h.avgCost > 0
          ? purchaseValue * (h.marketPrice / h.avgCost)
          : h.currentValue;
        return currentValue < purchaseValue;
      })
      .map((h: any) => {
        const purchaseValue = h.purchaseValue ?? (h.quantity * h.avgCost);
        const eln = isElnHolding(h.companyName);
        const currentValue = eln && h.avgCost > 0
          ? purchaseValue * (h.marketPrice / h.avgCost)
          : h.currentValue;
        const unrealizedLoss = currentValue - purchaseValue;
        const lossPct = purchaseValue > 0 ? (unrealizedLoss / purchaseValue) * 100 : 0;
        const currentPrice = eln ? h.marketPrice : (h.marketPrice || (h.currentValue / h.quantity));
        const classification = classificationOverrides[h.id] || "LTCG";
        return {
          id: h.id,
          companyName: h.companyName,
          ticker: h.ticker,
          portfolioName: h.portfolioName,
          portfolioType: h.portfolioType ?? "",
          avgCost: h.avgCost,
          currentPrice,
          unrealizedLoss,
          lossPct,
          classification,
          quantity: h.quantity,
        };
      })
      .sort((a: any, b: any) => {
        const typeA = portfolioTypeSortOrder(a.portfolioType);
        const typeB = portfolioTypeSortOrder(b.portfolioType);
        if (typeA !== typeB) return typeA - typeB;
        const nameCompare = a.portfolioName.localeCompare(b.portfolioName);
        if (nameCompare !== 0) return nameCompare;
        return a.unrealizedLoss - b.unrealizedLoss;
      });
  }, [allHoldings, classificationOverrides]);

  const lossSummary = useMemo(() => {
    const totalLoss = lossPositions.reduce((sum, p) => sum + p.unrealizedLoss, 0);
    const potentialSavings = lossPositions.reduce((sum, p) => {
      const rate = p.classification === "STCG" ? STCG_RATE : LTCG_RATE;
      return sum + Math.abs(p.unrealizedLoss) * rate;
    }, 0);
    return { totalLoss, potentialSavings, count: lossPositions.length };
  }, [lossPositions]);

  const isLoading = loadingPortfolios || snapshotQueries.isLoading;

  const toggleClassification = (id: string) => {
    setClassificationOverrides((prev) => ({
      ...prev,
      [id]: prev[id] === "STCG" ? "LTCG" : (prev[id] === "LTCG" ? "STCG" : "STCG"),
    }));
  };

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-lg" />)}
        </div>
        <Skeleton className="h-[400px] w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-tax-center-title">Tax Center</h2>
          <p className="text-muted-foreground">
            Capital gains estimation and tax loss harvesting across your equity portfolios
          </p>
        </div>
        <Select value={selectedFy} onValueChange={setSelectedFy}>
          <SelectTrigger className="w-[180px]" data-testid="select-fy">
            <SelectValue placeholder="Select FY" />
          </SelectTrigger>
          <SelectContent>
            {FY_OPTIONS.map((fy) => (
              <SelectItem key={fy.value} value={fy.value}>{fy.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Tabs defaultValue="capital-gains" className="space-y-6">
        <TabsList>
          <TabsTrigger value="capital-gains" data-testid="tab-capital-gains">
            <Calculator className="size-4 mr-2" />
            Capital Gains Estimator
          </TabsTrigger>
          <TabsTrigger value="tax-loss" data-testid="tab-tax-loss">
            <TrendingDown className="size-4 mr-2" />
            Tax Loss Harvesting
          </TabsTrigger>
        </TabsList>

        <TabsContent value="capital-gains" className="space-y-6">
          <div className="grid gap-4 md:grid-cols-4">
            <Card data-testid="card-total-gains">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Gains</CardTitle>
                <IndianRupee className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className={`text-2xl font-bold font-mono tracking-tight ${taxSummary.totalGains >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} data-testid="text-total-gains">
                  {formatInr(taxSummary.totalGains)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">{selectedFy}</p>
              </CardContent>
            </Card>

            <Card data-testid="card-stcg">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">STCG Amount</CardTitle>
                <Badge variant="outline" className="text-[10px]">@20%</Badge>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight" data-testid="text-stcg-amount">
                  {formatInr(taxSummary.stcgGains)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">Tax: {formatInr(taxSummary.stcgTax)}</p>
              </CardContent>
            </Card>

            <Card data-testid="card-ltcg">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">LTCG Amount</CardTitle>
                <Badge variant="outline" className="text-[10px]">@12.5%</Badge>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight" data-testid="text-ltcg-amount">
                  {formatInr(taxSummary.ltcgGains)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Exemption: ₹1.25L | Tax: {formatInr(taxSummary.ltcgTax)}
                </p>
              </CardContent>
            </Card>

            <Card className="border-primary/20 bg-primary/5" data-testid="card-estimated-tax">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Estimated Tax</CardTitle>
                <Calculator className="h-4 w-4 text-primary" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight text-primary" data-testid="text-estimated-tax">
                  {formatInr(taxSummary.totalTax)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">STCG + LTCG combined</p>
              </CardContent>
            </Card>
          </div>

          {taxSummary.positionsWithTax.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Position-wise Tax Impact</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="min-w-[180px]">Company</TableHead>
                        <TableHead>Ticker</TableHead>
                        <TableHead>Portfolio</TableHead>
                        <TableHead className="text-right">Purchase Value</TableHead>
                        <TableHead className="text-right">Current Value</TableHead>
                        <TableHead className="text-right">Gain/Loss</TableHead>
                        <TableHead className="text-right">Gain %</TableHead>
                        <TableHead className="text-center">Classification</TableHead>
                        <TableHead className="text-right">Tax Impact</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {taxSummary.positionsWithTax.map((p) => (
                        <TableRow key={p.id} data-testid={`row-tax-position-${p.id}`}>
                          <TableCell className="font-medium">{p.companyName}</TableCell>
                          <TableCell className="text-xs text-muted-foreground font-mono">{p.ticker || "—"}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {p.portfolioType === "PMS" ? p.portfolioName : portfolioTypeLabel(p.portfolioType)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">{formatInr(p.purchaseValue)}</TableCell>
                          <TableCell className="text-right font-mono text-sm">{formatInr(p.currentValue)}</TableCell>
                          <TableCell className={`text-right font-mono text-sm ${p.gainLoss >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                            {formatInr(p.gainLoss)}
                          </TableCell>
                          <TableCell className={`text-right font-mono text-sm ${p.gainPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                            {p.gainPct.toFixed(1)}%
                          </TableCell>
                          <TableCell className="text-center">
                            <Badge
                              variant={p.classification === "STCG" ? "destructive" : "secondary"}
                              className="cursor-pointer select-none"
                              onClick={() => toggleClassification(p.id)}
                              data-testid={`badge-classification-${p.id}`}
                            >
                              {p.classification}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm font-semibold">
                            {p.taxImpact > 0 ? formatInr(p.taxImpact) : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                <Calculator className="mx-auto size-12 text-muted-foreground/50 mb-4" />
                <p>No holdings with cost and value data found across your portfolios.</p>
                <p className="text-sm mt-1">Import portfolio snapshots with average cost data to see tax estimates.</p>
              </CardContent>
            </Card>
          )}

          <Card className="border-amber-500/20 bg-amber-500/5">
            <CardContent className="py-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="size-5 text-amber-500 mt-0.5 shrink-0" />
                <div className="text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">Disclaimer</p>
                  <p>
                    Tax estimates are indicative only. Actual tax liability depends on holding period, purchase date, and applicable surcharge/cess.
                    STCG is taxed at 20% and LTCG at 12.5% (above ₹1.25L exemption) for equity as per current Indian tax rules.
                    Click on STCG/LTCG badges to toggle classification. Consult your tax advisor for accurate computation.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="tax-loss" className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            <Card data-testid="card-total-unrealized-losses">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Unrealized Losses</CardTitle>
                <TrendingDown className="h-4 w-4 text-red-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight text-red-600 dark:text-red-400" data-testid="text-total-unrealized-losses">
                  {formatInr(lossSummary.totalLoss)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">Across all equity positions</p>
              </CardContent>
            </Card>

            <Card data-testid="card-potential-savings">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Potential Tax Savings</CardTitle>
                <IndianRupee className="h-4 w-4 text-emerald-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight text-emerald-600 dark:text-emerald-400" data-testid="text-potential-savings">
                  {formatInr(lossSummary.potentialSavings)}
                </div>
                <p className="text-xs text-muted-foreground mt-1">If losses are harvested</p>
              </CardContent>
            </Card>

            <Card data-testid="card-positions-with-losses">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Positions with Losses</CardTitle>
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight" data-testid="text-loss-count">
                  {lossSummary.count}
                </div>
                <p className="text-xs text-muted-foreground mt-1">Out of {allHoldings.length} total positions</p>
              </CardContent>
            </Card>
          </div>

          {lossPositions.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Loss Harvesting Opportunities</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="min-w-[180px]">Company</TableHead>
                        <TableHead>Ticker</TableHead>
                        <TableHead>Portfolio</TableHead>
                        <TableHead className="text-right">Avg Cost</TableHead>
                        <TableHead className="text-right">Current Price</TableHead>
                        <TableHead className="text-right">Unrealized Loss</TableHead>
                        <TableHead className="text-right">Loss %</TableHead>
                        <TableHead className="text-center">Type</TableHead>
                        <TableHead className="text-right">Tax Saving</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lossPositions.map((p, idx) => {
                        const rate = p.classification === "STCG" ? STCG_RATE : LTCG_RATE;
                        const saving = Math.abs(p.unrealizedLoss) * rate;
                        const isHighImpact = Math.abs(p.unrealizedLoss) > 50000;
                        return (
                          <TableRow
                            key={p.id}
                            className={isHighImpact ? "bg-red-50/50 dark:bg-red-950/20" : ""}
                            data-testid={`row-loss-position-${p.id}`}
                          >
                            <TableCell className="font-medium">
                              <div className="flex items-center gap-2">
                                {p.companyName}
                                {isHighImpact && <Badge variant="destructive" className="text-[10px] px-1.5">High Impact</Badge>}
                              </div>
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground font-mono">{p.ticker || "—"}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {(p as any).portfolioType === "PMS" ? p.portfolioName : portfolioTypeLabel((p as any).portfolioType || "")}
                            </TableCell>
                            <TableCell className="text-right font-mono text-sm">{formatInr(p.avgCost)}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{formatInr(p.currentPrice)}</TableCell>
                            <TableCell className="text-right font-mono text-sm text-red-600 dark:text-red-400 font-semibold">
                              {formatInr(p.unrealizedLoss)}
                            </TableCell>
                            <TableCell className="text-right font-mono text-sm text-red-600 dark:text-red-400">
                              {p.lossPct.toFixed(1)}%
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge
                                variant={p.classification === "STCG" ? "destructive" : "secondary"}
                                className="cursor-pointer select-none"
                                onClick={() => toggleClassification(p.id)}
                                data-testid={`badge-loss-classification-${p.id}`}
                              >
                                {p.classification}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono text-sm text-emerald-600 dark:text-emerald-400 font-semibold">
                              {formatInr(saving)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                <TrendingDown className="mx-auto size-12 text-muted-foreground/50 mb-4" />
                <p>No positions with unrealized losses found.</p>
                <p className="text-sm mt-1">All your positions are currently in profit — great job!</p>
              </CardContent>
            </Card>
          )}

          <Card className="border-amber-500/20 bg-amber-500/5">
            <CardContent className="py-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="size-5 text-amber-500 mt-0.5 shrink-0" />
                <div className="text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">Tax Loss Harvesting Notes</p>
                  <p>
                    Losses can be set off against gains of the same type (STCG against STCG, LTCG against LTCG).
                    STCG losses can also offset LTCG. Unabsorbed losses can be carried forward for 8 years.
                    Be mindful of wash sale implications. Click on STCG/LTCG badges to toggle classification.
                    Consult your tax advisor before executing.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}