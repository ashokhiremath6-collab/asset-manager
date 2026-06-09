import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams, Link } from "wouter";
import { api } from "@/lib/api";
import Portfolio from "./Portfolio";
import { ArrowLeft, Plus, Trash2, TrendingUp, TrendingDown, Receipt, DollarSign, Calculator, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export default function PMSDetail() {
  const params = useParams<{ id: string }>();
  const portfolioId = params.id;
  const [showPerformance, setShowPerformance] = useState(false);

  const { data: portfolio, isLoading } = useQuery({
    queryKey: ["/api/portfolios", portfolioId],
    queryFn: () => api.getPortfolio(portfolioId),
    enabled: !!portfolioId,
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-[400px] w-full" />
      </div>
    );
  }

  if (!portfolio) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground">Portfolio not found.</p>
        <Link href="/pms">
          <Button variant="link" className="mt-2">Back to PMS</Button>
        </Link>
      </div>
    );
  }

  const displayName = portfolio.entityName
    ? `${portfolio.name} — ${portfolio.entityName}`
    : portfolio.name;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link href="/pms">
          <Button variant="ghost" size="sm" className="gap-1 text-muted-foreground" data-testid="button-back-to-pms">
            <ArrowLeft className="size-3.5" /> Back to PMS
          </Button>
        </Link>
        <Button
          variant={showPerformance ? "default" : "outline"}
          size="sm"
          className="gap-2"
          onClick={() => setShowPerformance(!showPerformance)}
          data-testid="button-toggle-performance"
        >
          <Calculator className="size-3.5" />
          Performance & Tax
          {showPerformance ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </Button>
      </div>

      {showPerformance && (
        <PerformanceTaxSection portfolioId={portfolioId} currency={portfolio.currency || "INR"} />
      )}

      <Portfolio
        portfolioId={portfolioId}
        portfolioName={displayName}
        portfolioMeta={{
          manager: portfolio.manager || undefined,
          market: portfolio.market || undefined,
          currency: portfolio.currency || undefined,
          type: portfolio.type || "PMS",
          entityName: portfolio.entityName || undefined,
        }}
      />
    </div>
  );
}

const FY_OPTIONS = [
  "FY2020-21", "FY2021-22", "FY2022-23", "FY2023-24", "FY2024-25", "FY2025-26", "FY2026-27",
];

const FLOW_TYPES = [
  { value: "INVESTMENT", label: "Investment", icon: DollarSign, color: "text-blue-400" },
  { value: "TAX_PAYMENT", label: "Tax Payment", icon: Receipt, color: "text-red-400" },
  { value: "WITHDRAWAL", label: "Withdrawal", icon: TrendingDown, color: "text-amber-400" },
  { value: "DISTRIBUTION", label: "Distribution", icon: TrendingUp, color: "text-emerald-700 font-semibold" },
];

function PerformanceTaxSection({ portfolioId, currency }: { portfolioId: string; currency: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newFlow, setNewFlow] = useState({
    date: new Date().toISOString().split("T")[0],
    amount: "",
    type: "INVESTMENT",
    financialYear: "",
    description: "",
  });

  const { data: cashFlows = [], isLoading: flowsLoading } = useQuery({
    queryKey: ["pms-cash-flows", portfolioId],
    queryFn: () => api.getPmsCashFlows(portfolioId),
  });

  const { data: irrData, isLoading: irrLoading } = useQuery({
    queryKey: ["pms-real-irr", portfolioId],
    queryFn: () => api.getPmsRealIRR(portfolioId),
    enabled: cashFlows.length > 0,
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPmsCashFlow(portfolioId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-cash-flows", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["pms-real-irr", portfolioId] });
      setShowAdd(false);
      setNewFlow({ date: new Date().toISOString().split("T")[0], amount: "", type: "INVESTMENT", financialYear: "", description: "" });
      toast({ title: "Cash flow recorded" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePmsCashFlow(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-cash-flows", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["pms-real-irr", portfolioId] });
      toast({ title: "Cash flow deleted" });
    },
  });

  const sym = currency === "INR" ? "₹" : currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : currency;

  const fmtAmt = (v: number | null | undefined) => {
    if (v == null) return "--";
    if (Math.abs(v) >= 1e7) return `${sym}${(v / 1e7).toFixed(0)} Cr`;
    if (Math.abs(v) >= 1e5) return `${sym}${(v / 1e5).toFixed(0)} L`;
    return `${sym}${v.toLocaleString("en-IN")}`;
  };

  const fmtPct = (v: number | null | undefined) => {
    if (v == null) return "--";
    return `${(v * 100).toFixed(2)}%`;
  };

  const typeConfig = (t: string) => FLOW_TYPES.find(f => f.value === t) || FLOW_TYPES[0];

  return (
    <Card className="border-primary/20" data-testid="card-performance-tax">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Calculator className="size-4 text-primary" />
            Performance & Tax Tracker
          </CardTitle>
          <Dialog open={showAdd} onOpenChange={setShowAdd}>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline" className="gap-1" data-testid="button-add-cash-flow">
                <Plus className="size-3.5" /> Add Entry
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Record Cash Flow</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 mt-4">
                <div>
                  <Label>Type</Label>
                  <Select value={newFlow.type} onValueChange={(v) => setNewFlow({ ...newFlow, type: v })}>
                    <SelectTrigger data-testid="select-flow-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FLOW_TYPES.map(t => (
                        <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Date</Label>
                    <Input
                      type="date"
                      value={newFlow.date}
                      onChange={(e) => setNewFlow({ ...newFlow, date: e.target.value })}
                      data-testid="input-flow-date"
                    />
                  </div>
                  <div>
                    <Label>Amount ({sym})</Label>
                    <Input
                      type="number"
                      placeholder="e.g. 1000000"
                      value={newFlow.amount}
                      onChange={(e) => setNewFlow({ ...newFlow, amount: e.target.value })}
                      data-testid="input-flow-amount"
                    />
                  </div>
                </div>
                <div>
                  <Label>Financial Year</Label>
                  <Select value={newFlow.financialYear} onValueChange={(v) => setNewFlow({ ...newFlow, financialYear: v })}>
                    <SelectTrigger data-testid="select-flow-fy">
                      <SelectValue placeholder="Select FY (optional)" />
                    </SelectTrigger>
                    <SelectContent>
                      {FY_OPTIONS.map(fy => (
                        <SelectItem key={fy} value={fy}>{fy}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Description (optional)</Label>
                  <Input
                    placeholder="e.g. Initial investment, LTCG tax paid"
                    value={newFlow.description}
                    onChange={(e) => setNewFlow({ ...newFlow, description: e.target.value })}
                    data-testid="input-flow-description"
                  />
                </div>
                <Button
                  className="w-full"
                  disabled={!newFlow.date || !newFlow.amount || Number(newFlow.amount) <= 0 || createMutation.isPending}
                  onClick={() => createMutation.mutate({
                    date: newFlow.date,
                    amount: Number(newFlow.amount),
                    type: newFlow.type,
                    financialYear: newFlow.financialYear || null,
                    description: newFlow.description || null,
                  })}
                  data-testid="button-save-cash-flow"
                >
                  {createMutation.isPending ? "Saving..." : "Save Entry"}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {irrData && (
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <MetricTile label="Total Invested" value={fmtAmt(irrData.totalInvested)} />
            <MetricTile label="Current Value" value={fmtAmt(irrData.currentValue)} sub={irrData.asOfDate ? `as of ${irrData.asOfDate}` : undefined} />
            <MetricTile label="Taxes Paid" value={fmtAmt(irrData.totalTaxPaid)} className="text-red-400" />
            <MetricTile label="Gain (Pre-Tax)" value={fmtAmt(irrData.absoluteGain)} className={irrData.absoluteGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"} />
            <MetricTile
              label="Stated IRR"
              value={fmtPct(irrData.statedIRR)}
              className="text-blue-400"
              sub="Pre-tax"
            />
            <MetricTile
              label="Real IRR"
              value={fmtPct(irrData.realIRR)}
              className={irrData.realIRR != null && irrData.realIRR >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"}
              sub="Post-tax"
              highlight
            />
          </div>
        )}

        {irrData && irrData.statedIRR != null && irrData.realIRR != null && (
          <div className="bg-muted/30 rounded-lg px-4 py-3 border">
            <div className="flex items-center gap-4 text-sm">
              <span className="text-muted-foreground">Tax Drag:</span>
              <span className="font-mono font-semibold text-red-400">
                {((irrData.statedIRR - irrData.realIRR) * 100).toFixed(2)}% p.a.
              </span>
              <span className="text-muted-foreground text-xs">
                (Stated {fmtPct(irrData.statedIRR)} → Real {fmtPct(irrData.realIRR)})
              </span>
            </div>
          </div>
        )}

        {cashFlows.length === 0 && !flowsLoading ? (
          <div className="text-center py-8 text-muted-foreground text-sm">
            <Receipt className="size-8 mx-auto mb-2 opacity-40" />
            <p>No cash flows recorded yet.</p>
            <p className="text-xs mt-1">Add your investments and tax payments to calculate your Real IRR.</p>
          </div>
        ) : (
          <div className="overflow-auto max-h-[calc(100vh-280px)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>FY</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {cashFlows.map((flow: any) => {
                  const tc = typeConfig(flow.type);
                  return (
                    <TableRow key={flow.id} data-testid={`row-cash-flow-${flow.id}`}>
                      <TableCell className="font-mono text-sm">{flow.date}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`text-xs ${tc.color}`}>
                          {tc.label}
                        </Badge>
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm font-medium ${tc.color}`}>
                        {fmtAmt(flow.amount)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{flow.financialYear || "--"}</TableCell>
                      <TableCell className="text-sm text-muted-foreground max-w-[200px] truncate">{flow.description || "--"}</TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7"
                          onClick={() => setConfirmDeleteId(flow.id)}
                          data-testid={`button-delete-flow-${flow.id}`}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {(() => {
                  const totals: Record<string, number> = {};
                  for (const f of cashFlows) {
                    totals[f.type] = (totals[f.type] || 0) + f.amount;
                  }
                  return (
                    <TableRow className="bg-muted/40 border-t-2 font-semibold">
                      <TableCell colSpan={2} className="text-sm">{cashFlows.length} entries</TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {Object.entries(totals).map(([type, total]) => (
                          <div key={type} className={`text-xs ${typeConfig(type).color}`}>
                            {typeConfig(type).label}: {fmtAmt(total)}
                          </div>
                        ))}
                      </TableCell>
                      <TableCell colSpan={3} />
                    </TableRow>
                  );
                })()}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Delete this cash flow entry?"
        description="This will remove this entry and recalculate the IRR figures."
        confirmLabel="Delete"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />
    </Card>
  );
}

function MetricTile({ label, value, sub, className, highlight }: {
  label: string;
  value: string;
  sub?: string;
  className?: string;
  highlight?: boolean;
}) {
  return (
    <div className={`rounded-lg p-3 ${highlight ? "bg-primary/[0.06] border border-primary/20" : "bg-muted/50"}`}>
      <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className={`text-lg font-bold font-mono ${className || ""}`} data-testid={`text-metric-${label.toLowerCase().replace(/\s+/g, "-")}`}>
        {value}
      </p>
      {sub && <p className="text-[10px] text-muted-foreground">{sub}</p>}
    </div>
  );
}
