import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { formatCurrency } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FileText, Download, Printer, Calendar } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { ValuationCoverageNotice, ValuationStatus } from "@/components/ValuationStatus";

const REPORT_TYPES = [
  { value: "monthly", label: "Monthly Summary" },
  { value: "quarterly", label: "Quarterly Summary" },
  { value: "full", label: "Full Portfolio Report" },
];

const PERIODS = [
  { value: "last_month", label: "Last Month" },
  { value: "last_quarter", label: "Last Quarter" },
  { value: "last_year", label: "Last Year" },
  { value: "custom", label: "Custom" },
];

const SECTIONS = [
  { key: "overview", label: "Portfolio Overview" },
  { key: "holdings", label: "Holdings Detail" },
  { key: "performance", label: "Performance" },
  { key: "sector", label: "Sector Allocation" },
  { key: "goals", label: "Goal Progress" },
];

function getDateRange(period: string): { from: string; to: string } {
  const now = new Date();
  const to = now.toISOString().split("T")[0];
  let from: Date;
  switch (period) {
    case "last_month":
      from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      break;
    case "last_quarter":
      from = new Date(now.getFullYear(), now.getMonth() - 3, 1);
      break;
    case "last_year":
      from = new Date(now.getFullYear() - 1, now.getMonth(), 1);
      break;
    default:
      from = new Date(now.getFullYear(), 0, 1);
  }
  return { from: from.toISOString().split("T")[0], to };
}

function getReportHistory() {
  try {
    const raw = localStorage.getItem("report_history");
    return raw ? JSON.parse(raw) : { count: 0, lastDate: null };
  } catch {
    return { count: 0, lastDate: null };
  }
}

function saveReportGenerated() {
  const history = getReportHistory();
  history.count += 1;
  history.lastDate = new Date().toISOString();
  localStorage.setItem("report_history", JSON.stringify(history));
  return history;
}

export default function Reports() {
  const [reportType, setReportType] = useState("full");
  const [period, setPeriod] = useState("last_quarter");
  const [selectedSections, setSelectedSections] = useState<string[]>(SECTIONS.map((s) => s.key));
  const [showReport, setShowReport] = useState(false);
  const [reportHistory, setReportHistory] = useState(getReportHistory());
  const printRef = useRef<HTMLDivElement>(null);

  const dateRange = getDateRange(period);

  const { data: dashboardData, isLoading: dashLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.getDashboard(),
    staleTime: 60_000,
    refetchInterval: false,
  });

  const { data: classData } = useQuery({
    queryKey: ["dashboard-classification"],
    queryFn: () => api.getDashboardClassification(),
    enabled: !!dashboardData?.hasSnapshot,
    staleTime: 5 * 60 * 1000,
  });

  const { data: decisions = [] } = useQuery({
    queryKey: ["decisions"],
    queryFn: api.getDecisions,
  });

  const { data: goals = [] } = useQuery({
    queryKey: ["goals"],
    queryFn: api.getGoals,
  });

  const { data: portfolios = [] } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });

  const toggleSection = (key: string) => {
    setSelectedSections((prev) =>
      prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]
    );
  };

  const handleGenerate = () => {
    const history = saveReportGenerated();
    setReportHistory(history);
    setShowReport(true);
    trackEvent("report_generated", {
      report_type: reportType,
      period,
      section_count: selectedSections.length,
    });
  };

  const handlePrint = () => {
    trackEvent("report_print_started", {
      report_type: reportType,
      period,
      section_count: selectedSections.length,
    });
    window.print();
  };

  if (dashLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[...Array(3)].map((_, i) => (
            <Skeleton key={i} className="h-32 w-full rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  const topPositions = dashboardData?.topPositions || [];
  const biggestMovers = dashboardData?.biggestMovers || [];
  const totalValue = dashboardData?.totalValue || 0;
  const typeBreakdown = dashboardData?.typeBreakdown || {};
  const portfolioBreakdown = dashboardData?.portfolioBreakdown || [];

  const bestPerformer = biggestMovers.length > 0 ? biggestMovers[0] : null;
  const worstPerformer = biggestMovers.length > 1 ? biggestMovers[biggestMovers.length - 1] : null;

  const totalGain = topPositions.reduce((sum: number, h: any) => sum + (h.gainValue || 0), 0);

  const sectorBreakdown = classData?.sectorBreakdown || {};
  const mcapBreakdown = classData?.mcapBreakdown || {};

  const recentDecisions = (decisions as any[]).slice(0, 10);
  const reportTypeName = REPORT_TYPES.find((r) => r.value === reportType)?.label || "Report";
  const valuationCoverage = dashboardData?.valuationCoverage || dashboardData?.coverage;
  const valuationWarnings = dashboardData?.valuationWarnings || dashboardData?.warnings || [];

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .print-report, .print-report * { visibility: visible !important; }
          .print-report {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            padding: 20px !important;
            background: white !important;
            color: black !important;
          }
          .print-report .no-print { display: none !important; }
          .print-report .page-break { page-break-before: always; }
          .print-report table { font-size: 11px !important; }
          .print-report h2 { font-size: 16px !important; margin-top: 20px !important; }
          .print-report h3 { font-size: 14px !important; }
          aside, nav, header, [data-radix-dialog-overlay] { display: none !important; }
        }
      `}</style>

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-reports-title">
            PDF Reports
          </h2>
          <p className="text-muted-foreground">
            Generate and download portfolio reports
          </p>
        </div>
      </div>
      <ValuationCoverageNotice coverage={valuationCoverage} />

      <div className="grid gap-4 md:grid-cols-3">
        <Card data-testid="card-reports-generated">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Reports Generated</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-reports-count">
              {reportHistory.count}
            </div>
            <p className="text-xs text-muted-foreground mt-1">Total reports created</p>
          </CardContent>
        </Card>

        <Card data-testid="card-last-report">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Last Report</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-last-report-date">
              {reportHistory.lastDate
                ? new Date(reportHistory.lastDate).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })
                : "None"}
            </div>
            <p className="text-xs text-muted-foreground mt-1">Most recent report date</p>
          </CardContent>
        </Card>

        <Card data-testid="card-total-aum">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total AUM</CardTitle>
            <Download className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-aum-value">
              {formatCurrency(totalValue)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Across {portfolios.length} portfolios
            </p>
          </CardContent>
        </Card>
      </div>

      <Card data-testid="card-report-config">
        <CardHeader>
          <CardTitle>Report Configuration</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Report Type</Label>
              <Select value={reportType} onValueChange={setReportType}>
                <SelectTrigger data-testid="select-report-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REPORT_TYPES.map((rt) => (
                    <SelectItem key={rt.value} value={rt.value} data-testid={`option-report-type-${rt.value}`}>
                      {rt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Period</Label>
              <Select value={period} onValueChange={setPeriod}>
                <SelectTrigger data-testid="select-period">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERIODS.map((p) => (
                    <SelectItem key={p.value} value={p.value} data-testid={`option-period-${p.value}`}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-3">
            <Label>Include Sections</Label>
            <div className="flex flex-wrap gap-4">
              {SECTIONS.map((section) => (
                <div key={section.key} className="flex items-center gap-2">
                  <Checkbox
                    id={`section-${section.key}`}
                    checked={selectedSections.includes(section.key)}
                    onCheckedChange={() => toggleSection(section.key)}
                    data-testid={`checkbox-section-${section.key}`}
                  />
                  <label htmlFor={`section-${section.key}`} className="text-sm cursor-pointer">
                    {section.label}
                  </label>
                </div>
              ))}
            </div>
          </div>

          <Button onClick={handleGenerate} size="lg" className="w-full md:w-auto" data-testid="button-generate-report">
            <FileText className="mr-2 h-4 w-4" />
            Generate Report
          </Button>
        </CardContent>
      </Card>

      <Dialog open={showReport} onOpenChange={setShowReport}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto p-0">
          <div className="no-print flex items-center justify-between p-4 border-b sticky top-0 bg-background z-10">
            <h3 className="font-semibold text-lg" data-testid="text-report-dialog-title">Report Preview</h3>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={handlePrint} data-testid="button-print-report">
                <Printer className="mr-2 h-4 w-4" />
                Print / Save as PDF
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setShowReport(false)} data-testid="button-close-report">
                Close
              </Button>
            </div>
          </div>

          <div ref={printRef} className="print-report p-8 space-y-8">
            <div className="text-center border-b pb-6">
              <h1 className="text-2xl font-bold" data-testid="text-report-header">
                Equity Decision Desk - Portfolio Report
              </h1>
              <p className="text-muted-foreground mt-1" data-testid="text-report-subtitle">
                {reportTypeName} · {dateRange.from} to {dateRange.to}
              </p>
              <Badge variant="outline" className="mt-2">
                Generated on {new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}
              </Badge>
            </div>
             <section data-testid="section-report-valuation-provenance" className="rounded-lg border p-4">
               <h2 className="text-base font-bold">Valuation provenance</h2>
               <p className="mt-1 text-xs text-muted-foreground">
                 Report period: {dateRange.from} to {dateRange.to}. These historical dates are retained separately from each current valuation date.
               </p>
               <ValuationCoverageNotice coverage={valuationCoverage} className="mt-3" />
               {valuationWarnings.length > 0 && (
                 <ul className="mt-3 space-y-1 text-xs text-amber-800 dark:text-amber-300">
                   {valuationWarnings.map((warning: string, index: number) => <li key={`${warning}-${index}`}>• {warning}</li>)}
                 </ul>
               )}
               <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                 {portfolioBreakdown.map((p: any, index: number) => (
                   <div key={`${p.name || "portfolio"}-${index}`} className="flex items-center justify-between gap-3 text-xs">
                     <span className="truncate font-medium">{p.name}</span>
                     <ValuationStatus valuation={p.valuation} source={p.valuationSource} asOfDate={p.priceDate || p.asOfDate} stale={p.valuationStale} compact />
                   </div>
                 ))}
               </div>
             </section>

            {selectedSections.includes("overview") && (
              <div data-testid="section-executive-summary">
                <h2 className="text-xl font-bold mb-4 border-b pb-2">Executive Summary</h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="p-4 border rounded-lg">
                    <p className="text-xs text-muted-foreground">Total AUM</p>
                    <p className="text-lg font-bold font-mono" data-testid="text-report-aum">
                      {formatCurrency(totalValue)}
                    </p>
                  </div>
                  <div className="p-4 border rounded-lg">
                    <p className="text-xs text-muted-foreground">Total Gain/Loss</p>
                    <p className={`text-lg font-bold font-mono ${totalGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-600"}`} data-testid="text-report-gain">
                      {totalGain >= 0 ? "+" : ""}{formatCurrency(totalGain)}
                    </p>
                  </div>
                  <div className="p-4 border rounded-lg">
                    <p className="text-xs text-muted-foreground">Best Performer</p>
                    <p className="text-sm font-medium" data-testid="text-report-best">
                      {bestPerformer?.companyName || "N/A"}
                    </p>
                    {bestPerformer && (
                      <p className="text-xs text-emerald-700 font-mono">
                        +{bestPerformer.gainPct?.toFixed(2)}%
                      </p>
                    )}
                  </div>
                  <div className="p-4 border rounded-lg">
                    <p className="text-xs text-muted-foreground">Worst Performer</p>
                    <p className="text-sm font-medium" data-testid="text-report-worst">
                      {worstPerformer?.companyName || "N/A"}
                    </p>
                    {worstPerformer && (
                      <p className="text-xs text-red-600 font-mono">
                        {worstPerformer.gainPct?.toFixed(2)}%
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-6">
                  <h3 className="text-lg font-semibold mb-3">Portfolio Breakdown</h3>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Portfolio</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead className="text-right">Value</TableHead>
                        <TableHead className="text-right">Allocation</TableHead>
                         <TableHead className="text-right">Valuation</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {portfolioBreakdown.map((p: any, i: number) => (
                        <TableRow key={i} data-testid={`row-portfolio-${i}`}>
                          <TableCell className="font-medium">{p.name}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {p.type}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {formatCurrency(p.valueInr || p.value)}
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {((( p.valueInr || p.value) / (totalValue || 1)) * 100).toFixed(2)}%
                          </TableCell>
                           <TableCell className="text-right">
                             <ValuationStatus valuation={p.valuation} source={p.valuationSource} asOfDate={p.priceDate || p.asOfDate} stale={p.valuationStale} compact />
                           </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            {selectedSections.includes("holdings") && (
              <div className="page-break" data-testid="section-top-holdings">
                <h2 className="text-xl font-bold mb-4 border-b pb-2">Top Holdings</h2>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead>Portfolio</TableHead>
                      <TableHead className="text-right">Value</TableHead>
                      <TableHead className="text-right">Gain %</TableHead>
                          <TableHead className="text-right">Valuation</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {topPositions.slice(0, 20).map((h: any, i: number) => (
                      <TableRow key={i} data-testid={`row-holding-${i}`}>
                        <TableCell className="font-mono text-muted-foreground">
                          {(i + 1).toString().padStart(2, "0")}
                        </TableCell>
                        <TableCell className="font-medium">{h.companyName}</TableCell>
                        <TableCell className="text-muted-foreground">{h.portfolioName}</TableCell>
                        <TableCell className="text-right font-mono">
                          {formatCurrency(h.currentValue)}
                        </TableCell>
                        <TableCell className={`text-right font-mono ${(h.gainPct || 0) >= 0 ? "text-emerald-700 font-semibold" : "text-red-600"}`}>
                          {h.gainPct !== null && h.gainPct !== undefined
                            ? `${h.gainPct >= 0 ? "+" : ""}${h.gainPct.toFixed(2)}%`
                            : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <ValuationStatus valuation={h.valuation} source={h.valuationSource} asOfDate={h.priceDate || h.asOfDate} stale={h.valuationStale} compact />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {topPositions.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-4">No holdings data available</p>
                )}
              </div>
            )}

            {selectedSections.includes("sector") && (
              <div className="page-break" data-testid="section-sector-allocation">
                <h2 className="text-xl font-bold mb-4 border-b pb-2">Sector Allocation</h2>
                {Object.keys(sectorBreakdown).length > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Sector</TableHead>
                        <TableHead className="text-right">Value</TableHead>
                         <TableHead className="text-right">Allocation</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Object.entries(sectorBreakdown as Record<string, number>)
                        .filter(([_, v]) => v > 0)
                        .sort((a, b) => b[1] - a[1])
                        .map(([sector, value], i) => {
                          const sectorTotal = Object.values(sectorBreakdown as Record<string, number>).reduce((s, v) => s + v, 0);
                          return (
                            <TableRow key={sector} data-testid={`row-sector-${i}`}>
                              <TableCell className="font-medium">{sector}</TableCell>
                              <TableCell className="text-right font-mono">
                                {formatCurrency(value)}
                              </TableCell>
                              <TableCell className="text-right font-mono">
                                {((value / (sectorTotal || 1)) * 100).toFixed(2)}%
                              </TableCell>
                            </TableRow>
                          );
                        })}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-4">No sector data available</p>
                )}

                <h3 className="text-lg font-semibold mt-6 mb-3">Asset Class Distribution</h3>
                {Object.keys(mcapBreakdown).length > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Market Cap</TableHead>
                        <TableHead className="text-right">Value</TableHead>
                        <TableHead className="text-right">Allocation</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Object.entries(mcapBreakdown as Record<string, number>)
                        .filter(([_, v]) => v > 0)
                        .sort((a, b) => b[1] - a[1])
                        .map(([mcap, value], i) => {
                          const mcapTotal = Object.values(mcapBreakdown as Record<string, number>).reduce((s, v) => s + v, 0);
                          return (
                            <TableRow key={mcap} data-testid={`row-mcap-${i}`}>
                              <TableCell className="font-medium">{mcap}</TableCell>
                              <TableCell className="text-right font-mono">
                                {formatCurrency(value)}
                              </TableCell>
                              <TableCell className="text-right font-mono">
                                {((value / (mcapTotal || 1)) * 100).toFixed(2)}%
                              </TableCell>
                            </TableRow>
                          );
                        })}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-4">No market cap data available</p>
                )}

                <h3 className="text-lg font-semibold mt-6 mb-3">Type Distribution</h3>
                {Object.keys(typeBreakdown).length > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Type</TableHead>
                        <TableHead className="text-right">Value</TableHead>
                        <TableHead className="text-right">Allocation</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Object.entries(typeBreakdown as Record<string, number>)
                        .sort((a, b) => b[1] - a[1])
                        .map(([type, value], i) => (
                          <TableRow key={type} data-testid={`row-type-${i}`}>
                            <TableCell className="font-medium">{type}</TableCell>
                            <TableCell className="text-right font-mono">
                              {formatCurrency(value)}
                            </TableCell>
                            <TableCell className="text-right font-mono">
                              {((value / (totalValue || 1)) * 100).toFixed(2)}%
                            </TableCell>
                          </TableRow>
                        ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-4">No type data available</p>
                )}
              </div>
            )}

            {selectedSections.includes("performance") && (
              <div className="page-break" data-testid="section-recent-decisions">
                <h2 className="text-xl font-bold mb-4 border-b pb-2">Recent Decisions</h2>
                {recentDecisions.length > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Company</TableHead>
                        <TableHead>Action</TableHead>
                        <TableHead>Rationale</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recentDecisions.map((d: any, i: number) => (
                        <TableRow key={i} data-testid={`row-decision-${i}`}>
                          <TableCell className="font-mono text-sm">
                            {d.decisionDate ? new Date(d.decisionDate).toLocaleDateString("en-IN") : "—"}
                          </TableCell>
                          <TableCell className="font-medium">{d.companyName || "—"}</TableCell>
                          <TableCell>
                            <Badge variant={d.action === "BUY" ? "default" : d.action === "SELL" ? "destructive" : "secondary"}>
                              {d.action}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground max-w-xs truncate">
                            {d.rationale || "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-4">No decisions recorded</p>
                )}
              </div>
            )}

            {selectedSections.includes("goals") && (
              <div className="page-break" data-testid="section-goals-progress">
                <h2 className="text-xl font-bold mb-4 border-b pb-2">Goals Progress</h2>
                {(goals as any[]).length > 0 ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Goal</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead className="text-right">Target</TableHead>
                        <TableHead className="text-right">Current</TableHead>
                        <TableHead className="text-right">Progress</TableHead>
                        <TableHead>Target Date</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(goals as any[]).map((g: any, i: number) => {
                        const pct = g.targetAmount > 0 ? Math.min(100, (g.currentAmount / g.targetAmount) * 100) : 0;
                        return (
                          <TableRow key={i} data-testid={`row-goal-${i}`}>
                            <TableCell className="font-medium">{g.name}</TableCell>
                            <TableCell>
                              <Badge variant="outline">{g.category || "—"}</Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono">
                              {formatCurrency(g.targetAmount)}
                            </TableCell>
                            <TableCell className="text-right font-mono">
                              {formatCurrency(g.currentAmount)}
                            </TableCell>
                            <TableCell className="text-right font-mono">
                              <span className={pct >= 75 ? "text-emerald-700 font-semibold" : pct >= 50 ? "text-amber-600" : "text-red-600"}>
                                {pct.toFixed(2)}%
                              </span>
                            </TableCell>
                            <TableCell className="font-mono text-sm">
                              {g.targetDate ? new Date(g.targetDate).toLocaleDateString("en-IN") : "—"}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-4">No goals set</p>
                )}
              </div>
            )}

            <div className="border-t pt-4 mt-8 text-center text-xs text-muted-foreground" data-testid="text-report-footer">
              <p>
                Equity Decision Desk · {reportTypeName} · Generated on{" "}
                {new Date().toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
              <p className="mt-1">This report is for informational purposes only and does not constitute investment advice.</p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
