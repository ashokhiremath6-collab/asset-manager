import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { InvestorCategory, InvestorView } from "@shared/investor-view";
import { Button } from "@/components/ui/button";
import InvestorAccessChecks from "@/components/InvestorAccessChecks";

const money = (value: number | null, currency: string) => {
  if (value == null) return "Unavailable";
  try { return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(value); }
  catch { return `${currency} ${value.toLocaleString("en-IN")}`; }
};

export default function InvestorPortal({ userId }: { userId: string }) {
  const id = window.location.pathname.startsWith("/investor/") ? window.location.pathname.split("/")[2] : "";
  const [selected, setSelected] = useState<InvestorCategory | null>(null);
  const query = useQuery<InvestorView>({
    queryKey: ["investor-view", userId, id],
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/investor-view${id ? `/${encodeURIComponent(id)}` : ""}`, { signal, credentials: "include", cache: "no-store" });
      if (!res.ok) throw new Error((await res.json()).message || "Investor view unavailable.");
      return res.json();
    },
    retry: false, staleTime: 0, refetchInterval: 30000, refetchOnWindowFocus: "always",
  });
  const logout = async () => {
    await fetch("/api/logout", { method: "POST", credentials: "include" });
    window.location.assign("/");
  };
  if (query.isLoading) return <main className="p-8" aria-busy="true">Loading your investments…</main>;
  if (query.error || !query.data) return <main className="max-w-xl mx-auto p-8 space-y-4">
    <h1 className="text-2xl font-semibold">Private investor view</h1>
    <p role="alert">{query.error?.message || "Investor view unavailable."}</p>
    <Button variant="outline" onClick={() => void query.refetch()}>Try again</Button>{" "}
    <Button variant="outline" onClick={logout}>Sign out</Button>
  </main>;
  const data = query.data;
  const category = selected && data.categories.includes(selected) ? selected : data.categories[0];
  const rows = data.positions.filter(p => p.category === category);
  const sections = Array.from(new Set(rows.map(p => p.section)));
  const currencies = Array.from(new Set(rows.map(p => p.currency)));
  return <div className="min-h-screen bg-slate-50 text-slate-900" data-testid="investor-portal">
    {data.preview && <div className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm flex flex-wrap justify-between gap-2" data-testid="investor-preview-banner">
      <span><strong>Owner preview:</strong> This is {data.label}'s read-only view. Your own access is unchanged. Link status: {data.status}. For access checks, use a separate signed-in restricted account.</span>
      <a href="/sharing" className="underline font-medium">Back to Sharing &amp; Access</a>
    </div>}
    <div className="flex flex-col md:flex-row min-h-screen">
      <aside className="bg-slate-900 text-slate-100 md:w-64 md:shrink-0 p-5">
        <p className="text-xs uppercase tracking-widest text-slate-400">Private investor view</p>
        <h1 className="text-xl font-semibold mt-2 mb-7">{data.label}</h1>
        <p className="text-sm font-medium mb-3">Portfolios</p>
        <nav aria-label="Your investment categories" className="flex flex-wrap md:flex-col gap-1">
          {data.categories.map(c => <button key={c} onClick={() => setSelected(c)} aria-current={c === category ? "page" : undefined}
            className={`rounded px-3 py-2 text-left text-sm ${c === category ? "bg-slate-700 text-white" : "text-slate-300 hover:bg-slate-800"}`}>{c}</button>)}
        </nav>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8 space-y-6">
        <header className="flex justify-between items-start gap-4">
          <div><h2 className="text-2xl font-semibold">{category || "Your investments"}</h2>
            <p className="text-sm text-slate-500 mt-1">Read-only access · Assigned investments only</p></div>
          {!data.preview && <Button variant="outline" onClick={logout}>Sign out</Button>}
        </header>
        {!data.preview && <InvestorAccessChecks />}
        {!rows.length && <div className="rounded-xl border bg-white p-8">No investments are currently assigned to this view.</div>}
        <div className="flex flex-wrap gap-3">
          {currencies.map(currency => {
            const matching = rows.filter(r => r.currency === currency);
            const known = matching.filter(r => r.currentValue != null);
            return <div key={currency} className="rounded-xl border bg-white p-4 min-w-56">
              <p className="text-xs uppercase text-slate-500">{currency} · Recorded value</p>
              <p className="text-2xl font-semibold mt-1">{known.length ? money(known.reduce((s, r) => s + r.currentValue!, 0), currency) : "Unavailable"}</p>
              <p className="text-xs text-slate-500 mt-1">{matching.length} holding{matching.length === 1 ? "" : "s"}{known.length !== matching.length ? " · Partial valuation" : ""}</p>
            </div>;
          })}
        </div>
        {sections.map(section => <section key={section} className="rounded-xl border bg-white overflow-hidden">
          <h3 className="px-5 py-3 font-semibold border-b bg-slate-100/70">{section}</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-slate-500 border-b">
                {["Investment", "Units", "Purchase value", "Current value", "Gain / loss", "Valuation date"].map(title => <th key={title} className="p-4 text-left whitespace-nowrap">{title}</th>)}
              </tr></thead>
              <tbody>{rows.filter(r => r.section === section).map(row => <tr key={row.id} className="border-b last:border-0 align-top">
                <td className="p-4 min-w-64"><details><summary className="cursor-pointer font-medium">{row.name}</summary>
                  <dl className="mt-3 space-y-1 text-xs text-slate-500">
                    <div>Purchase date: {row.purchaseDate || "Unavailable"}</div>
                    <div>Saved XIRR: {row.reportedXirr == null ? "Unavailable" : `${row.reportedXirr.toFixed(2)}% (not independently verified)`}</div>
                    <div>Valuation basis: {row.valuationBasis}</div>
                  </dl>
                </details></td>
                <td className="p-4 whitespace-nowrap">{row.quantity?.toLocaleString("en-IN", { maximumFractionDigits: 4 }) ?? "—"}</td>
                <td className="p-4 whitespace-nowrap">{money(row.purchaseValue, row.currency)}</td>
                <td className="p-4 whitespace-nowrap">{money(row.currentValue, row.currency)}</td>
                <td className="p-4 whitespace-nowrap">{row.currentValue != null && row.purchaseValue != null ? money(row.currentValue - row.purchaseValue, row.currency) : "—"}</td>
                <td className="p-4 whitespace-nowrap">{row.valuationDate || "Not recorded"}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </section>)}
        <p className="text-xs text-slate-500 leading-relaxed max-w-4xl">{data.notice}</p>
      </main>
    </div>
  </div>;
}