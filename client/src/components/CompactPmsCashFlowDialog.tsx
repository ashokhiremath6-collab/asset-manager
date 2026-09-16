import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ActionsMenu } from "@/components/ActionsMenu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { assetDateToIso } from "@shared/asset-date";

const types = [
  ["INVESTMENT", "Contribution into PMS"],
  ["WITHDRAWAL", "Withdrawal received"],
  ["DISTRIBUTION", "Distribution received"],
  ["DIVIDEND", "Dividend received"],
  ["INTEREST", "Interest received"],
  ["PRINCIPAL_REPAYMENT", "Principal repayment"],
  ["TAX_PAYMENT", "Tax payment"],
] as const;
type Row = { id: number; date: string; type: string; amount: string; tax: string; jurisdiction: string; notes: string };
let sequence = 0;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const newRow = (): Row => ({ id: ++sequence, date: today(), type: "INVESTMENT", amount: "", tax: "", jurisdiction: "", notes: "" });
const income = (row: Row) => row.type === "DIVIDEND" || row.type === "INTEREST";

export function CompactPmsCashFlowDialog({ portfolioId, fundName, ownerName, currency }: {
  portfolioId: string; fundName: string; ownerName?: string | null; currency: string;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>(() => [newRow()]);
  const [review, setReview] = useState(false);
  const [failure, setFailure] = useState("");
  const [failedRow, setFailedRow] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const errors = rows.map(row => {
    const result: string[] = [];
    if (!assetDateToIso(row.date) || row.date > today()) result.push("Enter an actual transfer date, no later than today.");
    if (!Number.isFinite(Number(row.amount)) || Number(row.amount) <= 0) result.push("Amount must be greater than zero.");
    if (income(row) && (!Number.isFinite(Number(row.tax)) || Number(row.tax) < 0 || Number(row.tax) > Number(row.amount))) result.push("Tax withheld must be between zero and gross income.");
    return result;
  });
  const reset = () => { setRows([newRow()]); setReview(false); setFailure(""); setFailedRow(null); };
  const save = useMutation({
    mutationFn: async () => {
      const entries = rows.map(row => {
        const year = Number(row.date.slice(0, 4)) - (Number(row.date.slice(5, 7)) < 4 ? 1 : 0);
        return {
          date: row.date, type: row.type, amount: Number(row.amount),
          ...(income(row) ? { grossAmount: Number(row.amount), withholdingTax: Number(row.tax), taxJurisdiction: row.jurisdiction.trim() || undefined } : {}),
          financialYear: `FY${year}-${String(year + 1).slice(-2)}`,
          description: row.notes.trim() || undefined,
        };
      });
      return (await apiRequest("POST", `/api/portfolios/${encodeURIComponent(portfolioId)}/cash-flows/batch`, { entries })).json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      toast({ title: `${rows.length} PMS cash flow${rows.length === 1 ? "" : "s"} recorded` });
      setOpen(false);
      reset();
    },
    onError: (e: Error) => {
      const match = /entries\[(\d+)\]:\s*([^"}]+)/.exec(e.message);
      setFailedRow(match ? Number(match[1]) : null);
      setFailure(match ? match[2] : e.message);
    },
  });
  const patch = (id: number, change: Partial<Row>) => {
    setRows(current => current.map(row => row.id === id ? { ...row, ...change } : row));
    setFailure(""); setFailedRow(null);
  };
  return <Dialog open={open} onOpenChange={value => { if (save.isPending) return; setOpen(value); if (!value) reset(); }}>
    <DialogTrigger asChild><Button variant="outline" size="sm" data-testid="button-pms-batch-open"><Plus className="mr-1 size-4" />Record transactions</Button></DialogTrigger>
    <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
      <DialogHeader className="border-b p-5">
        <DialogTitle>Record PMS cash flows</DialogTitle>
        <DialogDescription>Enter multiple actual transfers for this mandate and save them together.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-4 overflow-y-auto p-5">
        <div className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-3">
          <div><p className="text-xs text-muted-foreground">PMS mandate</p><p className="font-medium">{fundName}</p></div>
          <div><p className="text-xs text-muted-foreground">Owner</p><p className="font-medium">{ownerName || "Unassigned"}</p></div>
          <div><p className="text-xs text-muted-foreground">Currency</p><p className="font-medium">{currency}</p></div>
        </div>
        <p className="text-xs text-muted-foreground">This records cash-flow history, not trades inside the PMS or changes to statement valuations. For fresh corpus that must also increase the displayed investment and value, use <b>Add Investment</b>. Do not re-enter transfers already recorded from statements. Cash flows after the latest statement wait for a newer valuation before entering calculated XIRR.</p>
        <fieldset disabled={save.isPending} className="min-w-0 space-y-2">
          {rows.map((row, index) => <section key={row.id} data-testid={`pms-batch-row-${index + 1}`} className="space-y-2 rounded-md border p-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[140px_190px_1fr_1.5fr_32px]">
              <label className="text-xs">Date<Input aria-label={`Date ${index + 1}`} type="date" value={row.date} onChange={e => patch(row.id, { date: e.target.value })} /></label>
              <label className="text-xs">Type<select aria-label={`Type ${index + 1}`} className="h-9 w-full rounded border bg-background px-2 text-sm" value={row.type} onChange={e => patch(row.id, { type: e.target.value, tax: "", jurisdiction: "" })}>{types.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="text-xs">{income(row) ? "Gross income" : "Amount"} ({currency})<Input aria-label={`Amount ${index + 1}`} type="number" min="0" step="0.01" value={row.amount} onChange={e => patch(row.id, { amount: e.target.value })} /></label>
              <label className="text-xs">Notes / bank reference<Input aria-label={`Notes ${index + 1}`} value={row.notes} onChange={e => patch(row.id, { notes: e.target.value })} placeholder="Optional reference" maxLength={1000} /></label>
              <div className="self-end"><ActionsMenu triggerLabel={`Row ${index + 1} actions`} items={[{ label: "Remove row", destructive: true, disabled: rows.length === 1 || save.isPending, onSelect: () => { setRows(current => current.filter(r => r.id !== row.id)); setFailure(""); setFailedRow(null); } }]} /></div>
            </div>
            {income(row) && <div className="grid gap-2 rounded bg-muted/30 p-2 sm:grid-cols-3">
              <label className="text-xs">Tax withheld<Input aria-label={`Tax withheld ${index + 1}`} type="number" min="0" step="0.01" value={row.tax} onChange={e => patch(row.id, { tax: e.target.value })} placeholder="0" /></label>
              <label className="text-xs">Tax jurisdiction (optional)<Input aria-label={`Tax jurisdiction ${index + 1}`} value={row.jurisdiction} onChange={e => patch(row.id, { jurisdiction: e.target.value })} /></label>
              <p className="self-end text-xs">Net cash received: {currency} {Number.isFinite(Number(row.amount) - Number(row.tax)) ? (Number(row.amount) - Number(row.tax)).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}</p>
            </div>}
            {review && !!errors[index].length && <ul role="alert" className="text-xs text-destructive">{errors[index].map(error => <li key={error}>{error}</li>)}</ul>}
            {failure && failedRow === index && <p role="alert" className="text-sm text-destructive">{failure}</p>}
          </section>)}
          <Button type="button" variant="outline" disabled={rows.length >= 500} onClick={() => setRows(current => [...current, newRow()])}><Plus className="mr-1 size-4" />Add row</Button>
        </fieldset>
        {failure && failedRow === null && <p role="alert" className="text-sm text-destructive">Nothing was saved. {failure}</p>}
      </div>
      <DialogFooter className="border-t p-4">
        <Button variant="outline" disabled={save.isPending} onClick={() => { setOpen(false); reset(); }}>Cancel</Button>
        <Button disabled={save.isPending} data-testid="button-pms-batch-save" onClick={() => { setReview(true); setFailure(""); setFailedRow(null); if (errors.every(row => row.length === 0)) save.mutate(); }}>{save.isPending ? "Saving…" : `Save ${rows.length} transaction${rows.length === 1 ? "" : "s"}`}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}