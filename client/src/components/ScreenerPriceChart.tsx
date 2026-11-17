import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const PERIODS = [
  { label: "1M", days: 30 },
  { label: "6M", days: 180 },
  { label: "1Y", days: 365 },
  { label: "3Y", days: 1095 },
  { label: "5Y", days: 1825 },
  { label: "All", days: 10000 },
] as const;

const INTL_CURRENCIES = new Set(["USD", "EUR", "GBP", "JPY", "HKD", "SGD", "CHF", "AUD", "CAD"]);

interface PricePoint {
  date: string;
  price: number;
}

interface PriceHistory {
  source: string;
  sourceUrl: string;
  currency: string;
  points: PricePoint[];
  asOf: string;
  days: number;
}

interface ChartPoint extends PricePoint {
  timestamp: number;
}

function formatPrice(value: number, currency: string) {
  const code = currency.trim();
  const normalizedCode = code.toUpperCase();
  if (normalizedCode === "INR") {
    return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  }

  const formattedNumber = value.toLocaleString("en", { maximumFractionDigits: 2 });

  // Yahoo may report UK and South African prices in their native minor units.
  // Keep those values untouched and make the unit explicit.
  if (code === "GBp" || normalizedCode === "GBX" || code === "GBx") {
    return `${code} ${formattedNumber}`;
  }
  if (normalizedCode === "ZAC") {
    return `${code} ${formattedNumber}`;
  }

  if (!INTL_CURRENCIES.has(normalizedCode)) {
    return `${code || "Unknown currency"} ${formattedNumber}`;
  }

  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: normalizedCode,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${code || "Unknown currency"} ${formattedNumber}`;
  }
}

function formatDate(value: string | number, year = false) {
  const date = typeof value === "number" ? new Date(value) : new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("en-IN", year
      ? { month: "short", year: "2-digit" }
      : { day: "numeric", month: "short", year: "numeric" });
}

function PriceTooltip({ active, payload, currency }: {
  active?: boolean;
  payload?: Array<{ payload: ChartPoint }>;
  currency: string;
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 shadow-md">
      <p className="text-xs text-muted-foreground">{formatDate(point.date)}</p>
      <p className="mt-0.5 font-mono text-sm font-semibold text-foreground">{formatPrice(point.price, currency)}</p>
    </div>
  );
}

export default function ScreenerPriceChart({ companyId, companyName, market = "India" }: {
  companyId: string;
  companyName: string;
  market?: "India" | "LRS";
}) {
  const [period, setPeriod] = useState<number>(365);
  const { data, error, isLoading, refetch, isFetching } = useQuery<PriceHistory>({
    queryKey: ["screener-price-history", companyId, period, market],
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `/api/companies/${encodeURIComponent(companyId)}/price-history?days=${period}&market=${market}`,
        { credentials: "include", signal },
      );
      const body = await response.json();
      if (!response.ok) {
        throw new Error(body?.message || `Price history request failed (${response.status})`);
      }
      return body as PriceHistory;
    },
    retry: false,
    staleTime: 15 * 60 * 1000,
  });

  const points: ChartPoint[] = (data?.points || [])
    .filter((point) => Number.isFinite(point.price) && Number.isFinite(Date.parse(`${point.date}T00:00:00Z`)))
    .map((point) => ({ ...point, timestamp: Date.parse(`${point.date}T00:00:00Z`) }));
  const currency = data?.currency || (market === "India" ? "INR" : "");
  const subtitle = market === "India"
    ? `${companyName} · Screener price series in INR`
    : data?.currency
      ? `${companyName} · ${data.source || "Market"} price series in ${data.currency}`
      : `${companyName} · Native-currency price series`;

  return (
    <Card className="overflow-hidden">
      <CardHeader className="gap-3 pb-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle className="text-base">Share price history</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            {subtitle}
          </p>
        </div>
        <div className="flex max-w-full gap-1 overflow-x-auto pb-1" aria-label="Price history period">
          {PERIODS.map(({ label, days }) => (
            <Button
              key={days}
              type="button"
              size="sm"
              variant={period === days ? "secondary" : "ghost"}
              className="h-7 shrink-0 px-2.5 text-xs"
              aria-pressed={period === days}
              onClick={() => setPeriod(days)}
            >
              {label}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="pt-2">
        {isLoading ? (
          <div role="status" aria-label={`Loading ${companyName} price history`} className="space-y-3">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-[280px] w-full rounded-md" />
          </div>
        ) : error ? (
          <div role="alert" className="flex min-h-[280px] flex-col items-center justify-center gap-3 rounded-md border border-dashed px-5 text-center">
            <div>
              <p className="text-sm font-medium">Price history is unavailable</p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                {error instanceof Error ? error.message : "The sourced price history could not be loaded."}
              </p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={`mr-1.5 size-3.5 ${isFetching ? "animate-spin" : ""}`} />
              Try again
            </Button>
          </div>
        ) : !points.length ? (
          <div className="flex min-h-[280px] items-center justify-center rounded-md border border-dashed px-5 text-center">
            <p className="text-sm text-muted-foreground">
              No sourced share-price history is available for this period.
            </p>
          </div>
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="font-mono text-lg font-semibold tracking-tight">
                {formatPrice(points[points.length - 1].price, currency)}
              </p>
              {data?.asOf && <p className="text-xs text-muted-foreground">As of {formatDate(data.asOf)}</p>}
            </div>
            <div className="h-[280px] w-full" role="img" aria-label={`${companyName} share price history chart`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 8, right: 12, bottom: 2, left: 2 }}>
                  <CartesianGrid strokeDasharray="3 5" vertical={false} className="stroke-border" />
                  <XAxis
                    dataKey="timestamp"
                    type="number"
                    scale="time"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={(value: number) => period <= 365
                      ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
                      : formatDate(value, true)}
                    tick={{ fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    dataKey="price"
                    domain={["auto", "auto"]}
                    tickFormatter={(value: number) => formatPrice(value, currency)}
                    tick={{ fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={74}
                  />
                  <Tooltip content={<PriceTooltip currency={currency} />} />
                  <Line
                    type="linear"
                    dataKey="price"
                    stroke="hsl(var(--primary))"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 0 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            {data?.sourceUrl && (
              <div className="mt-2 flex justify-end">
                <a
                  href={data.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  Source: {data.source || (market === "India" ? "Screener.in" : "Yahoo Finance")}
                  <ArrowUpRight className="size-3" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
