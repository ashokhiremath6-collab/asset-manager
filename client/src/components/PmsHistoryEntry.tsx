import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { assetDateToIso } from "@shared/asset-date";
import { pmsHistorySchema, reconcilePmsHistory, type HistoryFlow } from "@shared/pms-history-entry";

type Draft = { date: string; amount: string; type: "INVESTMENT" | "WITHDRAWAL"; description: string };
export function PmsHistoryEntry({ portfolioId, currency, existing, suggested }: {
  portfolioId: string; currency: string; existing: HistoryFlow[];
  suggested?: { initialDate?: string; initialAmount?: number; statementDate?: string };
}) {
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Draft[]>([]);
  const [reference, setReference] = useState({ initialDate: "", statementDate: "", initialAmount: "", additionalAmount: "", withdrawalsAmount: "" });
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  function start() {
    const initialDate = assetDateToIso(suggested?.initialDate) || "";
    const amount = suggested?.initialAmount == null ? "" : String(suggested.initialAmount);
    setReference({ initialDate, initialAmount: amount, statementDate: suggested?.statementDate || "", additionalAmount: "", withdrawalsAmount: "" });
    setRows(existing.some(f => ["INVESTMENT", "CONTRIBUTION"].includes(f.type) && f.date === initialDate) ? [] : [
      { date: initialDate, amount, type: "INVESTMENT", description: "Initial investment" },
    ]);
    setOpen(true); setMessage(""); setConfirmed(false);
  }
  const raw = { ...reference, initialAmount: reference.initialAmount === "" ? NaN : Number(reference.initialAmount),
    additionalAmount: reference.additionalAmount === "" ? NaN : Number(reference.additionalAmount),
    withdrawalsAmount: reference.withdrawalsAmount === "" ? NaN : Number(reference.withdrawalsAmount),
    confirmed: true as const, entries: rows.map(row => ({ ...row, amount: row.amount === "" ? NaN : Number(row.amount) })) };
  const parsed = pmsHistorySchema.safeParse(raw);
  let review: ReturnType<typeof reconcilePmsHistory> | undefined;
  let error = "";
  if (parsed.success) {
    try { review = reconcilePmsHistory(parsed.data, existing, new Date().toISOString().slice(0, 10)); }
    catch (e: any) { error = e.message; }
  }
  async function save() {
    if (!parsed.success || !confirmed || !review || review.gaps.length) return;
    setPending(true); setMessage("");
    try {
      const response = await fetch(`/api/portfolios/${portfolioId}/cash-flows/history`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Save failed");
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["pms-cash-flows", portfolioId] }),
        cache.invalidateQueries({ queryKey: ["pms-real-irr", portfolioId] }),
        cache.invalidateQueries({ queryKey: ["pms-list"] }),
        cache.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      setOpen(false); setMessage(`Saved ${result.saved} events; ${result.skipped} repeated entries skipped. Use Add new event for future movements.`);
    } catch (e: any) { setMessage(`${e.message}. Your entries are retained. If the connection failed after saving, retrying this history form will skip identical recorded events.`); }
    finally { setPending(false); }
  }
  return <section className="rounded border p-3 space-y-3" data-testid="pms-history-entry">
    <div className="flex flex-wrap items-center justify-between gap-2"><strong>One-time contribution and withdrawal history</strong>
      {!open && <Button variant="outline" onClick={start}>Complete / review history</Button>}</div>
    <p className="text-sm text-muted-foreground">Enter each actual bank transfer once, with its date and full amount in {currency}. Statement totals are a cross-check, not transactions. Do not enter retained dividends, internal trades, fees already deducted inside the PMS, or closing values here.</p>
    {message && <p role="status" className="text-sm">{message}</p>}
    {open && <fieldset disabled={pending} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {([
          ["initialDate", "Inception / initial contribution date", "date"],
          ["statementDate", "History complete through statement date", "date"],
          ["initialAmount", `Statement initial investment (${currency})`, "number"],
          ["additionalAmount", `Statement subsequent contributions (${currency})`, "number"],
          ["withdrawalsAmount", `Statement withdrawals (${currency})`, "number"],
        ] as const).map(([key, label, type]) => <label key={key} className="text-sm">{label}<Input type={type} step={type === "number" ? "0.01" : undefined}
          min={type === "number" ? "0" : undefined} value={reference[key]} onChange={e => { setReference({ ...reference, [key]: e.target.value }); setConfirmed(false); }} /></label>)}
      </div>
      <p className="text-xs text-muted-foreground">Enter 0 explicitly when the statement has no subsequent contributions or withdrawals. Initial investment and opening date are suggestions only when saved; verify them against the statement. Existing ledger rows are included automatically and remain unchanged.</p>
      {existing.length > 0 && <details><summary className="cursor-pointer">{existing.length} already recorded events — do not enter again</summary>
        {existing.map((f, i) => <p key={i} className="text-sm">{f.date} · {f.type} · {currency} {f.amount.toLocaleString("en-IN")}</p>)}
      </details>}
      {rows.map((row, i) => <div key={i} className="grid gap-2 rounded border p-3 sm:grid-cols-2">
        <label className="text-sm">Event {i + 1} date<Input type="date" value={row.date} onChange={e => { setRows(rows.map((r, n) => n === i ? { ...r, date: e.target.value } : r)); setConfirmed(false); }} /></label>
        <label className="text-sm">Event {i + 1} type<select className="w-full rounded border bg-background p-2" value={row.type} onChange={e => { setRows(rows.map((r, n) => n === i ? { ...r, type: e.target.value as Draft["type"] } : r)); setConfirmed(false); }}>
          <option value="INVESTMENT">Contribution into PMS</option><option value="WITHDRAWAL">Withdrawal paid to you</option>
        </select></label>
        <label className="text-sm">Event {i + 1} amount ({currency})<Input type="number" min="0.01" step="0.01" value={row.amount} onChange={e => { setRows(rows.map((r, n) => n === i ? { ...r, amount: e.target.value } : r)); setConfirmed(false); }} /></label>
        <label className="text-sm">Event {i + 1} note / bank reference<Input value={row.description} maxLength={300} onChange={e => setRows(rows.map((r, n) => n === i ? { ...r, description: e.target.value } : r))} /></label>
        <details><summary className="cursor-pointer text-sm">Row options</summary><Button variant="ghost" onClick={() => { setRows(rows.filter((_, n) => n !== i)); setConfirmed(false); }}>Remove unsaved row</Button></details>
      </div>)}
      <Button variant="outline" onClick={() => { setRows([...rows, { date: "", amount: "", type: "INVESTMENT", description: "" }]); setConfirmed(false); }}>Add historical event</Button>
      <div className="text-sm" aria-live="polite">
        {!parsed.success && <p>Fill all statement totals and each event's date and amount to check the tally.</p>}
        {error && <p>{error}</p>}
        {review && <><p>Recorded + new: initial {review.totals.initialAmount.toLocaleString("en-IN")}; subsequent {review.totals.additionalAmount.toLocaleString("en-IN")}; withdrawals {review.totals.withdrawalsAmount.toLocaleString("en-IN")} ({currency}).</p>
          {review.gaps.length ? review.gaps.map(g => <p key={g} className="text-amber-700">{g}</p>) : <p>Amounts tally with the statement totals you entered. This does not independently verify the dates.</p>}
          {!!review.skipped && <p>{review.skipped} identical events will be skipped. If two legitimate transfers share the same date and amount, combine their amount in one row after checking existing entries.</p>}
        </>}
      </div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I checked every contribution and withdrawal through this date, including the initial investment. Dates are actual transfer dates, not guesses.</label>
      <div className="flex flex-wrap gap-2"><Button onClick={save} disabled={pending || !confirmed || !review || !!review.gaps.length || !!error}>{pending ? "Saving…" : "Save history once"}</Button>
        <Button variant="outline" onClick={() => setOpen(false)}>Close without saving</Button></div>
      <p className="text-xs text-muted-foreground">Saving records historical money movements only; it does not change statement valuations or overwrite existing events. Later contributions and withdrawals are entered individually. A new event after the latest statement waits for a newer statement before entering calculated XIRR.</p>
    </fieldset>}
  </section>;
}