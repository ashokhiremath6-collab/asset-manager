import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Grid3X3, Activity, AlertTriangle, TrendingUp } from "lucide-react";

function getCorrelationColor(value: number): string {
  if (value >= 0.8) return "rgb(185, 28, 28)";
  if (value >= 0.6) return "rgb(220, 38, 38)";
  if (value >= 0.4) return "rgb(248, 113, 113)";
  if (value >= 0.2) return "rgb(254, 178, 178)";
  if (value >= 0) return "rgb(255, 255, 255)";
  if (value >= -0.2) return "rgb(191, 219, 254)";
  if (value >= -0.4) return "rgb(147, 197, 253)";
  if (value >= -0.6) return "rgb(96, 165, 250)";
  if (value >= -0.8) return "rgb(59, 130, 246)";
  return "rgb(29, 78, 216)";
}

function getTextColor(value: number): string {
  if (Math.abs(value) >= 0.6) return "white";
  return "rgb(15, 23, 42)";
}

function shortName(name: string): string {
  if (name.length <= 12) return name;
  return name.slice(0, 10) + "…";
}

export default function CorrelationMatrix() {
  const [hoveredCell, setHoveredCell] = useState<{ i: number; j: number } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["correlation-matrix"],
    queryFn: api.getCorrelationMatrix,
    staleTime: 10 * 60 * 1000,
  });

  const stocks: Array<{ ticker: string; name: string; value: number }> = data?.stocks || [];
  const matrix: number[][] = data?.matrix || [];
  const n = stocks.length;

  let avgCorrelation = 0;
  let highlyCorrelatedPairs: Array<{ stock1: string; stock2: string; value: number }> = [];
  let pairCount = 0;

  if (n > 1) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const val = matrix[i]?.[j] || 0;
        avgCorrelation += val;
        pairCount++;
        if (val > 0.7) {
          highlyCorrelatedPairs.push({
            stock1: stocks[i].name,
            stock2: stocks[j].name,
            value: val,
          });
        }
      }
    }
    avgCorrelation = pairCount > 0 ? avgCorrelation / pairCount : 0;
    highlyCorrelatedPairs.sort((a, b) => b.value - a.value);
  }

  const diversificationScore = Math.round(100 - avgCorrelation * 100);

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300" data-testid="correlation-loading">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Correlation Matrix</h2>
          <p className="text-muted-foreground">Analyzing price correlations between your holdings…</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-lg" />)}
        </div>
        <Skeleton className="h-[500px] w-full rounded-lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Correlation Matrix</h2>
        </div>
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <AlertTriangle className="size-12 text-destructive mb-4" />
            <p className="text-lg font-medium" data-testid="text-error">Failed to load correlation data</p>
            <p className="text-sm text-muted-foreground mt-1">{(error as Error).message}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (n < 2) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Correlation Matrix</h2>
        </div>
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <Grid3X3 className="size-12 text-muted-foreground mb-4" />
            <p className="text-lg font-medium" data-testid="text-no-data">Not enough stock holdings</p>
            <p className="text-sm text-muted-foreground mt-1">
              You need at least 2 equity holdings with tickers to generate a correlation matrix.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500" data-testid="correlation-matrix-page">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">Correlation Matrix</h2>
        <p className="text-muted-foreground">
          Price correlation heatmap based on 6 months of daily returns
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card data-testid="card-stocks-analyzed">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Stocks Analyzed</CardTitle>
            <Grid3X3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{n}</div>
            <p className="text-xs text-muted-foreground mt-1">Top holdings by value</p>
          </CardContent>
        </Card>

        <Card data-testid="card-avg-correlation">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Avg Correlation</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono">{avgCorrelation.toFixed(2)}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {avgCorrelation > 0.5 ? "High — holdings move together" : avgCorrelation > 0.3 ? "Moderate correlation" : "Low — well diversified"}
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-high-pairs">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Highly Correlated Pairs</CardTitle>
            <AlertTriangle className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{highlyCorrelatedPairs.length}</div>
            <p className="text-xs text-muted-foreground mt-1">Pairs with correlation &gt; 0.7</p>
          </CardContent>
        </Card>

        <Card data-testid="card-diversification-score">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Diversification Score</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{diversificationScore}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {diversificationScore >= 70 ? "Good diversification" : diversificationScore >= 50 ? "Moderate" : "Poor — high concentration risk"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card data-testid="card-heatmap">
        <CardHeader>
          <CardTitle>Price Correlation Heatmap</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto md:overflow-x-visible">
            <table className="w-full border-collapse" data-testid="table-heatmap">
              <thead className="sticky top-0 z-20 bg-card">
                <tr>
                  <th className="p-2 text-xs font-medium text-muted-foreground text-left sticky left-0 bg-card z-10 min-w-[100px]" />
                  {stocks.map((s, j) => (
                    <th key={j} className="p-1 text-[10px] font-medium text-muted-foreground text-center min-w-[60px] max-w-[80px]">
                      <div className="truncate" title={s.name}>{shortName(s.ticker.replace(".NS", "").replace(".BO", ""))}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {stocks.map((rowStock, i) => (
                  <tr key={i}>
                    <td className="p-2 text-xs font-medium text-left sticky left-0 bg-card z-10 whitespace-nowrap">
                      <div className="truncate max-w-[120px]" title={rowStock.name}>
                        {shortName(rowStock.name)}
                      </div>
                    </td>
                    {stocks.map((colStock, j) => {
                      const val = matrix[i]?.[j] ?? 0;
                      const isHovered = hoveredCell?.i === i && hoveredCell?.j === j;
                      return (
                        <td
                          key={j}
                          className="p-0 text-center relative cursor-pointer transition-all"
                          data-testid={`cell-${i}-${j}`}
                          onMouseEnter={() => setHoveredCell({ i, j })}
                          onMouseLeave={() => setHoveredCell(null)}
                        >
                          <div
                            className="w-full h-10 flex items-center justify-center text-[11px] font-mono font-medium border border-background/50"
                            style={{
                              backgroundColor: getCorrelationColor(val),
                              color: getTextColor(val),
                              transform: isHovered ? "scale(1.15)" : "scale(1)",
                              zIndex: isHovered ? 20 : 1,
                              position: "relative",
                              transition: "transform 0.15s ease",
                              boxShadow: isHovered ? "0 4px 12px rgba(0,0,0,0.2)" : "none",
                            }}
                          >
                            {val.toFixed(2)}
                          </div>
                          {isHovered && (
                            <div className="absolute z-30 bottom-full left-1/2 -translate-x-1/2 mb-2 bg-popover text-popover-foreground border rounded-md shadow-lg px-3 py-2 text-xs whitespace-nowrap pointer-events-none">
                              <div className="font-semibold">{rowStock.name} × {colStock.name}</div>
                              <div className="font-mono mt-0.5">Correlation: {val.toFixed(4)}</div>
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-center gap-1 mt-6">
            <span className="text-xs text-muted-foreground mr-2">-1.0</span>
            {[
              "rgb(29, 78, 216)", "rgb(59, 130, 246)", "rgb(96, 165, 250)",
              "rgb(147, 197, 253)", "rgb(191, 219, 254)", "rgb(255, 255, 255)",
              "rgb(254, 178, 178)", "rgb(248, 113, 113)", "rgb(220, 38, 38)", "rgb(185, 28, 28)",
            ].map((color, i) => (
              <div key={i} className="w-6 h-4 border border-border/30" style={{ backgroundColor: color }} />
            ))}
            <span className="text-xs text-muted-foreground ml-2">+1.0</span>
          </div>
        </CardContent>
      </Card>

      {highlyCorrelatedPairs.length > 0 && (
        <Card data-testid="card-high-correlation-pairs">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 text-amber-500" />
              Highly Correlated Pairs
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {highlyCorrelatedPairs.map((pair, i) => (
                <div key={i} className="flex items-center justify-between py-2 border-b last:border-0" data-testid={`row-pair-${i}`}>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{pair.stock1}</span>
                    <span className="text-muted-foreground text-xs">×</span>
                    <span className="text-sm font-medium">{pair.stock2}</span>
                  </div>
                  <Badge variant={pair.value > 0.85 ? "destructive" : "secondary"} className="font-mono">
                    {pair.value.toFixed(2)}
                  </Badge>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground mt-4">
              These stock pairs move closely together. Consider if this creates hidden concentration risk in your portfolio.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}