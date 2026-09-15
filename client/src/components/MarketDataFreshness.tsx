import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

type FeedStatus = {
  status: "current" | "stale" | "unavailable";
  expected: number; current: number; stale: number; missing: number;
  lastAttemptAt: string | null; nextRetryAt: string | null; description: string;
};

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
  useEffect(() => {
    if (!data?.lastAttemptAt) return;
    if (lastVersion.current && lastVersion.current !== data.lastAttemptAt) {
      void client.invalidateQueries({ predicate: query =>
        /dashboard|family|portfolio|holding|promoter|iifl|performance|equity|lrs|mf-consolidated/i.test(String(query.queryKey[0])) });
    }
    lastVersion.current = data.lastAttemptAt;
  }, [data?.lastAttemptAt, client]);
  const current = data?.status === "current" && !isError;
  return <details data-testid="market-data-freshness"
    className={`rounded-md border px-3 py-2 text-xs ${current ? "border-border text-muted-foreground" : "border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"}`}>
    <summary className="cursor-pointer font-medium">
      {isLoading ? "Checking market-price freshness…"
        : isError || !data?.status ? "Market-price freshness could not be checked"
        : current ? `Market feed: ${data.current} quotes meet the dated-close check`
        : data.status === "unavailable" ? "Market feed unavailable — values may be from saved statements"
        : `Market prices need attention: ${data.stale} older quotes · ${data.missing} missing or undated`}
    </summary>
    <div className="mt-2 space-y-1">
      <p>{data?.description || "Prices must not be assumed current when the freshness check is unavailable. Check each holding’s valuation date."}</p>
      {data?.lastAttemptAt && <p>Last refresh attempt: {new Date(data.lastAttemptAt).toLocaleString()}. An attempt is not proof that every quote refreshed.</p>}
      {!current && <p>Incomplete refreshes retry automatically with a 15-minute minimum interval while the app is running. Older prices remain visible rather than being replaced with zero.</p>}
      {!current && <p>Returns and totals using older valuations should not be treated as current market performance.</p>}
    </div>
  </details>;
}