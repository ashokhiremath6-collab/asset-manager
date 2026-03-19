import { useState, useCallback } from "react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import {
  Upload,
  FileText,
  Shield,
  CheckCircle2,
  AlertTriangle,
  Building2,
  Briefcase,
  HelpCircle,
  ArrowRight,
  Loader2,
  ChevronDown,
  ChevronRight,
  Trash2,
  Landmark,
  ExternalLink,
} from "lucide-react";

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

type DpConfig = {
  selected: boolean;
  classification: "DIRECT" | "PMS" | "AIF" | "UNKNOWN";
  portfolioName: string;
  portfolioId: string | null;
  expanded: boolean;
};

const fmtINR = (v: number) => {
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(2)} L`;
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
};

const classificationColors: Record<string, string> = {
  DIRECT: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
  PMS: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
  AIF: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200",
  UNKNOWN: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200",
};

const classificationIcons: Record<string, typeof Building2> = {
  DIRECT: Building2,
  PMS: Briefcase,
  AIF: Briefcase,
  UNKNOWN: HelpCircle,
};

export default function CasImport() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<CasResult | null>(null);
  const [dpConfigs, setDpConfigs] = useState<DpConfig[]>([]);
  const [importMfs, setImportMfs] = useState(true);
  const [importInsurancePolicies, setImportInsurancePolicies] = useState(true);
  const [importFixedIncome, setImportFixedIncome] = useState(true);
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
    if (f) {
      setFile(f);
      setResult(null);
      setDpConfigs([]);
    }
  }, []);

  const handleParse = useCallback(async () => {
    if (!file || !password) return;

    setParsing(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("password", password);

      const response = await fetch("/api/cas/parse", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.message || "Failed to parse CAS");
      }

      const data: CasResult = await response.json();
      setResult(data);

      setDpConfigs(
        data.dpAccounts.map((dp) => ({
          selected: dp.holdings.length > 0 && dp.totalValue > 1000,
          classification: dp.classification,
          portfolioName: dp.classification === "PMS"
            ? `PMS - ${dp.pmsName || dp.dpName}`
            : dp.classification === "AIF"
            ? `AIF - ${dp.dpName}`
            : `Direct Equity - ${dp.dpName.split(" ").slice(0, 2).join(" ")}`,
          portfolioId: null,
          expanded: false,
        }))
      );

      toast({ title: "CAS Parsed Successfully", description: `Found ${data.dpAccounts.length} demat accounts with ${data.dpAccounts.reduce((s, d) => s + d.holdings.length, 0)} holdings` });
    } catch (err: any) {
      toast({ title: "Parse Error", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
    }
  }, [file, password, toast]);

  const handleImport = useCallback(async () => {
    if (!result) return;

    const selectedAccounts = result.dpAccounts
      .map((dp, i) => ({ ...dp, ...dpConfigs[i] }))
      .filter((dp) => dp.selected && dp.holdings.length > 0);

    const hasMfToImport = importMfs && result.mutualFunds.folios.length > 0;
    const hasInsToImport = importInsurancePolicies && result.insurancePolicies && result.insurancePolicies.length > 0;
    const hasFiToImport = importFixedIncome && result.fixedIncomeHoldings && result.fixedIncomeHoldings.length > 0;
    if (selectedAccounts.length === 0 && !hasMfToImport && !hasInsToImport && !hasFiToImport) {
      toast({ title: "Nothing selected", description: "Please select at least one category for import", variant: "destructive" });
      return;
    }

    setImporting(true);
    try {
      const mfToImport = importMfs && result.mutualFunds.folios.length > 0
        ? result.mutualFunds.folios.map(mf => ({
            isin: mf.isin,
            schemeName: mf.schemeName,
            folioNo: mf.folioNo,
            units: mf.units,
            currentNav: mf.currentNav,
            currentValue: mf.currentValue,
            isDebtFund: mf.isDebtFund || false,
          }))
        : [];
      const insToImport = hasInsToImport ? result.insurancePolicies : [];
      const fiToImport = hasFiToImport ? result.fixedIncomeHoldings : [];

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
        asOfDate: result.statementDate || new Date().toISOString().split("T")[0],
      };

      console.log("[cas-import] Sending import request:", {
        dpAccounts: importBody.dpAccounts.length,
        mfs: mfToImport.length,
        fixedIncome: fiToImport.length,
        insurance: insToImport.length,
        bodySize: JSON.stringify(importBody).length,
      });

      const response = await fetch("/api/cas/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(importBody),
      });

      if (!response.ok) {
        let errMsg = `Server error ${response.status}`;
        try {
          const err = await response.json();
          errMsg = err.message || errMsg;
        } catch {}
        throw new Error(errMsg);
      }

      const importResult = await response.json();
      console.log("[cas-import] Import result:", importResult);

      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["/api/snapshots"] });
      queryClient.invalidateQueries({ queryKey: ["/api/debt-funds"] });
      queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] });
      queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });

      const categories = (importResult.imported || []).map((imp: any) => ({
        name: imp.portfolioName,
        count: imp.holdingsCount,
        value: imp.totalValue || 0,
      }));
      setImportedSummary({ categories, totalAccounts: importResult.totalAccounts });

      toast({
        title: "Import Complete",
        description: `Successfully imported ${importResult.totalAccounts} category(s)`,
      });
    } catch (err: any) {
      toast({ title: "Import Error", description: err.message, variant: "destructive" });
    } finally {
      setImporting(false);
    }
  }, [result, dpConfigs, importMfs, importInsurancePolicies, importFixedIncome, toast, queryClient]);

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
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });
      setResult(null);
      setDpConfigs([]);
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

  const updateDpConfig = (index: number, updates: Partial<DpConfig>) => {
    setDpConfigs((prev) => prev.map((c, i) => (i === index ? { ...c, ...updates } : c)));
  };

  const totalSelected = dpConfigs.filter((c) => c.selected).length;
  const totalHoldings = result?.dpAccounts
    .filter((_, i) => dpConfigs[i]?.selected)
    .reduce((s, d) => s + d.holdings.length, 0) || 0;
  const totalValue = result?.dpAccounts
    .filter((_, i) => dpConfigs[i]?.selected)
    .reduce((s, d) => s + d.totalValue, 0) || 0;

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
              <Label htmlFor="cas-password">PDF Password (PAN Number)</Label>
              <div className="flex gap-2">
                <Input
                  id="cas-password"
                  type="password"
                  placeholder="Enter PAN number"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  data-testid="input-cas-password"
                />
                <Button
                  onClick={handleParse}
                  disabled={!file || !password || parsing}
                  data-testid="button-parse-cas"
                >
                  {parsing ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Parsing...
                    </>
                  ) : (
                    <>
                      <FileText className="h-4 w-4 mr-2" />
                      Parse and Import
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>

          {file && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Shield className="h-4 w-4" />
              Your password is used only for PDF decryption and is not stored
            </div>
          )}
        </CardContent>
      </Card>

      {totalCasItemCount > 0 && !result && (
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
              To update with a new CAS, clear all imports first, then re-import. Or upload a new CAS below to add additional accounts.
            </p>
          </CardContent>
        </Card>
      )}

      {result && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Statement Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <div className="text-xs text-muted-foreground">Holder</div>
                  <div className="font-medium text-sm" data-testid="text-holder-name">{result.holderName || "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Statement Date</div>
                  <div className="font-medium text-sm" data-testid="text-statement-date">{result.statementDate || "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Portfolio Value</div>
                  <div className="font-medium text-sm" data-testid="text-portfolio-value">{fmtINR(result.portfolioValue)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Demat Accounts</div>
                  <div className="font-medium text-sm" data-testid="text-account-count">{result.dpAccounts.length}</div>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Demat Accounts</h2>
              <div className="text-sm text-muted-foreground">
                {totalSelected} selected · {totalHoldings} holdings · {fmtINR(totalValue)}
              </div>
            </div>

            {result.dpAccounts.map((dp, idx) => {
              const config = dpConfigs[idx];
              if (!config) return null;
              const Icon = classificationIcons[config.classification] || HelpCircle;

              return (
                <Card key={`${dp.dpId}-${dp.clientId}`} className={config.selected ? "border-primary/30" : "opacity-60"}>
                  <CardContent className="pt-4">
                    <div className="flex items-start gap-3">
                      <Checkbox
                        checked={config.selected}
                        onCheckedChange={(checked) => updateDpConfig(idx, { selected: !!checked })}
                        data-testid={`checkbox-dp-${idx}`}
                      />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Icon className="h-4 w-4 text-muted-foreground" />
                          <span className="font-medium text-sm">{dp.dpName || "Unknown DP"}</span>
                          <Badge variant="outline" className="text-xs">{dp.depository}</Badge>
                          <Badge className={`text-xs ${classificationColors[config.classification]}`}>
                            {config.classification}
                          </Badge>
                        </div>

                        <div className="text-xs text-muted-foreground mt-1">
                          DP ID: {dp.dpId} · Client ID: {dp.clientId} · {dp.holdings.length} holdings · {fmtINR(dp.totalValue)}
                        </div>

                        {config.selected && (
                          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <Label className="text-xs">Classification</Label>
                              <Select
                                value={config.classification}
                                onValueChange={(v) => updateDpConfig(idx, { classification: v as any })}
                              >
                                <SelectTrigger className="h-8 text-xs" data-testid={`select-classification-${idx}`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="DIRECT">Direct Equity</SelectItem>
                                  <SelectItem value="PMS">PMS</SelectItem>
                                  <SelectItem value="AIF">AIF</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>

                            <div className="space-y-1">
                              <Label className="text-xs">Portfolio Name</Label>
                              <Input
                                className="h-8 text-xs"
                                value={config.portfolioName}
                                onChange={(e) => updateDpConfig(idx, { portfolioName: e.target.value })}
                                data-testid={`input-portfolio-name-${idx}`}
                              />
                            </div>

                            {portfolios && portfolios.length > 0 && (
                              <div className="space-y-1 md:col-span-2">
                                <Label className="text-xs">Link to Existing Portfolio (optional)</Label>
                                <Select
                                  value={config.portfolioId || "new"}
                                  onValueChange={(v) => updateDpConfig(idx, { portfolioId: v === "new" ? null : v })}
                                >
                                  <SelectTrigger className="h-8 text-xs" data-testid={`select-portfolio-${idx}`}>
                                    <SelectValue placeholder="Create new portfolio" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="new">Create new portfolio</SelectItem>
                                    {portfolios.map((p: any) => (
                                      <SelectItem key={p.id} value={p.id}>
                                        {p.name} ({p.type})
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="mt-2">
                          <button
                            className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
                            onClick={() => updateDpConfig(idx, { expanded: !config.expanded })}
                            data-testid={`button-toggle-holdings-${idx}`}
                          >
                            {config.expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                            {config.expanded ? "Hide" : "Show"} {dp.holdings.length} holdings
                          </button>

                          {config.expanded && (
                            <div className="mt-2 border rounded-md overflow-auto max-h-64">
                              <table className="w-full text-xs">
                                <thead className="bg-muted/50 sticky top-0">
                                  <tr>
                                    <th className="text-left p-2 font-medium">Company</th>
                                    <th className="text-left p-2 font-medium">ISIN</th>
                                    <th className="text-right p-2 font-medium">Qty</th>
                                    <th className="text-right p-2 font-medium">Price</th>
                                    <th className="text-right p-2 font-medium">Value</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {dp.holdings.map((h, hi) => (
                                    <tr key={hi} className="border-t">
                                      <td className="p-2 max-w-[200px] truncate" title={h.companyName}>
                                        {h.companyName}
                                        {h.ticker && (
                                          <span className="ml-1 text-muted-foreground">({h.ticker})</span>
                                        )}
                                      </td>
                                      <td className="p-2 text-muted-foreground font-mono">{h.isin}</td>
                                      <td className="p-2 text-right">{h.quantity.toLocaleString("en-IN")}</td>
                                      <td className="p-2 text-right">{h.marketPrice ? `₹${h.marketPrice.toLocaleString("en-IN")}` : "—"}</td>
                                      <td className="p-2 text-right font-medium">{fmtINR(h.currentValue)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {result.mutualFunds.folios.length > 0 && (() => {
            const equityMfs = result.mutualFunds.folios.filter(mf => !mf.isDebtFund);
            const debtMfs = result.mutualFunds.folios.filter(mf => mf.isDebtFund);
            return (
              <Card className={importMfs ? "ring-2 ring-primary/30" : ""}>
                <CardHeader>
                  <div className="flex items-start gap-3">
                    <Checkbox
                      checked={importMfs}
                      onCheckedChange={(checked) => setImportMfs(!!checked)}
                      data-testid="checkbox-import-mf"
                      className="mt-1"
                    />
                    <div className="flex-1">
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Building2 className="h-5 w-5" />
                        Mutual Fund Holdings
                        <Badge variant="secondary">{result.mutualFunds.folios.length} schemes</Badge>
                        <Badge className="bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200">{fmtINR(result.mutualFunds.totalValue)}</Badge>
                      </CardTitle>
                      <CardDescription className="mt-1">
                        {importMfs ? (
                          <>
                            {equityMfs.length > 0 && <Badge variant="outline" className="mr-1">{equityMfs.length} equity MFs → Equity Mutual Funds</Badge>}
                            {debtMfs.length > 0 && <Badge variant="outline" className="mr-1">{debtMfs.length} debt funds → Debt Funds page</Badge>}
                          </>
                        ) : "Uncheck to skip mutual fund import"}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="border rounded-md overflow-auto max-h-64">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50 sticky top-0">
                        <tr>
                          <th className="text-left p-2 font-medium">Scheme</th>
                          <th className="text-left p-2 font-medium">ISIN</th>
                          <th className="text-left p-2 font-medium">Type</th>
                          <th className="text-right p-2 font-medium">Units</th>
                          <th className="text-right p-2 font-medium">NAV</th>
                          <th className="text-right p-2 font-medium">Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.mutualFunds.folios.map((mf, i) => (
                          <tr key={i} className="border-t">
                            <td className="p-2 max-w-[220px] truncate" title={mf.schemeName}>{mf.schemeName}</td>
                            <td className="p-2 text-xs text-muted-foreground font-mono">{mf.isin}</td>
                            <td className="p-2">
                              <Badge variant="outline" className={mf.isDebtFund ? "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 text-[10px]" : "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300 text-[10px]"}>
                                {mf.isDebtFund ? "Debt" : "Equity"}
                              </Badge>
                            </td>
                            <td className="p-2 text-right">{mf.units.toLocaleString("en-IN", { maximumFractionDigits: 3 })}</td>
                            <td className="p-2 text-right">{mf.currentNav ? `₹${mf.currentNav.toLocaleString("en-IN")}` : "—"}</td>
                            <td className="p-2 text-right font-medium">{fmtINR(mf.currentValue)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            );
          })()}

          {result.fixedIncomeHoldings && result.fixedIncomeHoldings.length > 0 && (
            <Card className={importFixedIncome ? "ring-2 ring-amber-500/30" : ""}>
              <CardHeader>
                <div className="flex items-start gap-3">
                  <Checkbox
                    checked={importFixedIncome}
                    onCheckedChange={(checked) => setImportFixedIncome(!!checked)}
                    data-testid="checkbox-import-fixed-income"
                    className="mt-1"
                  />
                  <div className="flex-1">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Landmark className="h-5 w-5" />
                      Fixed Income
                      <Badge variant="secondary">{result.fixedIncomeHoldings.length} holdings</Badge>
                      <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200">
                        {fmtINR(result.fixedIncomeHoldings.reduce((s, h) => s + (h.currentValue || 0), 0))}
                      </Badge>
                    </CardTitle>
                    <CardDescription className="mt-1">
                      {importFixedIncome ? "Corporate bonds, govt securities, SGBs — saved as Fixed Income portfolio" : "Uncheck to skip fixed income import"}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="border rounded-md overflow-auto max-h-48">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 sticky top-0">
                      <tr>
                        <th className="text-left p-2 font-medium">Instrument</th>
                        <th className="text-left p-2 font-medium">Type</th>
                        <th className="text-right p-2 font-medium">Qty</th>
                        <th className="text-right p-2 font-medium">Face Value</th>
                        <th className="text-left p-2 font-medium">Maturity</th>
                        <th className="text-right p-2 font-medium">Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.fixedIncomeHoldings.map((fi, i) => (
                        <tr key={i} className="border-t">
                          <td className="p-2 max-w-[200px] truncate" title={fi.companyName}>{fi.companyName}</td>
                          <td className="p-2">
                            <Badge variant="outline" className="text-[10px]">
                              {fi.instrumentType.replace(/_/g, " ")}
                            </Badge>
                          </td>
                          <td className="p-2 text-right">{fi.quantity.toLocaleString()}</td>
                          <td className="p-2 text-right">{fi.faceValuePerUnit ? fmtINR(fi.faceValuePerUnit) : "—"}</td>
                          <td className="p-2 text-muted-foreground">{fi.maturityDate || "—"}</td>
                          <td className="p-2 text-right font-medium">{fmtINR(fi.currentValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {result.insurancePolicies && result.insurancePolicies.length > 0 && (
            <Card className={importInsurancePolicies ? "ring-2 ring-purple-500/30" : ""}>
              <CardHeader>
                <div className="flex items-start gap-3">
                  <Checkbox
                    checked={importInsurancePolicies}
                    onCheckedChange={(checked) => setImportInsurancePolicies(!!checked)}
                    data-testid="checkbox-import-insurance"
                    className="mt-1"
                  />
                  <div className="flex-1">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Shield className="h-5 w-5" />
                      Insurance Policies
                      <Badge variant="secondary">{result.insurancePolicies.length} policies</Badge>
                      <Badge className="bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200">
                        {fmtINR(result.insurancePolicies.reduce((s, p) => s + (p.currentValue || 0), 0))}
                      </Badge>
                    </CardTitle>
                    <CardDescription className="mt-1">
                      {importInsurancePolicies ? "Will be saved to Insurance Policies" : "Uncheck to skip insurance import"}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="border rounded-md overflow-auto max-h-48">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 sticky top-0">
                      <tr>
                        <th className="text-left p-2 font-medium">Policy</th>
                        <th className="text-left p-2 font-medium">Insurer</th>
                        <th className="text-left p-2 font-medium">Policy No.</th>
                        <th className="text-right p-2 font-medium">Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.insurancePolicies.map((ins, i) => (
                        <tr key={i} className="border-t">
                          <td className="p-2 max-w-[200px] truncate" title={ins.policyName}>{ins.policyName}</td>
                          <td className="p-2 text-muted-foreground">{ins.insurer}</td>
                          <td className="p-2 font-mono text-xs">{ins.policyNumber}</td>
                          <td className="p-2 text-right font-medium">{fmtINR(ins.currentValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {importedSummary ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3">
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
                <Button variant="outline" size="sm" onClick={() => window.location.href = "/"}>
                  <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                  Go to Dashboard
                </Button>
                <Button variant="outline" size="sm" onClick={() => setImportedSummary(null)}>
                  Import Again
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between bg-muted/30 rounded-lg p-4">
              <div className="text-sm">
                <span className="font-medium">{totalSelected}</span> account{totalSelected !== 1 ? "s" : ""} ·{" "}
                <span className="font-medium">{totalHoldings}</span> holdings ·{" "}
                {importMfs && result?.mutualFunds.folios.length ? (
                  <><span className="font-medium">{result.mutualFunds.folios.length}</span> MF schemes · </>
                ) : null}
                {importFixedIncome && result?.fixedIncomeHoldings?.length ? (
                  <><span className="font-medium">{result.fixedIncomeHoldings.length}</span> fixed income · </>
                ) : null}
                {importInsurancePolicies && result?.insurancePolicies?.length ? (
                  <><span className="font-medium">{result.insurancePolicies.length}</span> insurance · </>
                ) : null}
                <span className="font-medium">{fmtINR(
                  totalValue
                  + (importMfs ? (result?.mutualFunds.totalValue || 0) : 0)
                  + (importFixedIncome ? (result?.fixedIncomeHoldings?.reduce((s, h) => s + (h.currentValue || 0), 0) || 0) : 0)
                  + (importInsurancePolicies ? (result?.insurancePolicies?.reduce((s, p) => s + (p.currentValue || 0), 0) || 0) : 0)
                )}</span>
              </div>
              <Button
                size="lg"
                onClick={handleImport}
                disabled={importing || (totalSelected === 0 && !(importMfs && result?.mutualFunds.folios.length) && !(importFixedIncome && result?.fixedIncomeHoldings?.length) && !(importInsurancePolicies && result?.insurancePolicies?.length))}
                data-testid="button-import-cas"
              >
                {importing ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 mr-2" />
                    Import All Selected
                    <ArrowRight className="h-4 w-4 ml-2" />
                  </>
                )}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
