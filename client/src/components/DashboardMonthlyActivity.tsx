import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, LoaderCircle, RotateCw } from "lucide-react";
import type { DashboardActivityItem, DashboardActivityGroup } from "@shared/dashboard-activity-groups";
import { groupDashboardActivity } from "@shared/dashboard-activity-groups";
import type { DashboardMonthlyActivity as DashboardMonthlyActivityData, MonthlyActivityItem } from "@shared/dashboard-monthly-activity";
import { currentIstIsoDate } from "@shared/ist-date";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";

type Props = {
  entityIds?: string[] | null;
  includeUnassigned?: boolean;
  scopeLabel: string;
};

type EntityActivity = {
  key: string;
  label: string;
  items: MonthlyActivityItem[];
  groups: Array<DashboardActivityGroup & { item: MonthlyActivityItem }>;
};

type CurrencyTotal = { known: number; knownCount: number; missing: number };

const currentMonth = () => currentIstIsoDate().slice(0, 7);

function shiftMonth(month: string, amount: number) {
  const [year, monthNumber] = month.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, monthNumber - 1 + amount, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 1, 1, 12)).toLocaleDateString("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function dateLabel(date: string) {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return date;
  return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function entityKey(item: MonthlyActivityItem) {
  if (item.entityId) return `entity:${item.entityId}`;
  const normalizedName = item.entityName?.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  return normalizedName ? `name:${normalizedName}` : "unassigned";
}

function addCurrencyTotal(totals: Map<string, CurrencyTotal>, item: MonthlyActivityItem) {
  const currency = item.currency || "Unknown currency";
  const total = totals.get(currency) ?? { known: 0, knownCount: 0, missing: 0 };
  if (typeof item.amount === "number" && Number.isFinite(item.amount)) {
    total.known += Math.abs(item.amount);
    total.knownCount += 1;
  } else {
    total.missing += 1;
  }
  totals.set(currency, total);
}

function CurrencyTotals({ items }: { items: MonthlyActivityItem[] }) {
  const investments = new Map<string, CurrencyTotal>();
  const withdrawals = new Map<string, CurrencyTotal>();
  items.forEach(item => addCurrencyTotal(item.direction === "investment" ? investments : withdrawals, item));

  const renderTotals = (totals: Map<string, CurrencyTotal>) => {
    if (!totals.size) return <span className="text-muted-foreground">—</span>;
    return (
      <span className="flex flex-wrap gap-x-3 gap-y-1">
        {[...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, total]) => (
          <span key={currency} className="whitespace-nowrap" data-private>
            {total.missing > 0 && <span className="mr-1 text-muted-foreground">Partial</span>}
            {total.knownCount > 0
              ? <AmountWithTooltip
                  value={total.known}
                  currency={currency}
                  display={formatCurrency(total.known, currency)}
                  className="font-mono tabular-nums"
                />
              : <span className="text-muted-foreground" data-private>—</span>}
            <span className="ml-1 text-xs text-muted-foreground">{currency}</span>
          </span>
        ))}
      </span>
    );
  };

  return (
    <>
      <div className="flex min-w-0 items-start gap-2">
        <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
        <div className="min-w-0"><span className="mr-2 text-muted-foreground">Investments</span>{renderTotals(investments)}</div>
      </div>
      <div className="mt-1 flex min-w-0 items-start gap-2">
        <ArrowDownLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
        <div className="min-w-0"><span className="mr-2 text-muted-foreground">Withdrawals</span>{renderTotals(withdrawals)}</div>
      </div>
    </>
  );
}

function ActivityAmount({ item }: { item: MonthlyActivityItem }) {
  if (typeof item.amount !== "number" || !Number.isFinite(item.amount)) {
    return <span className="text-muted-foreground" data-private>—</span>;
  }
  return (
    <AmountWithTooltip
      value={Math.abs(item.amount)}
      currency={item.currency || "INR"}
      className="font-mono tabular-nums"
    />
  );
}

function groupedRows(items: MonthlyActivityItem[]) {
  return groupDashboardActivity(items as DashboardActivityItem[], { consolidateDailyTrades: true }).map(group => ({
    ...group,
    item: {
      ...group.item,
      kind: (group.fills as MonthlyActivityItem[]).some(fill => fill.kind === "Full redemption")
        ? "Full redemption" : (group.fills as MonthlyActivityItem[]).some(fill => fill.kind === "New investment")
          ? "New investment" : (group.item as MonthlyActivityItem).kind,
      direction: (group.item as MonthlyActivityItem).direction,
    },
  }));
}

function ActivityRow({ group }: { group: EntityActivity["groups"][number] }) {
  const item = group.item;
  const amount = <ActivityAmount item={item} />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 border-t border-border/70 px-3 py-2.5 first:border-0 sm:grid-cols-[92px_minmax(0,1fr)_minmax(115px,auto)_minmax(115px,auto)] sm:px-4" data-private>
      <span className="text-xs tabular-nums text-muted-foreground">{dateLabel(item.date)}</span>
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-foreground">{item.name || "Unnamed asset"}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span>{item.assetClass || "Other asset"}</span>
          {(item.accountName || item.portfolioId) && <><span aria-hidden="true">·</span><span>{item.accountName || "Portfolio"}</span></>}
          <span aria-hidden="true">·</span>
          <span>{item.kind}</span>
        </div>
      </div>
      <div className="col-start-2 text-xs text-muted-foreground sm:col-start-3 sm:text-right">
        {item.direction === "investment" ? amount : "—"}
      </div>
      <div className="col-start-3 text-xs text-muted-foreground sm:col-start-4 sm:text-right">
        {item.direction === "withdrawal" ? amount : "—"}
      </div>
      {group.fills.length > 1 && (
        <details className="col-span-3 -mx-3 mt-1 border-t border-border/60 px-3 pt-2 sm:col-span-4 sm:-mx-4 sm:px-4">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDown className="h-3.5 w-3.5 transition-transform [details[open]_&]:rotate-180" aria-hidden="true" />
            {group.fills.length} line items
          </summary>
          <div className="mt-2 space-y-1.5 border-l border-border pl-3">
            {group.fills.map(fill => (
              <div key={fill.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs" data-private>
                <span className="text-muted-foreground">{dateLabel(fill.date)} · {fill.action || "Trade"}</span>
                {typeof fill.amount === "number" && Number.isFinite(fill.amount)
                  ? <AmountWithTooltip value={Math.abs(fill.amount)} currency={fill.currency || "INR"} className="font-mono tabular-nums" />
                  : <span className="text-muted-foreground">—</span>}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

export function DashboardMonthlyActivity({
  entityIds,
  includeUnassigned = false,
  scopeLabel,
}: Props) {
  const [month, setMonth] = useState(currentMonth);
  const todayMonth = currentMonth();
  const idsKey = useMemo(
    () => (entityIds ? [...entityIds].sort().join(",") : "") + (includeUnassigned ? ":u1" : ""),
    [entityIds, includeUnassigned],
  );
  const query = useQuery<DashboardMonthlyActivityData>({
    queryKey: ["dashboard-monthly-activity", month, idsKey],
    queryFn: ({ signal }) => api.getDashboardMonthlyActivity(month, entityIds, includeUnassigned, signal),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const items = useMemo(
    () => [...(query.data?.items ?? [])].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)),
    [query.data?.items],
  );
  const entities = useMemo(() => {
    const map = new Map<string, MonthlyActivityItem[]>();
    items.forEach(item => {
      const key = entityKey(item);
      const rows = map.get(key) ?? [];
      rows.push(item);
      map.set(key, rows);
    });
    return [...map.entries()].map(([key, rows]): EntityActivity => {
      const firstNamed = rows.find(row => row.entityName?.trim())?.entityName?.trim();
      const entityLabel = key === "unassigned" ? "Unassigned" : firstNamed || "Entity";
      return { key, label: entityLabel, items: rows, groups: groupedRows(rows) };
    }).sort((a, b) => {
      if (a.key === "unassigned") return 1;
      if (b.key === "unassigned") return -1;
      return a.label.localeCompare(b.label);
    });
  }, [items]);

  const chooseMonth = (value: string) => {
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value <= todayMonth && value >= "1900-01") setMonth(value);
  };
  const hasData = query.data !== undefined;
  const showRows = hasData && !query.isLoading;

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm" data-testid="monthly-activity-panel">
      <header className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">Monthly activity</h2>
            <span className="rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground">{scopeLabel}</span>
          </div>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
            Recorded investments and withdrawals by entity.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5" aria-label="Choose activity month">
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Refresh monthly activity" disabled={query.isFetching} onClick={() => void query.refetch()}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Previous month" onClick={() => chooseMonth(shiftMonth(month, -1))}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <input
            type="month"
            value={month}
            min="1900-01"
            max={todayMonth}
            onChange={event => chooseMonth(event.target.value)}
            aria-label="Activity month"
            data-testid="monthly-activity-month"
            className="h-8 w-[150px] rounded-md border border-input bg-background px-2 text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Next month" disabled={month >= todayMonth} onClick={() => chooseMonth(shiftMonth(month, 1))}>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </header>

      {query.isError ? (
        <div className="flex flex-col items-center justify-center gap-2 px-5 py-9 text-center" role="alert">
          <p className="text-sm font-medium text-foreground">{hasData ? "Monthly activity could not be refreshed" : "Monthly activity could not be loaded"}</p>
          <p className="text-xs text-muted-foreground">
            {hasData && "Showing the last loaded activity. "}
            {query.error instanceof Error ? query.error.message : "Please retry."}
          </p>
          <p className="text-xs text-muted-foreground">{monthLabel(month)} · {scopeLabel}</p>
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>
            <RotateCw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />Try again
          </Button>
        </div>
      ) : null}

      {query.isLoading ? (
        <div className="space-y-3 px-5 py-6" aria-label="Loading monthly activity" aria-busy="true">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />Loading {monthLabel(month)}…
          </div>
          <div className="h-10 animate-pulse rounded-md bg-muted/70" />
          <div className="h-10 animate-pulse rounded-md bg-muted/50" />
        </div>
      ) : hasData && !items.length ? (
        <div className="px-5 py-9 text-center">
          <p className="text-sm font-medium text-foreground">No recorded activity for {monthLabel(month)}</p>
          <p className="mt-1 text-xs text-muted-foreground">There are no investment or redemption records in this month for {scopeLabel}.</p>
        </div>
      ) : showRows ? (
        <div className="divide-y divide-border/70">
          {entities.map(entity => (
            <details key={entity.key} open className="group" data-testid="monthly-activity-entity">
              <summary className="flex cursor-pointer list-none flex-col gap-2 px-4 py-3 outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <span className="flex min-w-0 items-center gap-2">
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
                  <span className="truncate text-sm font-semibold text-foreground" data-private>{entity.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{entity.groups.length} {entity.groups.length === 1 ? "activity" : "activities"}</span>
                </span>
                <span className="grid gap-x-5 gap-y-0.5 pl-6 text-xs sm:grid-cols-2 sm:pl-0">
                  <CurrencyTotals items={entity.items} />
                </span>
              </summary>
              <div className="border-t border-border/70 bg-muted/15">
                <div className="hidden grid-cols-[92px_minmax(0,1fr)_minmax(115px,auto)_minmax(115px,auto)] gap-3 px-4 py-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground sm:grid">
                  <span>Date</span><span>Asset / account · activity</span><span className="text-right">Investments</span><span className="text-right">Withdrawals</span>
                </div>
            <div className="max-h-[440px] overflow-y-auto">
              {entity.groups.map(group => <ActivityRow key={group.item.id} group={group} />)}
            </div>
              </div>
            </details>
          ))}
        </div>
      ) : null}

      <footer className="border-t border-border/70 px-4 py-2.5 text-[11px] text-muted-foreground sm:px-5">
        {monthLabel(month)} · Amounts shown in their original currencies.
      </footer>
    </section>
  );
}

export default DashboardMonthlyActivity;
