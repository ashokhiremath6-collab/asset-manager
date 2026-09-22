import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { usePrivacy } from "@/contexts/PrivacyContext";
import type { BankCashAccount } from "@/lib/api";
import { totalBankCashReports, type BankCashReportRow } from "@shared/bank-running-statement";

type Snapshot = { asOf: string; from: string; to: string;
  accounts: (BankCashReportRow & { completeThrough: string | null; transactionCount: number;
    coverage?: { startDate: string; endDate: string }[]; gaps?: { startDate: string; endDate: string }[] })[] };

export function BankCashBridge({ accounts, onOpen }: {
  accounts: BankCashAccount[]; onOpen: (account: BankCashAccount) => void;
}) {
  const { privacyMode } = usePrivacy();
  const [asOf, setAsOf] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { data, error, isLoading } = useQuery<Snapshot>({
    queryKey: ["/api/bank-cash/snapshot", asOf, from, to],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (asOf) params.set("asOf", asOf);
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const response = await fetch(`/api/bank-cash/snapshot?${params}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load bank cash.");
      return result;
    },
  });
  const report = accounts.map(account => ({
    account, row: data?.accounts?.find(row => row.accountId === account.id) ?? {
      accountId: account.id, currency: account.currency,
      asOf: { available: false as const, date: asOf || data?.asOf || "", reason: "No transaction statement history for this account." },
      bridge: { available: false as const, reason: "No transaction statement history for this account." },
      completeThrough: null, transactionCount: 0,
    },
  }));
  const totals = totalBankCashReports(report.map(item => item.row));
  const money = (value: string, currency: string) => {
    if (privacyMode) return "••••••";
    const [whole, fraction = "00"] = value.replace("-", "").split(".");
    const symbol = new Intl.NumberFormat("en-IN", { style: "currency", currency }).formatToParts(0).find(p => p.type === "currency")?.value || currency;
    return `${value.startsWith("-") ? "-" : ""}${symbol}${BigInt(whole).toLocaleString("en-IN")}.${fraction.padEnd(2, "0")}`;
  };
  return <section className="space-y-4 rounded-xl border bg-card p-4" data-testid="bank-history-overview">
    <h2 className="font-semibold">Bank Cash · historical snapshot & bridge</h2>
    <p className="text-sm text-muted-foreground">One running statement per account, updated from every upload. Bank cash only; other asset classes are not included. Balances are end-of-day amounts on statement-covered dates.</p>
    <div className="flex flex-wrap gap-3">
      <label className="text-sm">Snapshot date<Input aria-label="Bank cash snapshot date" type="date" value={asOf || data?.asOf || ""} onChange={e => setAsOf(e.target.value)} /></label>
      <label className="text-sm">Bridge from<Input aria-label="Cash comparison from" type="date" value={from || data?.from || ""} onChange={e => setFrom(e.target.value)} /></label>
      <label className="text-sm">Bridge to<Input aria-label="Cash comparison to" type="date" value={to || data?.to || ""} onChange={e => setTo(e.target.value)} /></label>
    </div>
    {isLoading && <p>Loading bank cash history…</p>}
    {error && <p role="alert">{error.message}</p>}
    {data && <>
      {!accounts.length && <p className="text-sm">No bank accounts in this view.</p>}
      <details className="rounded-md border p-3 text-sm" data-testid="bank-coverage">
        <summary className="cursor-pointer font-medium">Statement coverage &amp; missing periods</summary>
        <p className="mt-2 text-muted-foreground">A saved latest balance alone cannot establish historical daily balances. Upload transaction statements covering missing dates. Redundant PDF removal does not remove the extracted history.</p>
        <ul className="mt-2 space-y-2">{report.map(({ account, row }) => <li key={account.id}>
          <strong>{account.bankName} · {account.entityName || "Unassigned"} · {account.currency}</strong>
          <p>{row.coverage?.length ? row.coverage.map(r => `${r.startDate} to ${r.endDate}`).join("; ")
            : "No complete transaction-statement coverage. Upload a statement for the required period."}</p>
          {!!row.gaps?.length && <p>Missing between statements: {row.gaps.map(r => `${r.startDate} to ${r.endDate}`).join("; ")}</p>}
          {!row.asOf.available && <p className="text-amber-700">Selected date: {row.asOf.reason}</p>}
        </li>)}</ul>
      </details>
      <div className="grid gap-3 sm:grid-cols-2">{totals.map(total => <div key={total.currency} className="rounded-md border p-3 text-sm" data-testid={`bank-cash-total-${total.currency}`}>
        <p className="font-semibold">{total.currency} · Cash on {data.asOf}</p>
        <p className="mt-1 font-mono">{total.snapshot.available ? money(total.snapshot.balance!, total.currency) : "Unavailable — incomplete account coverage"}</p>
        {!total.snapshot.available && <p className="text-xs text-muted-foreground">Known subtotal {money(total.snapshot.knownSubtotal, total.currency)} · {total.snapshot.missingAccounts} account(s) without a verified balance.</p>}
        <p className="mt-3 text-xs font-medium">Bridge: closing {data.from} → closing {data.to}</p>
        {total.bridge.available && total.bridge.totals ? <p className="mt-1">
          {money(total.bridge.totals.opening, total.currency)} + {money(total.bridge.totals.credits, total.currency)} credits − {money(total.bridge.totals.debits, total.currency)} debits = {money(total.bridge.totals.closing, total.currency)}
        </p> : <p className="mt-1 text-muted-foreground">Bridge unavailable for {total.bridge.missingAccounts} account(s). No missing movements have been guessed.</p>}
      </div>)}</div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="border-b text-left">{["Account / owner", "Cash on snapshot date", "Opening", "Credits", "Debits", "Closing", "Change", "Running statement"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
        <tbody>{report.map(({ account, row }) => <tr key={account.id} className="border-b" data-testid={`bank-cash-report-${account.id}`}>
          <td className="p-2">{account.bankName} · {privacyMode ? `…${account.accountNumber?.slice(-4)}` : account.accountNumber}<p className="text-xs text-muted-foreground">{account.entityName} · {account.currency}</p></td>
          <td className="whitespace-nowrap p-2 font-mono">{row.asOf.available ? money(row.asOf.balance, account.currency) : <span title={row.asOf.reason}>Unavailable</span>}</td>
          {row.bridge.available ? [row.bridge.opening, row.bridge.credits, row.bridge.debits, row.bridge.closing, row.bridge.change].map((value, index) => <td key={index} className="whitespace-nowrap p-2 font-mono">{money(value, account.currency)}</td>)
            : <td colSpan={5} className="p-2 text-muted-foreground" title={row.bridge.reason}>Unavailable for these dates</td>}
          <td className="p-2"><Button variant="outline" size="sm" onClick={() => onOpen(account)}>Running statement</Button>
            <p className="mt-1 text-xs text-muted-foreground">{row.completeThrough ? `Complete through ${row.completeThrough}` : "Statement coverage needed"}</p></td>
        </tr>)}</tbody>
      </table></div>
      <p className="text-xs text-muted-foreground">Totals use only accounts in the current entity view and keep currencies separate. Transfers between included accounts appear on both sides; cash movement is not investment profit.</p>
    </>}
  </section>;
}