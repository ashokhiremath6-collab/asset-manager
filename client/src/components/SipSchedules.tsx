import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CalendarDays, Check, ChevronDown, ChevronRight, Clock3, MoreHorizontal, Pause, Play, Plus, ReceiptText, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Instalment = {
  month: string; dueDate: string; amount: number;
  status: "UPCOMING" | "AWAITING" | "OVERDUE" | "CONFIRMED" | "REVIEW";
  reason?: string; transactions: { id: string; fingerprint: string; date: string; amount: number; units: number }[];
};
type SipSchedule = {
  id: string; entityId: string; ownerName: string; schemeName: string; isin: string | null;
  beneficiaryName?: string | null;
  folio: string; plan: "DIRECT" | "REGULAR"; option: "GROWTH" | "IDCW"; amount: number;
  dayOfMonth: number; startDate: string; endDate: string | null; graceDays: number;
  status: "ACTIVE" | "PAUSED"; version: number; instalments: Instalment[];
};
type Entity = { id: string; name: string };
type ScheduleResponse = { canEdit: boolean; schedules: SipSchedule[]; entities: Entity[] };
type FormValues = {
  entityId: string; schemeName: string; isin: string; folio: string;
  beneficiaryName: string;
  plan: "DIRECT" | "REGULAR"; option: "GROWTH" | "IDCW";
  amount: string; dayOfMonth: string; startDate: string; endDate: string; graceDays: string;
};
const blankForm = (): FormValues => ({
  entityId: "", schemeName: "", isin: "", folio: "", plan: "DIRECT", option: "GROWTH",
  beneficiaryName: "",
  amount: "", dayOfMonth: "", startDate: "", endDate: "", graceDays: "5",
});
const money = (amount: number) => `₹${Number(amount || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const preciseMoney = (amount: number) => `₹${Number(amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusCopy: Record<Instalment["status"], string> = {
  UPCOMING: "Upcoming", AWAITING: "Awaiting purchase", OVERDUE: "Past due",
  CONFIRMED: "Purchase recorded", REVIEW: "Needs review",
};
const statusStyle: Record<Instalment["status"], string> = {
  UPCOMING: "border-sky-200 bg-sky-50 text-sky-800",
  AWAITING: "border-amber-200 bg-amber-50 text-amber-800",
  OVERDUE: "border-rose-200 bg-rose-50 text-rose-800",
  CONFIRMED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  REVIEW: "border-orange-200 bg-orange-50 text-orange-900",
};

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: "include", ...init,
    headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || result.error || `Request failed (${response.status}).`);
  return result;
}

function asPayload(form: FormValues) {
  return {
    entityId: form.entityId, schemeName: form.schemeName.trim(),
    beneficiaryName: form.beneficiaryName.trim() || null,
    ...(form.isin.trim() ? { isin: form.isin.trim().toUpperCase() } : { isin: null }),
    folio: form.folio.trim(), plan: form.plan, option: form.option,
    amount: Number(form.amount), dayOfMonth: Number(form.dayOfMonth),
    startDate: form.startDate, endDate: form.endDate || null, graceDays: Number(form.graceDays),
  };
}

export function SipSchedules({
  onImportCas, onImportHistory, open, onOpenChange,
}: {
  onImportCas: () => void; onImportHistory: () => void; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SipSchedule | null>(null);
  const [form, setForm] = useState<FormValues>(blankForm);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState(String(new Date().getFullYear()));
  const [selectedMonth, setSelectedMonth] = useState("all");
  const [error, setError] = useState("");
  const [reviewSelections, setReviewSelections] = useState<Record<string, string>>({});
  const [reviewConfirmations, setReviewConfirmations] = useState<Record<string, boolean>>({});
  const [reviewErrors, setReviewErrors] = useState<Record<string, string>>({});
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<ScheduleResponse>({
    queryKey: ["sip-schedules"],
    queryFn: () => requestJson("/api/sip-schedules"),
    enabled: open,
    retry: false,
  });
  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = asPayload(form);
      if (editing) return requestJson(`/api/sip-schedules/${encodeURIComponent(editing.id)}`, {
        method: "PATCH", body: JSON.stringify({ ...payload, version: editing.version }),
      });
      return requestJson("/api/sip-schedules", { method: "POST", body: JSON.stringify(payload) });
    },
    retry: false,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["sip-schedules"] });
      setDialogOpen(false); setEditing(null); setError("");
    },
    onError: (e: Error) => setError(e.message),
  });
  const statusMutation = useMutation({
    mutationFn: ({ schedule, status }: { schedule: SipSchedule; status: "ACTIVE" | "PAUSED" }) =>
      requestJson(`/api/sip-schedules/${encodeURIComponent(schedule.id)}`, {
        method: "PATCH", body: JSON.stringify({ version: schedule.version, status }),
      }),
    retry: false,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sip-schedules"] }),
    onError: (e: Error) => setError(e.message),
  });
  const reviewMutation = useMutation({
    mutationFn: ({ schedule, instalment, transaction }: {
      schedule: SipSchedule; instalment: Instalment; transaction: Instalment["transactions"][number];
    }) => requestJson(`/api/sip-schedules/${encodeURIComponent(schedule.id)}/matches`, {
      method: "POST",
      body: JSON.stringify({
        version: schedule.version, month: instalment.month, tradeId: transaction.id,
        fingerprint: transaction.fingerprint, verified: true,
      }),
    }),
    retry: false,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["sip-schedules"] });
    },
    onError: (e: Error, variables) => {
      const key = `${variables.schedule.id}:${variables.instalment.month}`;
      setReviewErrors(current => ({ ...current, [key]: e.message }));
    },
  });
  const schedules = data?.schedules || [];
  const years = useMemo(() => {
    const values = new Set([String(new Date().getFullYear())]);
    schedules.forEach(schedule => schedule.instalments?.forEach(row => {
      const year = String(row.month || row.dueDate || "").slice(0, 4);
      if (/^\d{4}$/.test(year)) values.add(year);
    }));
    return [...values].sort((a, b) => b.localeCompare(a));
  }, [schedules]);
  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const openCreate = () => { setEditing(null); setForm(blankForm()); setError(""); setDialogOpen(true); };
  const openEdit = (schedule: SipSchedule) => {
    setEditing(schedule);
    setForm({
      entityId: schedule.entityId, schemeName: schedule.schemeName, isin: schedule.isin || "",
      beneficiaryName: schedule.beneficiaryName || "",
      folio: schedule.folio, plan: schedule.plan, option: schedule.option, amount: String(schedule.amount),
      dayOfMonth: String(schedule.dayOfMonth), startDate: schedule.startDate.slice(0, 10),
      endDate: schedule.endDate?.slice(0, 10) || "", graceDays: String(schedule.graceDays),
    });
    setError(""); setDialogOpen(true);
  };
  const patchForm = (key: keyof FormValues, value: string) => setForm(current => ({ ...current, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault(); setError("");
    if (!form.entityId || !form.schemeName.trim() || !form.folio.trim() || Number(form.amount) <= 0
      || !form.dayOfMonth || !Number.isInteger(Number(form.dayOfMonth)) || Number(form.dayOfMonth) < 1
      || Number(form.dayOfMonth) > 31 || !form.startDate) {
      setError("Choose an owner and enter the exact scheme, folio, positive amount, scheduled day and first tracked date."); return;
    }
    saveMutation.mutate();
  };
  const reviewKey = (schedule: SipSchedule, instalment: Instalment) => `${schedule.id}:${instalment.month}`;

  if (!open) return null;
  return <>
    <section className="overflow-hidden rounded-xl border border-primary/15 bg-gradient-to-br from-primary/[0.045] via-background to-amber-50/40 shadow-sm" aria-labelledby="sip-schedules-heading" data-testid="sip-schedules">
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <button type="button" className="flex min-w-0 items-start gap-3 text-left" aria-expanded={open}
          onClick={() => onOpenChange(!open)}>
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border border-primary/15 bg-background text-primary"><CalendarDays className="size-4" /></span>
          <span className="min-w-0"><span id="sip-schedules-heading" className="block font-semibold tracking-tight">Statement-backed SIP schedules</span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">Expected instalments, reconciled only to purchases already recorded in your history.</span></span>
          <ChevronDown className="mt-2 size-4 shrink-0 text-muted-foreground" />
        </button>
        <div className="flex flex-wrap items-center gap-2 sm:pl-12">
          {data?.canEdit && <Button size="sm" onClick={openCreate}><Plus className="mr-1.5 size-4" />Add schedule</Button>}
          <Button size="sm" variant="outline" onClick={() => refetch()} disabled={isFetching}>Refresh</Button>
        </div>
      </div>
      <div className="border-t border-primary/10 px-4 pb-5 pt-4 sm:px-5">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1.5"><ShieldCheck className="size-3" />All-workspace scope</Badge>
          <span className="text-xs text-muted-foreground">This section is not filtered by the sidebar owner selection.</span>
        </div>
        <p className="mb-4 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2.5 text-xs leading-relaxed text-amber-950">
          A schedule is a read-time expectation, not an automatic purchase. It never changes holdings or XIRR. A purchase is confirmed only after its transaction is recorded; missing holdings must first be established by importing a statement.
        </p>
        {isLoading && <div role="status" aria-label="Loading SIP schedules" className="space-y-3">
          {[1, 2].map(item => <div key={item} className="animate-pulse rounded-lg border bg-background/75 p-4"><div className="h-4 w-48 rounded bg-muted" /><div className="mt-3 h-3 w-72 max-w-full rounded bg-muted" /></div>)}
        </div>}
        {isError && <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/[0.035] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex gap-2 text-sm"><AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" /><span>{loadError instanceof Error ? loadError.message : "Could not load SIP schedules."}</span></div>
          <Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
        </div>}
        {!isLoading && !isError && schedules.length === 0 && <div className="rounded-lg border border-dashed bg-background/60 px-5 py-8 text-center">
          <div className="mx-auto grid size-10 place-items-center rounded-full bg-primary/10 text-primary"><ReceiptText className="size-5" /></div>
          <h3 className="mt-3 text-sm font-semibold">No schedules recorded</h3>
          <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-muted-foreground">Add a schedule only after checking the owner's exact scheme and folio against a statement. Nothing here creates an investment or transaction.</p>
          {!data?.canEdit && <Badge className="mt-3" variant="secondary">Read-only access</Badge>}
        </div>}
        {!isLoading && !isError && schedules.length > 0 && <div className="space-y-3">
          {schedules.map(schedule => {
            const expandedNow = expanded === schedule.id;
            const allRows = schedule.instalments || [];
            const visibleRows = allRows.filter(row => String(row.month || row.dueDate).startsWith(selectedYear)
              && (selectedMonth === "all" || String(row.month || row.dueDate).slice(5, 7) === selectedMonth));
            const confirmed = allRows.filter(row => row.status === "CONFIRMED").length;
            return <Card key={schedule.id} className="overflow-hidden border-border/80 bg-background/90 shadow-none">
              <CardHeader className="p-4 pb-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <button type="button" className="min-w-0 text-left" aria-expanded={expandedNow} onClick={() => setExpanded(expandedNow ? null : schedule.id)}>
                    <div className="flex flex-wrap items-center gap-2"><CardTitle className="text-sm leading-snug">{schedule.schemeName}</CardTitle>
                      <Badge variant={schedule.status === "ACTIVE" ? "default" : "secondary"}>{schedule.status === "ACTIVE" ? "Active" : "Paused"}</Badge>
                    </div>
                    <p className="mt-1.5 break-words text-xs text-muted-foreground">Owner: {schedule.ownerName} · Folio {schedule.folio} · {schedule.plan} · {schedule.option}</p>
                    <p className="mt-1 break-words text-xs text-muted-foreground">Beneficiary: <span className="font-medium text-foreground">{schedule.beneficiaryName || "Not specified"}</span></p>
                  </button>
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <span className="font-mono text-sm font-semibold tabular-nums">{money(schedule.amount)}<span className="ml-1 text-xs font-normal text-muted-foreground">/ month</span></span>
                    {data?.canEdit && <div className="flex items-center gap-1">
                      <Button size="sm" variant="outline" onClick={() => openEdit(schedule)}>Edit</Button>
                      <details className="group relative">
                        <summary aria-label={`Schedule actions for ${schedule.schemeName}`} className="grid size-8 cursor-pointer list-none place-items-center rounded-md border hover:bg-muted [&::-webkit-details-marker]:hidden"><MoreHorizontal className="size-4" /></summary>
                        <div className="absolute right-0 z-20 mt-1 w-44 rounded-md border bg-popover p-1 shadow-lg">
                          <button type="button" className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-sm hover:bg-muted" onClick={event => {
                            const menu = event.currentTarget.closest("details"); if (menu) menu.open = false;
                            statusMutation.mutate({ schedule, status: schedule.status === "ACTIVE" ? "PAUSED" : "ACTIVE" });
                          }} disabled={statusMutation.isPending}>
                            {schedule.status === "ACTIVE" ? <Pause className="size-4" /> : <Play className="size-4" />}
                            {schedule.status === "ACTIVE" ? "Pause schedule" : "Resume schedule"}
                          </button>
                        </div>
                      </details>
                    </div>}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>Due on day {schedule.dayOfMonth}</span><span>From {schedule.startDate.slice(0, 10)}{schedule.endDate ? ` to ${schedule.endDate.slice(0, 10)}` : " · no end date"}</span>
                  <span>{confirmed} of {allRows.length} expected instalments confirmed</span>
                  <button type="button" onClick={() => setExpanded(expandedNow ? null : schedule.id)} className="ml-auto inline-flex items-center gap-1 font-medium text-primary hover:underline">
                    {expandedNow ? "Hide details" : "View instalments"} {expandedNow ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                  </button>
                </div>
              </CardHeader>
              {expandedNow && <CardContent className="border-t bg-muted/[0.16] p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Expected vs recorded purchases</p>
                  <div className="flex gap-2">
                    <Select value={selectedYear} onValueChange={setSelectedYear}><SelectTrigger className="h-8 w-[108px] text-xs" aria-label="Filter by year"><SelectValue /></SelectTrigger><SelectContent>{years.map(year => <SelectItem key={year} value={year}>{year}</SelectItem>)}</SelectContent></Select>
                    <Select value={selectedMonth} onValueChange={setSelectedMonth}><SelectTrigger className="h-8 w-[130px] text-xs" aria-label="Filter by month"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All months</SelectItem>{monthNames.map((name, index) => <SelectItem key={name} value={String(index + 1).padStart(2, "0")}>{name}</SelectItem>)}</SelectContent></Select>
                  </div>
                </div>
                {!visibleRows.length && <p className="rounded-md border border-dashed bg-background p-4 text-center text-xs text-muted-foreground">No instalments for this period.</p>}
                <div className="space-y-2">
                  {visibleRows.map((row, index) => {
                    const monthLabel = monthNames[Number(String(row.month).slice(5, 7)) - 1] || row.month;
                    const transactionTotal = (row.transactions || []).reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
                    return <div key={`${row.month}-${row.dueDate}-${index}`} className="rounded-lg border bg-background p-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div><div className="flex flex-wrap items-center gap-2 text-sm font-medium">{monthLabel} <span className="font-normal text-muted-foreground">· due {row.dueDate}</span><Badge variant="outline" className={statusStyle[row.status]}>{row.status === "CONFIRMED" && <Check className="mr-1 size-3" />}{row.status === "UPCOMING" ? <Clock3 className="mr-1 size-3" /> : null}{statusCopy[row.status]}</Badge></div>
                          <p className="mt-1 text-xs text-muted-foreground">{row.reason || (row.status === "REVIEW" ? "This instalment needs a careful owner, folio and scheme match." : row.status === "CONFIRMED" ? "Recorded transaction evidence is linked below." : "A schedule is only an expectation until an actual purchase is recorded.")}</p></div>
                        <div className="text-right"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Expected</p><p className="font-mono text-sm tabular-nums">{money(row.amount)}</p></div>
                      </div>
                      {row.status === "CONFIRMED" ? <div className="mt-3 border-t pt-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs"><span className="font-medium text-emerald-800">Recorded purchases · {money(transactionTotal)}</span><span className="text-muted-foreground">{row.transactions.length} transaction{row.transactions.length === 1 ? "" : "s"}</span></div>
                        <div className="mt-2 space-y-1.5">{row.transactions.map(tx => <div key={tx.id} className="grid grid-cols-[1fr_auto_auto] gap-3 text-xs text-muted-foreground"><span>{tx.date}</span><span>{tx.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })} units</span><span className="font-mono text-foreground">{money(tx.amount)}</span></div>)}</div>
                      </div> : <div className="mt-3 border-t pt-2.5">
                        {row.status === "REVIEW" && row.transactions?.length > 0 && data?.canEdit ? (() => {
                          const key = reviewKey(schedule, row);
                          const selectedId = reviewSelections[key] || (row.transactions.length === 1 ? row.transactions[0].id : "");
                          const selectedTransaction = row.transactions.find(transaction => transaction.id === selectedId);
                          const confirmedForKey = !!reviewConfirmations[key];
                          return <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-orange-900">Recorded purchase needs your review</span>
                              <span className="text-muted-foreground">{row.transactions.length} recorded candidate{row.transactions.length === 1 ? "" : "s"}</span>
                            </div>
                            {row.transactions.length > 1 && <label className="block space-y-1 text-xs">
                              <span className="font-medium">Choose the exact purchase that satisfies this instalment</span>
                              <Select value={selectedId} onValueChange={value => {
                                setReviewSelections(current => ({ ...current, [key]: value }));
                                setReviewConfirmations(current => ({ ...current, [key]: false }));
                                setReviewErrors(current => ({ ...current, [key]: "" }));
                              }}>
                                <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Select a recorded purchase" /></SelectTrigger>
                                <SelectContent>{row.transactions.map(transaction => <SelectItem key={transaction.id} value={transaction.id}>
                                  {transaction.date} · {preciseMoney(transaction.amount)} · {transaction.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })} units
                                </SelectItem>)}</SelectContent>
                              </Select>
                            </label>}
                            {selectedTransaction && <div className="rounded-md border border-orange-200/80 bg-orange-50/50 p-3">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Expected vs selected recorded purchase</p>
                              <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                                <div><span className="text-muted-foreground">Expected amount</span><p className="font-mono font-semibold tabular-nums">{preciseMoney(row.amount)}</p></div>
                                <div><span className="text-muted-foreground">Actual recorded amount</span><p className="font-mono font-semibold tabular-nums">{preciseMoney(selectedTransaction.amount)}</p></div>
                                <div><span className="text-muted-foreground">Actual purchase date</span><p className="font-medium">{selectedTransaction.date}</p></div>
                                <div><span className="text-muted-foreground">Actual units</span><p className="font-medium tabular-nums">{selectedTransaction.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })}</p></div>
                              </div>
                              <p className="mt-2 break-words text-xs text-muted-foreground">
                                Exact ledger values before display rounding: expected {schedule.amount}; recorded {selectedTransaction.amount}; units {selectedTransaction.units}. Confirming this match does not change these values.
                              </p>
                            </div>}
                            <label className="flex items-start gap-2 text-xs leading-relaxed">
                              <input type="checkbox" className="mt-0.5" checked={confirmedForKey}
                                disabled={reviewMutation.isPending || !selectedTransaction}
                                onChange={event => {
                                  setReviewConfirmations(current => ({ ...current, [key]: event.target.checked }));
                                  setReviewErrors(current => ({ ...current, [key]: "" }));
                                }} />
                              <span>I confirm this existing recorded purchase is the purchase that satisfies the instalment above. This only confirms the match; it will not add a holding, transaction or cash flow.</span>
                            </label>
                            {reviewErrors[key] && <p role="alert" className="rounded border border-destructive/30 bg-destructive/[0.04] p-2 text-xs text-destructive">{reviewErrors[key]}</p>}
                            <Button size="sm" variant="outline" disabled={!selectedTransaction || !confirmedForKey || reviewMutation.isPending}
                              onClick={() => {
                                if (!selectedTransaction || !confirmedForKey || reviewMutation.isPending) return;
                                setReviewErrors(current => ({ ...current, [key]: "" }));
                                reviewMutation.mutate({ schedule, instalment: row, transaction: selectedTransaction });
                              }}>
                              {reviewMutation.isPending ? "Confirming match…" : "Confirm existing purchase"}
                            </Button>
                          </div>;
                        })() : row.status === "REVIEW" && !row.transactions?.length ? <div className="space-y-2 text-xs">
                          <p className="font-medium text-orange-900">No recorded purchase is available to verify this instalment.</p>
                          <p className="leading-relaxed text-muted-foreground">The purchase identity is unproven. Use the exact ISIN and plan when recording history, or correct the existing import, then review again. There is no way to bypass this check here.</p>
                        </div> : <div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">Recorded purchases</span><span className="font-medium text-muted-foreground">None matched</span></div>}
                      </div>}
                    </div>;
                  })}
                </div>
              </CardContent>}
            </Card>;
          })}
        </div>}
        {data && !data.canEdit && schedules.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Viewer access: schedules and linked purchase evidence are read-only.</p>}
        {error && !dialogOpen && <p role="alert" className="mt-3 rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
      </div>
    </section>
    <Dialog open={dialogOpen} onOpenChange={value => { if (!saveMutation.isPending) { setDialogOpen(value); if (!value) setError(""); } }}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{editing ? "Update SIP schedule" : "Add SIP schedule"}</DialogTitle>
          <DialogDescription>Record an approved expectation against the exact owner's scheme and folio. Saving does not add a holding or a purchase.</DialogDescription></DialogHeader>
        {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/[0.04] p-3 text-sm text-destructive">{error}</p>}
        <form onSubmit={submit} className="space-y-4">
          {!editing && <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-950">
            If the investment or its units are missing, import the CAS statement first. The existing CAS workflow establishes holdings; this schedule cannot.
            <div className="mt-2 flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={onImportCas}>Import CAS statement</Button><Button type="button" size="sm" variant="outline" onClick={onImportHistory}>Import transaction history</Button></div>
            <p className="mt-2 text-muted-foreground">Transaction history accepts .xlsx and .txt; CAS import accepts PDF and continues through the existing statement review.</p>
          </div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="sip-owner">Owner</Label><Select value={form.entityId} onValueChange={value => patchForm("entityId", value)} disabled={!data?.canEdit || saveMutation.isPending}><SelectTrigger id="sip-owner"><SelectValue placeholder="Choose the exact owner" /></SelectTrigger><SelectContent>{data?.entities.map(entity => <SelectItem value={entity.id} key={entity.id}>{entity.name}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="sip-beneficiary">Beneficiary name <span className="font-normal text-muted-foreground">optional</span></Label>
              <Input id="sip-beneficiary" value={form.beneficiaryName} onChange={e => patchForm("beneficiaryName", e.target.value)} maxLength={200} placeholder="Name of the person benefiting from this SIP" aria-describedby="sip-beneficiary-help" />
              <p id="sip-beneficiary-help" className="text-xs text-muted-foreground">For whose benefit the SIP is subscribed. This does not change the investing owner or transaction matching.</p>
            </div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="sip-scheme">Scheme name</Label><Input id="sip-scheme" value={form.schemeName} onChange={e => patchForm("schemeName", e.target.value)} maxLength={240} required placeholder="Enter the statement's scheme name" /></div>
            <div className="space-y-1.5"><Label htmlFor="sip-isin">ISIN <span className="font-normal text-muted-foreground">optional</span></Label><Input id="sip-isin" value={form.isin} onChange={e => patchForm("isin", e.target.value.toUpperCase())} maxLength={20} placeholder="Exact statement ISIN" /></div>
            <div className="space-y-1.5"><Label htmlFor="sip-folio">Folio</Label><Input id="sip-folio" value={form.folio} onChange={e => patchForm("folio", e.target.value)} maxLength={120} required placeholder="Enter exact folio" /></div>
            <div className="space-y-1.5"><Label htmlFor="sip-plan">Plan</Label><Select value={form.plan} onValueChange={value => patchForm("plan", value as FormValues["plan"])}><SelectTrigger id="sip-plan"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="DIRECT">Direct</SelectItem><SelectItem value="REGULAR">Regular</SelectItem></SelectContent></Select></div>
            <div className="space-y-1.5"><Label htmlFor="sip-option">Option</Label><Select value={form.option} onValueChange={value => patchForm("option", value as FormValues["option"])}><SelectTrigger id="sip-option"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="GROWTH">Growth</SelectItem><SelectItem value="IDCW">IDCW</SelectItem></SelectContent></Select></div>
            <div className="space-y-1.5"><Label htmlFor="sip-amount">Expected amount (₹)</Label><Input id="sip-amount" type="number" min="1" step="any" value={form.amount} onChange={e => patchForm("amount", e.target.value)} required /></div>
             <div className="space-y-1.5"><Label htmlFor="sip-day">Scheduled day (1–31)</Label><Input id="sip-day" type="number" min="1" max="31" value={form.dayOfMonth} onChange={e => patchForm("dayOfMonth", e.target.value)} required /></div>
             <div className="space-y-1.5"><Label htmlFor="sip-start">First tracked date</Label><Input id="sip-start" type="date" value={form.startDate} onChange={e => patchForm("startDate", e.target.value)} required /><p className="text-xs leading-relaxed text-muted-foreground">Choose the date from which missing instalments should be shown.</p></div>
            <div className="space-y-1.5"><Label htmlFor="sip-end">End date <span className="font-normal text-muted-foreground">optional</span></Label><Input id="sip-end" type="date" value={form.endDate} onChange={e => patchForm("endDate", e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="sip-grace">Grace days</Label><Input id="sip-grace" type="number" min="0" max="60" value={form.graceDays} onChange={e => patchForm("graceDays", e.target.value)} required /></div>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">Matching is exact owner + folio + ISIN, or exact scheme name when ISIN is absent. No approximate identity is inferred; mismatches remain in review.</p>
          <DialogFooter><Button type="button" variant="outline" disabled={saveMutation.isPending} onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={!data?.canEdit || saveMutation.isPending}>{saveMutation.isPending ? "Saving schedule…" : editing ? "Save changes" : "Add schedule"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
