import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type BankCashAccount, type BankStatementExtracted } from "@/lib/api";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  const [balanceAccount, setBalanceAccount] = useState<BankCashAccount | null>(null);
  const { data, isLoading, isError, error, refetch } = useQuery<BankCashAccount[]>({ queryKey: ["/api/bank-cash"], queryFn: api.getBankCash });
  useEffect(() => {
    if (!data) return;
    const params = new URLSearchParams(window.location.search);
    const upload = params.get("upload");
    const balance = params.get("balance");
    if (upload) {
      setStatementAccount(data.find(account => account.id === upload) || null);
      setImportOpen(true);
    } else if (balance) {
      setBalanceAccount(data.find(account => account.id === balance && !account.legacy) || null);
    }
    if (upload || balance) window.history.replaceState({}, "", window.location.pathname);
  }, [data]);
  const accounts = useMemo(() => (data || []).filter(a => filter.matchesId(a.entityId) && filter.matchesName(a.entityName)), [data, filter]);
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
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">A considered view of cash held across the family. Account identity stays private until you choose to reveal it.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => { setStatementAccount(null); setImportOpen(true); }}><UploadCloud className="mr-2 size-4" />Review statement</Button>
          <Button onClick={() => setEditor("new")}><Plus className="mr-2 size-4" />Add account</Button>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        <Metric label="Latest cash balance" value={privacyMode ? "••••••" : totalLabel} note={`${accounts.length} visible ${accounts.length === 1 ? "account" : "accounts"}`} />
        <Metric label="Dedicated accounts" value={String(dedicated)} note="Identity reviewed" />
        <Metric label="Register coverage" value={data?.length ? `${Math.round((dedicated / data.length) * 100)}%` : "—"} note={data?.some(a => a.legacy) ? "Legacy rows need review" : "No legacy rows"} />
      </section>

      <Card className="border-primary/20 bg-primary/[0.035]">
        <CardContent className="flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold">Weekly balance evidence</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Record one explicitly dated balance per account each week, or upload that account's statement. Reconciliation uses the latest balance on or before each boundary and marks evidence older than 7 days as stale.</p>
          </div>
          <Button variant="outline" onClick={() => { setStatementAccount(null); setImportOpen(true); }}><FileUp className="mr-2 size-4" />Upload statement</Button>
        </CardContent>
      </Card>

      {isLoading && <div className="grid gap-3"><Skeleton /><Skeleton /><Skeleton /></div>}
      {isError && <Card className="border-destructive/30 bg-destructive/5"><CardContent className="flex items-center justify-between gap-4 py-7"><div><p className="font-medium">The cash register could not be loaded.</p><p className="mt-1 text-sm text-muted-foreground">{errText(error)}</p></div><Button variant="outline" onClick={() => refetch()}><RefreshCw className="mr-2 size-4" />Retry</Button></CardContent></Card>}
      {!isLoading && !isError && accounts.length === 0 && <Card className="border-dashed"><CardContent className="flex flex-col items-center py-16 text-center"><Landmark className="mb-4 size-10 text-primary/50" /><h2 className="font-semibold">No cash accounts in this view</h2><p className="mt-2 max-w-sm text-sm text-muted-foreground">Add an account or review a bank statement. Entity assignment is always explicit.</p><Button className="mt-5" onClick={() => setEditor("new")}><Plus className="mr-2 size-4" />Add first account</Button></CardContent></Card>}
      <div className="grid gap-3">
        {accounts.map(account => <AccountRow key={account.id} account={account} privacyMode={privacyMode} onDetail={() => setDetail(account)} onEdit={() => setEditor(account)} onBalance={() => setBalanceAccount(account)} onImport={() => { setStatementAccount(account); setImportOpen(true); }} onDelete={() => { if (!account.legacy && window.confirm(`Remove ${account.bankName}?`)) remove.mutate(account.id); }} />)}
      </div>
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-3.5 text-primary" /> Only reviewed statements update balances. Uploaded files are not retained.</p>
      <Dialog open={!!editor} onOpenChange={open => !open && setEditor(null)}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{editor === "new" ? "Add bank account" : "Edit bank account"}</DialogTitle><DialogDescription>{editor === "new" ? "Enter verified identity fields and, if available, an opening balance." : "Update verified identity fields or append a dated manual balance correction."}</DialogDescription></DialogHeader>{editor && <AccountForm account={editor === "new" ? undefined : editor} onSaved={onSaved} />}</DialogContent></Dialog>
      <Dialog open={!!detail} onOpenChange={open => !open && setDetail(null)}><DialogContent className="sm:max-w-lg">{detail && <AccountDetail account={detail} privacyMode={privacyMode} onEdit={() => { setDetail(null); setEditor(detail); }} onImport={() => { setStatementAccount(detail); setDetail(null); setImportOpen(true); }} />}</DialogContent></Dialog>
      <StatementDialog open={importOpen} account={statementAccount} accounts={data || []} onClose={() => { setImportOpen(false); setStatementAccount(null); }} onDone={() => { setImportOpen(false); setStatementAccount(null); qc.invalidateQueries({ queryKey: ["/api/bank-cash"] }); }} />
      <WeeklyBalanceDialog account={balanceAccount} onClose={() => setBalanceAccount(null)} onDone={() => { setBalanceAccount(null); qc.invalidateQueries({ queryKey: ["/api/bank-cash"] }); }} />
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <Card className="bg-card/70"><CardContent className="py-5"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{label}</p><p className="mt-2 font-mono text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted-foreground">{note}</p></CardContent></Card>;
}
function Skeleton() { return <div className="h-28 animate-pulse rounded-xl border border-border/50 bg-muted/40" />; }
function AccountRow({ account, privacyMode, onDetail, onEdit, onBalance, onImport, onDelete }: { account: BankCashAccount; privacyMode: boolean; onDetail: () => void; onEdit: () => void; onBalance: () => void; onImport: () => void; onDelete: () => void }) {
  const hasEvidence = Boolean(account.balanceHistory?.length || account.latestBalance != null);
  return <Card className={account.legacy ? "border-amber-300/60 bg-amber-50/30 dark:bg-amber-950/10" : "transition-shadow hover:shadow-sm"} data-testid={`bank-account-${account.id}`}>
    <CardContent className="flex flex-col gap-5 py-5 md:flex-row md:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-4"><div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Landmark className="size-5" /></div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="truncate font-semibold">{account.bankName}</h2>{account.legacy ? <Badge variant="outline" className="border-amber-400/70 text-amber-700">Legacy row</Badge> : <Badge variant="secondary">Reviewed</Badge>}</div><p className="mt-1 text-sm text-muted-foreground">{account.entityName || "Unassigned"} <span className="px-1 text-border">·</span> {account.accountType || "Account type not set"}</p><p className="mt-2 font-mono text-xs text-muted-foreground">{account.legacy ? "Needs account identity review" : (account.accountNumberMasked || mask(account.accountNumber, "Account number not recorded"))}{account.crnMasked && <span className="ml-3">CRN {account.crnMasked}</span>}</p></div></div>
      <div className="flex items-center justify-between gap-5 md:justify-end"><div className="text-left md:text-right"><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">Latest balance</p><p className="mt-1 font-mono text-lg font-semibold tabular-nums">{privacyMode ? "••••••" : money(account.latestBalance, account.currency)}</p><p className="text-xs text-muted-foreground">{date(account.balanceDate)}</p></div><div className="flex flex-wrap items-center justify-end gap-1">{!account.legacy && <Button variant="outline" size="sm" title="Enter this week's dated balance" onClick={onBalance}><Plus className="mr-1.5 size-3.5" />Weekly balance</Button>}<Button variant="ghost" size="icon" title="View details" onClick={onDetail}><ChevronRight className="size-4" /></Button><Button variant="ghost" size="icon" title={account.legacy ? "Review and convert" : "Edit account"} onClick={onEdit}><Pencil className="size-4" /></Button><Button variant="ghost" size="icon" title="Upload statement for this account" onClick={onImport}><FileUp className="size-4" /></Button>{!account.legacy && <Button variant="ghost" size="icon" disabled={hasEvidence} title={hasEvidence ? "Balance or statement evidence is append-only; add a dated correction instead." : "Remove empty erroneous account"} onClick={onDelete}><Trash2 className="size-4 text-destructive" /></Button>}</div></div>
    </CardContent>
  </Card>;
}

function AccountDetail({ account, privacyMode, onEdit, onImport }: { account: BankCashAccount; privacyMode: boolean; onEdit: () => void; onImport: () => void }) {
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
  }[source] || source);
  return <><DialogHeader><div className="flex items-center gap-2"><DialogTitle>{current.bankName}</DialogTitle>{current.legacy && <Badge variant="outline" className="border-amber-400 text-amber-700">Legacy row</Badge>}</div><DialogDescription>{current.entityName || "Unassigned entity"} · {current.currency}</DialogDescription></DialogHeader><div className="space-y-5"><div className="rounded-xl bg-primary/5 p-5"><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Latest balance</p><p className="mt-2 font-mono text-3xl font-semibold">{privacyMode ? "••••••" : money(current.latestBalance, current.currency)}</p><p className="mt-1 text-xs text-muted-foreground">As of {date(current.balanceDate)} · {current.source ? sourceLabel(current.source) : "Manual register"}</p></div><div className="grid grid-cols-2 gap-4 text-sm"><Info label="Account type" value={current.accountType || "Not recorded"} /><Info label="Account number" value={privacyMode ? mask(current.accountNumberMasked || current.accountNumber) : current.accountNumber || current.accountNumberMasked || "Not recorded"} /><Info label="CRN" value={privacyMode ? mask(current.crnMasked || current.crn) : current.crn || current.crnMasked || "Not recorded"} /><Info label="Entity" value={current.entityName || "Not assigned"} /></div>{current.balanceHistory && current.balanceHistory.length > 0 && <div><p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Balance history</p><div className="max-h-52 divide-y overflow-y-auto rounded-lg border">{current.balanceHistory.map(balance => <div key={balance.id} className="flex items-center justify-between gap-4 px-3 py-2.5 text-sm"><div><p className="font-medium">{date(balance.balanceDate)}</p><p className="text-xs text-muted-foreground">{sourceLabel(balance.source)}</p></div><p className="font-mono font-semibold tabular-nums">{privacyMode ? "••••••" : money(balance.latestBalance, current.currency)}</p></div>)}</div></div>}{current.legacy && <div className="flex gap-3 rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" /><p>This is a legacy cash holding. Review it to assign a verified entity and account identity; do not treat missing fields as complete.</p></div>}<div className="flex justify-end gap-2"><Button variant="outline" onClick={onEdit}><Pencil className="mr-2 size-4" />{current.legacy ? "Review / convert" : "Edit account"}</Button><Button onClick={onImport}><FileUp className="mr-2 size-4" />Review statement</Button></div></div></>;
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
    openingBalance: "",
    balanceDate: "",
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
      if (!account || account.legacy) {
        if (hasBalance) {
          body.openingBalance = form.openingBalance;
          body.balanceDate = form.balanceDate;
        }
        if (account?.legacy) body.legacyHoldingId = account.id.replace("legacy:", "");
        await api.createBankCash(body);
      } else {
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
  return <form onSubmit={submit} className="space-y-4"><div><Label>Entity *</Label><select required value={form.entityId} onChange={set("entityId")} className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">Select verified entity</option>{entities.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select><p className="mt-1 text-xs text-muted-foreground">Names from a statement never assign ownership automatically.</p></div><div className="grid gap-4 sm:grid-cols-2"><Field label="Bank name *" value={form.bankName} onChange={set("bankName")} required /><Field label="Account type" value={form.accountType} onChange={set("accountType")} placeholder="Savings, current" /><Field label="Account number" value={form.accountNumber} onChange={set("accountNumber")} /><Field label="CRN" value={form.crn} onChange={set("crn")} /><Field label="Currency *" value={form.currency} onChange={set("currency")} required />{(!account || account.legacy) && <><Field label="Opening balance" value={form.openingBalance} onChange={set("openingBalance")} type="number" step="0.01" /><Field label="Balance date" value={form.balanceDate} onChange={set("balanceDate")} type="date" /></>}</div>{account && !account.legacy && <p className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">Account identity changes do not alter balance history. Use <strong>Weekly balance</strong> on the account row for a new dated observation.</p>}<Button className="w-full" disabled={saving || !form.entityId}>{saving && <Loader2 className="mr-2 size-4 animate-spin" />}{account?.legacy ? "Convert legacy row" : account ? "Save changes" : "Add account"}</Button></form>;
}
function Field({ label, value, onChange, type = "text", placeholder, required, step }: { label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; type?: string; placeholder?: string; required?: boolean; step?: string }) { return <div><Label>{label}</Label><Input className="mt-1" value={value} onChange={onChange} type={type} step={step ?? (type === "number" ? "any" : undefined)} placeholder={placeholder} required={required} /></div>; }

function WeeklyBalanceDialog({ account, onClose, onDone }: { account: BankCashAccount | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [balanceDate, setBalanceDate] = useState("");
  const [latestBalance, setLatestBalance] = useState("");
  const mutation = useMutation({
    mutationFn: () => api.updateBankCash(account!.id, {
      entityId: account!.entityId!,
      bankName: account!.bankName,
      currency: account!.currency,
      latestBalance,
      balanceDate,
    }),
    onSuccess: () => {
      toast({ title: "Weekly balance recorded", description: "The existing balance history remains unchanged." });
      onDone();
    },
    onError: (error) => toast({ title: "Could not record balance", description: errText(error), variant: "destructive" }),
  });
  useEffect(() => {
    if (!account) return;
    setBalanceDate(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
    setLatestBalance("");
  }, [account?.id]);
  return <Dialog open={!!account} onOpenChange={open => !open && onClose()}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Enter weekly balance</DialogTitle><DialogDescription>Add an explicit dated observation for this account. Earlier reconciled balances are never overwritten.</DialogDescription></DialogHeader>{account && <form className="space-y-4" onSubmit={event => { event.preventDefault(); mutation.mutate(); }}><div className="rounded-lg bg-muted/40 p-3"><p className="text-sm font-semibold">{account.bankName}</p><p className="text-xs text-muted-foreground">{account.entityName || "Unassigned"} · {account.accountNumberMasked || account.crnMasked || "Saved account"} · {account.currency}</p></div><Field label="Balance date *" value={balanceDate} onChange={event => setBalanceDate(event.target.value)} type="date" required /><Field label={`Balance (${account.currency}) *`} value={latestBalance} onChange={event => setLatestBalance(event.target.value)} type="number" step="0.01" required /><p className="text-xs text-muted-foreground">For dependable weekly reconciliation, enter a balance no more than 7 days apart.</p><div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={mutation.isPending || !balanceDate || latestBalance === ""}>{mutation.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}Record dated balance</Button></div></form>}</DialogContent></Dialog>;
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
  const [extract, setExtract] = useState<ReviewExtracted>(emptyExtract);
  const [entityId, setEntityId] = useState("");
  const [candidateAccountId, setCandidateAccountId] = useState<string | null>(null);
  const [targetAccountId, setTargetAccountId] = useState<string | null>(null);
  const [destinationReviewed, setDestinationReviewed] = useState(false);

  const reset = () => {
    setFile(null);
    setPassword("");
    setNeedsPassword(false);
    setBusy(false);
    setSessionId("");
    setWarnings([]);
    setDuplicate(false);
    setExtract(emptyExtract);
    setEntityId(account?.entityId || "");
    setCandidateAccountId(null);
    setTargetAccountId(account && !account.legacy ? account.id : null);
    setDestinationReviewed(Boolean(account && !account.legacy));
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
      const hasConflict = Boolean(selectedAccount && candidate && selectedAccount.id !== candidate.id);

      setSessionId(result.sessionId);
      setExtract({
        ...emptyExtract,
        ...result.extracted,
        latestBalance: result.extracted.latestBalance == null ? null : String(result.extracted.latestBalance),
      });
      setWarnings(result.warnings || []);
      setDuplicate(Boolean(result.duplicate));
      setCandidateAccountId(candidate?.id || null);
      setTargetAccountId(selectedAccount?.id || candidate?.id || null);
      setDestinationReviewed(!selectedAccount && !candidate);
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
    if (!sessionId || !entityId || !extract.bankName || !extract.balanceDate || extract.latestBalance == null) {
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
        entityId,
        bankName: extract.bankName,
        accountType: extract.accountType,
        accountNumber: extract.accountNumber,
        crn: extract.crn,
        currency: extract.currency || "INR",
        balanceDate: extract.balanceDate,
        latestBalance: extract.latestBalance,
      });
      toast({ title: duplicate ? "Statement already recorded" : "Statement reviewed and recorded" });
      onDone();
    } catch (e) {
      toast({ title: "Could not confirm statement", description: errText(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const update = (key: keyof ReviewExtracted, value: string) => {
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
    if (destination?.entityId) setEntityId(destination.entityId);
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
            {account && !account.legacy && <div className="rounded-lg border bg-muted/40 p-3"><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Statement destination</p><p className="mt-1 text-sm font-semibold">{account.bankName}</p><p className="text-xs text-muted-foreground">{account.entityName || "Unassigned"} · {account.accountNumberMasked || account.crnMasked || "Saved account"}</p></div>}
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
                <span className="ml-2 text-muted-foreground">· extraction ready to review</span>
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
                    Existing accounts are updated only after you choose one here.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selectedAccount && (
                    <Button
                      type="button"
                      size="sm"
                      variant={destinationReviewed && targetAccountId === selectedAccount.id ? "default" : "outline"}
                      onClick={() => chooseDestination(selectedAccount)}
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
                <div>
                  <Label>Assign entity *</Label>
                  <select required value={entityId} onChange={event => setEntityId(event.target.value)} className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                    <option value="">Select verified entity</option>
                    {entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
                  </select>
                </div>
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

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <Button variant="ghost" onClick={reset}>Choose another file</Button>
              <Button disabled={busy || !destinationReviewed} onClick={confirm}>
                {busy && <Loader2 className="mr-2 size-4 animate-spin" />}
                Confirm reviewed balance
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}