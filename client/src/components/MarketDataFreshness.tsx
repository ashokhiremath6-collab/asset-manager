import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

type FeedStatus = {
  quoteIssues?: Array<{ symbol: string; date: string | null; source: string | null; status: string }>;
  status: "current" | "stale" | "unavailable";
  expected: number; current: number; stale: number; missing: number;
  lastAttemptAt: string | null; nextRetryAt: string | null; description: string;
  /** Newer workers expose a monotonic revision instead of relying on timestamps. */
  revision?: string | number | null;
  marketRevision?: string | number | null;
  quoteRevision?: string | number | null;
  valuationRevision?: string | number | null;
  navRevision?: string | number | null;
  fxRevision?: string | number | null;
  navUpdatedAt?: string | null;
  fxUpdatedAt?: string | null;
  navStatus?: "current" | "stale" | "unavailable" | null;
  fxStatus?: "current" | "stale" | "unavailable" | null;
};

/** Only current valuation surfaces should be invalidated by a quote/NAV/FX revision. */
export function isCurrentValuationQueryKey(queryKey: readonly unknown[]) {
  const key = queryKey.map(String).join("/").toLowerCase();
  // Historical/report-period evidence has its own clock. Do not use a broad
  // `performance` exclusion here: current stock return/XIRR surfaces are
  // valuation-dependent and must refresh with the new quote feed revision.
  if (/histor(y|ical)|report|bridge|activity|period(?:-|_|\b)|gains-summary|statement|transaction|cash-?flow|realized|tax-lot|mf-performance|fund-return|benchmark|scorecard|research/.test(key)) {
    return false;
  }
  return /dashboard|family|portfolio|holding|stock-position|promoter|iifl|equity|lrs|mf-consolidated|short-term-funds|debt|nav|fx|foreign-summary|performance|xirr|return/.test(key);
}

export function MarketDataFreshness() {
  const client = useQueryClient();
  const lastVersion = useRef<string | null>(null);
  const { data, isError, isLoading } = useQuery<FeedStatus>({
    queryKey: ["/api/market-data/freshness"],
    queryFn: async () => {
      const response = await fetch("/api/market-data/freshness", { credentials: "include" });
      if (!response.ok) throw new Error("Could not check market-price freshness");
      return response.json();
    },
    staleTime: 30_000, refetchInterval: 60_000, retry: 1,
  });
  const revision = data
    ? [
      data.revision ?? "",
      data.marketRevision ?? "",
      data.quoteRevision ?? "",
      data.valuationRevision ?? "",
      data.navRevision ?? "",
      data.fxRevision ?? "",
      data.navUpdatedAt ?? "",
      data.fxUpdatedAt ?? "",
      // Older workers have no monotonic revision; keep the attempt timestamp
      // as a compatibility fallback without replacing newer feed revisions.
      data.lastAttemptAt || "",
    ].join("|")
    : null;
  useEffect(() => {
    if (!revision) return;
    if (lastVersion.current && lastVersion.current !== revision) {
      void client.invalidateQueries({ predicate: query =>
        isCurrentValuationQueryKey(query.queryKey) });
    }
    lastVersion.current = revision;
  }, [revision, client]);
  const current = data?.status === "current" && !isError;
  return <details data-testid="market-data-freshness"
    className={`rounded-md border px-3 py-2 text-xs ${current ? "border-border text-muted-foreground" : "border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"}`}>
    <summary className="cursor-pointer font-medium">
      {isLoading ? "Checking market-price freshness…"
        : isError || !data?.status ? "Market-price freshness could not be checked"
        : current ? `Market feed: ${data.current} quotes meet the dated-close check`
        : data.status === "unavailable" ? "Market feed unavailable — values may be from saved statements"
        : `Market feed: ${data.current}/${data.expected} quotes up to date · ${data.stale} older · ${data.missing} missing dates or prices`}
    </summary>
    <div className="mt-2 space-y-1">
      <p>{data?.description || "Prices must not be assumed current when the freshness check is unavailable. Check each holding’s valuation date."}</p>
      {!!data?.quoteIssues?.length && <ul className="list-disc pl-4" aria-label="Quotes awaiting an update">
        {data.quoteIssues.map(issue => <li key={issue.symbol}>
          <span className="font-medium">{issue.symbol}</span>
          {issue.date ? ` — last price dated ${issue.date}` : " — dated price unavailable"}
          {issue.source ? ` (${issue.source})` : ""}
        </li>)}
      </ul>}
      {data?.lastAttemptAt && <p>Last refresh attempt: {new Date(data.lastAttemptAt).toLocaleString()}. An attempt is not proof that every quote refreshed.</p>}
      {!current && <p>Incomplete refreshes retry automatically with a 15-minute minimum interval while the app is running. Older prices remain visible rather than being replaced with zero.</p>}
      {!current && <p>This is the shared market feed, not a count of affected holdings in the selected family. Statement-valued assets are assessed separately below.</p>}
    </div>
  </details>;
}