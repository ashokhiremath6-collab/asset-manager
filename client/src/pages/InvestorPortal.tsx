import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, LayoutDashboard, LogOut, ShieldCheck } from "lucide-react";
import type { InvestorCategory, InvestorView } from "@shared/investor-view";
import { investorChevronRows, investorSummary } from "@shared/investor-main-view";
import { ChevronHoldingsTable } from "@/components/ChevronHoldingsTable";
import InvestorAccessChecks from "@/components/InvestorAccessChecks";
import { InvestmentTotalCard } from "@/components/InvestmentTotalCard";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

type InvestorSummary = {
  currencies: Array<{
    currency: string;
    positions: number;
    currentValue: number | null;
    purchaseValue: number | null;
    gainValue: number | null;
    valuedCount: number;
    costedCount: number;
    pairedCount: number;
    partial: boolean;
  }>;
  categories: Array<{
    category: InvestorCategory;
    currency: string;
    count: number;
    currentValue: number | null;
    partial: boolean;
  }>;
};

export default function InvestorPortal({ userId }: { userId: string }) {
  const id = window.location.pathname.startsWith("/investor/") ? window.location.pathname.split("/")[2] : "";
  const [selected, setSelected] = useState<InvestorCategory | null>(null);
  const query = useQuery<InvestorView>({
    queryKey: ["investor-view", userId, id],
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/investor-view${id ? `/${encodeURIComponent(id)}` : ""}`, { signal, credentials: "include", cache: "no-store" });
      if (!res.ok) {
        let message = "Investor view unavailable.";
        try { message = (await res.json()).message || message; } catch {}
        throw new Error(message);
      }
      return res.json();
    },
    retry: false, staleTime: 0, refetchInterval: 30000, refetchOnWindowFocus: "always",
  });
  const logout = async () => {
    try { await fetch("/api/logout", { method: "POST", credentials: "include" }); } catch {}
    window.location.assign("/");
  };

  if (query.isLoading && !query.data) {
    return <div className="flex min-h-[100dvh] bg-background" aria-busy="true">
      <aside className="hidden w-56 shrink-0 flex-col gap-5 border-r border-sidebar-border bg-sidebar p-5 text-sidebar-foreground md:flex">
        <div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground"><Briefcase className="size-4" /></div><div><p className="text-sm font-bold">Equity Decision Desk</p><p className="text-xs text-sidebar-foreground/60">Private investor view</p></div></div>
        <Skeleton className="h-9 w-full bg-sidebar-accent" />
        <Skeleton className="h-8 w-full bg-sidebar-accent" />
      </aside>
      <main className="w-full space-y-6 p-6 md:p-8">
        <Skeleton className="h-9 w-64" />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"><Skeleton className="h-32" /><Skeleton className="h-32" /></div>
        <Skeleton className="h-80 w-full" />
      </main>
    </div>;
  }

  // A failed refresh must never fall through to stale scoped values from a prior response.
  if (query.isError || !query.data) return <main className="grid min-h-[100dvh] place-items-center bg-background p-6">
    <section className="w-full max-w-lg rounded-xl border bg-card p-7 shadow-sm">
      <div className="mb-4 grid size-10 place-items-center rounded-lg bg-destructive/10 text-destructive"><ShieldCheck className="size-5" /></div>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Equity Decision Desk</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Private investor view</h1>
      <p role="alert" className="mt-2 text-sm text-muted-foreground">{query.error?.message || "Investor view unavailable."}</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>{query.isFetching ? "Checking access…" : "Try again"}</Button>
        <Button variant="ghost" onClick={() => void logout()}>Sign out</Button>
      </div>
    </section>
  </main>;

  const data = query.data;
  const category = selected && data.categories.includes(selected) ? selected : null;
  const categoryPositions = category ? data.positions.filter(position => position.category === category) : [];
  const summary = investorSummary(data.positions) as InvestorSummary;
  const tableRows = investorChevronRows(categoryPositions);

  return <div className="flex min-h-[100dvh] bg-background text-foreground" data-testid="investor-portal">
    <aside className="hidden w-56 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex md:flex-col">
      <div className="border-b border-sidebar-border px-5 py-5">
        <div className="flex items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
            <svg width="21" height="21" viewBox="0 0 22 22" fill="none" aria-hidden="true">
              <path d="M4 16L8 10L12 13L18 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M15 5H18V8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <line x1="4" y1="18" x2="18" y2="18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.55" />
            </svg>
          </div>
          <div className="min-w-0"><h1 className="text-sm font-bold tracking-tight">Equity Decision Desk</h1><p className="text-[11px] text-sidebar-foreground/60">Research &amp; Workflow</p></div>
        </div>
        <div className="mt-5 rounded-md border border-sidebar-border bg-sidebar-accent/40 px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/50">Restricted view</p>
          <p className="mt-1 truncate text-sm font-medium">{data.label}</p>
        </div>
      </div>
      <nav aria-label="Assigned investment categories" className="flex-1 space-y-1 overflow-y-auto p-3">
        <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/40">Workspace</p>
        <button onClick={() => setSelected(null)} aria-current={!category ? "page" : undefined}
          className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors ${!category ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"}`}>
          <LayoutDashboard className={`size-4 ${!category ? "text-primary" : "text-sidebar-foreground/50"}`} />Dashboard
        </button>
        <p className="px-3 pb-1 pt-5 text-[10px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/40">Assigned investments</p>
        {data.categories.map(item => <button key={item} onClick={() => setSelected(item)} aria-current={item === category ? "page" : undefined}
          className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors ${item === category ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"}`}>
          <Briefcase className={`size-3.5 ${item === category ? "text-primary" : "text-sidebar-foreground/40"}`} /><span className="truncate">{item}</span>
        </button>)}
      </nav>
      <div className="border-t border-sidebar-border p-3">
        <p className="mb-2 truncate px-2 text-xs text-sidebar-foreground/55">{data.label} · read only</p>
        <button onClick={() => void logout()} className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-sidebar-foreground/65 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground">
          <LogOut className="size-4" />Sign out
        </button>
      </div>
    </aside>

    <main className="min-w-0 flex-1">
      {data.preview && <div className="flex flex-col gap-2 border-b border-amber-500/25 bg-amber-500/[0.07] px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6" data-testid="investor-preview-banner">
        <p><strong className="font-semibold text-amber-900 dark:text-amber-200">Owner preview</strong><span className="text-muted-foreground"> · This is {data.label}&apos;s read-only view. Your own access is unchanged. Link status: {data.status}. For access checks, use a separate signed-in restricted account.</span></p>
        <a href="/sharing" className="shrink-0 font-medium text-amber-900 underline underline-offset-2 dark:text-amber-200">Back to Sharing &amp; Access</a>
      </div>}
      <div className="mx-auto max-w-[1600px] space-y-6 p-4 pt-16 sm:p-6 md:pt-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Assigned portfolio</p><h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{category || "Dashboard"}</h2>
            <p className="mt-1 text-sm text-muted-foreground">Read-only access · Investments assigned to {data.label}</p></div>
          <Button variant="outline" size="sm" onClick={() => void logout()} className="md:hidden"><LogOut className="mr-2 size-4" />Sign out</Button>
        </header>
        <nav aria-label="Investment navigation" className="flex gap-1 overflow-x-auto pb-1 md:hidden">
          <button onClick={() => setSelected(null)} aria-current={!category ? "page" : undefined} className={`shrink-0 rounded-md px-3 py-2 text-xs font-medium ${!category ? "bg-primary text-primary-foreground" : "border bg-card text-muted-foreground"}`}>Dashboard</button>
          {data.categories.map(item => <button key={item} onClick={() => setSelected(item)} aria-current={item === category ? "page" : undefined} className={`shrink-0 rounded-md px-3 py-2 text-xs font-medium ${item === category ? "bg-primary text-primary-foreground" : "border bg-card text-muted-foreground"}`}>{item}</button>)}
        </nav>
        {!data.preview && <InvestorAccessChecks />}

        {!category ? <section aria-label="Assigned investments dashboard" data-testid="investor-dashboard" className="space-y-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><h3 className="text-base font-semibold">Recorded portfolio value</h3><p className="text-sm text-muted-foreground">Currency totals stay separate; incomplete values remain identified as partial.</p></div>
            {query.isFetching && <span role="status" className="text-xs text-muted-foreground">Refreshing scoped view…</span>}
          </div>
          {!data.positions.length ? <div className="rounded-lg border border-dashed bg-card px-6 py-12 text-center">
            <div className="mx-auto grid size-11 place-items-center rounded-full bg-muted text-muted-foreground"><Briefcase className="size-5" /></div>
            <h3 className="mt-4 font-semibold">No assigned investments</h3><p className="mt-1 text-sm text-muted-foreground">There are no holdings to summarize in this investor view.</p>
          </div> : <>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {summary.currencies.map(item => <div key={item.currency} className="space-y-3">
                <InvestmentTotalCard
                  title={`${item.currency} · ${item.partial ? "Known subtotal" : "Recorded value"}`}
                  value={item.currentValue}
                  currency={item.currency}
                  caption={`${item.valuedCount} of ${item.positions} holding${item.positions === 1 ? "" : "s"} valued${item.partial ? " · partial coverage" : ""}`}
                  testId={`investor-total-${item.currency}`}
                  valueTestId={`investor-value-${item.currency}`}
                />
                <div className="rounded-md border bg-card px-4 py-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Matched cost · gain / loss</p>
                  <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">{item.costedCount} costed · {item.pairedCount} matched pairs</span>
                    {item.gainValue == null
                      ? <span className="font-mono text-xs text-muted-foreground">Unavailable</span>
                      : <AmountWithTooltip value={item.gainValue} currency={item.currency} className="font-mono font-medium" />}
                  </div>
                  {item.pairedCount !== item.positions && <p className="mt-1 text-[11px] text-muted-foreground">Gain / loss reflects matched holdings only; missing values are not treated as zero.</p>}
                </div>
              </div>)}
            </div>
            <section>
              <div className="mb-3"><h3 className="text-lg font-semibold">Asset-class breakdown</h3><p className="text-sm text-muted-foreground">Recorded values by assigned category and currency. No cross-currency allocation is inferred.</p></div>
              <div className="overflow-hidden rounded-lg border bg-card">
                {summary.categories.map((item, index) => <div key={`${item.category}-${item.currency}`} className={`flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 ${index ? "border-t" : ""}`}>
                  <div><h4 className="font-medium">{item.category}</h4><p className="mt-1 text-xs text-muted-foreground">{item.count} holding{item.count === 1 ? "" : "s"} · {item.currency}</p></div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="text-right">
                      <div className="font-mono text-sm font-semibold">{item.currentValue == null ? "Unavailable" : <AmountWithTooltip value={item.currentValue} currency={item.currency} className="font-mono font-semibold" />}</div>
                      {item.partial && <p className="text-[10px] text-muted-foreground">Partial valuation</p>}
                    </div>
                    <Button variant="outline" size="sm" aria-label={`View ${item.category} investments`} onClick={() => setSelected(item.category)}>View category</Button>
                  </div>
                </div>)}
              </div>
            </section>
          </>}
          <p className="max-w-4xl text-xs leading-relaxed text-muted-foreground">{data.notice}</p>
        </section> : <section className="space-y-5" data-testid="investor-category-view">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div><p className="text-sm text-muted-foreground">Scoped holdings · {categoryPositions.length} total</p><p className="mt-1 text-xs text-muted-foreground">Values and valuation details reflect the supplied recorded position only.</p></div>
          </div>
          {categoryPositions.some(position => position.currentValue == null) && <p className="text-xs text-muted-foreground">Partial valuation: totals include known values only. Missing values are not zero.</p>}
          {!categoryPositions.length
            ? <div className="rounded-lg border border-dashed bg-card px-6 py-12 text-center"><h3 className="font-semibold">No holdings in this category</h3><p className="mt-1 text-sm text-muted-foreground">No investments are currently assigned to this view.</p></div>
            : <div className="overflow-hidden rounded-lg border bg-card">
                <ChevronHoldingsTable
                  rows={tableRows}
                  testIdPrefix="investor"
                  readOnly
                  requireCompleteFinancialTotals
                  showStatementDate
                  statementDateLabel="Valuation date"
                />
              </div>}
          <p className="max-w-4xl text-xs leading-relaxed text-muted-foreground">{data.notice}</p>
        </section>}
      </div>
    </main>
  </div>;
}
