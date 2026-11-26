import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { apiRequest } from "@/lib/queryClient";
import { manualCashFlowEndpoint } from "@/lib/manualCashFlowEndpoint";
import { ManualCashFlowDialog } from "@/components/ManualCashFlowDialog";
import { PrivateEquityFundStatement } from "@/components/PrivateEquityFundStatement";
import { AifDistributionPanel } from "@/components/AifDistributionPanel";
import { AssetPerformanceComparisonCard, type AssetPerformanceComparison } from "@/components/AssetPerformanceComparison";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAssetDate } from "@shared/asset-date";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";

function valueOrMissing(value: unknown) {
  return value == null || value === "" ? "Not recorded" : String(value);
}

function currencyAmount(value: number | null | undefined, currency: string) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return formatCurrency(Number(value), currency as CurrencyCode);
}

function multiple(value: number | null | undefined) {
  return value == null || !Number.isFinite(Number(value)) ? "Not recorded" : `${Number(value).toFixed(2)}×`;
}

function normalizedFlows(data: any): any[] {
  const entries = Array.isArray(data)
    ? data
    : data?.entries || data?.history || [
      ...(data?.flows || []).map((entry: any) => ({ ...entry, kind: "FLOW", date: entry.date })),
      ...(data?.valuations || []).map((entry: any) => ({
        ...entry, kind: "VALUATION", date: entry.date || entry.valuationDate || "",
      })),
    ];
  return entries.filter((entry: any) => !!entry?.date);
}

function entryStatus(entry: any, entries: any[]) {
  if (entry.entryKind === "REVERSAL") return "Reversal";
  if (entry.id && entries.some((candidate) => candidate.supersedesId === entry.id)) return "Superseded";
  return "Recorded";
}

function flowLabel(entry: any) {
  if (entry.kind === "VALUATION") return "Terminal valuation";
  return String(entry.type || "Cash flow").replace(/_/g, " ");
}

export default function PrivateEquityDetail() {
  const { id = "" } = useParams<{ id: string }>();
  const fundQuery = useQuery({
    queryKey: ["private-equity"],
    queryFn: api.getPrivateEquityFunds,
  });
  const entitiesQuery = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });
  const fund = (fundQuery.data || []).find((candidate: any) => String(candidate.id) === String(id));
  const cashTarget = { assetClass: "PRIVATE_EQUITY", id, name: fund?.fundName || "Private equity fund", currency: fund?.currency || "INR" };
  const historyQuery = useQuery<any>({
    queryKey: ["manual-cash-flows", "PRIVATE_EQUITY", id],
    queryFn: async () => (await apiRequest("GET", manualCashFlowEndpoint(cashTarget, "cash-flows"))).json(),
    enabled: !!id && !!fund,
  });
  const performanceQuery = useQuery<AssetPerformanceComparison>({
    queryKey: ["asset-performance", manualCashFlowEndpoint(cashTarget, "performance")],
    queryFn: async () => (await apiRequest("GET", manualCashFlowEndpoint(cashTarget, "performance"))).json(),
    enabled: !!id && !!fund,
  });

  const back = (
    <Link href="/private-equity" className="inline-flex">
      <Button variant="ghost" size="sm" className="gap-1 text-muted-foreground">
        <ArrowLeft className="size-3.5" /> Back to Private Equity
      </Button>
    </Link>
  );

  if (fundQuery.isLoading) {
    return (
      <div className="space-y-5 p-6">
        {back}
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (fundQuery.isError) {
    return (
      <div className="space-y-4 p-6">
        {back}
        <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5" role="alert">
          <div><h1 className="font-semibold">Could not load this fund</h1><p className="mt-1 text-sm text-muted-foreground">The register request failed. No fund details are available until it succeeds.</p></div>
          <Button variant="outline" size="sm" onClick={() => void fundQuery.refetch()}><RefreshCw className="mr-2 size-3.5" />Retry</Button>
        </CardContent></Card>
      </div>
    );
  }

  if (!fund) {
    return (
      <div className="space-y-4 p-6">
        {back}
        <Card><CardContent className="py-12 text-center">
          <h1 className="font-semibold">Fund not found</h1>
          <p className="mt-1 text-sm text-muted-foreground">This fund is not present in the current private equity register.</p>
        </CardContent></Card>
      </div>
    );
  }

  const currency = fund.currency || "INR";
  const entity = (entitiesQuery.data || []).find((candidate: any) => String(candidate.id) === String(fund.entityId));
  const flows = normalizedFlows(historyQuery.data).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const details: Array<[string, string]> = [
    ["Fund manager / GP", valueOrMissing(fund.fundManager)],
    ["Strategy", valueOrMissing(fund.strategy)],
    ["Status", valueOrMissing(fund.status)],
    ["Vintage year", valueOrMissing(fund.vintageYear)],
    ["Owner / entity", entitiesQuery.isError ? "Entity lookup unavailable" : entitiesQuery.isLoading ? "Loading entity…" : valueOrMissing(entity?.name)],
    ["Native currency", currency],
    ["Investment date", fund.investmentDate ? formatAssetDate(fund.investmentDate) : "Not recorded"],
    ["Maturity / end date", fund.maturityDate ? formatAssetDate(fund.maturityDate) : "Not recorded"],
    ["Committed capital", currencyAmount(fund.committedCapital, currency)],
    ["Called capital", currencyAmount(fund.calledCapital, currency)],
    ["Current NAV (register)", currencyAmount(fund.nav, currency)],
    ["Distributions (register)", currencyAmount(fund.distributions, currency)],
    ["TVPI (reported)", multiple(fund.tvpi)],
    ["DPI (reported)", multiple(fund.dpi)],
    ["RVPI (reported)", multiple(fund.rvpi)],
  ];
  const reportedIrr = fund.irr == null || !Number.isFinite(Number(fund.irr))
    ? "Not reported"
    : `${Number(fund.irr) >= 0 ? "+" : ""}${Number(fund.irr).toFixed(2)}%`;

  return (
    <div className="space-y-5 p-6" data-testid="page-private-equity-detail">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {back}
        <ManualCashFlowDialog
          target={{ assetClass: "PRIVATE_EQUITY", id: fund.id, name: fund.fundName, currency }}
          trigger={<Button size="sm" variant="outline">Record / correct cash flows</Button>}
        />
      </div>

      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">{fund.fundName || "Unnamed fund"}</h1>
          {fund.status && <Badge variant="outline">{fund.status}</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          {entitiesQuery.isError ? "Owner entity unavailable" : entity?.name || "Unassigned"} · {currency}
          {fund.latestEntryDate && <> · Latest entry date {formatAssetDate(fund.latestEntryDate)}</>}
        </p>
      </header>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Fund information</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {details.map(([label, value]) => (
              <div key={label} className="min-w-0 border-b border-border/60 pb-2">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-sm font-medium" data-private>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-md border bg-muted/20 p-3">
            <p className="text-xs font-medium text-muted-foreground">Fund-reported XIRR · not independently verified</p>
            <p className="mt-1 font-mono text-lg font-semibold" data-private>{reportedIrr}</p>
            <p className="mt-1 text-xs text-muted-foreground">This is the value saved in the register, not a calculated XIRR.</p>
          </div>
          <div>
            <h3 className="text-xs font-medium text-muted-foreground">Notes</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm" data-private>{fund.notes || "No notes recorded."}</p>
          </div>
          {fund.lastStatementDate && (
            <p className="text-xs text-muted-foreground">
              Saved statement reference date: {formatAssetDate(fund.lastStatementDate)}. This is reference metadata, not a confirmed valuation date.
            </p>
          )}
        </CardContent>
      </Card>

      {entitiesQuery.isError && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs" role="alert">
          <span>Owner entity could not be loaded.</span>
          <Button size="sm" variant="outline" onClick={() => void entitiesQuery.refetch()}>Retry entity lookup</Button>
        </div>
      )}

      <PrivateEquityFundStatement funds={[fund]} entities={entitiesQuery.data || []} />
      {fund.entityId && <AifDistributionPanel portfolioId={fund.id} entityId={fund.entityId}
        apiBase="/api/pe-aif" lockFundSelection allowNewRecords={false}
        allowNewDistributions={false} paymentCurrency={fund.currency || "INR"} />}

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Recorded transaction history</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">Saved transaction history. Corrections, reversals, and superseded entries remain visible. Use “Record / correct cash flows” to make changes.</p>
          {historyQuery.isLoading ? (
            <div className="space-y-2"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>
          ) : historyQuery.isError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3" role="alert">
              <p className="text-sm text-destructive">Transaction history could not be loaded.</p>
              <Button size="sm" variant="outline" onClick={() => void historyQuery.refetch()}>Retry</Button>
            </div>
          ) : flows.length === 0 ? (
            <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No transaction history recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Date</TableHead><TableHead>Kind</TableHead><TableHead>Type</TableHead>
                  <TableHead className="text-right">Recorded amount</TableHead>
                  <TableHead className="text-right">Gross / tax withheld</TableHead><TableHead>Status / lineage</TableHead>
                  <TableHead>Description / evidence</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {flows.map((entry, index) => (
                    <TableRow key={entry.id || `${entry.date}-${index}`}>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{formatAssetDate(entry.date)}</TableCell>
                      <TableCell className="text-xs">{entry.kind === "VALUATION" ? "Valuation" : "Cash flow"}</TableCell>
                      <TableCell className="text-xs">{flowLabel(entry)}</TableCell>
                      <TableCell className="text-right font-mono text-xs" data-private>{currencyAmount(entry.amount, currency)}</TableCell>
                      <TableCell className="text-right font-mono text-xs" data-private>
                        {entry.grossAmount != null ? currencyAmount(entry.grossAmount, currency) : "—"}
                        {" / "}{entry.withholdingTax != null ? currencyAmount(entry.withholdingTax, currency) : "—"}
                      </TableCell>
                      <TableCell className="text-xs">
                        <span>{entryStatus(entry, flows)}</span>
                        {entry.supersedesId && <span className="block text-muted-foreground">{entry.entryKind === "REVERSAL" ? "Reverses" : "Corrects"} {entry.supersedesId}</span>}
                      </TableCell>
                      <TableCell className="max-w-64 text-xs text-muted-foreground">
                        {[entry.description, entry.evidenceReference].filter(Boolean).join(" · ") || "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Independent performance comparison</CardTitle></CardHeader>
        <CardContent>
          {performanceQuery.isLoading ? <AssetPerformanceComparisonCard performance={{ rateUnit: "fraction" }} isLoading />
            : performanceQuery.isError ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3" role="alert">
                <p className="text-sm text-muted-foreground">Independent performance data could not be loaded.</p>
                <Button size="sm" variant="outline" onClick={() => void performanceQuery.refetch()}>Retry</Button>
              </div>
            )
            : performanceQuery.data ? <AssetPerformanceComparisonCard performance={performanceQuery.data} />
            : <p className="text-sm text-muted-foreground">Independent performance data is unavailable.</p>}
        </CardContent>
      </Card>

    </div>
  );
}
