import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { activeAifRecords, aifDistributionSchema, aifSetupSchema, aifSummary, aifTaxSchema, componentKinds, reconciliation, type AifDistribution, type AifRecord, type AifSetup, type AifTax } from "@shared/aif-distributions";
import { apiRequest } from "@/lib/queryClient";
import { bankAccountOptionLabel, type BankAccountOption } from "@shared/bank-account-option";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Download, FileText, Plus, RotateCcw, Save } from "lucide-react";

type Option = { id: string; name: string; currency?: string; entityId?: string | null; entityName?: string | null };
type Options = { writeReady: boolean; entities: Option[]; portfolios: Option[]; bankAccounts: BankAccountOption[] };
type Flow = { id: string; date?: string; amount?: number; type?: string; description?: string; currency?: string };
type Payload = { records: AifRecord[]; summary?: any; nav?: { date: string; value: number } | null; cashFlows: Flow[]; capitalBasis?: string | null };
type Mode = "SETUP" | "DISTRIBUTION" | "TAX";
type SetupDraft = Omit<AifSetup, "accountingPolicy"> & { accountingPolicy: AifSetup["accountingPolicy"] | "" };

const today = () => new Date().toISOString().slice(0, 10);
const blankSetup = (): SetupDraft => ({ baselineDate: today(), commitment: 0, capitalPaid: 0, capitalReturned: 0, units: 0, accountingPolicy: "", policyNotes: "", category: "I" });
const blankDistribution = (): AifDistribution => ({
  distributionDate: today(), receiptDate: today(), reference: "", currency: "INR", status: "PROVISIONAL",
  components: [], withholding: 0, deductions: 0, deductionsDescription: "", netReceipt: 0, taxYear: "", taxReference: "",
  unresolvedReason: "", cancelledUnits: 0, unitCost: null, capitalReviewReason: "", bankAccountId: "", bankTreatment: "NO_BANK_LINK",
  bankEvidence: "", existingCashFlowId: null, attachmentId: null,
});
const blankTax = (): AifTax => ({ taxYear: "", date: today(), form: "", reference: "", character: "", income: 0, loss: 0, withholding: 0, alreadyRecorded: false, recordedReference: "", attachmentId: null });
const kindLabels: Record<string, string> = { INTEREST: "Interest", OTHER_INCOME: "Other income", CAPITAL_GAIN: "Capital gain", RETURN_OF_CAPITAL: "Return of capital", PREVIOUS_INCOME: "Earlier allocated income", UNCLEAR: "Unclear / unclassified" };
const money = (v: unknown, currency = "INR") => v == null ? "Unavailable" : /^[A-Z]{3}$/.test(currency)
  ? Number(v || 0).toLocaleString(undefined, { style: "currency", currency, maximumFractionDigits: 2 })
  : "Enter a three-letter currency";
const dateLabel = (v: unknown) => typeof v === "string" ? v.slice(0, 10) : "—";
const errorText = (e: unknown) => e instanceof Error ? e.message : "The request could not be completed.";

export function AifDistributionPanel({ portfolioId, entityId, allowNewDistributions = true, allowNewRecords = true, lockFundSelection = false, principalInterestPayment = false, paymentCurrency = "INR", apiBase = "/api/aif" }: { portfolioId: string; entityId?: string | null; allowNewDistributions?: boolean; allowNewRecords?: boolean; lockFundSelection?: boolean; principalInterestPayment?: boolean; paymentCurrency?: string; apiBase?: "/api/aif" | "/api/pe-aif" }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>(allowNewDistributions ? "DISTRIBUTION" : "TAX");
  const [owner, setOwner] = useState(entityId || "");
  const [fund, setFund] = useState(portfolioId);
  const [draftSetup, setDraftSetup] = useState<SetupDraft>(blankSetup);
  const newDistribution = (): AifDistribution => principalInterestPayment ? {
    ...blankDistribution(), currency: paymentCurrency.toUpperCase(), status: "FINAL", bankTreatment: apiBase === "/api/pe-aif" ? "NO_BANK_LINK" : "NEW_CREDIT",
    components: [
      { kind: "RETURN_OF_CAPITAL", amount: 0, character: "", description: "Principal repayment" },
      { kind: "INTEREST", amount: 0, character: "", description: "Interest" },
    ],
  } : { ...blankDistribution(), currency: paymentCurrency.toUpperCase() };
  const [draft, setDraft] = useState<AifDistribution>(newDistribution);
  const [taxDraft, setTaxDraft] = useState<AifTax>(blankTax);
  const [reason, setReason] = useState("");
  const [customCharacterRows, setCustomCharacterRows] = useState<number[]>([]);
  const [correcting, setCorrecting] = useState<AifRecord | null>(null);
  const [filter, setFilter] = useState({ entity: "", fund: "", from: "", to: "", component: "", status: "" });
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  const optionsQuery = useQuery<Options>({
    queryKey: ["aif-options", apiBase],
    queryFn: async () => (await apiRequest("GET", `${apiBase}/options`)).json(),
  });
  const options = optionsQuery.data;
  const availablePortfolios = (options?.portfolios || []).filter(p => !entityId || p.id === portfolioId || p.entityId === entityId);
  const effectiveEntity = entityId || owner;
  const selectedFund = options?.portfolios?.find(p => p.id === fund);
  const dataQuery = useQuery<Payload>({
    queryKey: ["aif-distributions", fund, effectiveEntity, apiBase],
    queryFn: async () => (await apiRequest("GET", `${apiBase}/${encodeURIComponent(fund)}${effectiveEntity ? `?entityId=${encodeURIComponent(effectiveEntity)}` : ""}`)).json(),
    enabled: !!fund && !!effectiveEntity,
  });
  const records = dataQuery.data?.records || [];
  const active = activeAifRecords(records);
  const summary = dataQuery.data?.summary || aifSummary(records);
  const cashFlows = dataQuery.data?.cashFlows || [];
  const allocations = useMemo(() => active.filter(r => r.kind === "TAX"), [active]);
  const exampleBAllocation = allocations.find(a => Number(a.data.income) === 200000);
  const savedBaseline = active.find(r => r.kind === "SETUP")?.data?.baselineDate as string | undefined;
  const needsSetup = !!effectiveEntity && !!fund && dataQuery.isSuccess && !savedBaseline;
  useEffect(() => {
    if (principalInterestPayment && dataQuery.isSuccess && !savedBaseline && !correcting) setMode("SETUP");
  }, [principalInterestPayment, dataQuery.isSuccess, savedBaseline, correcting]);
  const allowedBanks = (options?.bankAccounts || []).filter(b => b.entityId === effectiveEntity && (!b.currency || b.currency === draft.currency));
  const selectedFundEntity = selectedFund?.entityId || entityId || "";
  const entityLocked = !!entityId;
  const correctingDistribution = correcting?.kind === "DISTRIBUTION";
  const bankLinkLocked = correctingDistribution && correcting.data.bankTreatment !== "NO_BANK_LINK";
  const addingBankLink = correctingDistribution && !bankLinkLocked && draft.bankTreatment === "ALREADY_IN_BALANCE";

  const save = useMutation({
    mutationFn: async (payload: { kind: "SETUP" | "DISTRIBUTION" | "TAX"; entryKind: "ORIGINAL" | "CORRECTION" | "REVERSAL"; supersedesId?: string; reason?: string; data: unknown }) => {
      const body = { entityId: effectiveEntity, ...payload };
      const result: AifRecord = await (await apiRequest("POST", `${apiBase}/${encodeURIComponent(fund)}/records`, body)).json();
      if (!result?.id || result.kind !== payload.kind || result.portfolioId !== fund || result.entityId !== effectiveEntity) {
        throw new Error("The server did not confirm the save.");
      }
      return result;
    },
    onSuccess: (saved, submitted) => {
      const prefixes = ["aif-distributions", "pe-aif", "private-equity", "/api/private-equity", "manual-cash-flows", "manual-performance", "asset-performance", "pms-cash-flows", "pms-real-irr", "alternatives-list", "dashboard", "family", "bank", "portfolio", "snapshot"];
      // The confirmed commit and the subsequent refresh are separate. Refresh each
      // matching read once even if its query key matches more than one prefix.
      void qc.invalidateQueries({ predicate: q => prefixes.some(key => String(q.queryKey?.[0] || "").toLowerCase().includes(key)) });
      setCorrecting(null); setReason(""); setError("");
      if (submitted.kind === "DISTRIBUTION") setDraft(newDistribution());
      if (submitted.kind === "SETUP") {
        setDraftSetup(blankSetup());
        if (submitted.entryKind !== "REVERSAL") setMode(allowNewDistributions ? "DISTRIBUTION" : "TAX");
      }
      if (submitted.kind === "TAX") setTaxDraft(blankTax());
      setSavedNotice(submitted.entryKind === "REVERSAL" ? "Reversal saved." : submitted.kind === "SETUP"
        ? "Opening setup saved." : submitted.kind === "DISTRIBUTION"
          ? saved.data?.bankTreatment === "NO_BANK_LINK" ? "Distribution saved to the ledger. Bank Cash was not changed."
            : "Distribution saved to the ledger."
          : "Tax allocation saved.");
    },
    onError: e => setError(`${errorText(e)} If the connection was interrupted, refresh records before retrying; the server may have received the request.`),
  });

  const saveRecord = (kind: "SETUP" | "DISTRIBUTION" | "TAX", data: unknown) => {
    if (!allowNewRecords && !correcting) {
      setError("Use Alternatives → Add / update → Enter transaction history for new entries.");
      return;
    }
    if (kind === "DISTRIBUTION" && !allowNewDistributions && !correcting) {
      setError("Use Alternatives → Transaction history to record a new distribution.");
      return;
    }
    setError(""); setSavedNotice("");
    if (!effectiveEntity) { setError("Select the reviewed holding owner before saving."); return; }
    if (!dataQuery.isSuccess) { setError("Load the fund’s ledger before saving. Use Retry if it could not be loaded."); return; }
    if (kind !== "SETUP" && needsSetup) {
      setError("Save the reviewed opening setup for this fund first. Your distribution draft will be kept while you complete setup.");
      return;
    }
    try {
      const schema = kind === "SETUP" ? aifSetupSchema : kind === "DISTRIBUTION" ? aifDistributionSchema : aifTaxSchema;
      if (kind === "DISTRIBUTION" && savedBaseline && (data as AifDistribution).receiptDate < savedBaseline) {
        setError(`Receipt date must be on or after the setup baseline (${savedBaseline}).`);
        return;
      }
      const parsed = schema.parse(data);
      if (correcting) {
        if (!reason.trim()) { setError("A correction reason is required."); return; }
        save.mutate({ kind, entryKind: "CORRECTION", supersedesId: correcting.id, reason: reason.trim(), data: parsed });
      } else save.mutate({ kind, entryKind: "ORIGINAL", data: parsed });
    } catch (e) {
      setError(e instanceof z.ZodError ? e.issues.map(i => i.message).join(" · ") : errorText(e));
    }
  };

  const reversal = (record: AifRecord) => {
    const why = window.prompt("Reason for reversal. The original remains in the audit history:");
    if (!why?.trim()) return;
    setSavedNotice(""); setError("");
    save.mutate({ kind: record.kind, entryKind: "REVERSAL", supersedesId: record.id, reason: why.trim(), data: {} });
  };

  const upload = async (file?: File) => {
    if (!file || !effectiveEntity) return;
    setAttachmentBusy(true); setError("");
    try {
      const form = new FormData(); form.append("file", file); form.append("entityId", effectiveEntity);
      const response = await fetch(`${apiBase}/${encodeURIComponent(fund)}/attachments`, { method: "POST", credentials: "include", body: form });
      if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
      const result = await response.json();
      if (mode === "DISTRIBUTION") setDraft(d => ({ ...d, attachmentId: result.id }));
      if (mode === "TAX") setTaxDraft(d => ({ ...d, attachmentId: result.id }));
    } catch (e) { setError(errorText(e)); }
    finally { setAttachmentBusy(false); }
  };
  const download = async (id: string) => {
    try {
      const response = await apiRequest("GET", `${apiBase}/attachments/${encodeURIComponent(id)}`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = "aif-evidence"; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(errorText(e)); }
  };
  const exportCsv = async () => {
    try {
      const response = await apiRequest("GET", `${apiBase}/${encodeURIComponent(fund)}/export${effectiveEntity ? `?entityId=${encodeURIComponent(effectiveEntity)}` : ""}`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = "aif-distributions.csv"; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(errorText(e)); }
  };

  const loadExample = (which: "A" | "B" | "C") => {
    const base = blankDistribution();
    const examples: Record<typeof which, AifDistribution> = {
      A: { ...base, reference: "Example A — replace with statement reference", status: "FINAL", components: [{ kind: "INTEREST", amount: 400000, character: "", description: "Example interest component" }, { kind: "RETURN_OF_CAPITAL", amount: 600000, character: "", description: "Example return of capital" }], withholding: 40000, netReceipt: 960000, taxYear: "Example tax year", taxReference: "Example withholding reference" },
      B: { ...base, reference: "Example B — replace with statement reference", status: "FINAL", components: [{ kind: "PREVIOUS_INCOME", amount: 200000, character: "", description: "Example payment of earlier allocated income", ...(exampleBAllocation ? { allocationId: exampleBAllocation.id } : {}) }], withholding: 0, netReceipt: 200000 },
      C: { ...base, reference: "Example C — replace with statement reference", status: "PROVISIONAL", components: [], withholding: 0, netReceipt: 960000, unresolvedReason: "Awaiting advice; no component split is available yet." },
    };
    setDraft(examples[which]); setCustomCharacterRows([]); setMode("DISTRIBUTION"); setCorrecting(null);
  };

  const filtered = records.filter(r => {
    const date = dateLabel(r.data?.distributionDate || r.data?.date || r.data?.baselineDate);
    const entityOk = !filter.entity || r.entityId === filter.entity;
    const fundOk = !filter.fund || r.portfolioId === filter.fund;
    const fromOk = !filter.from || date >= filter.from;
    const toOk = !filter.to || date <= filter.to;
    const statusOk = !filter.status || (["FINAL", "PROVISIONAL"].includes(filter.status) ? r.data?.status === filter.status : r.entryKind === filter.status);
    const componentOk = !filter.component || (r.data?.components || []).some((c: any) => c.kind === filter.component);
    return entityOk && fundOk && fromOk && toOk && statusOk && componentOk;
  });
  const setD = (key: keyof AifDistribution, value: any) => setDraft(d => ({ ...d, [key]: value }));
  const setT = (key: keyof AifTax, value: any) => setTaxDraft(d => ({ ...d, [key]: value }));

  return <section id="aif-distribution-panel" className="scroll-mt-4 space-y-5" aria-labelledby="aif-heading">
    {dataQuery.data?.capitalBasis && <p className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">{dataQuery.data.capitalBasis}</p>}
    {options && !options.writeReady && <div role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      Recording is unavailable until the AIF database migration and security guards are installed. Draft examples do not change your records.
    </div>}
    <Card className="overflow-hidden border-primary/20">
      <CardHeader className="bg-muted/30 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{apiBase === "/api/pe-aif" ? "Private equity ledger" : "Alternative investment ledger"}</p><CardTitle id="aif-heading" className="mt-1">{principalInterestPayment ? "Principal + interest onboarding" : "AIF distributions & tax allocations"}</CardTitle>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{principalInterestPayment ? "Onboard the opening capital once, then record each principal + interest payment as one receipt. Principal reduces unreturned capital; only interest is income. This does not change a saved statement valuation." : "Append-only records keep fund receipts, tax allocations and capital return review separate from NAV. No accounting policy is preselected; formal general-ledger integration is not included."}</p></div>
          <Button type="button" variant="outline" onClick={exportCsv}><Download className="mr-2 size-4" />Export accountant CSV</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 p-4 sm:p-6">
        {(optionsQuery.isError || dataQuery.isError) && <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm" role="alert"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />Records could not be loaded. {errorText(optionsQuery.error || dataQuery.error)} <Button variant="link" size="sm" onClick={() => { void optionsQuery.refetch(); void dataQuery.refetch(); }}>Retry</Button></div>}
        {optionsQuery.isLoading || dataQuery.isLoading ? <div className="grid gap-3 sm:grid-cols-4" aria-label="Loading AIF ledger"><div className="h-20 animate-pulse rounded-md bg-muted" /><div className="h-20 animate-pulse rounded-md bg-muted" /><div className="h-20 animate-pulse rounded-md bg-muted" /><div className="h-20 animate-pulse rounded-md bg-muted" /></div> : <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Metric label="Current NAV" value={dataQuery.data?.nav ? money(dataQuery.data.nav.value, selectedFund?.currency) : "Not reported"} caption={dataQuery.data?.nav ? `As of ${dataQuery.data.nav.date}` : "No valuation supplied"} />
            <Metric label="Unreturned capital" value={money(summary.unreturnedCapital, selectedFund?.currency)} caption={`Paid ${money(summary.capitalPaid, selectedFund?.currency)} · returned ${money(summary.capitalReturned, selectedFund?.currency)}`} />
            <Metric label="Income paid / allocated" value={`${money(summary.incomePaid, selectedFund?.currency)} / ${money(summary.incomeAllocated, selectedFund?.currency)}`} caption={`Earlier allocation payouts ${money(summary.previouslyAllocatedPaid, selectedFund?.currency)}`} />
            <Metric label="Distribution TDS withheld" value={money(summary.withholding, selectedFund?.currency)} caption="Withholding on cash distributions" />
            <Metric label="Annual allocation TDS" value={money(summary.allocationWithholding, selectedFund?.currency)} caption="Withholding reported on tax allocations" />
          </div>
          <div className="rounded-md border bg-muted/20 p-3 text-xs leading-relaxed text-muted-foreground">
            <p><strong className="text-foreground">Performance basis:</strong> cash-flow XIRR uses actual dated net receipts, with terminal NAV as of its displayed valuation date. Later payments wait for a newer valuation before being reflected in the XIRR comparison. Gross distribution components explain the receipt and are not additional cash flows.</p>
            <p className="mt-2"><strong className="text-foreground">Tax timing:</strong> annual allocations and cash income payments can differ in date and amount. They remain separate records; the app does not assume or automatically force them to reconcile.</p>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <section className="rounded-md border p-3" aria-labelledby="aif-tax-allocation-timeline">
              <h3 id="aif-tax-allocation-timeline" className="text-sm font-semibold">Annual tax allocations</h3>
              <p className="mb-2 text-xs text-muted-foreground">Allocation statement date · income and loss · allocation TDS</p>
              <div className="max-h-36 space-y-1 overflow-y-auto">{allocations.length ? allocations.map(a => <div key={a.id} className="flex flex-wrap justify-between gap-2 rounded bg-muted/30 px-2 py-1.5 text-xs"><span>{dateLabel(a.data.date)} · {a.data.taxYear} · {a.data.character}</span><span className="font-mono">Income {money(a.data.income, selectedFund?.currency)} · loss {money(a.data.loss, selectedFund?.currency)} · TDS {money(a.data.withholding, selectedFund?.currency)}</span></div>) : <p className="rounded border border-dashed p-2 text-xs text-muted-foreground">No annual allocation records yet.</p>}</div>
            </section>
            <section className="rounded-md border p-3" aria-labelledby="aif-cash-payment-timeline">
              <h3 id="aif-cash-payment-timeline" className="text-sm font-semibold">Distribution cash payments</h3>
              <p className="mb-2 text-xs text-muted-foreground">Receipt date · net cash received · income-character gross components</p>
              <div className="max-h-36 space-y-1 overflow-y-auto">{active.filter(r => r.kind === "DISTRIBUTION").length ? active.filter(r => r.kind === "DISTRIBUTION").map(r => {
                const incomeComponents = (r.data.components || []).filter((c: any) => ["INTEREST", "OTHER_INCOME", "CAPITAL_GAIN", "PREVIOUS_INCOME"].includes(c.kind)).reduce((sum: number, c: any) => sum + Number(c.amount || 0), 0);
                const principal = (r.data.components || []).filter((c: any) => c.kind === "RETURN_OF_CAPITAL").reduce((sum: number, c: any) => sum + Number(c.amount || 0), 0);
                return <div key={r.id} className="flex flex-wrap justify-between gap-2 rounded bg-muted/30 px-2 py-1.5 text-xs"><span>{dateLabel(r.data.receiptDate)} · {r.data.reference}{r.data.bankTreatment === "NO_BANK_LINK" && <span className="ml-2 text-muted-foreground">· No bank link</span>}</span><span className="font-mono">Net {money(r.data.netReceipt, r.data.currency)}{principalInterestPayment ? ` · principal ${money(principal, r.data.currency)}` : ""} · income components {money(incomeComponents, r.data.currency)}</span></div>;
              }) : <p className="rounded border border-dashed p-2 text-xs text-muted-foreground">No distribution cash receipts yet.</p>}</div>
            </section>
          </div>
          {!!summary.unclassified?.length && <div className="rounded-md border border-amber-400/50 bg-amber-50/70 p-3 text-sm text-amber-950"><p className="font-semibold">{summary.unclassified.length} item{summary.unclassified.length === 1 ? "" : "s"} need classification</p><p className="mt-1 text-xs">Provisional or unclear receipts stay in this queue until a reviewed correction is recorded.</p></div>}
          {(allowNewRecords || correcting) && <>
          <div className="grid gap-3 rounded-md border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1"><Label htmlFor="aif-fund">Fund</Label><select id="aif-fund" disabled={lockFundSelection} className={controlClass} value={fund} onChange={e => { setSavedNotice(""); setError(""); setFund(e.target.value); const p = options?.portfolios?.find(x => x.id === e.target.value); if (!entityId) setOwner(p?.entityId || ""); }}><option value="">Choose fund</option>{availablePortfolios.map(p => <option key={p.id} value={p.id}>{p.name}{p.entityName ? ` · ${p.entityName}` : ""}</option>)}</select></div>
            <div className="space-y-1"><Label htmlFor="aif-owner">Holding owner</Label><select id="aif-owner" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={effectiveEntity} disabled={entityLocked} onChange={e => { setSavedNotice(""); setError(""); setOwner(e.target.value); }}><option value="">Choose reviewed owner</option>{(options?.entities || []).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>{entityLocked && <p className="text-xs text-muted-foreground">This holding is entity-bound.</p>}</div>
            <div className="space-y-1"><Label>Opening policy</Label><p className="pt-2 text-xs text-muted-foreground">Category, accounting policy and opening balances are saved as audited setup.</p></div>
            {allowNewRecords && <div className="flex items-end"><Button type="button" className="w-full" variant="outline" onClick={() => { setMode("SETUP"); setCorrecting(null); }}>Record / update setup</Button></div>}
          </div>
          {!entityLocked && selectedFundEntity && effectiveEntity && effectiveEntity !== selectedFundEntity && <p className="text-xs text-amber-800">The selected owner differs from the holding owner. Confirm this is the reviewed owner before recording.</p>}
          {allowNewRecords && <div className="flex flex-wrap gap-2 border-b pb-3" role="tablist" aria-label="AIF workflows">
            {((principalInterestPayment ? ["SETUP", "DISTRIBUTION"] : allowNewDistributions ? ["DISTRIBUTION", "TAX", "SETUP"] : ["TAX", "SETUP"]) as Mode[]).map(m => <Button key={m} type="button" role="tab" disabled={principalInterestPayment && m === "DISTRIBUTION" && !savedBaseline} aria-selected={mode === m} variant={mode === m ? "default" : "outline"} size="sm" onClick={() => { setMode(m); setCorrecting(null); setError(""); }}>{principalInterestPayment ? m === "SETUP" ? "1. Opening investment" : "2. Principal + interest payment" : m === "DISTRIBUTION" ? "Record distribution" : m === "TAX" ? "Annual tax allocation" : "Setup / accounting policy"}</Button>)}
            {!principalInterestPayment && allowNewDistributions && mode === "DISTRIBUTION" && <div className="ml-auto flex flex-wrap gap-1">{(["A", "B", "C"] as const).map(x => <Button key={x} variant="ghost" size="sm" type="button" onClick={() => loadExample(x)}>Load example {x} — draft only</Button>)}</div>}
          </div>}
          {needsSetup && mode !== "SETUP" && !savedNotice && <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            <p>Opening setup is required before this fund can save a distribution. Use the reviewed fund records, not estimated amounts.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => { setMode("SETUP"); setError(""); }}>Open setup</Button>
          </div>}
          {correcting && <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm"><div className="flex items-center justify-between gap-2"><span>Correcting {correcting.kind.toLowerCase()} record {correcting.id}. Saving appends a correction; original stays in audit history.</span><Button type="button" variant="ghost" size="sm" onClick={() => { setCorrecting(null); setReason(""); }}>Cancel correction</Button></div><Field label="Reason for correction"><Input value={reason} onChange={e => setReason(e.target.value)} placeholder="Explain what has changed and why" /></Field></div>}
          {mode === "SETUP" && <div className="space-y-4">
            {principalInterestPayment && <p className="rounded-md bg-muted/40 p-3 text-sm">Record capital paid and principal already repaid through the baseline date. Enter only later receipts in step 2, so historical payments are not counted twice. Opening setup is a capital summary, not a dated investment cash flow or a valuation; record actual investments through the Investment transaction type for XIRR.</p>}
            <FormGrid>
              <Field label="Baseline date"><Input type="date" value={draftSetup.baselineDate} onChange={e => setDraftSetup({ ...draftSetup, baselineDate: e.target.value })} /></Field>
              <Field label="AIF category"><select className={controlClass} value={draftSetup.category} onChange={e => setDraftSetup({ ...draftSetup, category: e.target.value as "I" | "II" })}><option value="I">Category I</option><option value="II">Category II</option></select></Field>
              <Field label="Accounting policy"><select className={controlClass} value={draftSetup.accountingPolicy} onChange={e => setDraftSetup({ ...draftSetup, accountingPolicy: e.target.value as SetupDraft["accountingPolicy"] })}><option value="">Select policy</option><option value="PERSONAL">Personal</option><option value="TRUST">Trust</option><option value="COMPANY">Company</option></select></Field>
              <Field label="Commitment"><Input type="number" min="0" step="0.01" value={draftSetup.commitment} onChange={e => setDraftSetup({ ...draftSetup, commitment: Number(e.target.value) })} /></Field>
              <Field label="Cumulative capital paid through baseline"><Input type="number" min="0" step="0.01" value={draftSetup.capitalPaid} onChange={e => setDraftSetup({ ...draftSetup, capitalPaid: Number(e.target.value) })} /><span className="block text-xs text-muted-foreground">Only amounts paid through this baseline date. Later actual calls are added separately by the server.</span></Field>
              <Field label="Capital already returned"><Input type="number" min="0" step="0.01" value={draftSetup.capitalReturned} onChange={e => setDraftSetup({ ...draftSetup, capitalReturned: Number(e.target.value) })} /></Field>
              <Field label="Units held at baseline"><Input type="number" min="0" step="any" value={draftSetup.units} onChange={e => setDraftSetup({ ...draftSetup, units: Number(e.target.value) })} /><span className="block text-xs text-muted-foreground">Baseline units, not the latest unit balance.</span></Field>
              <Field label="Policy rationale / notes"><Input value={draftSetup.policyNotes} onChange={e => setDraftSetup({ ...draftSetup, policyNotes: e.target.value })} placeholder="Explain the selected accounting treatment" /></Field>
            </FormGrid><SaveRow pending={save.isPending} onSave={() => saveRecord("SETUP", draftSetup)} label="Save setup record" />
          </div>}
          {mode === "DISTRIBUTION" && (allowNewDistributions || correcting) && <div className="space-y-4">
            <FormGrid>
              {!principalInterestPayment && <Field label="Distribution date"><Input type="date" value={draft.distributionDate} onChange={e => setD("distributionDate", e.target.value)} /></Field>}
              <Field label="Receipt date"><Input type="date" readOnly={addingBankLink} value={draft.receiptDate} onChange={e => {
                const receiptDate = e.target.value;
                setDraft(d => ({ ...d, receiptDate, ...(principalInterestPayment ? { distributionDate: receiptDate } : {}) }));
              }} /></Field>
              <Field label="Statement reference"><Input aria-required="true" value={draft.reference} onChange={e => setD("reference", e.target.value)} placeholder="Statement or bank transaction reference" /></Field>
              <Field label="Currency"><Input maxLength={3} disabled={principalInterestPayment || correctingDistribution} value={draft.currency} onChange={e => setD("currency", e.target.value.toUpperCase())} /></Field>
              {!principalInterestPayment && <Field label="Classification status"><select className={controlClass} value={draft.status} onChange={e => setD("status", e.target.value)}><option value="PROVISIONAL">Provisional</option><option value="FINAL">Final</option></select></Field>}
              <Field label="Tax year"><Input value={draft.taxYear} onChange={e => setD("taxYear", e.target.value)} placeholder="FY2025-26" /></Field>
              <Field label="Tax reference"><Input value={draft.taxReference} onChange={e => setD("taxReference", e.target.value)} /></Field>
              <Field label="TDS / withholding"><Input type="number" min="0" step="0.01" value={draft.withholding} onChange={e => setD("withholding", Number(e.target.value))} /></Field>
              <Field label="Documented deductions"><Input type="number" min="0" step="0.01" value={draft.deductions} onChange={e => setD("deductions", Number(e.target.value))} /></Field>
              <Field label="Deduction evidence / description"><Input value={draft.deductionsDescription} onChange={e => setD("deductionsDescription", e.target.value)} /></Field>
              <Field label="Net bank receipt"><Input type="number" min="0" step="0.01" readOnly={addingBankLink} value={draft.netReceipt} onChange={e => setD("netReceipt", Number(e.target.value))} /></Field>
              <Field label="Bank treatment"><select className={controlClass} disabled={bankLinkLocked} value={draft.bankTreatment} onChange={e => {
                const bankTreatment = e.target.value as AifDistribution["bankTreatment"];
                setDraft(d => ({
                  ...d, bankTreatment, bankEvidence: "",
                  bankAccountId: bankTreatment === "NO_BANK_LINK" ? "" : d.bankAccountId,
                  ...(correctingDistribution && bankTreatment === "ALREADY_IN_BALANCE"
                    ? { receiptDate: correcting.data.receiptDate, netReceipt: correcting.data.netReceipt } : {}),
                }));
              }}>
                <option value="NO_BANK_LINK">Record distribution only — no bank link</option>
                {(!correctingDistribution || draft.bankTreatment === "NEW_CREDIT") && <option value="NEW_CREDIT">Add the net receipt to bank cash</option>}
                <option value="ALREADY_IN_BALANCE">Already included in bank balance — do not add again</option>
              </select></Field>
              {draft.bankTreatment !== "NO_BANK_LINK" && <Field label="Bank account (same owner and currency)"><select className={controlClass} disabled={bankLinkLocked} value={draft.bankAccountId} onChange={e => setD("bankAccountId", e.target.value)}><option value="">Select bank</option>{allowedBanks.map(b => <option key={b.id} value={b.id}>{bankAccountOptionLabel(b)}</option>)}</select></Field>}
              {draft.bankTreatment === "ALREADY_IN_BALANCE" && <Field label="Existing bank credit / balance evidence"><Input value={draft.bankEvidence} onChange={e => setD("bankEvidence", e.target.value)} placeholder="Statement date, transaction or balance reference" /></Field>}
            </FormGrid>
            {draft.bankTreatment === "NO_BANK_LINK" && <p className="text-xs text-muted-foreground">Use the fund statement to record a paid distribution now. No bank information is needed and Bank Cash will not change. To link an existing bank credit later, open this receipt in Audit &amp; activity and choose Append correction.</p>}
            {addingBankLink && <p className="text-xs text-muted-foreground">This adds evidence to the existing receipt. It does not change its amount or add another bank credit.</p>}
            <details className="rounded-md border p-3" data-testid="aif-advanced-distribution-options">
              <summary className="cursor-pointer text-sm font-medium">Advanced options (optional)</summary>
              <div className="pt-3"><FormGrid>
              <Field label="Reuse existing recorded payout (optional)"><select className={controlClass} disabled={correctingDistribution} value={draft.existingCashFlowId || ""} onChange={e => setD("existingCashFlowId", e.target.value || null)}><option value="">Do not link</option>{cashFlows.map(c => <option key={c.id} value={c.id}>{c.date} · {c.type || "Cash flow"} · {money(c.amount, c.currency || draft.currency)} · {c.id}</option>)}</select></Field>
              <Field label="Units cancelled"><Input type="number" min="0" step="any" value={draft.cancelledUnits} onChange={e => setD("cancelledUnits", Number(e.target.value))} /></Field>
              <Field label="Specific cost per cancelled unit (optional)"><Input type="number" min="0" step="0.01" value={draft.unitCost ?? ""} onChange={e => setD("unitCost", e.target.value === "" ? null : Number(e.target.value))} /></Field>
              <Field label="Capital / cost review reason"><Input value={draft.capitalReviewReason} onChange={e => setD("capitalReviewReason", e.target.value)} /></Field>
              </FormGrid></div>
            </details>
            {savedBaseline && <p className="text-xs text-muted-foreground">Receipt date must be on or after setup baseline {savedBaseline}.</p>}
            {draft.status === "PROVISIONAL" && <Field label="Why is this distribution provisional?"><textarea className={`${controlClass} min-h-20 py-2`} value={draft.unresolvedReason} onChange={e => setD("unresolvedReason", e.target.value)} /></Field>}
            {principalInterestPayment && !correcting ? <div className="space-y-3 rounded-md border p-3" data-testid="principal-interest-breakdown">
              <h3 className="text-sm font-semibold">Payment breakdown</h3>
              <FormGrid>
                <Field label="Principal repaid"><Input type="number" min="0" step="0.01" value={draft.components[0]?.amount ?? 0} onChange={e => patchComponent(0, { amount: Number(e.target.value) })} /></Field>
                <Field label="Gross interest"><Input type="number" min="0" step="0.01" value={draft.components[1]?.amount ?? 0} onChange={e => patchComponent(1, { amount: Number(e.target.value) })} /></Field>
              </FormGrid>
              {(() => { const r = reconciliation(draft); return <p aria-live="polite" className="text-sm">Principal + gross interest − tax withheld − deductions = <b>{money(r.expectedNet, draft.currency)}</b> net receipt. Difference from entered receipt: <b>{money(r.difference, draft.currency)}</b>.</p>; })()}
              <p className="text-xs text-muted-foreground">Save once: the components explain one net cash receipt for XIRR, not two additional payments.</p>
            </div> : <div className="rounded-md border p-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">Distribution allocation</h3><p className="text-xs text-muted-foreground">Components must reconcile: gross less withholding and deductions equals net receipt.</p></div><Button type="button" size="sm" variant="outline" onClick={() => setD("components", [...draft.components, { kind: "INTEREST", amount: 0, character: "", description: "" }])}><Plus className="mr-1 size-4" />Add component</Button></div>
              {!draft.components.length && <p className="mb-3 rounded border border-dashed p-3 text-xs text-muted-foreground">No components entered. Add a classified component or keep provisional with an explanation.</p>}
              <div className="space-y-2">{draft.components.map((c, i) => <div key={i} className="grid gap-2 rounded-md bg-muted/30 p-2 sm:grid-cols-2 lg:grid-cols-5">
                <select aria-label={`Component ${i + 1} category`} className={controlClass} value={c.kind} onChange={e => patchComponent(i, { kind: e.target.value as typeof c.kind })}>{componentKinds.map(k => <option key={k} value={k}>{kindLabels[k]}</option>)}</select>
                <Input aria-label={`Component ${i + 1} amount`} type="number" min="0" step="0.01" value={c.amount} onChange={e => patchComponent(i, { amount: Number(e.target.value) })} placeholder="Amount" />
                {["OTHER_INCOME", "CAPITAL_GAIN"].includes(c.kind) && <div className="space-y-1">
                  <select aria-label={`Component ${i + 1} fund-stated tax character`} className={controlClass} value={customCharacterRows.includes(i) ? "__CUSTOM__" : c.character} onChange={e => {
                    const value = e.target.value;
                    if (value === "__CUSTOM__") {
                      setCustomCharacterRows(rows => rows.includes(i) ? rows : [...rows, i]);
                      patchComponent(i, { character: "" });
                    } else {
                      setCustomCharacterRows(rows => rows.filter(row => row !== i));
                      patchComponent(i, { character: value });
                    }
                  }}>
                    <option value="">Choose tax character</option>
                    <option value="Short-term capital gain">Short-term capital gain</option>
                    <option value="Long-term capital gain">Long-term capital gain</option>
                    <option value="Business income">Business income</option>
                    <option value="Dividend income">Dividend income</option>
                    <option value="Interest income">Interest income</option>
                    <option value="__CUSTOM__">Other fund-stated character</option>
                  </select>
                  {customCharacterRows.includes(i) && <Input aria-label={`Component ${i + 1} custom fund-stated tax character`} value={c.character} onChange={e => patchComponent(i, { character: e.target.value })} placeholder="Enter character as stated by fund" />}
                </div>}
                {c.kind === "PREVIOUS_INCOME" ? <select aria-label={`Component ${i + 1} earlier allocation`} className={controlClass} value={c.allocationId || ""} onChange={e => patchComponent(i, { allocationId: e.target.value })}><option value="">Select earlier allocation</option>{allocations.map(a => <option key={a.id} value={a.id}>{a.data.taxYear} · {a.data.character} · {money(a.data.income, draft.currency)} · {a.id}</option>)}</select> : <Input aria-label={`Component ${i + 1} description`} value={c.description} onChange={e => patchComponent(i, { description: e.target.value })} placeholder={c.kind === "UNCLEAR" ? "Explain unclear item" : "Description (optional)"} />}
                <Button type="button" variant="ghost" onClick={() => {
                  setD("components", draft.components.filter((_, index) => i !== index));
                  setCustomCharacterRows(rows => rows.filter(row => row !== i).map(row => row > i ? row - 1 : row));
                }}>Remove component</Button>
              </div>)}</div>
              {(() => { const r = reconciliation(draft); return <div className={`mt-3 rounded px-3 py-2 text-xs ${r.difference === 0 ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-950"}`} aria-live="polite">
                <p className="mb-1 font-semibold">Amount check only — this draft is not saved</p>
                <div className="flex flex-wrap gap-x-5 gap-y-1"><span>Gross <b>{money(r.gross, draft.currency)}</b></span><span>Expected net <b>{money(r.expectedNet, draft.currency)}</b></span><span>Entered net <b>{money(draft.netReceipt, draft.currency)}</b></span><span>Difference <b>{money(r.difference, draft.currency)}</b></span></div>
              </div>; })()}
            </div>}
            {draft.reference.startsWith("Example B") && !exampleBAllocation && <p role="status" className="rounded-md border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-950">This draft requires an earlier allocation reference. No recorded 200,000 tax allocation is available: use Annual tax allocation to create and save the reviewed 200,000 allocation first, then return and select it here. This draft never creates or saves that allocation automatically.</p>}
            {draft.bankTreatment === "NEW_CREDIT" && <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-950"><AlertTriangle className="mr-1 inline size-3.5" />Only add a bank credit if it is not already included in the bank balance. Use “Already included” to attach evidence without adding cash.</p>}
            {!correctingDistribution && <p className="text-xs text-muted-foreground">If this payment is already in the investment ledger, use “Reuse existing recorded payout” under Advanced options rather than entering it twice.</p>}
            <Attachment onFile={upload} busy={attachmentBusy} id={draft.attachmentId} onDownload={download} />
            <SaveRow pending={save.isPending} onSave={() => saveRecord("DISTRIBUTION", draft)} label={addingBankLink ? "Save bank link" : correcting ? "Append correction" : principalInterestPayment ? "Save principal + interest payment" : "Save distribution"} />
          </div>}
          {mode === "TAX" && <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Record the annual tax allocation separately from distributions. A prior cash-flow reference prevents treating an already-recorded income amount as a new payout.</p>
            <FormGrid>
              <Field label="Tax year"><Input value={taxDraft.taxYear} onChange={e => setT("taxYear", e.target.value)} /></Field><Field label="Allocation date"><Input type="date" value={taxDraft.date} onChange={e => setT("date", e.target.value)} /></Field>
              <Field label="Form / statement"><Input value={taxDraft.form} onChange={e => setT("form", e.target.value)} placeholder="Form 64C / tax statement" /></Field><Field label="Reference"><Input value={taxDraft.reference} onChange={e => setT("reference", e.target.value)} /></Field>
              <Field label="Tax character"><Input value={taxDraft.character} onChange={e => setT("character", e.target.value)} /></Field><Field label="Income allocated"><Input type="number" min="0" step="0.01" value={taxDraft.income} onChange={e => setT("income", Number(e.target.value))} /></Field>
              <Field label="Loss allocated"><Input type="number" min="0" step="0.01" value={taxDraft.loss} onChange={e => setT("loss", Number(e.target.value))} /></Field><Field label="TDS / withholding"><Input type="number" min="0" step="0.01" value={taxDraft.withholding} onChange={e => setT("withholding", Number(e.target.value))} /></Field>
            </FormGrid>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={taxDraft.alreadyRecorded} onChange={e => setT("alreadyRecorded", e.target.checked)} />Income was already recorded elsewhere</label>
            {taxDraft.alreadyRecorded && <Field label="Reference to the existing income record"><Input value={taxDraft.recordedReference} onChange={e => setT("recordedReference", e.target.value)} /></Field>}
            <Attachment onFile={upload} busy={attachmentBusy} id={taxDraft.attachmentId} onDownload={download} />
            <SaveRow pending={save.isPending} onSave={() => saveRecord("TAX", taxDraft)} label={correcting ? "Append correction" : "Save annual tax allocation"} />
          </div>}
          </>}
          {savedNotice && <p role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950">{savedNotice}</p>}
          {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        </>}
      </CardContent>
    </Card>
    <Card>
      <CardHeader className="pb-3"><div className="flex flex-wrap items-center justify-between gap-3"><div><CardTitle className="text-base">Audit & activity</CardTitle><p className="mt-1 text-xs text-muted-foreground">Corrections and reversals append records. Superseded and reversed entries remain visible here.</p></div><Badge variant="outline">{records.length} records</Badge></div></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <select aria-label="Filter entity" className={controlClass} value={filter.entity} onChange={e => setFilter({ ...filter, entity: e.target.value })}><option value="">All entities</option>{(options?.entities || []).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          <select aria-label="Filter fund" className={controlClass} value={filter.fund} onChange={e => setFilter({ ...filter, fund: e.target.value })}><option value="">All funds</option>{(options?.portfolios || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <Input aria-label="From date" type="date" value={filter.from} onChange={e => setFilter({ ...filter, from: e.target.value })} /><Input aria-label="To date" type="date" value={filter.to} onChange={e => setFilter({ ...filter, to: e.target.value })} />
          <select aria-label="Filter component" className={controlClass} value={filter.component} onChange={e => setFilter({ ...filter, component: e.target.value })}><option value="">All components</option>{componentKinds.map(k => <option key={k} value={k}>{kindLabels[k]}</option>)}</select>
          <select aria-label="Filter status" className={controlClass} value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value })}><option value="">All statuses</option><option value="FINAL">Final</option><option value="PROVISIONAL">Provisional</option><option value="ORIGINAL">Original</option><option value="CORRECTION">Correction</option><option value="REVERSAL">Reversal</option></select>
        </div>
        {dataQuery.isLoading ? <div className="h-20 animate-pulse rounded-md bg-muted" /> : dataQuery.isError ? <div role="alert" className="rounded-md border border-dashed p-5 text-sm text-destructive">Audit history unavailable. Use Retry above after checking access.</div> : !filtered.length ? <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">No audit records match these filters.</div> : <div className="space-y-2">{filtered.map(record => <AuditRow key={record.id} record={record} records={records} onCorrect={() => beginCorrection(record)} onReverse={() => reversal(record)} onDownload={download} />)}</div>}
      </CardContent>
    </Card>
  </section>;

  function patchComponent(index: number, update: Partial<AifDistribution["components"][number]>) {
    setDraft(d => ({ ...d, components: d.components.map((component, i) => i === index ? { ...component, ...update } : component) }));
  }
  function beginCorrection(record: AifRecord) {
    setCorrecting(record); setReason(""); setError(""); setMode(record.kind);
    if (record.kind === "SETUP") setDraftSetup({ ...blankSetup(), ...record.data });
    if (record.kind === "DISTRIBUTION") {
      const components = record.data.components || [];
      setDraft({ ...blankDistribution(), ...record.data, components });
      setCustomCharacterRows(components.map((c: AifDistribution["components"][number], index: number) =>
        ["OTHER_INCOME", "CAPITAL_GAIN"].includes(c.kind) && c.character && !knownTaxCharacters.includes(c.character) ? index : -1,
      ).filter((index: number) => index >= 0));
    }
    if (record.kind === "TAX") setTaxDraft({ ...blankTax(), ...record.data });
  }
}

function Metric({ label, value, caption }: { label: string; value: string; caption: string }) {
  return <div className="rounded-md border bg-card px-3 py-3"><p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{label}</p><p className="mt-1 break-words font-mono text-lg font-semibold">{value}</p><p className="mt-1 text-xs text-muted-foreground">{caption}</p></div>;
}
function FormGrid({ children }: { children: ReactNode }) { return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>; }
function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="min-w-0 space-y-1"><span className="block text-sm font-medium leading-none">{label}</span>{children}</label>; }
function SaveRow({ pending, onSave, label }: { pending: boolean; onSave: () => void; label: string }) {
  return <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3"><p className="mr-auto text-xs text-muted-foreground">Server permissions and validation remain authoritative. A failed save is never retried automatically.</p><Button type="button" disabled={pending} onClick={onSave}><Save className="mr-2 size-4" />{pending ? "Saving…" : label}</Button></div>;
}
function Attachment({ onFile, busy, id, onDownload }: { onFile: (file?: File) => void; busy: boolean; id: string | null; onDownload: (id: string) => void }) {
  return <div className="flex flex-wrap items-center gap-3 rounded-md border p-3"><div className="flex-1"><p className="text-sm font-medium">Statement attachment</p><p className="text-xs text-muted-foreground">Optional supporting evidence. {id ? `Attached: ${id}` : "No file attached."}</p></div><label className="inline-flex cursor-pointer items-center rounded-md border px-3 py-2 text-sm hover:bg-muted"><FileText className="mr-2 size-4" />{busy ? "Uploading…" : "Upload file"}<input type="file" className="sr-only" disabled={busy} onChange={e => { onFile(e.target.files?.[0]); e.currentTarget.value = ""; }} /></label>{id && <Button type="button" variant="outline" size="sm" onClick={() => onDownload(id)}><Download className="mr-2 size-4" />Download</Button>}</div>;
}
function AuditRow({ record, records, onCorrect, onReverse, onDownload }: { record: AifRecord; records: AifRecord[]; onCorrect: () => void; onReverse: () => void; onDownload: (id: string) => void }) {
  const d = record.data || {};
  const parent = record.supersedesId ? records.find(r => r.id === record.supersedesId) : null;
  const date = d.distributionDate || d.date || d.baselineDate || record.createdAt;
  const amount = record.kind === "DISTRIBUTION" ? d.netReceipt : record.kind === "TAX" ? d.income : d.commitment;
  const isLatest = !records.some(r => r.supersedesId === record.id);
  return <details className="group rounded-md border">
    <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-3 text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="min-w-0 flex-1 font-medium">{dateLabel(date)} · {record.kind} · {d.reference || d.form || d.category && `Category ${d.category}` || record.id}</span>
      <span className="font-mono text-xs">{amount == null ? "" : money(amount, d.currency)}</span>
      <Badge variant={record.entryKind === "ORIGINAL" ? "secondary" : "outline"}>{record.entryKind}</Badge>
      {d.status && <Badge variant={d.status === "FINAL" ? "default" : "outline"}>{d.status}</Badge>}
      <span className="text-xs text-primary underline underline-offset-2"><span className="group-open:hidden">Details</span><span className="hidden group-open:inline">Hide</span></span>
    </summary>
    <div className="space-y-3 border-t bg-muted/10 p-3 text-xs">
      {parent && <p>Supersedes {parent.kind} record {parent.id}. Original entry is retained.</p>}
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{Object.entries(d).filter(([k, v]) => !["components"].includes(k) && v != null && typeof v !== "object").map(([k, v]) => <div key={k}><dt className="text-muted-foreground">{k.replace(/[A-Z]/g, c => ` ${c.toLowerCase()}`)}</dt><dd className="break-words font-medium">{String(v)}</dd></div>)}</dl>
      {d.components?.length > 0 && <div><p className="mb-1 font-semibold">Distribution components</p><div className="space-y-1">{d.components.map((c: any, i: number) => <p key={i} className="rounded bg-background px-2 py-1">{kindLabels[c.kind] || c.kind} · {money(c.amount, d.currency)}{c.character ? ` · ${c.character}` : ""}{c.description ? ` · ${c.description}` : ""}{c.allocationId ? ` · allocation ${c.allocationId}` : ""}</p>)}</div></div>}
      {d.attachmentId && <Button type="button" size="sm" variant="outline" onClick={() => onDownload(d.attachmentId)}><Download className="mr-2 size-3.5" />Download attachment</Button>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"><span className="text-muted-foreground">Created {String(record.createdAt || "date unavailable")} · user {record.actorUserId}</span>
        <details className="relative"><summary className="cursor-pointer list-none rounded px-2 py-1 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Actions for ${record.id}`}>•••</summary><div className="absolute right-0 z-10 mt-1 grid min-w-48 gap-1 rounded-md border bg-popover p-1 shadow-lg">
          {isLatest && record.entryKind !== "REVERSAL" && <><button type="button" className="rounded px-3 py-2 text-left hover:bg-muted" onClick={onCorrect}>Append correction</button><button type="button" className="rounded px-3 py-2 text-left text-destructive hover:bg-muted" onClick={onReverse}><RotateCcw className="mr-2 inline size-3.5" />Reverse record</button></>}
          {!isLatest && <span className="px-3 py-2 text-muted-foreground">Superseded record — read only</span>}
        </div></details>
      </div>
    </div>
  </details>;
}

const controlClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const knownTaxCharacters = ["Short-term capital gain", "Long-term capital gain", "Business income", "Dividend income", "Interest income"];
