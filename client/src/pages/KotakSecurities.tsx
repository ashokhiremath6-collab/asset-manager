import React, { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { useToast } from "@/hooks/use-toast";
import { canWrite } from "@/components/CasStatementVault";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, Check, CircleHelp,
  Clock3, Ellipsis, Landmark, Loader2, Plus, RefreshCw, ShieldCheck, Wallet,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  brokerOpeningSchema, brokerTransferSchema, moneyPaise, paiseMoney,
  type BrokerAccountView, type BrokerCashView, type BrokerMovement,
} from "@shared/broker-cash";

type Entity = { id: string; name: string };
type OpeningRow = { entityId: string; tradingCode: string; openingDate: string; openingBalance: string; includeManualTrades: boolean };
const DEFAULT_OPENING_DATE = "2026-11-16";
const formatDate = (value: string) => value ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(`${value.slice(0, 10)}T00:00:00`)) : "—";
const formatMoney = (value: string, masked: boolean) => {
  if (masked) return "••••••";
  try {
    const amount = moneyPaise(value);
    const negative = amount < 0n;
    const absolute = negative ? -amount : amount;
    const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(absolute / 100n));
    const fraction = absolute % 100n;
    return `${negative ? "−" : ""}₹${whole}${fraction ? `.${String(fraction).padStart(2, "0")}` : ""}`;
  } catch {
    return "Unavailable";
  }
};
const errorText = (error: unknown) => error instanceof Error ? error.message : "The request failed. No changes were confirmed.";
const movementLabel = (movement: BrokerMovement) => {
  if (movement.reversalOf) return `Reversal · ${movement.description}`;
  const labels: Record<string, string> = {
    OPENING: "Opening balance",
    TRADE: "Trade",
    TRANSFER: "Cash transfer",
    TRANSFER_REVERSAL: "Transfer reversal",
  };
  return labels[movement.source] || movement.description || movement.source;
};
const signedAmount = (value: string) => {
  try {
    const n = moneyPaise(value);
    return `${n > 0n ? "+" : ""}${formatMoney(value, false)}`;
  } catch {
    return "Unavailable";
  }
};
const creditDebit = (value: string) => {
  try {
    const amount = moneyPaise(value);
    return amount < 0n ? "DR" : "CR";
  } catch {
    return "—";
  }
};
const normalizeBrokerBalance = (input: string) => {
  let value = input.trim().replace(/[₹,\s]/g, "");
  const debit = /DR$/i.test(value) || /^DR/i.test(value);
  const credit = /CR$/i.test(value) || /^CR/i.test(value);
  value = value.replace(/^(?:CR|DR)/i, "").replace(/(?:CR|DR)$/i, "");
  const parenthesized = /^\(.*\)$/.test(value);
  value = value.replace(/^\(|\)$/g, "");
  if (!/^-?\d{1,13}(?:\.\d{1,2})?$/.test(value)) return input.trim();
  const magnitude = value.replace(/^-/, "");
  if (debit || parenthesized) return `-${magnitude}`;
  if (credit) return magnitude;
  return value;
};

function blankOpening(): OpeningRow {
  return { entityId: "", tradingCode: "", openingDate: DEFAULT_OPENING_DATE, openingBalance: "", includeManualTrades: true };
}

export default function KotakSecurities() {
  const client = useQueryClient();
  const { toast } = useToast();
  const { privacyMode } = usePrivacy();
  const entityFilter = useEntityFilter();
  const [setupOpen, setSetupOpen] = useState(false);
  const [transferAccount, setTransferAccount] = useState<BrokerAccountView | null>(null);
  const [reverseTarget, setReverseTarget] = useState<{ account: BrokerAccountView; movement: BrokerMovement } | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseRequestId, setReverseRequestId] = useState(() => crypto.randomUUID());
  const { data: workspace, isLoading: roleLoading } = useQuery<{ myRole?: string }>({ queryKey: ["/api/workspace/members"] });
  const writable = canWrite(workspace?.myRole);
  const owner = (workspace?.myRole || "").toLowerCase() === "owner";
  const { data, isLoading, isError, error, refetch } = useQuery<BrokerCashView>({
    queryKey: ["/api/kotak-securities"],
    queryFn: api.getKotakSecurities,
  });
  const { data: entities, isLoading: entitiesLoading, isError: entitiesError } = useQuery<Entity[]>({
    queryKey: ["/api/entities"],
    queryFn: api.getEntities,
    refetchOnMount: "always",
  });

  const accounts = useMemo(() => (data?.accounts || []).filter(account =>
    entityFilter.matchesId(account.entityId) && entityFilter.matchesName(account.entityName)
  ), [data, entityFilter]);
  const accountTotal = useMemo(() => accounts.reduce((sum, account) => sum + moneyPaise(account.balance), 0n), [accounts]);
  const banks = useMemo(() => (data?.banks || []).filter(bank =>
    bank.currency === "INR" && entityFilter.matchesId(bank.entityId)
  ), [data, entityFilter]);
  const bankTotal = useMemo(() => banks.reduce((sum, bank) => sum + moneyPaise(bank.balance), 0n), [banks]);

  const invalidateFinancialViews = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["/api/kotak-securities"] }),
      client.invalidateQueries({ queryKey: ["/api/bank-cash"] }),
      client.invalidateQueries({ queryKey: ["/api/dashboard"] }),
      client.invalidateQueries({ queryKey: ["/api/portfolios"] }),
      client.invalidateQueries({ queryKey: ["/api/trade-transactions"] }),
      client.invalidateQueries({ queryKey: ["/api/family-summary"] }),
    ]);
  };
  const saveOpening = useMutation({
    mutationFn: api.openKotakSecurities,
    onSuccess: async result => {
      client.setQueryData(["/api/kotak-securities"], result);
      await invalidateFinancialViews();
      setSetupOpen(false);
      toast({ title: "Opening balances saved", description: "These opening balances are now locked." });
    },
    onError: error => toast({ title: "Could not save opening balances", description: errorText(error), variant: "destructive" }),
  });
  const saveTransfer = useMutation({
    mutationFn: api.createKotakTransfer,
    onSuccess: async result => {
      client.setQueryData(["/api/kotak-securities"], result);
      await invalidateFinancialViews();
      setTransferAccount(null);
      toast({ title: "Transfer recorded" });
    },
    onError: error => toast({ title: "Transfer was not saved", description: `${errorText(error)} You can retry this same request safely; it will not be replayed automatically.`, variant: "destructive" }),
  });
  const reverseTransfer = useMutation({
    mutationFn: ({ id, requestId, reason }: { id: string; requestId: string; reason: string }) =>
      api.reverseKotakTransfer(id, { requestId, reason }),
    onSuccess: async result => {
      client.setQueryData(["/api/kotak-securities"], result);
      await invalidateFinancialViews();
      setReverseTarget(null);
      setReverseReason("");
      setReverseRequestId(crypto.randomUUID());
      toast({ title: "Transfer reversed", description: "Both broker and bank sides have been reversed." });
    },
    onError: error => toast({ title: "Could not reverse transfer", description: `${errorText(error)} Correct the issue and retry with the same request.`, variant: "destructive" }),
  });

  const openSetup = () => {
    if (!writable || roleLoading || entitiesError) return;
    setSetupOpen(true);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6" data-testid="page-kotak-securities">
      <header className="flex flex-col gap-4 border-b border-border/70 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-primary"><Wallet className="size-4" /> Cash register</div>
          <h1 className="text-3xl font-semibold tracking-tight">Kotak Securities</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Daily broker cash by trading account. Transfers record both sides, with a clear audit trail.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => refetch()} disabled={isLoading}><RefreshCw className="mr-2 size-4" />Refresh</Button>
          {accounts.length === 0 && <Button onClick={openSetup} disabled={!writable || roleLoading || entitiesLoading || entitiesError}><Plus className="mr-2 size-4" />Set up accounts</Button>}
        </div>
      </header>

      <div className="rounded-lg border border-primary/20 bg-primary/[0.035] px-4 py-3 text-sm leading-6 text-muted-foreground">
        <p><strong className="text-foreground">Opening balance rule.</strong> The opening balance includes all trades dated through its opening date. Only later-dated trades change broker cash.</p>
        <p className="mt-1">Manual INR Direct Stocks trades for an entity use Kotak when enabled below. Imported trades must identify Kotak as the broker.</p>
      </div>

      {privacyMode && <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-muted-foreground"><ShieldCheck className="size-4 text-primary" />Privacy mode is on. Broker and bank balances are hidden.</div>}
      <section className="grid gap-3 sm:grid-cols-2">
        <Summary label="Kotak broker cash" value={formatMoney(paiseMoney(accountTotal), privacyMode)} note={`${accounts.length} visible trading ${accounts.length === 1 ? "account" : "accounts"}`} icon={<Banknote className="size-4" />} />
        <Summary label="Linked INR bank cash" value={formatMoney(paiseMoney(bankTotal), privacyMode)} note={`${banks.length} eligible bank ${banks.length === 1 ? "account" : "accounts"}`} icon={<Landmark className="size-4" />} />
      </section>

      {isLoading && <div className="grid gap-3">{[1, 2, 3].map(item => <div key={item} className="h-28 animate-pulse rounded-xl border bg-muted/30" />)}</div>}
      {isError && <Card className="border-destructive/30"><CardContent className="flex flex-col justify-between gap-4 py-6 sm:flex-row sm:items-center"><div><p className="font-medium">Kotak cash could not be loaded.</p><p className="mt-1 text-sm text-muted-foreground">{errorText(error)}</p></div><Button variant="outline" onClick={() => refetch()}><RefreshCw className="mr-2 size-4" />Retry</Button></CardContent></Card>}
      {!isLoading && !isError && accounts.length === 0 && <Card className="border-dashed"><CardContent className="flex flex-col items-center py-14 text-center"><Banknote className="mb-4 size-9 text-primary/60" /><h2 className="font-semibold">No Kotak accounts in this view</h2><p className="mt-2 max-w-md text-sm text-muted-foreground">Add reviewed opening balances for one or more entities. The opening is saved once and cannot be edited later.</p>{data?.accounts.length ? <p className="mt-2 text-xs text-muted-foreground">Accounts exist outside the current entity filter.</p> : null}<Button className="mt-5" onClick={openSetup} disabled={!writable || roleLoading || entitiesLoading || entitiesError}><Plus className="mr-2 size-4" />Add first account</Button>{!writable && !roleLoading && <p className="mt-3 text-xs text-muted-foreground">Your workspace role is read-only for this register.</p>}</CardContent></Card>}
      {!isLoading && !isError && accounts.length > 0 && <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-semibold">Trading accounts</h2><p className="text-sm text-muted-foreground">Balance includes opening cash and all recorded later movements.</p></div>
          <Button onClick={openSetup} disabled={!writable || roleLoading || entitiesLoading || entitiesError}><Plus className="mr-2 size-4" />Add account</Button>
        </div>
        {accounts.map(account => <AccountCard
          key={account.id}
          account={account}
          masked={privacyMode}
          writable={writable}
          owner={owner}
          onTransfer={() => setTransferAccount(account)}
          onReverse={movement => { setReverseTarget({ account, movement }); setReverseReason(""); setReverseRequestId(crypto.randomUUID()); }}
        />)}
      </div>}

      {!roleLoading && !writable && accounts.length > 0 && <p className="text-xs text-muted-foreground">Your workspace role is read-only for this register.</p>}
      {(entitiesError || !entities && !entitiesLoading) && <p role="alert" className="text-sm text-destructive">Entity choices could not be loaded. Account setup is unavailable; retry the page after checking the connection.</p>}

      <OpeningDialog open={setupOpen} entities={entities || []} entitiesLoading={entitiesLoading} onClose={() => setSetupOpen(false)} onSave={body => saveOpening.mutate(body)} saving={saveOpening.isPending} />
      {transferAccount && <TransferDialog
        account={transferAccount}
        banks={banks.filter(bank => bank.entityId === transferAccount.entityId)}
        masked={privacyMode}
        saving={saveTransfer.isPending}
        onClose={() => setTransferAccount(null)}
        onSave={body => saveTransfer.mutate(body)}
      />}
      <Dialog open={!!reverseTarget} onOpenChange={open => { if (!open && !reverseTransfer.isPending) setReverseTarget(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Reverse this transfer?</DialogTitle><DialogDescription>Reversal posts linked offsetting entries to both broker cash and the bank ledger. The original transfer remains in history.</DialogDescription></DialogHeader>
          {reverseTarget && <div className="space-y-4">
            <div className="rounded-lg border bg-muted/20 p-3 text-sm"><p className="font-medium">{reverseTarget.account.entityName} · {reverseTarget.account.tradingCode}</p><p className="mt-1 text-muted-foreground">{formatDate(reverseTarget.movement.date)} · {reverseTarget.movement.description} · {privacyMode ? "••••••" : signedAmount(reverseTarget.movement.amount)}</p></div>
            <div><Label htmlFor="reverse-reason">Reason *</Label><Input id="reverse-reason" className="mt-1" value={reverseReason} onChange={event => { setReverseReason(event.target.value); setReverseRequestId(crypto.randomUUID()); }} placeholder="Why is this transfer being reversed?" /></div>
            {reverseTransfer.isError && <p role="alert" className="text-sm text-destructive">{errorText(reverseTransfer.error)} Retry will use this same request identifier.</p>}
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setReverseTarget(null)} disabled={reverseTransfer.isPending}>Cancel</Button><Button variant="destructive" disabled={reverseReason.trim().length < 5 || reverseTransfer.isPending} onClick={() => reverseTransfer.mutate({ id: reverseTarget.movement.id, requestId: reverseRequestId, reason: reverseReason.trim() })}>{reverseTransfer.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}Reverse both sides</Button></div>
          </div>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Summary({ label, value, note, icon }: { label: string; value: string; note: string; icon: React.ReactNode }) {
  return <Card className="bg-card/70"><CardContent className="flex items-start justify-between py-5"><div><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">{label}</p><p className="mt-2 font-mono text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted-foreground">{note}</p></div><div className="rounded-md bg-primary/10 p-2 text-primary">{icon}</div></CardContent></Card>;
}

function AccountCard({ account, masked, writable, owner, onTransfer, onReverse }: {
  account: BrokerAccountView; masked: boolean; writable: boolean; owner: boolean;
  onTransfer: () => void; onReverse: (movement: BrokerMovement) => void;
}) {
  const reversedIds = new Set(account.movements.map(movement => movement.reversalOf).filter((id): id is string => Boolean(id)));
  return <Card className="overflow-hidden" data-testid={`kotak-account-${account.id}`}>
    <CardHeader className="flex flex-col gap-4 space-y-0 pb-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <div className="mt-0.5 rounded-lg bg-primary/10 p-2.5 text-primary"><Banknote className="size-5" /></div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><CardTitle className="text-base">{account.tradingCode}</CardTitle><Badge variant="secondary">Kotak</Badge></div>
          <p className="mt-1 text-sm text-muted-foreground">Owner: {account.entityName}</p>
          <p className="mt-2 text-xs text-muted-foreground">Opening date {formatDate(account.openingDate)} · {account.includeManualTrades ? "Manual Direct Stocks routed here" : "Manual trade routing off"}</p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-4 sm:justify-end">
        <div className="sm:text-right"><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">Broker cash · {creditDebit(account.balance)}</p><p className="mt-1 font-mono text-xl font-semibold tabular-nums">{formatMoney(account.balance, masked)}</p><p className="text-xs text-muted-foreground">Opening {creditDebit(account.openingBalance)} {formatMoney(account.openingBalance, masked)}</p></div>
        <Button onClick={onTransfer} disabled={!writable}><ArrowUpRight className="mr-2 size-4" />Transfer</Button>
      </div>
    </CardHeader>
    {account.issues.length > 0 && <div className="mx-6 mb-4 rounded-md border border-amber-400/60 bg-amber-50/60 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/20 dark:text-amber-100"><p className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4" />Review needed</p><ul className="mt-1 list-inside list-disc text-xs">{account.issues.map((issue, index) => <li key={`${index}-${issue}`}>{issue}</li>)}</ul></div>}
    <div className="border-t bg-muted/[0.12] px-5 py-3">
      <div className="mb-2 flex items-center justify-between gap-3"><p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><Clock3 className="size-3.5" /> Cash history</p><span className="text-xs text-muted-foreground">{account.movements.length} entries</span></div>
      {account.movements.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">No movements recorded.</p> : <div className="divide-y rounded-lg border bg-background">
        {[...account.movements].sort((a, b) => b.date.localeCompare(a.date)).map((movement, index) => {
          const canReverse = owner && movement.source === "TRANSFER" && !movement.reversalOf && !reversedIds.has(movement.id);
          const isCredit = (() => { try { return moneyPaise(movement.amount) >= 0n; } catch { return false; } })();
          return <div key={`${movement.id}-${index}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 text-sm">
            <div className={`flex size-7 shrink-0 items-center justify-center rounded-full ${isCredit ? "bg-emerald-500/10 text-emerald-700" : "bg-rose-500/10 text-rose-700"}`}>{isCredit ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}</div>
            <div className="min-w-0 flex-1"><p className="truncate font-medium">{movementLabel(movement)}</p><p className="text-xs text-muted-foreground">{formatDate(movement.date)}{movement.actor ? ` · ${movement.actor}` : ""}</p></div>
            <p className="font-mono text-sm font-semibold tabular-nums">{masked ? "••••••" : signedAmount(movement.amount)}</p>
            {movement.reversalOf && <Badge variant="outline">Reversal linked</Badge>}
            {canReverse && <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Transfer options"><Ellipsis className="size-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => onReverse(movement)}>Reverse transfer…</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}
          </div>;
        })}
      </div>}
    </div>
  </Card>;
}

function OpeningDialog({ open, entities, entitiesLoading, onClose, onSave, saving }: {
  open: boolean; entities: Entity[]; entitiesLoading: boolean; onClose: () => void;
  onSave: (body: unknown) => void; saving: boolean;
}) {
  const [rows, setRows] = useState<OpeningRow[]>([blankOpening()]);
  const [paste, setPaste] = useState("");
  const [error, setError] = useState("");
  const [parseNote, setParseNote] = useState("");
  useEffect(() => {
    if (open) {
      setRows([blankOpening()]);
      setPaste("");
      setError("");
      setParseNote("");
    }
  }, [open]);
  const updateRow = (index: number, key: keyof OpeningRow, value: string | boolean) =>
    setRows(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row));
  const parsePaste = () => {
    setError("");
    setParseNote("");
    const lines = paste.trim().split(/\r?\n/).filter(line => line.trim());
    const parsed = lines.map(line => line.split("\t").map(cell => cell.trim()));
    const start = parsed[0]?.some(cell => /trading\s*code|entity|balance/i.test(cell)) ? 1 : 0;
    const choices = entities;
    const result: OpeningRow[] = [];
    for (const [index, cells] of parsed.slice(start).entries()) {
      if (cells.length < 3) {
        setError(`Row ${index + start + 1} needs trading code, entity name and signed balance separated by tabs.`);
        return;
      }
      const [code, entityName, balance] = cells;
      const matched = choices.find(entity => entity.name.trim().toLocaleLowerCase() === entityName.trim().toLocaleLowerCase());
      result.push({ ...blankOpening(), entityId: matched?.id || "", tradingCode: code.toUpperCase(), openingBalance: normalizeBrokerBalance(balance) });
    }
    if (!result.length) { setError("Paste at least one account row."); return; }
    setRows(result);
    setParseNote(`${result.length} row${result.length === 1 ? "" : "s"} added for review. Check the entity choice and every figure before saving.`);
  };
  const submit = () => {
    setError("");
    const parsed = brokerOpeningSchema.safeParse({ accounts: rows });
    if (!parsed.success) {
      setError(parsed.error.issues.map(issue => `${issue.path.join(".") || "Opening"}: ${issue.message}`).join(" "));
      return;
    }
    if (rows.some(row => !entities.some(entity => entity.id === row.entityId))) {
      setError("Choose an existing entity for every account.");
      return;
    }
    const summary = rows.map(row => `${entities.find(entity => entity.id === row.entityId)?.name} · ${row.tradingCode} · ${row.openingBalance} · ${row.openingDate}`).join("\n");
    if (!window.confirm(`Review these opening balances. They include all trades dated through each opening date and become immutable once saved.\n\n${summary}\n\nSave all ${rows.length} account${rows.length === 1 ? "" : "s"} together?`)) return;
    onSave(parsed.data);
  };
  return <Dialog open={open} onOpenChange={value => { if (!value && !saving) onClose(); }}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
      <DialogHeader><DialogTitle>Set up Kotak accounts</DialogTitle><DialogDescription>Review ownership and signed opening cash before saving. CR is positive; DR is negative. The opening is immutable once saved.</DialogDescription></DialogHeader>
      <div className="space-y-5">
        <section className="space-y-2 rounded-lg border bg-muted/20 p-3">
          <Label htmlFor="kotak-paste">Paste broker rows</Label>
          <p className="text-xs leading-5 text-muted-foreground">Paste tab-separated columns: trading code, entity name, signed balance. An entity name only preselects an exact existing choice; it never creates or assigns an entity by itself.</p>
          <textarea id="kotak-paste" value={paste} onChange={event => setPaste(event.target.value)} rows={3} className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs" placeholder={"Trading code\tEntity name\tBalance (CR positive, DR negative)"} />
          <Button type="button" variant="outline" size="sm" onClick={parsePaste} disabled={!paste.trim() || entitiesLoading}><Check className="mr-2 size-4" />Add rows for review</Button>
          {parseNote && <p className="text-xs text-emerald-700">{parseNote}</p>}
        </section>
        <div className="flex items-center justify-between gap-3"><div><p className="font-medium">Reviewed accounts</p><p className="text-xs text-muted-foreground">Each line is editable; all lines save atomically.</p></div><Button type="button" size="sm" variant="outline" onClick={() => setRows(current => [...current, blankOpening()])}><Plus className="mr-1.5 size-4" />Add row</Button></div>
        {rows.map((row, index) => <div key={index} className="rounded-lg border p-3">
           <div className="mb-2 flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Account {index + 1}</span>{rows.length > 1 && <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" aria-label={`Account ${index + 1} options`}><Ellipsis className="size-4" /></Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem onSelect={() => setRows(current => current.filter((_, rowIndex) => rowIndex !== index))}>Remove row</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}</div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div><Label htmlFor={`entity-${index}`}>Entity *</Label><select id={`entity-${index}`} value={row.entityId} onChange={event => updateRow(index, "entityId", event.target.value)} className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">Choose existing entity</option>{entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select></div>
            <div><Label htmlFor={`code-${index}`}>Trading code *</Label><Input id={`code-${index}`} className="mt-1 uppercase" value={row.tradingCode} onChange={event => updateRow(index, "tradingCode", event.target.value.toUpperCase())} placeholder="Broker code" /></div>
            <div><Label htmlFor={`opening-${index}`}>Opening date *</Label><Input id={`opening-${index}`} className="mt-1" type="date" value={row.openingDate} onChange={event => updateRow(index, "openingDate", event.target.value)} /></div>
            <div><Label htmlFor={`balance-${index}`}>Signed opening balance *</Label><Input id={`balance-${index}`} className="mt-1 font-mono" value={row.openingBalance} onChange={event => updateRow(index, "openingBalance", event.target.value)} placeholder="CR positive · DR negative" /></div>
          </div>
          <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm"><input type="checkbox" checked={row.includeManualTrades} onChange={event => updateRow(index, "includeManualTrades", event.target.checked)} className="mt-0.5 accent-primary" /><span>Route future manual INR Direct Stocks trades for this entity through Kotak.</span></label>
        </div>)}
        <div className="flex gap-2 rounded-md border border-amber-400/50 bg-amber-50/50 p-3 text-xs leading-5 text-amber-950 dark:bg-amber-950/15 dark:text-amber-100"><CircleHelp className="mt-0.5 size-4 shrink-0" /><p>Imported trade records must identify Kotak as broker. The balance includes trades dated through the opening date; only later trade dates change cash. Opening balances cannot be edited after saving.</p></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {entitiesLoading && <p className="text-sm text-muted-foreground">Loading entity choices…</p>}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={submit} disabled={saving || entitiesLoading || entities.length === 0}>{saving && <Loader2 className="mr-2 size-4 animate-spin" />}Save reviewed opening</Button></div>
      </div>
    </DialogContent>
  </Dialog>;
}

function TransferDialog({ account, banks, masked, saving, onClose, onSave }: {
  account: BrokerAccountView; banks: BrokerCashView["banks"]; masked: boolean; saving: boolean;
  onClose: () => void; onSave: (body: unknown) => void;
}) {
  const [bankAccountId, setBankAccountId] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [direction, setDirection] = useState<"TO_BANK" | "FROM_BANK">("TO_BANK");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [bankAlreadyIncluded, setBankAlreadyIncluded] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const selectedBank = banks.find(bank => bank.id === bankAccountId);
  const change = <T,>(setter: React.Dispatch<React.SetStateAction<T>>, value: T) => { setter(value); setRequestId(crypto.randomUUID()); setError(""); };
  let amountPaise = 0n;
  try { if (amount) amountPaise = moneyPaise(amount); } catch { amountPaise = 0n; }
  const brokerDelta = direction === "TO_BANK" ? -amountPaise : amountPaise;
  const bankDelta = bankAlreadyIncluded ? 0n : -brokerDelta;
  const brokerAfter = (() => { try { return moneyPaise(account.balance) + brokerDelta; } catch { return null; } })();
  const bankAfter = selectedBank ? (() => { try { return moneyPaise(selectedBank.balance) + bankDelta; } catch { return null; } })() : null;
  const dateError = date && date <= account.openingDate
    ? `Transfer date must be after the opening date (${formatDate(account.openingDate)}).`
    : selectedBank && !bankAlreadyIncluded && date < selectedBank.balanceDate
      ? `The date must be on or after the bank balance date (${formatDate(selectedBank.balanceDate)}).`
      : "";
  const submit = () => {
    setError(dateError);
    const parsed = brokerTransferSchema.safeParse({
      requestId, accountId: account.id, bankAccountId, date, direction, amount, reference,
      bankAlreadyIncluded, expectedBankBalanceId: selectedBank?.balanceId || "",
    });
    if (!parsed.success) {
      setError(parsed.error.issues.map(issue => issue.message).join(" "));
      return;
    }
    if (dateError) return;
    const bankName = selectedBank?.bankName || "bank";
    const summary = `Broker cash: ${formatMoney(account.balance, masked)} → ${formatMoney(paiseMoney(moneyPaise(account.balance) + brokerDelta), masked)}\n${bankName}: ${formatMoney(selectedBank!.balance, masked)} → ${formatMoney(paiseMoney(moneyPaise(selectedBank!.balance) + bankDelta), masked)}${bankAlreadyIncluded ? "\nThe bank side is already included in the current bank balance; no second bank posting will be made." : ""}`;
    if (!window.confirm(`Confirm this transfer preview?\n\n${summary}\n\n${direction === "TO_BANK" ? "Broker to bank" : "Bank to broker"} · ${formatMoney(amount, masked)} · ${formatDate(date)}\n${reference}`)) return;
    onSave(parsed.data);
  };
  return <Dialog open onOpenChange={value => { if (!value && !saving) onClose(); }}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>Record cash transfer</DialogTitle><DialogDescription>{account.entityName} · {account.tradingCode}. This records a movement between the broker and a same-entity INR bank account.</DialogDescription></DialogHeader>
      <div className="space-y-4">
        {banks.length === 0 && <div className="rounded-md border border-amber-400/50 bg-amber-50/50 p-3 text-sm dark:bg-amber-950/15">No same-entity INR bank account is available. Add or review that account in Bank & cash before recording a transfer.</div>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label htmlFor="kotak-transfer-bank">INR bank account *</Label><select id="kotak-transfer-bank" value={bankAccountId} onChange={event => change(setBankAccountId, event.target.value)} className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">Choose bank account</option>{banks.map(bank => <option key={bank.id} value={bank.id}>{bank.bankName} · balance {formatDate(bank.balanceDate)}</option>)}</select></div>
          <div><Label htmlFor="kotak-transfer-direction">Direction *</Label><select id="kotak-transfer-direction" value={direction} onChange={event => change(setDirection, event.target.value as "TO_BANK" | "FROM_BANK")} className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="TO_BANK">Kotak → bank</option><option value="FROM_BANK">Bank → Kotak</option></select></div>
          <div><Label htmlFor="kotak-transfer-date">Transfer date *</Label><Input id="kotak-transfer-date" type="date" className="mt-1" value={date} min={new Date(`${account.openingDate}T00:00:00Z`).toISOString().slice(0, 10)} onChange={event => change(setDate, event.target.value)} /></div>
          <div><Label htmlFor="kotak-transfer-amount">Positive amount (INR) *</Label><Input id="kotak-transfer-amount" className="mt-1 font-mono" value={amount} onChange={event => change(setAmount, event.target.value)} placeholder="0.00" inputMode="decimal" /></div>
          <div className="sm:col-span-2"><Label htmlFor="kotak-transfer-reference">Reference *</Label><Input id="kotak-transfer-reference" className="mt-1" value={reference} onChange={event => change(setReference, event.target.value)} placeholder="Bank reference, narration or internal note" /></div>
        </div>
        <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm"><input type="checkbox" checked={bankAlreadyIncluded} onChange={event => change(setBankAlreadyIncluded, event.target.checked)} className="mt-0.5 accent-primary" /><span><strong>Already included in the bank balance.</strong><span className="mt-0.5 block text-xs text-muted-foreground">Prevents a second bank posting. Broker cash still changes by the transfer amount.</span></span></label>
        {dateError && <p role="alert" className="text-sm text-destructive">{dateError}</p>}
        <section className="rounded-lg border bg-muted/20 p-4">
          <h3 className="text-sm font-semibold">Before and after</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Preview label="Kotak cash" before={account.balance} after={brokerAfter == null ? null : paiseMoney(brokerAfter)} masked={masked} />
            <Preview label={selectedBank?.bankName || "Bank cash"} before={selectedBank?.balance || ""} after={bankAfter == null ? null : paiseMoney(bankAfter)} masked={masked} note={bankAlreadyIncluded ? "No new bank posting" : undefined} />
          </div>
        </section>
        <p className="flex items-start gap-2 text-xs leading-5 text-muted-foreground"><CircleHelp className="mt-0.5 size-4 shrink-0" />The transfer date must be after the broker opening date. A new bank posting must also be dated on or after the selected bank balance date. A failed request can be retried with the same request ID; it is never auto-replayed.</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {saving && <p className="text-sm text-muted-foreground">Saving transfer… Do not resubmit in another window.</p>}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={submit} disabled={saving || !banks.length}>{saving && <Loader2 className="mr-2 size-4 animate-spin" />}Review and save</Button></div>
      </div>
    </DialogContent>
  </Dialog>;
}

function Preview({ label, before, after, masked, note }: { label: string; before: string; after: string | null; masked: boolean; note?: string }) {
  return <div className="rounded-md border bg-background p-3"><p className="truncate text-xs font-semibold text-muted-foreground">{label}</p><div className="mt-2 flex items-center justify-between gap-2 text-xs"><span className="text-muted-foreground">Before</span><span className="font-mono font-medium">{before ? formatMoney(before, masked) : "Choose bank"}</span></div><div className="mt-1 flex items-center justify-between gap-2 text-sm"><span className="text-muted-foreground">After</span><span className="font-mono font-semibold">{after == null ? "—" : formatMoney(after, masked)}</span></div>{note && <p className="mt-1 text-xs text-amber-700">{note}</p>}</div>;
}
