import { useState, useCallback } from "react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import {
  Upload,
  FileText,
  Shield,
  CheckCircle2,
  Loader2,
  Trash2,
  ExternalLink,
} from "lucide-react";

interface CasMutualFund {
  isin: string;
  schemeName: string;
  folioNo: string | null;
  units: number;
  currentNav: number | null;
  currentValue: number;
  isDebtFund?: boolean;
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
  fixedIncomeHoldings: CasFixedIncomeHolding[];
  insurancePolicies: CasInsurancePolicy[];
  errors: string[];
}

const fmtINR = (v: number) => {
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
};

export default function CasImport() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();

  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseStep, setParseStep] = useState<"parsing" | "importing" | null>(null);
  const [clearing, setClearing] = useState(false);
  const [importedSummary, setImportedSummary] = useState<{ categories: {name: string; count: number; value: number}[]; totalAccounts: number } | null>(null);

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
    if (f) setFile(f);
  }, []);

  const handleParseAndImport = useCallback(async () => {
    if (!file) return;

    setParsing(true);
    setParseStep("parsing");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("password", password);

      const parseResponse = await fetch("/api/cas/parse", {
        method: "POST",
        body: formData,
      });

      if (!parseResponse.ok) {
        const err = await parseResponse.json();
        throw new Error(err.message || "Failed to parse CAS");
      }

      const data: CasResult = await parseResponse.json();

      const configs = data.dpAccounts.map((dp) => ({
        selected: dp.holdings.length > 0 && dp.totalValue > 1000,
        classification: dp.classification,
        portfolioName: dp.classification === "PMS"
          ? `PMS - ${dp.pmsName || dp.dpName}`
          : dp.classification === "AIF"
          ? `AIF - ${dp.dpName}`
          : `Direct Equity - ${dp.dpName.split(" ").slice(0, 2).join(" ")}`,
        portfolioId: null,
      }));

      setParseStep("importing");

      const selectedAccounts = data.dpAccounts
        .map((dp, i) => ({ ...dp, ...configs[i] }))
        .filter((dp) => dp.selected && dp.holdings.length > 0);

      const mfToImport = data.mutualFunds.folios.map(mf => ({
        isin: mf.isin,
        schemeName: mf.schemeName,
        folioNo: mf.folioNo,
        units: mf.units,
        currentNav: mf.currentNav,
        currentValue: mf.currentValue,
        isDebtFund: mf.isDebtFund || false,
      }));
      const insToImport = data.insurancePolicies || [];
      const fiToImport = data.fixedIncomeHoldings || [];

      const importBody = {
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
        importMutualFunds: mfToImport,
        importFixedIncome: fiToImport,
        importInsurance: insToImport,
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
      await queryClient.fetchQuery({ queryKey: ["dashboard"], queryFn: api.getDashboard, staleTime: 0 });

      const categories = (importResult.imported || []).map((imp: any) => ({
        name: imp.portfolioName,
        count: imp.holdingsCount,
        value: imp.totalValue || 0,
      }));
      setImportedSummary({ categories, totalAccounts: importResult.totalAccounts });

      toast({ title: "Import Complete", description: `Successfully imported ${importResult.totalAccounts} category(s)` });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
      setParseStep(null);
    }
  }, [file, password, toast, queryClient]);

  const handleClearAll = useCallback(async () => {
    if (!confirm("This will delete all portfolios, debt funds, fixed income, and insurance policies that were created from CAS imports. Continue?")) return;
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

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6" data-testid="cas-import-page">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-page-title">NSDL / CDSL CAS Import</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Import holdings directly from your Consolidated Account Statement (CAS) PDF
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleClearAll}
          disabled={clearing}
          className="text-destructive border-destructive/30 hover:bg-destructive/10"
          data-testid="button-clear-cas"
        >
          {clearing ? (
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
          ) : (
            <Trash2 className="h-4 w-4 mr-2" />
          )}
          Clear All CAS Imports
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Upload className="h-5 w-5" />
            Upload CAS PDF
          </CardTitle>
          <CardDescription>
            Upload your NSDL or CDSL Consolidated Account Statement. The password is typically your PAN number.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
          </div>
          <div className="flex justify-end">
            <Button
              onClick={handleParseAndImport}
              disabled={!file || parsing}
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
                  Parse and Import
                </>
              )}
            </Button>
          </div>

          {file && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Shield className="h-4 w-4" />
              Your password is used only for PDF decryption and is not stored
            </div>
          )}
        </CardContent>
      </Card>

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
            <Button variant="outline" size="sm" onClick={() => setLocation("/")} data-testid="button-go-dashboard">
              <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
              Go to Dashboard
            </Button>
            <Button variant="outline" size="sm" onClick={() => { setImportedSummary(null); setFile(null); setPassword(""); }} data-testid="button-import-again">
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
                  Demat stock holdings (NSDL/CDSL) → Direct Equity portfolio per DP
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
