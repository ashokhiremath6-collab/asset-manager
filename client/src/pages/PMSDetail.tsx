import { useState, useRef, Fragment } from "react";
import PmsCapitalReview from "@/components/PmsCapitalReview";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams, Link } from "wouter";
import { api } from "@/lib/api";
import Portfolio from "./Portfolio";
import { UploadStatementDialog } from "./Alternatives";
import { ArrowLeft, Plus, TrendingUp, TrendingDown, Receipt, DollarSign, Calculator, ChevronDown, ChevronRight, FileText, Download, Eye, AlertTriangle, XCircle, Pencil, Check, X, RefreshCw } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { Button } from "@/components/ui/button";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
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
import { PmsCapitalFlowsReview, type ExtractedCapitalFlow } from "@/components/PmsCapitalFlowsReview";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { AssetPerformanceComparisonCard } from "@/components/AssetPerformanceComparison";
import { PmsHistoryEntry } from "@/components/PmsHistoryEntry";
import { CompactPmsCashFlowDialog } from "@/components/CompactPmsCashFlowDialog";
import { PmsDiscrepancyResolution } from "@/components/PmsDiscrepancyResolution";
import { AifDistributionPanel } from "@/components/AifDistributionPanel";

export default function PMSDetail() {
  const params = useParams<{ id: string }>();
  const portfolioId = params.id;
  const [showPerformance, setShowPerformance] = useState(true);
  const [showAlternativeValuation, setShowAlternativeValuation] = useState(false);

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
  const isAlternative = portfolio.type === "ALTERNATIVES";
  const assetLabel = isAlternative ? "Alternatives" : "PMS";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link href={isAlternative ? "/alternatives" : "/pms"}>
          <Button variant="ghost" size="sm" className="gap-1 text-muted-foreground" data-testid="button-back-to-pms">
            <ArrowLeft className="size-3.5" /> Back to {assetLabel}
          </Button>
        </Link>
        <AssetEntryMenu>
          <AddPmsCorpusDialog portfolioId={portfolioId} fundName={portfolio.name} currency={portfolio.currency || "INR"} />
          {isAlternative && <Button variant="outline" onClick={() => document.getElementById("aif-distribution-panel")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            Record AIF distribution or tax allocation
          </Button>}
          {isAlternative ? <Button variant="outline" onClick={() => setShowAlternativeValuation(true)}>Upload statement / enter valuation</Button>
            : <AddPmsStatementDialog portfolioId={portfolioId} fundName={portfolio.name} currency={portfolio.currency || "INR"} />}
          <Button
            variant={showPerformance ? "default" : "outline"}
            size="sm"
            className="gap-2"
            onClick={() => setShowPerformance(!showPerformance)}
            data-testid="button-toggle-performance"
          >
            <Calculator className="size-3.5" />
            Cash Flows & XIRR
            {showPerformance ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </Button>
        </AssetEntryMenu>
      </div>

      {isAlternative && <AifDistributionPanel key={portfolioId} portfolioId={portfolioId} entityId={portfolio.entityId || null} />}

      {showPerformance && (
        <PerformanceTaxSection portfolioId={portfolioId} fundName={portfolio.name} ownerName={portfolio.entityName} currency={portfolio.currency || "INR"} assetLabel={assetLabel} />
      )}

      <StatementHistory portfolioId={portfolioId} currency={portfolio.currency || "INR"} isPms={!isAlternative} />
      <UploadStatementDialog alt={showAlternativeValuation && isAlternative ? { id: portfolioId, name: portfolio.name, currency: portfolio.currency || "INR" } : null} onClose={() => setShowAlternativeValuation(false)} />

      <Portfolio
        entryMenuInParent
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

function AddPmsCorpusDialog({ portfolioId, fundName, currency }: { portfolioId: string; fundName: string; currency: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    amount: "",
    description: "",
  });
  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : "₹";

  const mutation = useMutation({
    mutationFn: () => api.addPmsCorpus(portfolioId, {
      date: assetDateToIso(form.date)!,
      amount: Number(form.amount),
      description: form.description.trim() || null,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: (q) => {
        const key = q.queryKey?.[0];
        return typeof key === "string" && (
          key.includes("pms") || key.includes("portfolio") ||
          key.includes("snapshot") || key.includes("scorecard")
        );
      }});
      toast({ title: "Investment added", description: `The additional corpus is now reflected in ${fundName}.` });
      setOpen(false);
      setForm({ date: new Date().toISOString().slice(0, 10), amount: "", description: "" });
    },
    onError: (err: any) => toast({ title: "Unable to add investment", description: err.message, variant: "destructive" }),
  });

  const validDate = assetDateToIso(form.date);
  const canSave = !!validDate && Number(form.amount) > 0 && !mutation.isPending;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="gap-2" data-testid="button-add-pms-corpus">
          <Plus className="size-3.5" /> Add Investment
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add Investment to {fundName}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Record additional corpus invested in this existing fund. The invested amount and current value will both increase by this amount until you import the next statement.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="pms-corpus-date">Investment date</Label>
              <Input
                id="pms-corpus-date"
                type="text"
                placeholder="DD-MM-YY"
                value={assetDateInputValue(form.date)}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                data-testid="input-pms-corpus-date"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pms-corpus-amount">Amount ({sym})</Label>
              <Input
                id="pms-corpus-amount"
                inputMode="decimal"
                placeholder="e.g. 1000000"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                data-testid="input-pms-corpus-amount"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="pms-corpus-description">Note (optional)</Label>
            <Input
              id="pms-corpus-description"
              placeholder="e.g. Additional allocation"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              data-testid="input-pms-corpus-description"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={!canSave} onClick={() => mutation.mutate()} data-testid="button-save-pms-corpus">
              {mutation.isPending ? "Adding…" : "Add investment"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const FY_OPTIONS = [
  "FY2020-21", "FY2021-22", "FY2022-23", "FY2023-24", "FY2024-25", "FY2025-26", "FY2026-27",
];

const FLOW_TYPES = [
  { value: "INVESTMENT", label: "Inflow — investment into PMS", shortLabel: "Investment", color: "text-blue-500", sign: "−", help: "Money added to the PMS. This is a negative investor cash flow for XIRR." },
  { value: "WITHDRAWAL", label: "Outflow — withdrawal from PMS", shortLabel: "Withdrawal", color: "text-emerald-600", sign: "+", help: "Capital returned from the PMS. This is a positive investor cash flow for XIRR." },
  { value: "DISTRIBUTION", label: "Distribution received", shortLabel: "Distribution", color: "text-emerald-600", sign: "+", help: "A distribution received without closing the remaining PMS value." },
  { value: "DIVIDEND", label: "Dividend received", shortLabel: "Dividend", color: "text-emerald-600", sign: "+", help: "Dividend cash received from the PMS." },
  { value: "INTEREST", label: "Interest received", shortLabel: "Interest", color: "text-emerald-600", sign: "+", help: "Interest cash received from the PMS." },
  { value: "PRINCIPAL_REPAYMENT", label: "Principal repayment", shortLabel: "Principal repayment", color: "text-emerald-600", sign: "+", help: "Principal returned while the PMS remains open." },
  { value: "TAX_PAYMENT", label: "Tax payment", shortLabel: "Tax payment", color: "text-red-500", sign: "−", help: "Included only in the after-tax XIRR." },
  { value: "CONTRIBUTION", label: "Contribution", shortLabel: "Contribution", color: "text-blue-500", sign: "−", help: "An older imported investment entry." },
  { value: "CAPITAL_DISTRIBUTION", label: "Capital distribution", shortLabel: "Capital distribution", color: "text-emerald-600", sign: "+", help: "An older imported capital-return entry." },
];

export function PerformanceTaxSection({ portfolioId, currency, fundName, ownerName, assetLabel = "PMS" }: { portfolioId: string; currency: string; fundName: string; ownerName?: string | null; assetLabel?: string }) {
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
    enabled: !!portfolioId,
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPmsCashFlow(portfolioId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-cash-flows", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["pms-real-irr", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["pms-list"] });
      setShowAdd(false);
      setNewFlow({ date: new Date().toISOString().split("T")[0], amount: "", type: "INVESTMENT", financialYear: "", description: "" });
      if (assetLabel === "Alternatives") queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      toast({ title: "Cash flow recorded" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePmsCashFlow(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-cash-flows", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["pms-real-irr", portfolioId] });
      if (assetLabel === "Alternatives") queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      toast({ title: "Cash flow deleted" });
    },
  });

  const [editFlow, setEditFlow] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ date: "", amount: "", type: "INVESTMENT", financialYear: "", description: "" });

  const updateMutation = useMutation({
    mutationFn: (vars: { id: string; data: any }) => api.updatePmsCashFlow(vars.id, vars.data),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pms-cash-flows", portfolioId] }),
        queryClient.invalidateQueries({ queryKey: ["pms-real-irr", portfolioId] }),
        queryClient.invalidateQueries({ queryKey: ["pms-list"] }),
      ]);
      setEditFlow(null);
      if (assetLabel === "Alternatives") queryClient.invalidateQueries({ queryKey: ["alternatives-list"] });
      toast({ title: "Cash-flow correction recorded", description: "The original entry is retained in the audit history." });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const startEditFlow = (flow: any) => {
    setEditForm({
      date: flow.date || "",
      amount: flow.amount != null ? String(flow.amount) : "",
      type: flow.type || "INVESTMENT",
      financialYear: flow.financialYear || "",
      description: flow.description || "",
    });
    setEditFlow(flow);
  };

  const sym = currency === "INR" ? "₹" : currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : currency;

  const fmtAmt = (v: number | null | undefined) => {
    if (v == null) return "--";
    if (Math.abs(v) >= 1e7) return `${sym}${(v / 1e7).toFixed(2)} Cr`;
    if (Math.abs(v) >= 1e5) return `${sym}${(v / 1e5).toFixed(2)} L`;
    return `${sym}${v.toLocaleString("en-IN")}`;
  };

  const fmtPct = (v: number | null | undefined) => {
    if (v == null) return "--";
    return `${(v * 100).toFixed(2)}%`;
  };

  const typeConfig = (t: string) => FLOW_TYPES.find(f => f.value === t) || {
    value: t,
    label: t,
    shortLabel: t,
    color: "text-muted-foreground",
    sign: "",
    help: "",
  };

  return (
    <Card className="border-primary/20" data-testid="card-performance-tax">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Calculator className="size-4 text-primary" />
            {assetLabel} Cash Flow Ledger & XIRR
          </CardTitle>
          {assetLabel === "PMS" ? <CompactPmsCashFlowDialog portfolioId={portfolioId} fundName={fundName} ownerName={ownerName} currency={currency} /> : <Dialog open={showAdd} onOpenChange={setShowAdd}>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline" className="gap-1" data-testid="button-add-cash-flow">
                <Plus className="size-3.5" /> Add new event
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Record {assetLabel} cash flow</DialogTitle>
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
                        <SelectItem key={t.value} value={t.value}>{t.label.replace(/PMS/g, assetLabel)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    {typeConfig(newFlow.type).help.replace(/PMS/g, assetLabel)}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Date</Label>
                    <Input
                      type="text"
                      placeholder="DD-MM-YY"
                      value={assetDateInputValue(newFlow.date)}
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
                  disabled={!assetDateToIso(newFlow.date) || !newFlow.amount || Number(newFlow.amount) <= 0 || createMutation.isPending}
                  onClick={() => createMutation.mutate({
                    date: assetDateToIso(newFlow.date)!,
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
          </Dialog>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {assetLabel === "PMS" && !flowsLoading && irrData && <PmsDiscrepancyResolution
          portfolioId={portfolioId} inceptionDate={irrData.historySetup?.initialDate}
          warnings={irrData.calculationWarnings} reason={irrData.unavailableReason}
          flows={cashFlows} onEditFlow={startEditFlow} />}
        <div id="pms-history-entry" className="scroll-mt-4">
        {assetLabel === "PMS" && !flowsLoading && !irrLoading && <PmsHistoryEntry portfolioId={portfolioId}
          currency={currency} existing={cashFlows} suggested={irrData?.historySetup} />}
        </div>
        {irrData && (
          <>
          {assetLabel === "PMS" && !!irrData.duplicateStatementFlows?.length && (
            <div className="rounded-md border bg-muted/30 p-3 text-sm" data-testid="pms-contribution-deduplication">
              <p className="font-medium">Manual contributions and matching statement entries are counted once.</p>
              <p>Amounts match exactly within three calendar days. The manual bank-transfer dates are used; original statement entries remain retained as evidence.</p>
              <details className="mt-2"><summary className="cursor-pointer">View matched statement entries</summary>
                {irrData.duplicateStatementFlows.map((flow: any, index: number) => <p key={flow.id || index}>
                  {fmtAmt(flow.amount)} · manual {formatAssetDate(flow.manualDate)} · statement {formatAssetDate(flow.date)}
                </p>)}
              </details>
            </div>
          )}
          {assetLabel === "PMS" && irrData.capitalReconciliation && (
            <p className="text-xs text-muted-foreground" data-testid="pms-capital-provenance">
              Contributions through this valuation: {fmtAmt(irrData.capitalReconciliation.contributedCapital)}.
              Returned cash: {fmtAmt(irrData.capitalReconciliation.returnedCapital)}.
              Invested capital in wealth summaries uses contributions less returned cash.
              {" "}Original saved snapshot capital/cost: {fmtAmt(irrData.capitalReconciliation.sourceSnapshotCost)}; retained as source evidence, not an additional contribution.
            </p>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <MetricTile label="Total Inflows" value={fmtAmt(irrData.recordedTotalInvested == null ? null
              : irrData.recordedTotalInvested + (irrData.openingPurchaseUsed?.amount || 0))}
              sub={irrData.openingPurchaseUsed ? "Recorded investments + saved opening purchase" : `All recorded investments into ${assetLabel}`} />
            <MetricTile label="Total Outflows" value={fmtAmt(irrData.recordedTotalReturned)} sub="All recorded returns to investor" />
            <MetricTile label="Statement Value" value={fmtAmt(irrData.currentValue)} sub={irrData.asOfDate ? `as of ${formatAssetDate(irrData.asOfDate)}` : "Valuation date unavailable"} />
            <MetricTile label="Gain (Pre-Tax)" value={fmtAmt(irrData.absoluteGain)} sub={irrData.asOfDate ? `as of ${formatAssetDate(irrData.asOfDate)}; valuation-date basis` : "Valuation date unavailable"} className={irrData.absoluteGain >= 0 ? "text-emerald-700 font-semibold" : "text-red-400"} />
          </div>
          {!!irrData.afterValuationFlowCount && (
            <div data-testid="pms-valuation-cutoff" className="rounded-md border bg-muted/30 p-3 text-sm space-y-1">
              <p className="font-medium">Total cash flows and statement performance cover different dates.</p>
              <p>Through {formatAssetDate(irrData.asOfDate)}: invested {fmtAmt(irrData.totalInvested)}; returned {fmtAmt(irrData.totalReturned)}.</p>
              <p>After that valuation: {fmtAmt(irrData.afterValuationInvested)} invested and {fmtAmt(irrData.afterValuationReturned)} returned.
                These transfers are included in the totals above, but not in the statement value, gain or XIRR.
                A newer valuation is needed to measure performance including these transfers.</p>
            </div>
          )}
          </>
        )}

        {irrData && (
          <>
          <AssetPerformanceComparisonCard
            performance={{
              rateUnit: "fraction",
              reportedXirr: irrData.reportedXirr,
              reportedReturnLabel: irrData.reportedReturnLabel,
              reportedReturnComparable: irrData.reportedReturnComparable,
              historyReviewNote: irrData.historyReviewNote,
              reportedAsOfDate: irrData.reportedAsOfDate,
              calculatedXirr: irrData.calculatedXirr,
              calculatedPostTaxXirr: irrData.calculatedPostTaxXirr,
              variancePercentagePoints: irrData.variancePercentagePoints,
              includedFlowCount: irrData.includedFlowCount,
              afterValuationFlowCount: irrData.afterValuationFlowCount,
              calculationBasis: irrData.calculationBasis,
              asOfDate: irrData.asOfDate,
              calculationStatus: irrData.calculationStatus ?? (irrData.calculatedXirr == null ? "incomplete" : "ok"),
              unavailableReason: irrData.unavailableReason || "Add the opening investment and every later investment or withdrawal. The latest complete statement value is added automatically as the terminal cash flow.",
            }}
          />
          {irrData.calculationCurrency && <p className="text-xs text-muted-foreground">Calculated in {irrData.calculationCurrency} using the statement dated {formatAssetDate(irrData.asOfDate)}.</p>}
          {irrData.latestReported && <p className="text-xs text-muted-foreground" data-testid="pms-last-statement-return">
            {irrData.latestReported.label}: {irrData.latestReported.valuePct.toFixed(2)}% · {formatAssetDate(irrData.latestReported.date)}.
            {" "}This stays attached to its original report, not carried forward as the latest calculated XIRR.
          </p>}
          </>
        )}

        {irrData?.openingPurchaseUsed && (
          <div className="rounded-md border bg-muted/20 p-3 text-xs" data-testid="saved-opening-purchase">
            <strong>Opening investment from saved holding: {fmtAmt(irrData.openingPurchaseUsed.amount)}</strong>
            {" · "}{formatAssetDate(irrData.openingPurchaseUsed.date)}
            <p className="mt-1 text-muted-foreground">Included once in the XIRR calculation. This is the existing purchase record, not another investment or editable ledger entry.</p>
          </div>
        )}
        {cashFlows.length === 0 && !flowsLoading ? (
          <div className="text-center py-8 text-muted-foreground text-sm">
            <Receipt className="size-8 mx-auto mb-2 opacity-40" />
            <p>No inflows or outflows recorded yet.</p>
            <p className="text-xs mt-1">Add the complete dated history to calculate and compare XIRR.</p>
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
                      <TableCell className="font-mono text-sm">{formatAssetDate(flow.date)}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`text-xs ${tc.color}`}>
                          {tc.shortLabel}
                        </Badge>
                      </TableCell>
                      <TableCell className={`text-right font-mono text-sm font-medium ${tc.color}`}>
                        {tc.sign}{fmtAmt(flow.amount)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{flow.financialYear || "--"}</TableCell>
                      <TableCell className="text-sm text-muted-foreground max-w-[200px] truncate">{flow.description || "--"}</TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => startEditFlow(flow)}
                            className="p-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                            title="Edit cash flow"
                            data-testid={`button-edit-flow-${flow.id}`}
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <DeleteActionMenu
                            itemLabel="cash flow"
                            triggerLabel="Cash flow actions"
                            triggerTestId={`button-actions-flow-${flow.id}`}
                            menuItemTestId={`button-delete-flow-${flow.id}`}
                            onDelete={() => setConfirmDeleteId(flow.id)}
                          />
                        </div>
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
                            {typeConfig(type).shortLabel}: {fmtAmt(total)}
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
        description="This will remove this entry and recalculate the independent XIRR figures."
        confirmLabel="Delete"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />

      <Dialog open={!!editFlow} onOpenChange={(o) => { if (!o) setEditFlow(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Cash Flow</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <Label>Type</Label>
              <Select value={editForm.type} onValueChange={(v) => setEditForm({ ...editForm, type: v })}>
                <SelectTrigger data-testid="select-edit-flow-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FLOW_TYPES.map(t => (
                    <SelectItem key={t.value} value={t.value}>{t.label.replace(/PMS/g, assetLabel)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    {typeConfig(editForm.type).help.replace(/PMS/g, assetLabel)}
                  </p>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Saving records a correction. The original entry remains unchanged in the audit history.
                  </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Date</Label>
                <Input
                  type="text"
                  placeholder="DD-MM-YY"
                  value={assetDateInputValue(editForm.date)}
                  onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                  data-testid="input-edit-flow-date"
                />
              </div>
              <div>
                <Label>Amount ({sym})</Label>
                <Input
                  type="number"
                  placeholder="e.g. 1000000"
                  value={editForm.amount}
                  onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })}
                  data-testid="input-edit-flow-amount"
                />
              </div>
            </div>
            <div>
              <Label>Financial Year</Label>
              <Select value={editForm.financialYear} onValueChange={(v) => setEditForm({ ...editForm, financialYear: v })}>
                <SelectTrigger data-testid="select-edit-flow-fy">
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
                value={editForm.description}
                onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                data-testid="input-edit-flow-description"
              />
            </div>
            <Button
              className="w-full"
              disabled={!assetDateToIso(editForm.date) || !editForm.amount || Number(editForm.amount) <= 0 || updateMutation.isPending}
              onClick={() => editFlow && updateMutation.mutate({
                id: editFlow.id,
                data: {
                  date: assetDateToIso(editForm.date)!,
                  amount: Number(editForm.amount),
                  type: editForm.type,
                  financialYear: editForm.financialYear || null,
                  description: editForm.description || null,
                },
              })}
              data-testid="button-update-cash-flow"
            >
              {updateMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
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

function AddPmsStatementDialog({ portfolioId, fundName, currency }: { portfolioId: string; fundName: string; currency: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [statementReview, setStatementReview] = useState<any>(null);
  const parseGeneration = useRef(0);
  const [parseWarning, setParseWarning] = useState<{ type: "wrong_doc" | "partial"; message: string } | null>(null);
  const [form, setForm] = useState({ asOfDate: "", invested: "", currentValue: "", irrPct: "", r1m: "", r3m: "", r1y: "", r3y: "", r5y: "", rSI: "" });
  const [capitalFlows, setCapitalFlows] = useState<ExtractedCapitalFlow[]>([]);
  const [flowsSelected, setFlowsSelected] = useState<boolean[]>([]);

  const sym = currency === "INR" ? "₹" : currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : currency;

  const reset = () => {
    parseGeneration.current++;
    setStatementReview(null);
    setFileName(null);
    setUploadedFile(null);
    setParsing(false);
    setParseWarning(null);
    setForm({ asOfDate: "", invested: "", currentValue: "", irrPct: "", r1m: "", r3m: "", r1y: "", r3y: "", r5y: "", rSI: "" });
    setCapitalFlows([]);
    setFlowsSelected([]);
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    const generation = ++parseGeneration.current;
    setStatementReview(null);
    setFileName(file.name);
    setUploadedFile(file);
    setParsing(true);
    setStatementReview(null);
    setParseWarning(null);
    try {
      const r = await api.parsePmsStatement(portfolioId, file, fundName);
      if (generation !== parseGeneration.current) return;
      setStatementReview(r);

      // Hard-block: server signals non-PMS document
      const isHardBlock = r.documentType === "non_pms";
      if (isHardBlock) {
        setParseWarning({ type: "wrong_doc", message: r.errors?.[0] || "This does not appear to be a PMS statement." });
        // Leave form blank — there's no useful data to extract from these docs
        return;
      }

      // Always populate form with whatever was extracted
      setForm({
        asOfDate: r.asOfDate || "",
        invested: r.invested != null ? String(r.invested) : "",
        currentValue: r.currentValue != null ? String(r.currentValue) : "",
        irrPct: r.irrPct != null ? String(r.irrPct) : "",
        r1m: r.r1m != null ? String(r.r1m) : "",
        r3m: r.r3m != null ? String(r.r3m) : "",
        r1y: r.r1y != null ? String(r.r1y) : "",
        r3y: r.r3y != null ? String(r.r3y) : "",
        r5y: r.r5y != null ? String(r.r5y) : "",
        rSI: r.rSI != null ? String(r.rSI) : "",
      });
      const flows: ExtractedCapitalFlow[] = Array.isArray(r.capitalFlows) ? r.capitalFlows : [];
      setCapitalFlows(flows);
      setFlowsSelected(flows.map(() => true));

      const reviewErrors: string[] = Array.isArray(r.errors) ? r.errors : [];
      const visibleErrors = r.capitalEvidence?.statementKind === "holdings"
        ? reviewErrors.filter((message) =>
            !/securities cost is not initial capital/i.test(message) &&
            !/no usable dated cash flows were extracted/i.test(message) &&
            !/does not establish that the manager statement lacks history/i.test(message))
        : reviewErrors;
      if (visibleErrors.length > 0) {
        setParseWarning({ type: "partial", message: visibleErrors.join(" ") });
      } else {
        toast({
          title: r.capitalEvidence?.statementKind === "holdings" ? "Holdings snapshot ready" : "Extracted",
          description: r.capitalEvidence?.statementKind === "holdings"
            ? "Review the statement date and closing value, then save. Existing investment history will not change."
            : "Review the figures below, then save.",
        });
      }
    } catch (err: any) {
      if (generation !== parseGeneration.current) return;
      setParseWarning({ type: "wrong_doc", message: err.message || "Could not read the statement." });
    } finally {
      if (generation === parseGeneration.current) setParsing(false);
    }
  };

  const saveMutation = useMutation({
    mutationFn: () => api.addPmsStatement(portfolioId, {
      statementReceipt: statementReview?.statementReceipt,
      asOfDate: assetDateToIso(form.asOfDate)!,
      invested: form.invested === "" ? null : Number(form.invested),
      currentValue: Number(form.currentValue),
      irrPct: form.irrPct === "" ? null : Number(form.irrPct),
      r1m: form.r1m === "" ? null : Number(form.r1m),
      r3m: form.r3m === "" ? null : Number(form.r3m),
      r1y: form.r1y === "" ? null : Number(form.r1y),
      r3y: form.r3y === "" ? null : Number(form.r3y),
      r5y: form.r5y === "" ? null : Number(form.r5y),
      rSI: form.rSI === "" ? null : Number(form.rSI),
      capitalFlows: capitalFlows.filter((_, i) => flowsSelected[i]),
      file: uploadedFile,
    }),
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios", portfolioId] });
      queryClient.invalidateQueries({ queryKey: ["portfolio", portfolioId] });
      queryClient.invalidateQueries({ predicate: (q) => {
        const k = q.queryKey?.[0];
        return typeof k === "string" && (k.includes("snapshot") || k.includes("scorecard") || k.includes("portfolio") || k.includes("pms"));
      }});
      const flowsNote = data?.flowsAdded
        ? `${data.flowsAdded} capital flow${data.flowsAdded === 1 ? "" : "s"} recorded${data.flowsSkipped ? `, ${data.flowsSkipped} duplicate${data.flowsSkipped === 1 ? "" : "s"} skipped` : ""}.`
        : data?.flowsSkipped
          ? `All ${data.flowsSkipped} capital flow${data.flowsSkipped === 1 ? " was" : "s were"} already on file — nothing double-counted.`
          : undefined;
      toast({ title: "Statement added", description: [flowsNote, data?.capitalBasis === "legacy_unverified"
        ? "Previous capital was preserved but is unverified. Import an account-performance statement to confirm initial investment." : ""].filter(Boolean).join(" ") });
      setOpen(false);
      reset();
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const canSave = form.currentValue !== "" && Number(form.currentValue) > 0 && !!assetDateToIso(form.asOfDate) && !parsing && parseWarning?.type !== "wrong_doc"
    && (!uploadedFile || !!statementReview?.statementReceipt);

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2" data-testid="button-add-pms-statement">
          <Plus className="size-3.5" /> Add Statement
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add PMS Statement</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Upload the {fundName} statement (PDF or screenshot). We'll pull the headline figures — review and edit before saving. This feeds the Performance Scorecard.
          </p>

          <label
            className="flex flex-col items-center justify-center gap-1 rounded-md border border-dashed border-input px-4 py-6 text-center cursor-pointer hover:bg-muted/50 transition-colors"
            data-testid="dropzone-pms-statement"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); handleFile(e.dataTransfer.files?.[0]); }}
          >
            <input
              type="file"
              accept=".pdf,image/*"
              className="hidden"
              data-testid="input-pms-statement-file"
              onClick={(e) => { e.currentTarget.value = ""; }}
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            <span className="text-sm font-medium">{parsing ? "Reading…" : "Drop statement or click to upload"}</span>
            <span className="text-[11px] text-muted-foreground">{fileName || "PDF, PNG or JPG"}</span>
          </label>

          {parseWarning && (
            <div
              className={`flex gap-2.5 rounded-md border px-3 py-2.5 text-sm ${
                parseWarning.type === "wrong_doc"
                  ? "border-red-400/40 bg-red-500/10 text-red-700 dark:text-red-400"
                  : "border-amber-400/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              }`}
              data-testid="alert-parse-warning"
            >
              {parseWarning.type === "wrong_doc"
                ? <XCircle className="size-4 mt-0.5 shrink-0" />
                : <AlertTriangle className="size-4 mt-0.5 shrink-0" />
              }
              <span>{parseWarning.message}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1 col-span-2">
              <Label className="text-xs" htmlFor="pms-asofdate">Statement date</Label>
              <Input
                id="pms-asofdate"
                type="text"
                placeholder="DD-MM-YY"
                value={assetDateInputValue(form.asOfDate)}
                onChange={(e) => setForm({ ...form, asOfDate: e.target.value })}
                data-testid="input-pms-asofdate"
              />
            </div>
            {statementReview?.capitalEvidence?.statementKind !== "holdings" && <div className="space-y-1">
              <Label className="text-xs" htmlFor="pms-invested">Initial investment ({sym})</Label>
              <Input
                id="pms-invested"
                readOnly={!!uploadedFile}
                inputMode="decimal"
                placeholder="0"
                value={form.invested}
                onChange={(e) => setForm({ ...form, invested: e.target.value })}
                data-testid="input-pms-invested"
              />
            </div>}
            <div className={`space-y-1 ${statementReview?.capitalEvidence?.statementKind === "holdings" ? "col-span-2" : ""}`}>
              <Label className="text-xs" htmlFor="pms-current">Current value ({sym})</Label>
              <Input
                id="pms-current"
                inputMode="decimal"
                placeholder="0"
                value={form.currentValue}
                onChange={(e) => setForm({ ...form, currentValue: e.target.value })}
                data-testid="input-pms-current"
              />
            </div>
            <div className="space-y-1 col-span-2">
              <Label className="text-xs" htmlFor="pms-irr">Statement-reported XIRR (optional, %)</Label>
              <Input
                id="pms-irr"
                inputMode="decimal"
                placeholder="e.g. 18.42"
                value={form.irrPct}
                onChange={(e) => setForm({ ...form, irrPct: e.target.value })}
                data-testid="input-pms-irr"
              />
            </div>
          </div>

          <PmsCapitalReview evidence={statementReview?.capitalEvidence} />
          <details className="rounded-md border px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium">
              Statement-reported interval returns (optional — no action required)
            </summary>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Complete these only when the statement explicitly reports them. They are reference figures and are not required to save the snapshot or use manually recorded investment history.
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {([["r1m","1M"],["r3m","3M"],["r1y","1Y"],["r3y","3Y"],["r5y","5Y"],["rSI","SI"]] as const).map(([key, label]) => (
                <div key={key} className="space-y-1">
                  <Label className="text-xs" htmlFor={`pms-${key}`}>{label}</Label>
                  <Input
                    id={`pms-${key}`}
                    inputMode="decimal"
                    placeholder="—"
                    value={(form as any)[key]}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    data-testid={`input-pms-${key}`}
                  />
                </div>
              ))}
            </div>
          </details>

          <PmsCapitalFlowsReview
            flows={capitalFlows}
            selected={flowsSelected}
            onToggle={(i, checked) => setFlowsSelected(prev => prev.map((v, idx) => idx === i ? checked : v))}
            currencySymbol={sym}
          />

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={() => { setOpen(false); reset(); }} data-testid="button-cancel-pms-statement">Cancel</Button>
            <Button size="sm" disabled={!canSave || saveMutation.isPending} onClick={() => saveMutation.mutate()} data-testid="button-save-pms-statement">
              {saveMutation.isPending ? "Saving…" : "Save statement"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Statement History ────────────────────────────────────────────────────────
function StatementHistory({ portfolioId, currency, isPms }: { portfolioId: string; currency: string; isPms: boolean }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingReturnsId, setEditingReturnsId] = useState<string | null>(null);
  const [editReturnsForm, setEditReturnsForm] = useState({ r1m: "", r3m: "", r1y: "", r3y: "", r5y: "", rSI: "" });

  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : "₹";

  const fmt = (v: number | null | undefined) => {
    if (v == null) return "—";
    const abs = Math.abs(v);
    if (abs >= 1e7) return `${sym}${(v / 1e7).toFixed(2)} Cr`;
    if (abs >= 1e5) return `${sym}${(v / 1e5).toFixed(2)} L`;
    return `${sym}${v.toLocaleString("en-IN")}`;
  };

  const { data: statements = [], isLoading } = useQuery<any[]>({
    queryKey: ["pms-statements", portfolioId],
    queryFn: () => api.getPmsStatements(portfolioId),
  });

  const deleteMutation = useMutation({
    mutationFn: (snapshotId: string) =>
      fetch(`/api/snapshots/${snapshotId}`, { method: "DELETE" }).then(r => {
        if (!r.ok) throw new Error("Delete failed");
        return r.json();
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-statements", portfolioId] });
      queryClient.invalidateQueries({ predicate: (q) => {
        const k = q.queryKey?.[0];
        return typeof k === "string" && (k.includes("scorecard") || k.includes("portfolio") || k.includes("pms"));
      }});
      toast({ title: "Statement deleted" });
      setConfirmDeleteId(null);
    },
    onError: () => toast({ title: "Could not delete statement", variant: "destructive" }),
  });

  const updateReturnsMutation = useMutation({
    mutationFn: (vars: { snapshotId: string; form: typeof editReturnsForm }) =>
      fetch(`/api/snapshots/${vars.snapshotId}/returns`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          r1m:  vars.form.r1m  === "" ? null : Number(vars.form.r1m),
          r3m:  vars.form.r3m  === "" ? null : Number(vars.form.r3m),
          r1y:  vars.form.r1y  === "" ? null : Number(vars.form.r1y),
          r3y:  vars.form.r3y  === "" ? null : Number(vars.form.r3y),
          r5y:  vars.form.r5y  === "" ? null : Number(vars.form.r5y),
          rSI:  vars.form.rSI  === "" ? null : Number(vars.form.rSI),
        }),
      }).then(r => { if (!r.ok) throw new Error("Update failed"); return r.json(); }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pms-statements", portfolioId] });
      queryClient.invalidateQueries({ predicate: (q) => {
        const k = q.queryKey?.[0];
        return typeof k === "string" && (k.includes("scorecard") || k.includes("portfolio") || k.includes("pms"));
      }});
      toast({ title: "Returns updated" });
      setEditingReturnsId(null);
    },
    onError: () => toast({ title: "Could not save returns", variant: "destructive" }),
  });

  const [reparsing, setReparsing] = useState<string | null>(null);
  const reparseMutation = useMutation({
    mutationFn: (snapshotId: string) => {
      setReparsing(snapshotId);
      return fetch(`/api/snapshots/${snapshotId}/reparse`, { method: "POST" })
        .then(r => r.json())
        .finally(() => setReparsing(null));
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["pms-statements", portfolioId] });
      queryClient.invalidateQueries({ predicate: (q) => {
        const k = q.queryKey?.[0];
        return typeof k === "string" && (k.includes("scorecard") || k.includes("portfolio") || k.includes("pms"));
      }});
      if (data.filled > 0) {
        toast({ title: `Extracted ${data.filled} return${data.filled > 1 ? "s" : ""} from statement` });
      } else {
        toast({ title: "No new returns found in statement", description: "Try entering them manually using the pencil icon.", variant: "destructive" });
      }
    },
    onError: () => toast({ title: "Re-parse failed", variant: "destructive" }),
  });

  const startEditReturns = (s: any) => {
    setEditReturnsForm({
      r1m:  s.r1m  != null ? String(s.r1m)  : "",
      r3m:  s.r3m  != null ? String(s.r3m)  : "",
      r1y:  s.r1y  != null ? String(s.r1y)  : "",
      r3y:  s.r3y  != null ? String(s.r3y)  : "",
      r5y:  s.r5y  != null ? String(s.r5y)  : "",
      rSI:  s.rSI  != null ? String(s.rSI)  : (s.irrPct != null ? String(s.irrPct) : ""),
    });
    setEditingReturnsId(s.snapshotId);
  };

  if (!isLoading && statements.length === 0) return null;

  return (
    <Card data-testid="card-statement-history">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <FileText className="size-4 text-primary" />
          Import History
          {statements.length > 0 && (
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              {statements.length} snapshot{statements.length !== 1 ? "s" : ""}
            </span>
          )}
        </CardTitle>
        {statements.some((s: any) => s.holdingsCost != null) && (
          <p className="text-xs text-muted-foreground">
            Cost is the holdings cost on the uploaded statement; capital is the recorded contribution basis.
            Calculated XIRR uses saved dated cash flows and is separate from a return reported by the manager.
          </p>
        )}
      </CardHeader>
      <CardContent className="p-0">
        {isLoading ? (
          <div className="px-4 py-3 space-y-2">
            {[...Array(2)].map((_, i) => <Skeleton key={i} className="h-4 w-full" />)}
          </div>
        ) : (
          <div className="overflow-x-auto md:overflow-x-visible">
            <table className="w-full text-sm" data-testid="table-statement-history">
              <thead className="sticky top-0 z-20 bg-card">
                <tr className="border-b border-border/60 text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Date</th>
                  <th className="px-4 py-2.5 text-left font-medium">Source</th>
                  <th className="px-4 py-2.5 text-right font-medium">{isPms ? "Cost / Capital" : "Invested"}</th>
                  <th className="px-4 py-2.5 text-right font-medium">Current Value</th>
                  <th className="px-4 py-2.5 text-right font-medium">{isPms ? "Value − Basis" : "Gain / Loss"}</th>
                  <th className="px-4 py-2.5 text-right font-medium">1M</th>
                  <th className="px-4 py-2.5 text-right font-medium">3M</th>
                  <th className="px-4 py-2.5 text-right font-medium">1Y</th>
                  {isPms && <th className="px-4 py-2.5 text-right font-medium">Calculated XIRR</th>}
                  <th className="px-4 py-2.5 text-right font-medium">Statement SI / XIRR</th>
                  <th className="px-4 py-2.5 w-10 sticky right-0 bg-card shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.08)]" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {statements.map((s: any) => {
                  const gain = s.gainValue;
                  const gainPct = s.gainPct;
                  const isWR = s.source === "wealth-register";
                  const isCorpus = s.source === "manual-corpus";
                  return (
                    <Fragment key={s.snapshotId}>
                    <tr className="hover:bg-muted/30 transition-colors" data-testid={`row-statement-${s.snapshotId}`}>
                      <td className="px-4 py-2.5 font-medium tabular-nums">
                        {formatAssetDate(s.asOfDate)}
                      </td>
                      <td className="px-4 py-2.5">
                        {isWR
                          ? <span className="inline-flex items-center rounded-full bg-amber-500/10 text-amber-400 text-[10px] font-medium px-2 py-0.5 ring-1 ring-inset ring-amber-500/20">Wealth Register</span>
                          : isCorpus
                            ? <span className="inline-flex items-center rounded-full bg-violet-500/10 text-violet-400 text-[10px] font-medium px-2 py-0.5 ring-1 ring-inset ring-violet-500/20">Corpus update</span>
                          : <span className="inline-flex items-center rounded-full bg-blue-500/10 text-blue-400 text-[10px] font-medium px-2 py-0.5 ring-1 ring-inset ring-blue-500/20">Statement</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground" data-private>
                        {fmt(s.holdingsCost ?? s.invested)}
                        {isPms && <span className="block text-[10px]">{s.holdingsCost != null ? "Holdings cost" : "Contributed capital"}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold" data-private>
                        {fmt(s.currentValue)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums" data-private>
                        {gain != null ? (
                          <span className={gain >= 0 ? "text-emerald-500" : "text-red-400"}>
                            {gain >= 0 ? "+" : ""}{fmt(gain)}
                            {gainPct != null && (
                              <span className="ml-1 text-xs opacity-75">({gainPct >= 0 ? "+" : ""}{gainPct.toFixed(2)}%)</span>
                            )}
                            {isPms && <span className="block text-[10px] text-muted-foreground">
                              {s.holdingsCost != null ? "Unrealised vs holdings cost" : "Versus capital; not a return"}
                            </span>}
                          </span>
                        ) : "—"}
                      </td>
                      {/* Period return cells — only populated for statements with stated returns */}
                      {(["r1m", "r3m", "r1y"] as const).map((k) => (
                        <td key={k} className="px-4 py-2.5 text-right tabular-nums text-xs">
                          {s[k] != null
                            ? <span className={s[k] >= 0 ? "text-emerald-500" : "text-red-400"}>{s[k].toFixed(2)}%</span>
                            : <span className="text-muted-foreground/40">—</span>}
                        </td>
                      ))}
                      {isPms && <td className="px-4 py-2.5 text-right tabular-nums text-xs" data-private>
                        {s.calculatedXirrPct != null
                          ? <span className={s.calculatedXirrPct >= 0 ? "text-emerald-500" : "text-red-400"}>
                              {s.calculatedXirrPct.toFixed(2)}%
                            </span>
                          : <span className="text-muted-foreground" title={s.xirrUnavailableReason || "No complete dated cash-flow calculation for this statement"}>Unavailable</span>}
                      </td>}
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">
                        {/* Only statement evidence belongs in this column. */}
                        {(s.rSI ?? s.irrPct) != null
                          ? <span className={(s.rSI ?? s.irrPct) >= 0 ? "text-emerald-500" : "text-red-400"}>{(s.rSI ?? s.irrPct).toFixed(2)}%</span>
                          : <span className="text-muted-foreground/40">—</span>}
                        {/* A missing source return is distinct from a calculated XIRR. */}
                        {!isWR && !isCorpus && s.rSI == null && s.r1m == null && s.r3m == null && s.r1y == null && (
                          <span className="ml-1.5 inline-flex items-center rounded-full bg-amber-500/10 text-amber-400 text-[9px] font-medium px-1.5 py-0.5 ring-1 ring-inset ring-amber-500/20" title="No statement return was saved. Enter a verified figure from the source using the pencil icon, if available.">statement return missing</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right sticky right-0 bg-card shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.08)]">
                        <div className="flex items-center justify-end gap-1">
                          {s.hasAttachment && (
                            <>
                              <a
                                href={`/api/snapshots/${s.snapshotId}/attachment?inline=1`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                                title="View original statement"
                                data-testid={`button-view-statement-${s.snapshotId}`}
                              >
                                <Eye className="size-3.5" />
                              </a>
                              <a
                                href={`/api/snapshots/${s.snapshotId}/attachment`}
                                download
                                className="p-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                                title="Download original statement"
                                data-testid={`button-download-statement-${s.snapshotId}`}
                              >
                                <Download className="size-3.5" />
                              </a>
                            </>
                          )}
                          {/* Re-parse button: only for statement rows with a stored attachment that are still missing period returns */}
                          {!isWR && s.hasAttachment && (s.r1m == null || s.r3m == null || s.r1y == null) && (
                            <button
                              onClick={() => reparseMutation.mutate(s.snapshotId)}
                              disabled={reparsing === s.snapshotId}
                              className="p-1 rounded text-muted-foreground hover:text-amber-400 hover:bg-amber-500/10 transition-colors disabled:opacity-50"
                              title="Re-parse statement to extract missing period returns"
                              data-testid={`button-reparse-${s.snapshotId}`}
                            >
                              <RefreshCw className={`size-3.5 ${reparsing === s.snapshotId ? "animate-spin" : ""}`} />
                            </button>
                          )}
                          {!isWR && (
                            <button
                              onClick={() => editingReturnsId === s.snapshotId ? setEditingReturnsId(null) : startEditReturns(s)}
                              className="p-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                              title="Edit period returns from statement"
                              data-testid={`button-edit-returns-${s.snapshotId}`}
                            >
                              <Pencil className="size-3.5" />
                            </button>
                          )}
                          <DeleteActionMenu
                            itemLabel={isWR ? "import" : "statement"}
                            triggerLabel={isWR ? "Import actions" : "Statement actions"}
                            triggerTestId={`button-actions-statement-${s.snapshotId}`}
                            menuItemTestId={`button-delete-statement-${s.snapshotId}`}
                            onDelete={() => setConfirmDeleteId(s.snapshotId)}
                          />
                        </div>
                      </td>
                    </tr>
                    {/* Inline edit row for period returns */}
                    {editingReturnsId === s.snapshotId && (
                      <tr className="bg-primary/5 border-b border-primary/20" data-testid={`row-edit-returns-${s.snapshotId}`}>
                        <td colSpan={10} className="px-4 py-3">
                          <div className="flex flex-col gap-2">
                            <p className="text-xs font-medium text-muted-foreground">
                              Enter period returns from this statement (% figures as they appear — e.g. 18.42 for 18.42%). Leave blank to clear.
                            </p>
                            <div className="flex flex-wrap gap-2 items-end">
                              {([ ["r1m","1M"], ["r3m","3M"], ["r1y","1Y"], ["r3y","3Y"], ["r5y","5Y"], ["rSI","SI"] ] as const).map(([key, label]) => (
                                <div key={key} className="flex flex-col gap-0.5">
                                  <label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">{label}</label>
                                  <Input
                                    inputMode="decimal"
                                    placeholder="—"
                                    value={(editReturnsForm as any)[key]}
                                    onChange={(e) => setEditReturnsForm(f => ({ ...f, [key]: e.target.value }))}
                                    className="h-7 w-20 text-xs px-2"
                                    data-testid={`input-edit-return-${key}-${s.snapshotId}`}
                                  />
                                </div>
                              ))}
                              <div className="flex gap-1 ml-1">
                                <button
                                  onClick={() => updateReturnsMutation.mutate({ snapshotId: s.snapshotId, form: editReturnsForm })}
                                  disabled={updateReturnsMutation.isPending}
                                  className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 disabled:opacity-50"
                                  data-testid={`button-save-returns-${s.snapshotId}`}
                                >
                                  <Check className="size-3" /> Save
                                </button>
                                <button
                                  onClick={() => setEditingReturnsId(null)}
                                  className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-border text-xs font-medium text-muted-foreground hover:bg-muted"
                                  data-testid={`button-cancel-returns-${s.snapshotId}`}
                                >
                                  <X className="size-3" /> Cancel
                                </button>
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={open => { if (!open) setConfirmDeleteId(null); }}
        title="Delete this statement?"
        description="This removes the snapshot and its figures from this fund's history. The Performance Scorecard will recalculate on next load."
        confirmLabel="Delete"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />
    </Card>
  );
}
