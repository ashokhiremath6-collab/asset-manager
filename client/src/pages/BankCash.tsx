import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type BankCashAccount, type BankStatementExtracted } from "@/lib/api";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { InvestmentHistoryAccess } from "@/components/InvestmentHistoryAccess";
import { BankHistoryImport, BankHistoryDetail } from "@/components/BankStatementHistory";
import { BankCashBridge } from "@/components/BankCashBridge";
import { LegacyCashFixedDepositTransfer } from "@/components/LegacyCashFixedDepositTransfer";
import { bankLabelHasSupportingIdentity, maskedBankIdentifierSuffix, reviewedBankIdentifierMatches, reviewedBankLabelMatches } from "@shared/bank-statement-review";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertTriangle, ArrowRight, Banknote, Check, ChevronRight, EyeOff, FileUp, KeyRound, Landmark, Loader2, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, UploadCloud } from "lucide-react";

type ReviewExtracted = Omit<BankStatementExtracted, "latestBalance"> & { latestBalance: string | null };
const emptyExtract: ReviewExtracted = {
  bankName: "", accountHolder: "", accountNumber: "", crn: "", accountType: "", currency: "INR",
  statementStartDate: "", statementEndDate: "", balanceDate: "", latestBalance: null, documentType: "",
};
const decimalParts = (value: string | number) => {
  const match = String(value).trim().match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return { negative: match[1] === "-", whole: match[2], fraction: (match[3] || "").padEnd(2, "0") };
};
const decimalToCents = (value: string | number) => {
  const parts = decimalParts(value);
  if (!parts) return null;
  const cents = BigInt(parts.whole) * BigInt(100) + BigInt(parts.fraction || "0");
  return parts.negative ? -cents : cents;
};
const centsToDecimal = (value: bigint) => {
  const negative = value < BigInt(0);
  const absolute = negative ? -value : value;
  return `${negative ? "-" : ""}${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, "0")}`;
};
const groupIndianDigits = (whole: string) => {
  const normalized = whole.replace(/^0+(?=\d)/, "");
  if (normalized.length <= 3) return normalized;
  const tail = normalized.slice(-3);
  const head = normalized.slice(0, -3);
  return `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${tail}`;
};
const money = (value: string | number | null | undefined, currency = "INR") => {
  if (value == null) return "—";
  const parts = decimalParts(value);
  if (!parts) return "—";
  const symbol = new Intl.NumberFormat("en-IN", { style: "currency", currency })
    .formatToParts(0)
    .find(part => part.type === "currency")?.value || `${currency} `;
  const fraction = parts.fraction !== "00" ? `.${parts.fraction}` : "";
  return `${parts.negative ? "-" : ""}${symbol}${groupIndianDigits(parts.whole)}${fraction}`;
};
const date = (s: string | null | undefined) => s ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(`${s}T00:00:00`)) : "Not recorded";
const mask = (value: string | null | undefined, fallback = "Not recorded") => value ? (value.length > 4 ? `${"•".repeat(Math.max(0, value.length - 4))}${value.slice(-4)}` : value) : fallback;
const errText = (e: any) => e?.message || "Something went wrong. Please try again.";

export default function BankCash() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { privacyMode } = usePrivacy();
  const filter = useEntityFilter();
  const [editor, setEditor] = useState<BankCashAccount | "new" | null>(null);
  const [detail, setDetail] = useState<BankCashAccount | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [statementAccount, setStatementAccount] = useState<BankCashAccount | null>(null);
  const [fdTransfer, setFdTransfer] = useState<BankCashAccount | null>(null);
  const [sortBy, setSortBy] = useState<"holder" | "bank">("holder");
  const { data, isLoading, isError, error, refetch } = useQuery<BankCashAccount[]>({ queryKey: ["/api/bank-cash"], queryFn: api.getBankCash });
  const accounts = useMemo(() => (data || []).filter(a => filter.matchesId(a.entityId) && filter.matchesName(a.entityName)), [data, filter]);
  const accountGroups = useMemo(() => {
    const groups = new Map<string, { label: string; accounts: BankCashAccount[] }>();
    const missingLabel = sortBy === "holder" ? "Unassigned" : "Bank not recorded";
    for (const account of accounts) {
      const label = (sortBy === "holder" ? account.entityName : account.bankName)?.trim().replace(/\s+/g, " ") || missingLabel;
      const key = label === missingLabel ? "" : label.toLocaleLowerCase("en");
      if (!groups.has(key)) groups.set(key, { label, accounts: [] });
      groups.get(key)!.accounts.push(account);
    }
    let firstSerial = 1;
    return Array.from(groups, ([key, group]) => ({ key, ...group }))
      .sort((a, b) => !a.key ? 1 : !b.key ? -1 : a.label.localeCompare(b.label, "en", { sensitivity: "base" }))
      .map(group => {
        const result = { ...group, firstSerial };
        firstSerial += group.accounts.length;
        return result;
      });
  }, [accounts, sortBy]);
  const totals = useMemo(() => {
    const byCurrency = new Map<string, bigint>();
    for (const account of accounts) {
      if (account.latestBalance == null) continue;
      const cents = decimalToCents(account.latestBalance);
      if (cents != null) byCurrency.set(account.currency, (byCurrency.get(account.currency) || BigInt(0)) + cents);
    }
    return Array.from(byCurrency.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [accounts]);
  const totalLabel = totals.length ? totals.map(([currency, value]) => money(centsToDecimal(value), currency)).join(" · ") : money("0");
  const dedicated = accounts.filter(a => !a.legacy).length;
  const remove = useMutation({
    mutationFn: api.deleteBankCash,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["/api/bank-cash"] }); toast({ title: "Account removed" }); },
    onError: (e) => toast({ title: "Could not remove account", description: errText(e), variant: "destructive" }),
  });
  const onSaved = () => { setEditor(null); qc.invalidateQueries({ queryKey: ["/api/bank-cash"] }); };
  return (
    <div className="mx-auto max-w-7xl space-y-7" data-testid="page-bank-cash">
      <header className="flex flex-col gap-5 border-b border-border/70 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary"><Banknote className="size-4" /> Cash register</div>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">Bank & cash</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Cash held across the family, identified by owner and account number. Turn on privacy mode to mask account numbers and balances.</p>
        </div>
        <AssetEntryMenu>
          <BankHistoryImport accounts={data || []} />
          <Button variant="outline" onClick={() => { setStatementAccount(null); setImportOpen(true); }}><UploadCloud className="mr-2 size-4" />Review statement</Button>
          <Button onClick={() => setEditor("new")}><Plus className="mr-2 size-4" />Add account</Button>
        </AssetEntryMenu>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        <Metric label="Latest cash balance" value={privacyMode ? "••••••" : totalLabel} note={`${accounts.length} visible ${accounts.length === 1 ? "account" : "accounts"}`} />
        <Metric label="Dedicated accounts" value={String(dedicated)} note="Identity reviewed" />
        <Metric label="Register coverage" value={data?.length ? `${Math.round((dedicated / data.length) * 100)}%` : "—"} note={data?.some(a => a.legacy) ? "Legacy rows need review" : "No legacy rows"} />
      </section>

      {isLoading && <div className="grid gap-3"><Skeleton /><Skeleton /><Skeleton /></div>}
      {isError && <Card className="border-destructive/30 bg-destructive/5"><CardContent className="flex items-center justify-between gap-4 py-7"><div><p className="font-medium">The cash register could not be loaded.</p><p className="mt-1 text-sm text-muted-foreground">{errText(error)}</p></div><Button variant="outline" onClick={() => refetch()}><RefreshCw className="mr-2 size-4" />Retry</Button></CardContent></Card>}
      {!isLoading && !isError && accounts.length === 0 && <Card className="border-dashed"><CardContent className="flex flex-col items-center py-16 text-center"><Landmark className="mb-4 size-10 text-primary/50" /><h2 className="font-semibold">No cash accounts in this view</h2><p className="mt-2 max-w-sm text-sm text-muted-foreground">Add an account or review a bank statement. Entity assignment is always explicit.</p><Button className="mt-5" onClick={() => setEditor("new")}><Plus className="mr-2 size-4" />Add first account</Button></CardContent></Card>}
      {!isLoading && !isError && accounts.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="bank-account-sort">Sort by</Label>
        <select id="bank-account-sort" data-testid="bank-account-sort" value={sortBy}
          onChange={event => setSortBy(event.target.value as "holder" | "bank")}
          className="h-9 min-w-44 rounded-md border border-input bg-background px-3 text-sm text-foreground">
          <option value="holder">Account holder</option>
          <option value="bank">Bank</option>
        </select>
      </div>}
      <div className="space-y-7" data-testid="bank-account-groups">
        {accountGroups.map(group => <section key={group.key} aria-label={`${sortBy === "holder" ? "Account holder" : "Bank"}: ${group.label}`} className="space-y-3">
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <h2 className="text-base font-semibold">{group.label}</h2>
            <span className="text-xs text-muted-foreground">{group.accounts.length} {group.accounts.length === 1 ? "account" : "accounts"}</span>
          </div>
          <div className="grid gap-3">
            {group.accounts.map((account, index) => <AccountRow key={account.id} serialNumber={group.firstSerial + index} account={account} privacyMode={privacyMode} onDetail={() => setDetail(account)} onEdit={() => setEditor(account)} onImport={() => { setStatementAccount(account); setImportOpen(true); }} onMove={() => setFdTransfer(account)} onDelete={() => { if (!account.legacy && window.confirm(`Remove ${account.bankName}?`)) remove.mutate(account.id); }} />)}
          </div>
        </section>)}
      </div>
      <BankCashBridge accounts={accounts} onOpen={setDetail} />
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-3.5 text-primary" /> Import statements & transactions retains necessary PDFs privately; verified fully covered copies are removed while history and audit details remain. The separate balance-only review does not retain files.</p>
      <Dialog open={!!editor} onOpenChange={open => !open && setEditor(null)}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{editor === "new" ? "Add bank account" : "Edit bank account"}</DialogTitle><DialogDescription>{editor === "new" ? "Enter verified identity fields and, if available, an opening balance." : "Update verified identity fields or append a dated manual balance correction."}</DialogDescription></DialogHeader>{editor && <AccountForm account={editor === "new" ? undefined : editor} onSaved={onSaved} />}</DialogContent></Dialog>
      <Dialog open={!!detail} onOpenChange={open => !open && setDetail(null)}><DialogContent className="max-h-[90dvh] w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-5xl">{detail && <AccountDetail account={detail} privacyMode={privacyMode} onEdit={() => { setDetail(null); setEditor(detail); }} onImport={() => { setStatementAccount(detail); setDetail(null); setImportOpen(true); }} onMove={() => { setDetail(null); setFdTransfer(detail); }} />}</DialogContent></Dialog>
      <LegacyCashFixedDepositTransfer account={fdTransfer} privacyMode={privacyMode} onClose={() => setFdTransfer(null)} />
      <StatementDialog open={importOpen} account={statementAccount} accounts={data || []} onClose={() => { setImportOpen(false); setStatementAccount(null); }} onDone={() => { setImportOpen(false); setStatementAccount(null); qc.invalidateQueries({ queryKey: ["/api/bank-cash"] }); }} />
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <Card className="bg-card/70"><CardContent className="py-5"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{label}</p><p className="mt-2 font-mono text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted-foreground">{note}</p></CardContent></Card>;
}
function Skeleton() { return <div className="h-28 animate-pulse rounded-xl border border-border/50 bg-muted/40" />; }
function AccountRow({ account, privacyMode, onDetail, onEdit, onImport, onMove, onDelete, serialNumber }: { account: BankCashAccount; privacyMode: boolean; onDetail: () => void; onEdit: () => void; onImport: () => void; onMove: () => void; onDelete: () => void; serialNumber: number }) {
  const accountNumber = account.accountNumber?.trim() || account.accountNumberMasked?.trim();
  const displayedAccountNumber = accountNumber
    ? (privacyMode ? mask(accountNumber) : accountNumber)
    : null;
  return <Card className={account.legacy ? "border-amber-300/60 bg-amber-50/30 dark:bg-amber-950/10" : "transition-shadow hover:shadow-sm"} data-testid={`bank-account-${account.id}`}>
    <CardContent className="flex flex-col gap-5 py-5 md:flex-row md:items-center">
      <AssetSerialNumber number={serialNumber} />
      <div className="flex min-w-0 flex-1 items-start gap-4">
        <div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Landmark className="size-5" /></div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h2 className="truncate font-semibold">{account.bankName}</h2>{account.legacy ? <Badge variant="outline" className="border-amber-400/70 text-amber-700">Legacy row</Badge> : <Badge variant="secondary">Reviewed</Badge>}</div>
          <p className="mt-1 text-sm text-muted-foreground">{account.entityName || "Unassigned"} <span className="px-1 text-border">·</span> {account.accountType === "UNKNOWN" ? "Account type not stated" : account.accountType || "Account type not set"}</p>
          <p className="mt-2 break-all font-mono text-sm font-medium" data-testid="bank-account-number">
            {displayedAccountNumber ? `Account no. ${displayedAccountNumber}` : "Account number not recorded"}
          </p>
          {account.crnMasked && <p className="mt-1 font-mono text-xs text-muted-foreground">CRN {account.crnMasked}</p>}
          {account.legacy && <p className="mt-1 text-xs text-muted-foreground">Needs account identity review</p>}
          {account.hasRetainedStatements && <p className="mt-1 text-xs text-muted-foreground">Statement history retained · edit the account to change its entity</p>}
        </div>
      </div>
      <div className="flex items-center justify-between gap-5 md:justify-end"><div className="text-left md:text-right"><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">Latest balance</p><p className="mt-1 font-mono text-lg font-semibold tabular-nums">{privacyMode ? "••••••" : money(account.latestBalance, account.currency)}</p><p className="text-xs text-muted-foreground">{date(account.balanceDate)}</p></div><div className="flex flex-wrap items-center gap-1"><Button variant="ghost" size="icon" title="View details" onClick={onDetail}><ChevronRight className="size-4" /></Button><Button variant="ghost" size="icon" title={account.legacy ? "Review and convert" : "Edit account"} onClick={onEdit}><Pencil className="size-4" /></Button><Button variant="ghost" size="icon" title="Review latest statement" onClick={onImport}><FileUp className="size-4" /></Button><Button variant="outline" size="sm" title="Move a verified fixed deposit to Fixed Income" onClick={onMove}><Banknote className="mr-1 size-4" />Move FD</Button>{!account.legacy && !account.hasRetainedStatements && <Button variant="ghost" size="icon" title="Remove account" onClick={onDelete}><Trash2 className="size-4 text-destructive" /></Button>}</div></div>
    </CardContent>
  </Card>;
}

function AccountDetail(props: React.ComponentProps<typeof AccountDetailBody>) {
  return <>
    <InvestmentHistoryAccess name={props.account.bankName}>
      <p className="text-sm text-muted-foreground">Bank cash uses dated balance history, not investment XIRR. Review a statement or explicitly save a dated balance correction using the existing controls.</p>
      <AccountDetailBody {...props} />
    </InvestmentHistoryAccess>
    <AccountDetailBody {...props} />
    <BankHistoryDetail account={props.account} />
  </>;
}

function AccountDetailBody({ account, privacyMode, onEdit, onImport, onMove }: { account: BankCashAccount; privacyMode: boolean; onEdit: () => void; onImport: () => void; onMove: () => void }) {
  const { data: detailed } = useQuery<BankCashAccount>({
    queryKey: ["/api/bank-cash", account.id],
    queryFn: () => api.getBankCashAccount(account.id),
    enabled: !account.legacy,
  });
  const current = detailed || account;
  const sourceLabel = (source: string) => ({
    statement_import: "Statement",
    manual_update: "Manual correction",
    manual_opening: "Opening balance",
  }[source] || (source.startsWith('{"kind":"statement_correction",') ? "Reviewed statement correction — original balance retained" : source));
  return <>
    <DialogHeader>
      <div className="flex items-center gap-2">
        <DialogTitle>{current.bankName}</DialogTitle>
        {current.legacy && <Badge variant="outline" className="border-amber-400 text-amber-700">Legacy row</Badge>}
      </div>
      <DialogDescription>{current.entityName || "Unassigned entity"} · {current.currency}</DialogDescription>
    </DialogHeader>
    <div className="space-y-5">
      <div className="rounded-xl bg-primary/5 p-5">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Latest balance</p>
        <p className="mt-2 font-mono text-3xl font-semibold">{privacyMode ? "••••••" : money(current.latestBalance, current.currency)}</p>
        <p className="mt-1 text-xs text-muted-foreground">As of {date(current.balanceDate)} · {current.source ? sourceLabel(current.source) : "Manual register"}</p>
      </div>
      <div className="grid grid-cols-2 gap-4 text-sm">
        <Info label="Account type" value={current.accountType || "Not recorded"} />
        <Info label="Account number" value={privacyMode ? mask(current.accountNumberMasked || current.accountNumber) : current.accountNumber || current.accountNumberMasked || "Not recorded"} />
        <Info label="CRN" value={privacyMode ? mask(current.crnMasked || current.crn) : current.crn || current.crnMasked || "Not recorded"} />
        <Info label="Entity" value={current.entityName || "Not assigned"} />
      </div>
      {current.balanceHistory && current.balanceHistory.length > 0 && <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Balance history</p>
        <div className="max-h-52 divide-y overflow-y-auto rounded-lg border">
          {current.balanceHistory.map(balance => <div key={balance.id} className="flex items-center justify-between gap-4 px-3 py-2.5 text-sm">
            <div><p className="font-medium">{date(balance.balanceDate)}</p><p className="text-xs text-muted-foreground">{sourceLabel(balance.source)}</p></div>
            <p className="font-mono font-semibold tabular-nums">{privacyMode ? "••••••" : money(balance.latestBalance, current.currency)}</p>
          </div>)}
        </div>
      </div>}
      {current.legacy && <div className="flex gap-3 rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <p>This is a legacy cash holding. Review its identity before converting it to a bank account or fixed deposit.</p>
      </div>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onMove}><Banknote className="mr-2 size-4" />Move confirmed FD</Button>
        <Button variant="outline" onClick={onEdit}><Pencil className="mr-2 size-4" />{current.legacy ? "Review / convert" : "Edit account"}</Button>
        <Button onClick={onImport}><FileUp className="mr-2 size-4" />Review statement</Button>
      </div>
    </div>
  </>;
}
function Info({ label, value }: { label: string; value: string }) { return <div><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-words font-medium">{value}</p></div>; }

function AccountForm({ account, onSaved }: { account?: BankCashAccount; onSaved: () => void }) {
  const { toast } = useToast();
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["/api/entities"],
    queryFn: api.getEntities,
    refetchOnMount: "always",
  });
  const [form, setForm] = useState({
    entityId: account?.entityId || "",
    bankName: account?.bankName || "",
    accountType: account?.accountType || "",
    accountNumber: account?.accountNumber || "",
    crn: account?.crn || "",
    currency: account?.currency || "INR",
    openingBalance: account?.latestBalance?.toString() || "",
    balanceDate: account?.balanceDate || "",
  });
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm(f => ({ ...f, [key]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasBalance = form.openingBalance !== "";
    if (hasBalance !== Boolean(form.balanceDate)) {
      toast({
        title: "Complete the balance snapshot",
        description: "Balance and balance date must be supplied together.",
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    try {
      const body: any = {
        entityId: form.entityId,
        bankName: form.bankName,
        accountType: form.accountType || undefined,
        accountNumber: form.accountNumber || null,
        crn: form.crn || null,
        currency: form.currency || "INR",
      };
      const balanceChanged = hasBalance && (
        form.openingBalance !== account?.latestBalance
        || form.balanceDate !== account?.balanceDate
      );
      if (!account || account.legacy) {
        if (hasBalance) {
          body.openingBalance = form.openingBalance;
          body.balanceDate = form.balanceDate;
        }
        if (account?.legacy) body.legacyHoldingId = account.id.replace("legacy:", "");
        await api.createBankCash(body);
      } else {
        if (balanceChanged) {
          body.latestBalance = form.openingBalance;
          body.balanceDate = form.balanceDate;
        }
        await api.updateBankCash(account.id, body);
      }
      toast({ title: account?.legacy ? "Legacy row converted" : account ? "Account updated" : "Account added" });
      onSaved();
    } catch (e) {
      toast({ title: "Could not save account", description: errText(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };
  return <form onSubmit={submit} className="space-y-4"><EntityPicker entities={entities} value={form.entityId} onChange={entityId => setForm(current => ({ ...current, entityId }))} /><p className="text-xs text-muted-foreground">Names from a statement never assign ownership automatically.</p>{account?.hasRetainedStatements && <div className="rounded-md border border-amber-300/70 bg-amber-50 p-3 text-xs text-amber-950">This account has retained statement history. Change its entity here instead of deleting and recreating the account.</div>}<div className="grid gap-4 sm:grid-cols-2"><Field label="Bank name *" value={form.bankName} onChange={set("bankName")} required /><Field label="Account type" value={form.accountType} onChange={set("accountType")} placeholder="Savings, current" /><Field label="Account number" value={form.accountNumber} onChange={set("accountNumber")} /><Field label="CRN" value={form.crn} onChange={set("crn")} /><Field label="Currency *" value={form.currency} onChange={set("currency")} required /><Field label={account ? "Latest balance" : "Opening balance"} value={form.openingBalance} onChange={set("openingBalance")} type="number" step="0.01" /><Field label="Balance date" value={form.balanceDate} onChange={set("balanceDate")} type="date" /></div><Button className="w-full" disabled={saving || !form.entityId}>{saving && <Loader2 className="mr-2 size-4 animate-spin" />}{account?.legacy ? "Convert legacy row" : account ? "Save changes" : "Add account"}</Button></form>;
}
function EntityPicker({ entities, value, onChange }: { entities: Array<{ id: string; name: string }>; value: string; onChange: (id: string) => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const entity = await api.createEntity({ name: trimmed });
      await qc.invalidateQueries({ queryKey: ["/api/entities"] });
      onChange(entity.id);
      setName("");
      setCreating(false);
      toast({ title: "Entity created", description: `${entity.name} is now selected.` });
    } catch (error) {
      toast({ title: "Could not create entity", description: errText(error), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return <div><Label>Entity *</Label><div className="mt-1 flex gap-2"><select required value={value} onChange={event => onChange(event.target.value)} className="flex h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"><option value="">Select verified entity</option>{entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select><Button type="button" variant="outline" onClick={() => setCreating(current => !current)}><Plus className="mr-2 size-4" />New entity</Button></div>{creating && <div className="mt-2 flex gap-2"><Input autoFocus value={name} onChange={event => setName(event.target.value)} placeholder="Exact entity name" onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void create(); } }} /><Button type="button" disabled={busy || !name.trim()} onClick={() => void create()}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}<span className="ml-2">Create</span></Button></div>}</div>;
}
function Field({ label, value, onChange, type = "text", placeholder, required, step }: { label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; type?: string; placeholder?: string; required?: boolean; step?: string }) {
  const id = React.useId();
  return <div><Label htmlFor={id}>{label}</Label><Input id={id} className="mt-1" value={value} onChange={onChange} type={type} step={step ?? (type === "number" ? "any" : undefined)} placeholder={placeholder} required={required} /></div>;
}

function StatementDialog({
  open,
  account,
  accounts,
  onClose,
  onDone,
}: {
  open: boolean;
  account: BankCashAccount | null;
  accounts: BankCashAccount[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["/api/entities"],
    queryFn: api.getEntities,
    refetchOnMount: "always",
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sessionId, setSessionId] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [duplicate, setDuplicate] = useState(false);
  const [recordedBalance, setRecordedBalance] = useState<{ balanceId: string; balanceDate: string; latestBalance: string } | null>(null);
  const [correctionVerified, setCorrectionVerified] = useState(false);
  const [extract, setExtract] = useState<ReviewExtracted>(emptyExtract);
  const correctionNeeded = !!recordedBalance && (recordedBalance.balanceDate !== extract.balanceDate ||
    Number(recordedBalance.latestBalance) !== Number(extract.latestBalance));
  const [entityId, setEntityId] = useState("");
  const [candidateAccountId, setCandidateAccountId] = useState<string | null>(null);
  const [targetAccountId, setTargetAccountId] = useState<string | null>(null);
  const [destinationReviewed, setDestinationReviewed] = useState(false);
  const [statementVerified, setStatementVerified] = useState(false);
  const targetAccount = targetAccountId ? accounts.find(item => item.id === targetAccountId && !item.legacy) : undefined;
  const bankConflict = targetAccount && !reviewedBankLabelMatches(extract.bankName, targetAccount.bankName);
  const bankLabelReviewable = targetAccount && bankLabelHasSupportingIdentity({
    reviewedBankName: extract.bankName, savedBankName: targetAccount.bankName,
    reviewedAccountNumber: extract.accountNumber, savedAccountNumber: targetAccount.accountNumber,
    reviewedOwnerId: entityId, savedOwnerId: targetAccount.entityId,
    reviewedCurrency: extract.currency, savedCurrency: targetAccount.currency,
  });
  const accountConflict = targetAccount && !reviewedBankIdentifierMatches(extract.accountNumber, targetAccount.accountNumber);
  const crnConflict = targetAccount && !reviewedBankIdentifierMatches(extract.crn, targetAccount.crn);
  const currencyConflict = targetAccount && extract.currency?.trim() &&
    targetAccount.currency.toUpperCase() !== extract.currency.trim().toUpperCase();
  const dateConflict = extract.statementStartDate && extract.statementEndDate &&
    extract.statementStartDate > extract.statementEndDate;
  const reviewError = dateConflict ? "Statement start cannot be after statement end."
    : targetAccountId && !targetAccount ? "This account is no longer available. Reopen the review from Bank Cash."
    : bankConflict && !bankLabelReviewable ? "The statement bank differs from the selected account. Check the bank, full account number, owner and currency, or choose the correct existing account. Readable fields are retained."
    : accountConflict ? "The reviewed account number does not match. Check the original statement or choose the right account."
    : crnConflict ? "The reviewed CRN does not match the saved account. Check it against the original statement."
    : currencyConflict ? "The reviewed currency does not match the saved account."
    : targetAccount && entityId !== targetAccount.entityId ? "The owner does not match the saved account."
    : !targetAccount && maskedBankIdentifierSuffix(extract.accountNumber) ? "A masked number cannot identify a new account. Open the existing account or verify the full number first."
    : null;

  const reset = () => {
    setFile(null);
    setPassword("");
    setNeedsPassword(false);
    setBusy(false);
    setSessionId("");
    setWarnings([]);
    setDuplicate(false);
    setRecordedBalance(null);
    setCorrectionVerified(false);
    setExtract(emptyExtract);
    setEntityId(account?.entityId || "");
    setCandidateAccountId(null);
    setTargetAccountId(account && !account.legacy ? account.id : null);
    setDestinationReviewed(Boolean(account && !account.legacy));
    setStatementVerified(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  useEffect(() => {
    if (open) reset();
  }, [open, account?.id]);

  const close = () => {
    reset();
    onClose();
  };

  const parse = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const result = await api.parseBankStatement(file, password || undefined);
      const candidate = accounts.find(item => item.id === result.candidateAccountId && !item.legacy) || null;
      const selectedAccount = account && !account.legacy ? account : null;
      setSessionId(result.sessionId);
      setExtract({
        ...emptyExtract,
        ...result.extracted,
        latestBalance: result.extracted.latestBalance == null ? null : String(result.extracted.latestBalance),
      });
      setWarnings(result.warnings || []);
      setDuplicate(Boolean(result.duplicate));
      setRecordedBalance(result.recordedBalance || null);
      setCorrectionVerified(false);
      setCandidateAccountId(candidate?.id || null);
      setTargetAccountId(selectedAccount?.id || candidate?.id || null);
      setDestinationReviewed(!selectedAccount && !candidate);
      setStatementVerified(false);
      setEntityId(selectedAccount?.entityId || candidate?.entityId || account?.entityId || "");
      setNeedsPassword(false);
    } catch (e: any) {
      if (e.code === "PASSWORD_REQUIRED") setNeedsPassword(true);
      else toast({ title: "Statement could not be read", description: errText(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!destinationReviewed) {
      toast({
        title: "Choose where to save this statement",
        description: "Confirm the exact matched account or choose to create a new account.",
        variant: "destructive",
      });
      return;
    }
    if (reviewError || (targetAccount && !statementVerified) || (correctionNeeded && !correctionVerified)) return;
    if (!sessionId || !entityId || !(targetAccount?.bankName || extract.bankName?.trim()) || !extract.balanceDate || extract.latestBalance == null) {
      toast({
        title: "Complete the review",
        description: "Entity, bank, balance date, and latest balance are required.",
        variant: "destructive",
      });
      return;
    }
    setBusy(true);
    try {
      await api.confirmBankStatement({
        sessionId,
        accountId: targetAccountId || undefined,
        legacyHoldingId: account?.legacy ? account.id.replace("legacy:", "") : undefined,
        entityId,
        bankName: targetAccount?.bankName || extract.bankName!.trim(),
        accountType: targetAccount?.accountType || extract.accountType?.trim() || null,
        accountNumber: targetAccount?.accountNumber || (maskedBankIdentifierSuffix(extract.accountNumber) ? null : extract.accountNumber?.trim() || null),
        crn: targetAccount?.crn || (maskedBankIdentifierSuffix(extract.crn) ? null : extract.crn?.trim() || null),
        currency: targetAccount?.currency || extract.currency?.trim() || "INR",
        balanceDate: extract.balanceDate,
        latestBalance: extract.latestBalance,
        ...(correctionNeeded && recordedBalance ? { correctionReview: recordedBalance } : {}),
      });
      toast({ title: correctionNeeded ? "Reviewed balance correction recorded" : duplicate ? "Statement already recorded" : "Statement reviewed and recorded" });
      onDone();
    } catch (e) {
      toast({ title: "Could not confirm statement", description: errText(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const update = (key: keyof ReviewExtracted, value: string) => {
    setStatementVerified(false);
    setCorrectionVerified(false);
    setExtract(current => ({
      ...current,
      [key]: key === "latestBalance" ? (value === "" ? null : value) : value,
    }));
  };

  const candidateAccount = accounts.find(item => item.id === candidateAccountId);
  const selectedAccount = account && !account.legacy ? account : null;
  const hasDestinationConflict = Boolean(
    selectedAccount
    && candidateAccount
    && selectedAccount.id !== candidateAccount.id,
  );

  const chooseDestination = (destination: BankCashAccount | null) => {
    setTargetAccountId(destination?.id || null);
    setDestinationReviewed(true);
    setStatementVerified(false);
    setCorrectionVerified(false);
    if (destination?.entityId) {
      setEntityId(destination.entityId);
      setExtract(current => ({
        ...current,
        bankName: reviewedBankLabelMatches(current.bankName, destination.bankName) ? destination.bankName : current.bankName,
        currency: current.currency?.trim() || destination.currency,
        accountType: destination.accountType || current.accountType,
      }));
    }
    else if (!account?.entityId) setEntityId("");
  };

  return (
    <Dialog open={open} onOpenChange={value => !value && close()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileUp className="size-5 text-primary" />
            Review bank statement
          </DialogTitle>
          <DialogDescription>
            Nothing is written until you confirm the edited extraction. The uploaded file is processed temporarily and not retained.
          </DialogDescription>
        </DialogHeader>

        {!sessionId ? (
          <div className="space-y-5 py-2">
            <div className="rounded-xl border border-dashed border-primary/40 bg-primary/5 p-7 text-center">
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={event => setFile(event.target.files?.[0] || null)}
              />
              <Button variant="outline" onClick={() => fileRef.current?.click()}>
                <FileUp className="mr-2 size-4" />
                {file?.name || "Choose statement"}
              </Button>
              <p className="mt-3 text-xs text-muted-foreground">
                PDF and statement images are supported. Protected PDFs can be retried with their password.
              </p>
            </div>
            {needsPassword && (
              <div className="rounded-lg border border-amber-300/70 bg-amber-50 p-4">
                <div className="flex gap-2 text-sm font-medium text-amber-900">
                  <KeyRound className="size-4" />
                  This PDF needs a password
                </div>
                <Input
                  className="mt-3 bg-background"
                  type="password"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  placeholder="Enter PDF password"
                />
              </div>
            )}
            <Button className="w-full" disabled={!file || busy} onClick={parse}>
              {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ArrowRight className="mr-2 size-4" />}
              Read statement
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm">
              <span>
                <span className="font-medium">{file?.name}</span>
                <span className="ml-2 text-muted-foreground">· {extract.latestBalance == null || !extract.balanceDate ? "closing balance or date needs manual review" : "review before saving"}</span>
              </span>
              {duplicate
                ? <Badge variant="outline" className="border-amber-400 text-amber-700">Already recorded</Badge>
                : <Badge variant="secondary"><Check className="mr-1 size-3" />No duplicate detected</Badge>}
            </div>

            {(candidateAccount || selectedAccount) && (
              <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
                <div>
                  <p className="text-sm font-semibold">
                    {hasDestinationConflict ? "Account identifiers need your review" : "Choose the statement destination"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Choose the existing account to use its saved details. Verify the balance and date from the full statement; neither will be taken from the saved account.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selectedAccount && (
                    <Button
                      type="button"
                      size="sm"
                      variant={destinationReviewed && targetAccountId === selectedAccount.id ? "default" : "outline"}
                      onClick={() => chooseDestination(selectedAccount)}
                      aria-pressed={destinationReviewed && targetAccountId === selectedAccount.id}
                    >
                      Selected: {selectedAccount.bankName} · {selectedAccount.accountNumberMasked || selectedAccount.crnMasked || "saved account"}
                    </Button>
                  )}
                  {candidateAccount && candidateAccount.id !== selectedAccount?.id && (
                    <Button
                      type="button"
                      size="sm"
                      variant={destinationReviewed && targetAccountId === candidateAccount.id ? "default" : "outline"}
                      onClick={() => chooseDestination(candidateAccount)}
                      aria-pressed={destinationReviewed && targetAccountId === candidateAccount.id}
                    >
                      Exact match: {candidateAccount.bankName} · {candidateAccount.accountNumberMasked || candidateAccount.crnMasked || "saved account"}
                    </Button>
                  )}
                  {!selectedAccount && (
                    <Button
                      type="button"
                      size="sm"
                      variant={destinationReviewed && targetAccountId === null ? "default" : "outline"}
                      onClick={() => chooseDestination(null)}
                    >
                      Create new account
                    </Button>
                  )}
                </div>
              </div>
            )}

            {!candidateAccount && !selectedAccount && (
              <div className="rounded-lg border bg-muted/30 p-4 text-sm">
                No exact account number or CRN match was found. Confirming will create a new account after you assign its entity.
              </div>
            )}

            {warnings.length > 0 && (
              <div className="space-y-2 rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-950">
                <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="size-4" />Review warnings</p>
                {warnings.map((warning, index) => <p key={index} className="pl-6 text-xs">{warning}</p>)}
              </div>
            )}

            <div>
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <EyeOff className="size-4 text-primary" />
                Identity and balance review
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Bank name *" value={extract.bankName || ""} onChange={event => update("bankName", event.target.value)} required />
                <EntityPicker entities={entities} value={entityId} onChange={id => { setEntityId(id); setStatementVerified(false); }} />
                <Field label="Account holder (reference)" value={extract.accountHolder || ""} onChange={event => update("accountHolder", event.target.value)} />
                <Field label="Account type" value={extract.accountType || ""} onChange={event => update("accountType", event.target.value)} />
                <Field label="Account number" value={extract.accountNumber || ""} onChange={event => update("accountNumber", event.target.value)} />
                <Field label="CRN" value={extract.crn || ""} onChange={event => update("crn", event.target.value)} />
                <Field label="Currency *" value={extract.currency || "INR"} onChange={event => update("currency", event.target.value)} required />
                <Field label="Latest balance *" value={extract.latestBalance == null ? "" : String(extract.latestBalance)} onChange={event => update("latestBalance", event.target.value)} type="number" required />
                <Field label="Balance date *" value={extract.balanceDate || ""} onChange={event => update("balanceDate", event.target.value)} type="date" required />
                <Field label="Statement start" value={extract.statementStartDate || ""} onChange={event => update("statementStartDate", event.target.value)} type="date" />
                <Field label="Statement end" value={extract.statementEndDate || ""} onChange={event => update("statementEndDate", event.target.value)} type="date" />
              </div>
            </div>

            {bankConflict && bankLabelReviewable && <p role="status" className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
              The source bank heading “{extract.bankName}” differs from “{targetAccount?.bankName}”.
              The full account number, selected owner and currency match. Confirm below only if this is the same bank account.
              Saving keeps the existing bank name; it does not create or merge accounts.
            </p>}
            {reviewError && <p role="alert" className="text-sm text-destructive">{reviewError}</p>}
            {correctionNeeded && recordedBalance && <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-semibold">Review correction to an already-recorded statement</p>
              <p>Saved: {money(recordedBalance.latestBalance, extract.currency || "INR")} as of {date(recordedBalance.balanceDate)}.</p>
              <p>Corrected: {money(extract.latestBalance, extract.currency || "INR")} as of {date(extract.balanceDate)}.</p>
              <p>This appends a reviewed balance correction to the original account. The original import and balance remain in history; no transactions are created or changed.</p>
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={correctionVerified} onChange={event => setCorrectionVerified(event.target.checked)} />
                I checked both figures and approve this closing balance and date correction.
              </label>
            </div>}
            {targetAccount && destinationReviewed && (
              <label className="flex items-start gap-2 rounded-lg border p-3 text-sm">
                <input type="checkbox" className="mt-1" checked={statementVerified} onChange={event => setStatementVerified(event.target.checked)} />
                I verified the selected account, closing balance and balance date against the complete statement.
                {bankConflict && bankLabelReviewable ? " I also confirm that the different bank heading refers to this same account." : ""}
              </label>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <Button variant="ghost" onClick={reset}>Choose another file</Button>
              <Button disabled={busy || !destinationReviewed || !!reviewError || (!!targetAccount && !statementVerified) || (correctionNeeded && !correctionVerified)} onClick={confirm}>
                {busy && <Loader2 className="mr-2 size-4 animate-spin" />}
                {correctionNeeded ? "Confirm reviewed correction" : "Confirm reviewed balance"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}