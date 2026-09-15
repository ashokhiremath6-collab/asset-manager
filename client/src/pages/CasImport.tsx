import { useState, useCallback } from "react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import {
  Upload,
  FileText,
  Shield,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ExternalLink,
} from "lucide-react";
import { ActionsMenu } from "@/components/ActionsMenu";
import { CasStatementVault, canWrite } from "@/components/CasStatementVault";

interface CasMutualFund {
  isin: string;
  schemeName: string;
  folioNo: string | null;
  units: number;
  currentNav: number | null;
  currentValue: number;
  isDebtFund?: boolean;
  sourceIssue?: "AMFI_IDENTITY_REQUIRED" | "SOURCE_VALUES_INCOMPLETE";
}

interface CasInsurancePolicy {
  policyNumber: string;
  policyName: string;
  insurer: string;
  planName: string | null;
  premiumAmount: number | null;
  sumAssured: number | null;
  currentValue: number;
  maturityDate: string | null;
  units: number | null;
  nav: number | null;
}

interface CasFixedIncomeHolding {
  isin: string;
  companyName: string;
  instrumentType: string;
  couponRate: string | null;
  maturityDate: string | null;
  quantity: number;
  faceValuePerUnit: number | null;
  marketPrice: number | null;
  currentValue: number;
}

interface CasHolding {
  isin: string;
  companyName: string;
  quantity: number;
  marketPrice: number | null;
  currentValue: number;
  faceValue: number | null;
  ticker: string | null;
}

interface CasDpAccount {
  depository: "NSDL" | "CDSL";
  dpName: string;
  dpId: string;
  clientId: string;
  classification: "DIRECT" | "PMS" | "AIF" | "UNKNOWN";
  pmsName: string | null;
  holdings: CasHolding[];
  totalValue: number;
}

interface CasResult {
  holderName: string;
  panNumber: string | null;
  statementDate: string | null;
  portfolioValue: number;
  dpAccounts: CasDpAccount[];
  mutualFunds: { folios: CasMutualFund[]; totalValue: number };
  dematMutualFunds?: Array<CasMutualFund & { clientId: string; pageNumber: number }>;
  fixedIncomeHoldings: CasFixedIncomeHolding[];
  insurancePolicies: CasInsurancePolicy[];
  errors: string[];
  sourceExceptions?: Array<{
    kind: "UNMATCHED_POSITIVE_SOA" | "UNREADABLE_TABLE_ROW" | "DEMAT_MF_ROW";
    severity: "REVIEW" | "BLOCKING" | "INFO";
    schemeName: string | null;
    identifier: string | null;
    pageNumber: number;
    units: number | null;
    currentValue: number | null;
    missingFields: string[];
    message: string;
  }>;
  reconciliationSessionId?: string;
  entityMatch?: { entityId?: string; entityName?: string; method?: string; requiresConfirmation?: boolean; candidates?: any[] };
}

const fmtINR = (v: number) => {
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
};

export function CasImport({ embedded = false }: { embedded?: boolean }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();

  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseStep, setParseStep] = useState<"parsing" | "importing" | null>(null);
  const [clearing, setClearing] = useState(false);
  const [importedSummary, setImportedSummary] = useState<{ categories: {name: string; count: number; value: number}[]; totalAccounts: number } | null>(null);
  const [casResult, setCasResult] = useState<CasResult | null>(null);
  const [assignments, setAssignments] = useState<Record<number, string>>({});
  const [statementEntityId, setStatementEntityId] = useState("");
  const [statementDate, setStatementDate] = useState("");
  const [sourceRetained, setSourceRetained] = useState(false);
  const [startingReconciliation, setStartingReconciliation] = useState(false);
  const { data: entities } = useQuery({ queryKey: ["entities"], queryFn: api.getEntities });
  const { data: workspace } = useQuery<{ myRole?: string }>({ queryKey: ["/api/workspace/members"] });
  const writable = canWrite(workspace?.myRole);

  const { data: portfolios } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
    staleTime: 30000,
  });

  const { data: debtFunds } = useQuery<any[]>({
    queryKey: ["/api/debt-funds"],
    queryFn: async () => { const res = await fetch("/api/debt-funds"); return res.json(); },
    staleTime: 30000,
  });

  const { data: fixedIncomeItems } = useQuery<any[]>({
    queryKey: ["/api/fixed-income"],
    queryFn: async () => { const res = await fetch("/api/fixed-income", { credentials: "include" }); return res.json(); },
    staleTime: 30000,
  });

  const { data: insurancePoliciesData } = useQuery<any[]>({
    queryKey: ["/api/insurance-policies"],
    queryFn: async () => { const res = await fetch("/api/insurance-policies", { credentials: "include" }); return res.json(); },
    staleTime: 30000,
  });

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) { setFile(f); setSourceRetained(false); }
  }, []);

  const handleParse = useCallback(async () => {
    if (!file || !statementDate) return;

    setParsing(true);
    setParseStep("parsing");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("password", password);
      formData.append("statementDate", statementDate);
      if (statementEntityId) formData.append("entityId", statementEntityId);

      const parseResponse = await fetch("/api/cas/parse", {
        method: "POST",
        body: formData,
      });
      if (parseResponse.headers.get("X-CAS-Source-Retained") === "true") {
        setSourceRetained(true);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["/api/cas/statements"] }),
          queryClient.invalidateQueries({ queryKey: ["mf-reconciliations"] }),
        ]);
      }

      if (!parseResponse.ok) {
        const err = await parseResponse.json();
        throw new Error(err.message || "Failed to parse CAS");
      }

       const data: CasResult = await parseResponse.json();
       setCasResult(data);
       const next: Record<number, string> = {};
       const match = data.entityMatch;
       if (match?.entityId && match.method === "PAN") {
         data.mutualFunds.folios.forEach((_: any, i) => { next[i] = match.entityId!; });
       }
       setAssignments(next);
       toast({ title: "CAS parsed", description: `${data.mutualFunds.folios.length} mutual-fund folios are ready for review.` });
     } catch (err: any) {
       toast({ title: "Error", description: err.message, variant: "destructive" });
     } finally {
       setParsing(false);
       setParseStep(null);
     }
   }, [file, password, statementEntityId, statementDate, toast, queryClient]);

  const handleFullImport = useCallback(async () => {
    if (!casResult) return;
    if (casResult.sourceExceptions?.some(exception => exception.severity === "BLOCKING")) {
      toast({ title: "Source statement is incomplete", description: "Recover the blocking source rows before importing CAS assets.", variant: "destructive" });
      return;
    }
    setParsing(true); setParseStep("importing");
    try {
       const data = casResult;
       const configs = data.dpAccounts.map((dp) => ({
         selected: dp.holdings.length > 0 && dp.totalValue > 1000,
         classification: dp.classification,
         portfolioName: dp.classification === "PMS" ? `PMS - ${dp.pmsName || dp.dpName}` : dp.classification === "AIF" ? `AIF - ${dp.dpName}` : `Direct Equity - ${dp.dpName.split(" ").slice(0, 2).join(" ")}`,
         portfolioId: null,
       }));
       const selectedAccounts = data.dpAccounts.map((dp, i) => ({ ...dp, ...configs[i] })).filter((dp) => dp.selected && dp.holdings.length > 0);
       const importBody = {
         reconciliationSessionId: data.reconciliationSessionId,
         entityId: statementEntityId || undefined,
        dpAccounts: selectedAccounts.map((dp) => ({
          depository: dp.depository,
          dpName: dp.dpName,
          dpId: dp.dpId,
          clientId: dp.clientId,
          classification: dp.classification,
          portfolioName: dp.portfolioName,
          portfolioId: dp.portfolioId,
          holdings: dp.holdings.map((h: any) => ({
            isin: h.isin,
            companyName: h.companyName,
            ticker: h.ticker,
            quantity: h.quantity,
            marketPrice: h.marketPrice,
            currentValue: h.currentValue,
            faceValue: h.faceValue,
          })),
          totalValue: dp.totalValue,
        })),
         importMutualFunds: data.mutualFunds.folios.map(mf => ({ ...mf, isDebtFund: mf.isDebtFund || false })),
         importFixedIncome: data.fixedIncomeHoldings || [],
         importInsurance: data.insurancePolicies || [],
        asOfDate: data.statementDate || new Date().toISOString().split("T")[0],
      };

      const importResponse = await fetch("/api/cas/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(importBody),
      });

      if (!importResponse.ok) {
        let errMsg = `Server error ${importResponse.status}`;
        try { const err = await importResponse.json(); errMsg = err.message || errMsg; } catch {}
        throw new Error(errMsg);
      }

      const importResult = await importResponse.json();

      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["/api/snapshots"] });
      queryClient.invalidateQueries({ queryKey: ["/api/debt-funds"] });
      queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] });
      queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });
      queryClient.invalidateQueries({ queryKey: ["/api/cas/statements"] });
       await queryClient.fetchQuery({ queryKey: ["dashboard"], queryFn: () => api.getDashboard(), staleTime: 0 });

      const categories = (importResult.imported || []).map((imp: any) => ({
        name: imp.portfolioName,
        count: imp.holdingsCount,
        value: imp.totalValue || 0,
      }));
      setImportedSummary({ categories, totalAccounts: importResult.totalAccounts });

       toast({ title: "CAS assets imported", description: `Successfully imported ${importResult.totalAccounts} category(s)` });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
      setParseStep(null);
    }
  }, [casResult, statementEntityId, toast, queryClient]);

  const handleStartReconciliation = useCallback(async () => {
    if (!casResult?.reconciliationSessionId) return;
    if (casResult.sourceExceptions?.some(exception => exception.severity === "BLOCKING")) {
      toast({ title: "Reconciliation is blocked", description: "Recover the rows missing a scheme name, units, or current value first.", variant: "destructive" });
      return;
    }
    setStartingReconciliation(true);
    try {
      const run = await api.startMfReconciliation({
        sessionId: casResult.reconciliationSessionId,
        assignments: casResult.mutualFunds.folios.map((_: any, sourceIndex: number) => ({ sourceIndex, entityId: assignments[sourceIndex] || null })),
      });
      toast({ title: "Reconciliation started", description: "MF Central folios are now being compared to tracked holdings." });
      queryClient.invalidateQueries({ queryKey: ["/api/cas/statements"] });
      setLocation(`/mutual-funds?run=${run.run?.id || ""}`);
    } catch (err: any) { toast({ title: "Could not start reconciliation", description: err.message, variant: "destructive" }); }
    finally { setStartingReconciliation(false); }
  }, [casResult, assignments, toast, setLocation]);

  const handleClearAll = useCallback(async () => {
    if (!confirm("This will delete all portfolios, debt funds, fixed income, and insurance policies that were created from CAS imports in the active workspace. Continue?")) return;
    setClearing(true);
    try {
      const response = await fetch("/api/cas/imports", { method: "DELETE" });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.message || "Failed to clear");
      }
      const data = await response.json();
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["/api/snapshots"] });
      queryClient.invalidateQueries({ queryKey: ["/api/debt-funds"] });
      queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] });
      queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setImportedSummary(null);
      const parts = [`${data.deleted} portfolio${data.deleted !== 1 ? "s" : ""}`];
      if (data.debtFundsDeleted) parts.push(`${data.debtFundsDeleted} debt fund${data.debtFundsDeleted !== 1 ? "s" : ""}`);
      if (data.fixedIncomeDeleted) parts.push(`${data.fixedIncomeDeleted} fixed income`);
      if (data.insuranceDeleted) parts.push(`${data.insuranceDeleted} insurance polic${data.insuranceDeleted !== 1 ? "ies" : "y"}`);
      toast({ title: "CAS Imports Cleared", description: `Deleted ${parts.join(", ")}` });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setClearing(false);
    }
  }, [toast, queryClient]);

  const casPortfolios = portfolios?.filter((p: any) => {
    if (p.description && (p.description.includes("Imported from NSDL/CDSL CAS") || p.description.includes("Mutual funds imported from CAS"))) return true;
    if (p.name && p.name.startsWith("CAS Import")) return true;
    if (p.name && /^Direct Equity\s*-\s*(HDFC|ICICI|KOTAK|AXIS|SBI|YES|INDUSIND|IDBI|CANARA|UNION|FEDERAL|BANDHAN|PUNJAB)/i.test(p.name)) return true;
    return false;
  }) || [];
  const casPortfolioCount = casPortfolios.length;
  const casDebtFunds = debtFunds?.filter((df: any) => df.notes && df.notes.includes("Imported from CAS")) || [];
  const casDebtFundCount = casDebtFunds.length;
  const casFixedIncome = fixedIncomeItems?.filter((fi: any) => fi.notes && fi.notes.includes("CAS")) || [];
  const casInsurance = insurancePoliciesData?.filter((ip: any) => ip.notes && ip.notes.includes("CAS")) || [];
  const totalCasItemCount = casPortfolioCount + casDebtFundCount;

  const sourceExceptions = casResult?.sourceExceptions ?? [];
  const blockingSourceExceptions = sourceExceptions.filter(exception => exception.severity === "BLOCKING");
  const reviewSourceExceptions = sourceExceptions.filter(exception => exception.severity === "REVIEW");
  const dematSourceExceptions = sourceExceptions.filter(exception => exception.kind === "DEMAT_MF_ROW");
  const sourceLabel = (exception: (typeof sourceExceptions)[number]) =>
    exception.schemeName || exception.identifier || `Page ${exception.pageNumber} source row`;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6" data-testid="cas-import-page">
      {!embedded && <div className="flex items-start justify-between">
        <div>
           <h1 className="text-2xl font-bold" data-testid="text-page-title">MF Central / CAS Import</h1><CasStatementVault compact />
          <p className="text-sm text-muted-foreground mt-1">
             Parse a Consolidated Account Statement, review folio ownership, then reconcile against MF Central.
          </p>
        </div>
        <ActionsMenu
          triggerLabel="CAS import actions"
          triggerTestId="button-cas-actions"
          items={[
            {
              label: "Clear all CAS imports in active workspace",
              onSelect: handleClearAll,
              destructive: true,
              disabled: clearing,
              icon: clearing ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined,
              testId: "button-clear-cas",
            },
          ]}
        />
      </div>}
      {embedded && <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"><div><h2 className="text-xl font-bold">CAS import & reconciliation</h2><p className="mt-1 text-sm text-muted-foreground">Parse a Consolidated Account Statement, review folio ownership, then reconcile against MF Central.</p></div><div className="flex gap-2"><CasStatementVault compact /><ActionsMenu triggerLabel="CAS import actions" triggerTestId="button-cas-actions" items={[{ label: "Clear all CAS imports in active workspace", onSelect: handleClearAll, destructive: true, disabled: clearing, icon: clearing ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined, testId: "button-clear-cas" }]} /></div></div>}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Upload className="h-5 w-5" />
            Upload CAS PDF
          </CardTitle>
          <CardDescription>
             The original PDF is saved to Statement Vault before parsing, even if parsing fails. This does not change holdings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="cas-statement-date">Statement date</Label>
              <Input id="cas-statement-date" type="date" value={statementDate} onChange={e => setStatementDate(e.target.value)} data-testid="input-cas-statement-date" />
              <p className="text-xs text-muted-foreground">Use the date on the statement, not today’s upload date.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="cas-file">CAS PDF File</Label>
              <Input
                id="cas-file"
                type="file"
                accept=".pdf"
                onChange={handleFileChange}
                data-testid="input-cas-file"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cas-password">PDF Password (optional if entity PANs are saved in Settings)</Label>
              <Input
                id="cas-password"
                type="text"
                placeholder="Leave blank to use stored entity PANs"
                value={password}
                onChange={(e) => setPassword(e.target.value.toUpperCase())}
                data-testid="input-cas-password"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cas-existing-entity">Existing entity (optional)</Label>
              <Select value={statementEntityId || "unassigned"} onValueChange={value => setStatementEntityId(value === "unassigned" ? "" : value)}><SelectTrigger id="cas-existing-entity" data-testid="select-cas-existing-entity"><SelectValue placeholder="Use detected ownership" /></SelectTrigger><SelectContent><SelectItem value="unassigned">Use detected ownership</SelectItem>{(entities || []).map((entity: any) => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}</SelectContent></Select>
              <p className="text-xs text-muted-foreground">Used for the original statement filing; folio ownership remains reviewable below.</p>
            </div>
          </div>
          <div className="flex justify-end">
            <Button
               onClick={handleParse}
              disabled={!file || !statementDate || parsing || !writable}
              data-testid="button-parse-cas"
            >
              {parsing ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  {parseStep === "importing" ? "Importing..." : "Parsing..."}
                </>
              ) : (
                <>
                  <FileText className="h-4 w-4 mr-2" />
                   Parse CAS
                </>
              )}
            </Button>
          </div>
          {sourceRetained && <p role="status" data-testid="cas-source-retained" className="text-sm text-emerald-700">Original PDF saved in Statement Vault. Parsing or reconciliation errors will not remove it. Holdings remain unchanged until you explicitly import or apply changes.</p>}

          {file && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Shield className="h-4 w-4" />
              Your password is used only for PDF decryption and is not stored
            </div>
          )}
        </CardContent>
      </Card>

       {casResult && (
         <Card className="border-amber-500/30 bg-amber-500/5" data-testid="cas-folio-review">
           <CardHeader>
             <CardTitle>Review MF folio ownership</CardTitle>
             <CardDescription>
               {casResult.holderName} · Statement {casResult.statementDate || "date unavailable"} · PAN {casResult.panNumber || "not detected"}
             </CardDescription>
           </CardHeader>
           <CardContent className="space-y-3">
              {!!casResult.errors?.length && (
                <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                  {casResult.errors.map((error: string) => (
                    <p key={error} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <span>{error}</span>
                    </p>
                  ))}
                </div>
              )}
              {sourceExceptions.length > 0 && (
                <div className="space-y-3 rounded-md border p-3" data-testid="cas-source-exceptions">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">Source-row accounting</p>
                      <p className="text-xs text-muted-foreground">No positive SoA value is silently discarded. Identity exceptions continue into the control room.</p>
                    </div>
                    {blockingSourceExceptions.length > 0
                      ? <Badge variant="destructive">{blockingSourceExceptions.length} blocking</Badge>
                      : <Badge variant="outline">Values accounted</Badge>}
                  </div>
                  {(blockingSourceExceptions.length > 0 || reviewSourceExceptions.length > 0) && (
                    <div className="overflow-x-auto rounded-md border">
                      <table className="w-full text-xs">
                        <thead className="bg-muted/50 text-left text-muted-foreground"><tr><th className="p-2">Source row</th><th className="p-2">Value</th><th className="p-2">Action</th></tr></thead>
                        <tbody>
                          {[...blockingSourceExceptions, ...reviewSourceExceptions].map((exception, index) => (
                            <tr key={`${exception.kind}-${exception.pageNumber}-${exception.identifier}-${index}`} className="border-t">
                              <td className="p-2"><div className="font-medium">{sourceLabel(exception)}</div><div className="text-muted-foreground">Page {exception.pageNumber}{exception.identifier ? ` · ${exception.identifier}` : ""}</div></td>
                              <td className="p-2">{exception.currentValue == null ? "Unreadable" : fmtINR(exception.currentValue)}<div className="text-muted-foreground">{exception.units == null ? "Units unreadable" : `${Number(exception.units).toLocaleString("en-IN")} units`}</div></td>
                              <td className="p-2">{exception.message}{exception.missingFields.length > 0 && <div className="mt-1 text-muted-foreground">Missing: {exception.missingFields.join(", ")}</div>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {dematSourceExceptions.length > 0 && (
                    <div className="space-y-2 rounded-md bg-muted/40 p-2 text-xs">
                      <p className="font-medium">{dematSourceExceptions.length} positive demat mutual-fund row{dematSourceExceptions.length === 1 ? "" : "s"} will be matched automatically by exact client ID and ISIN:</p>
                      {dematSourceExceptions.map((exception, index) => (
                        <div key={`demat-${exception.pageNumber}-${exception.identifier}-${index}`} className="flex flex-wrap justify-between gap-2 text-muted-foreground">
                          <span>{sourceLabel(exception)} · Page {exception.pageNumber}</span>
                          <span>{exception.currentValue == null ? "Value unreadable" : fmtINR(exception.currentValue)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
             <div className="flex items-center gap-2 text-xs text-muted-foreground">
               <Badge variant="outline">{casResult.mutualFunds.folios.length} folios</Badge>
               <span>PAN matches are preselected. Name suggestions are intentionally left unassigned: choose the suggested entity in each selector to confirm it.</span>
             </div>
             <div className="overflow-x-auto rounded-lg border">
               <table className="w-full text-sm">
                 <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="p-3">Scheme / folio</th><th className="p-3">Units</th><th className="p-3">Suggested match</th><th className="p-3">Assign entity</th></tr></thead>
                 <tbody>
                   {casResult.mutualFunds.folios.map((mf: any, i) => {
                     const match = casResult.entityMatch;
                     const isNameSuggestion = match?.method === "NAME";
                     return <tr key={`${mf.isin}-${i}`} className="border-t">
                       <td className="p-3"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{mf.schemeName}</span>{mf.sourceIssue && <Badge variant="outline" className="text-amber-700">Review required</Badge>}</div><div className="text-xs text-muted-foreground">{mf.folioNo || "No folio"} · {mf.isin || "AMFI identity required"}</div></td>
                       <td className="p-3 font-mono">{Number(mf.units).toLocaleString("en-IN")}</td>
                       <td className="p-3"><Badge variant={match?.method === "PAN" ? "default" : "outline"}>{match?.method === "PAN" ? "PAN auto-match" : isNameSuggestion ? `Name suggestion · ${match.entityName || "review"}` : "No match"}</Badge></td>
                       <td className="p-3 min-w-[210px]"><Select value={assignments[i] || "unassigned"} onValueChange={value => setAssignments(a => ({ ...a, [i]: value === "unassigned" ? "" : value }))}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="unassigned">Unassigned — review later</SelectItem>{(entities || []).map((e: any) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent></Select></td>
                     </tr>;
                   })}
                 </tbody>
               </table>
             </div>
             <div className="flex flex-wrap justify-end gap-2">
               <Button variant="outline" onClick={handleFullImport} disabled={!writable || parsing || blockingSourceExceptions.length > 0}>Import all CAS assets</Button>
               <Button data-testid="button-start-mf-reconciliation" onClick={handleStartReconciliation} disabled={!writable || startingReconciliation || !casResult.reconciliationSessionId || blockingSourceExceptions.length > 0}>{startingReconciliation ? "Starting..." : blockingSourceExceptions.length > 0 ? "Resolve source rows first" : "Start reconciliation"}</Button>
             </div>
           </CardContent>
         </Card>
       )}

       {importedSummary && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3" data-testid="import-success">
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-semibold">
            <CheckCircle2 className="h-5 w-5" />
            Import Complete — {importedSummary.totalAccounts} categories saved
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
            {importedSummary.categories.map((cat, i) => (
              <div key={i} className="bg-background/60 rounded p-2 text-xs">
                <div className="font-medium">{cat.name}</div>
                <div className="text-muted-foreground">{cat.count} items · {fmtINR(cat.value)}</div>
              </div>
            ))}
          </div>
          <div className="flex gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={() => embedded ? setImportedSummary(null) : setLocation("/")} data-testid="button-go-dashboard">
              <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
              {embedded ? "Back to Mutual Funds" : "Go to Dashboard"}
            </Button>
             <Button variant="outline" size="sm" onClick={() => { setImportedSummary(null); setCasResult(null); setFile(null); setPassword(""); }} data-testid="button-import-again">
              Import Another CAS
            </Button>
          </div>
        </div>
      )}

      {totalCasItemCount > 0 && !importedSummary && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              Currently Imported from CAS
            </CardTitle>
            <CardDescription>The following data is already saved and visible across the app</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {casPortfolios.map((p: any) => (
                <div key={p.id} className="bg-background/70 rounded-md p-3 border border-emerald-500/20">
                  <div className="text-xs font-semibold truncate" title={p.name}>{p.name}</div>
                  <div className="text-xs text-muted-foreground mt-0.5 capitalize">{p.type?.replace(/_/g, " ").toLowerCase()}</div>
                  {p.currency && <div className="text-xs text-muted-foreground">{p.currency}</div>}
                </div>
              ))}
              {casDebtFundCount > 0 && (
                <div className="bg-background/70 rounded-md p-3 border border-amber-500/20">
                  <div className="text-xs font-semibold">Debt Funds</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{casDebtFundCount} funds → Debt Funds page</div>
                </div>
              )}
              {casFixedIncome.length > 0 && (
                <div className="bg-background/70 rounded-md p-3 border border-blue-500/20">
                  <div className="text-xs font-semibold">Fixed Income</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{casFixedIncome.length} holdings → Fixed Income page</div>
                </div>
              )}
              {casInsurance.length > 0 && (
                <div className="bg-background/70 rounded-md p-3 border border-purple-500/20">
                  <div className="text-xs font-semibold">Insurance Policies</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{casInsurance.length} policies → Insurance Policies page</div>
                </div>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-3">
              To update with a new CAS, clear all imports first, then re-import.
            </p>
          </CardContent>
        </Card>
      )}

      {!importedSummary && !parsing && (
        <Card className="border-dashed">
          <CardContent className="pt-6">
            <div className="space-y-2 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">What gets imported from your CAS:</p>
              <ul className="space-y-1 ml-4">
                <li>
                  <Badge variant="outline" className="mr-2 text-green-700 border-green-300 bg-green-50 dark:bg-green-900/20">Equity MFs</Badge>
                  All non-debt/liquid/overnight/gilt mutual funds → Equity Mutual Funds
                </li>
                <li>
                  <Badge variant="outline" className="mr-2 text-amber-700 border-amber-300 bg-amber-50 dark:bg-amber-900/20">Debt MFs</Badge>
                  Arbitrage, liquid, overnight, gilt funds → Debt Funds page
                </li>
                <li>
                   <Badge variant="outline" className="mr-2 text-blue-700 border-blue-300 bg-blue-50 dark:bg-blue-900/20">Direct Equity</Badge>
                   Demat stock holdings from the CAS → Direct Equity portfolio per DP
                </li>
                <li>
                  <Badge variant="outline" className="mr-2 text-indigo-700 border-indigo-300 bg-indigo-50 dark:bg-indigo-900/20">Fixed Income</Badge>
                  Bonds, NCDs, SGBs → Fixed Income page
                </li>
                <li>
                  <Badge variant="outline" className="mr-2 text-purple-700 border-purple-300 bg-purple-50 dark:bg-purple-900/20">Insurance</Badge>
                  ULIPs and other policies → Insurance Policies page
                </li>
              </ul>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default CasImport;
