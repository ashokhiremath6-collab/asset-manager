import { AlertTriangle, Database, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

export type ValuationSource = "cached" | "statement" | "mixed";

export interface PriceFreshness {
  eligiblePortfolios: number;
  cachedPortfolios: number;
  mixedPortfolios: number;
  statementPortfolios: number;
  staleCachedPortfolios: number;
  latestMarketPriceAt: string | null;
  refreshPending: boolean;
}

function formatPriceDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const direct = Date.parse(value);
  const parsed = Number.isFinite(direct) ? direct : Date.parse(value.replace(/-/g, " "));
  if (!Number.isFinite(parsed)) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(value.includes("T") ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(new Date(parsed));
}

export function ValuationSourceLabel({
  source,
  priceDate,
  stale,
  className,
}: {
  source?: ValuationSource;
  priceDate?: string | null;
  stale?: boolean;
  className?: string;
}) {
  if (!source) return null;
  const label = source === "cached"
    ? "Cached market price"
    : source === "mixed" ? "Cached + statement" : "Statement value";
  const date = source !== "statement" ? formatPriceDate(priceDate) : null;
  return (
    <div className={cn("text-[10px]", source === "cached" && !stale ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400", className)}>
      {label}{stale ? " (stale)" : ""}{date ? ` · ${date}` : ""}
    </div>
  );
}

export function PriceFreshnessNotice({
  freshness,
  className,
}: {
  freshness?: PriceFreshness | null;
  className?: string;
}) {
  if (!freshness || freshness.eligiblePortfolios === 0) return null;
  const cached = freshness.cachedPortfolios;
  const mixed = freshness.mixedPortfolios;
  const statement = freshness.statementPortfolios;
  const latest = formatPriceDate(freshness.latestMarketPriceAt);
  const warning = freshness.staleCachedPortfolios > 0 || statement > 0;

  let message: string;
  if (freshness.refreshPending && cached === 0 && mixed === 0) {
    message = "Showing imported statement values while market prices update in the background.";
  } else {
    const parts = [
      cached > 0 ? `${cached} cached` : "",
      mixed > 0 ? `${mixed} mixed` : "",
      statement > 0 ? `${statement} statement` : "",
    ].filter(Boolean);
    message = `Valuations: ${parts.join(" · ")}${latest ? ` · latest market data ${latest}` : ""}.`;
    if (freshness.refreshPending) message += " Refreshing in the background.";
  }

  const Icon = freshness.refreshPending ? RefreshCw : warning ? AlertTriangle : Database;
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
        warning
          ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
          : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200",
        className,
      )}
      data-testid="notice-price-freshness"
    >
      <Icon className={cn("mt-0.5 size-3.5 shrink-0", freshness.refreshPending && "animate-spin")} />
      <span>{message}</span>
    </div>
  );
}