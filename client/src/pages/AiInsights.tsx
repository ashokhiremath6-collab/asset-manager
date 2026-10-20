import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Activity,
  BarChart3,
  Lightbulb,
  ShieldAlert,
  MessageSquare,
  Sparkles,
  Clock,
  Send,
  Loader2,
} from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import type { InsightValuationBasis } from "@shared/ai-insight-valuation";
import type { PortfolioHealthReport as HealthReport } from "@shared/portfolio-health";
import { PortfolioHealthReport } from "@/components/PortfolioHealthReport";

function ValuationBasis({ basis }: { basis: InsightValuationBasis }) {
  return <details className="mb-3 rounded-md border bg-muted/30 p-3 text-xs">
    <summary className="cursor-pointer font-medium">
      Dashboard total used: ₹{(basis.totalValueInr / 1e7).toFixed(2)} Cr · {basis.asOf} · {basis.scope}
    </summary>
    <p className="mt-2 text-muted-foreground">Saved valuation basis for this analysis. Amounts are already in INR.</p>
    {!basis.valuationComplete && <p>Known Dashboard subtotal; some valuations are unavailable.</p>}
    <table className="mt-2 w-full"><thead><tr><th className="text-left">Asset class</th><th className="text-right">Value (₹ Cr)</th><th className="text-right">Allocation</th></tr></thead>
      <tbody>{basis.assetClasses.map(row => <tr key={row.name}><td>{row.name}</td>
        <td className="text-right">{(row.valueInr / 1e7).toFixed(2)}</td>
        <td className="text-right">{row.allocationPct == null ? "—" : `${row.allocationPct.toFixed(2)}%`}</td></tr>)}</tbody></table>
  </details>;
}

const INSIGHT_TYPES = [
  {
    type: "portfolio_health",
    label: "Portfolio Health",
    icon: Activity,
    description: "Six recorded-data checks, including combined stock and sector exposure",
    color: "text-emerald-700 font-semibold",
    bg: "bg-emerald-50 dark:bg-emerald-950/30",
  },
  {
    type: "decision_review",
    label: "Decision Review",
    icon: BarChart3,
    description: "Past decision outcomes, patterns in success/failure, and behavioral insights",
    color: "text-blue-600",
    bg: "bg-blue-50 dark:bg-blue-950/30",
  },
  {
    type: "opportunities",
    label: "Opportunities",
    icon: Lightbulb,
    description: "Underrepresented sectors, watchlist priorities, rebalancing ideas",
    color: "text-amber-600",
    bg: "bg-amber-50 dark:bg-amber-950/30",
  },
  {
    type: "risk_analysis",
    label: "Risk Analysis",
    icon: ShieldAlert,
    description: "Concentration, sector exposure, currency, liquidity, and tail risk",
    color: "text-red-600",
    bg: "bg-red-50 dark:bg-red-950/30",
  },
];

function formatRelativeTime(date: string | Date): string {
  const d = new Date(date);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return d.toLocaleDateString();
}

function MarkdownContent({ content }: { content: string }) {
  const lines = content.split("\n");
  return (
    <div className="prose prose-sm dark:prose-invert max-w-none space-y-1">
      {lines.map((line, i) => {
        if (line.startsWith("### ")) {
          return <h3 key={i} className="text-base font-bold mt-4 mb-1">{line.slice(4)}</h3>;
        }
        if (line.startsWith("## ")) {
          return <h2 key={i} className="text-lg font-bold mt-4 mb-2">{line.slice(3)}</h2>;
        }
        if (line.startsWith("# ")) {
          return <h1 key={i} className="text-xl font-bold mt-4 mb-2">{line.slice(2)}</h1>;
        }
        if (line.startsWith("- **") || line.startsWith("* **")) {
          const match = line.match(/^[-*]\s\*\*(.+?)\*\*:?\s*(.*)/);
          if (match) {
            return (
              <div key={i} className="flex gap-2 ml-2 py-0.5">
                <span className="text-muted-foreground">•</span>
                <span><strong>{match[1]}</strong>{match[2] ? `: ${match[2]}` : ""}</span>
              </div>
            );
          }
        }
        if (line.startsWith("- ") || line.startsWith("* ")) {
          return (
            <div key={i} className="flex gap-2 ml-2 py-0.5">
              <span className="text-muted-foreground">•</span>
              <span>{renderInlineMarkdown(line.slice(2))}</span>
            </div>
          );
        }
        if (/^\d+\.\s/.test(line)) {
          const num = line.match(/^(\d+)\.\s(.+)/);
          if (num) {
            return (
              <div key={i} className="flex gap-2 ml-2 py-0.5">
                <span className="text-muted-foreground font-mono text-xs min-w-[1.5rem]">{num[1]}.</span>
                <span>{renderInlineMarkdown(num[2])}</span>
              </div>
            );
          }
        }
        if (line.trim() === "") return <div key={i} className="h-2" />;
        if (line.startsWith("---")) return <hr key={i} className="my-3" />;
        return <p key={i} className="text-sm leading-relaxed">{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

function renderInlineMarkdown(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let remaining = text;
  let key = 0;
  while (remaining.length > 0) {
    const boldMatch = remaining.match(/\*\*(.+?)\*\*/);
    if (boldMatch && boldMatch.index !== undefined) {
      if (boldMatch.index > 0) {
        parts.push(<span key={key++}>{remaining.slice(0, boldMatch.index)}</span>);
      }
      parts.push(<strong key={key++}>{boldMatch[1]}</strong>);
      remaining = remaining.slice(boldMatch.index + boldMatch[0].length);
    } else {
      parts.push(<span key={key++}>{remaining}</span>);
      break;
    }
  }
  return parts.length === 1 ? parts[0] : <>{parts}</>;
}

export default function AiInsights() {
  const { entityIds, includeUnassigned } = useEntityFilter();
  const queryClient = useQueryClient();
  const [activeType, setActiveType] = useState<string | null>(null);
  const [streamingContent, setStreamingContent] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [valuationBasis, setValuationBasis] = useState<InsightValuationBasis | null>(null);
  const [healthReport, setHealthReport] = useState<HealthReport | null>(null);
  const [customQuestion, setCustomQuestion] = useState("");
  const streamRef = useRef<HTMLDivElement>(null);

  const { data: insights = [], isLoading } = useQuery({
    queryKey: ["ai-insights"],
    queryFn: async () => {
      const resp = await fetch("/api/ai-insights");
      return resp.json();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await fetch(`/api/ai-insights/${id}`, { method: "DELETE" });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ai-insights"] }),
  });

  useEffect(() => {
    if (streamRef.current && isStreaming) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [streamingContent, isStreaming]);

  const generateInsight = async (type: string, question?: string) => {
    setActiveType(type);
    setStreamingContent("");
    setIsStreaming(true);
    setValuationBasis(null);
    setHealthReport(null);

    try {
      const scope = new URLSearchParams();
      if (entityIds !== null) scope.set("entityIds", entityIds.join(","));
      if (includeUnassigned) scope.set("includeUnassigned", "1");
      const resp = await fetch(`/api/ai-insights/generate?${scope}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, question }),
      });
      if (!resp.ok) {
        const failure = await resp.json().catch(() => null);
        throw new Error(failure?.message || `Analysis request failed (${resp.status}). Please try again.`);
      }

      const reader = resp.body?.getReader();
      if (!reader) throw new Error("No analysis response was received. Please try again.");
      const decoder = new TextDecoder();
      let accumulated = "";
      let buffer = "";

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            if (line.startsWith("data: ")) {
              try {
                const data = JSON.parse(line.slice(6));
                if (data.valuationBasis) setValuationBasis(data.valuationBasis);
                if (data.healthReport) setHealthReport(data.healthReport);
                if (data.content) {
                  accumulated += data.content;
                  setStreamingContent(accumulated);
                }
                if (data.done) {
                  queryClient.invalidateQueries({ queryKey: ["ai-insights"] });
                }
                if (data.error) {
                  accumulated += `\n\nError: ${data.error}`;
                  setStreamingContent(accumulated);
                }
              } catch {}
            }
          }
        }
        if (buffer.startsWith("data: ")) {
          try {
            const data = JSON.parse(buffer.slice(6));
            if (data.valuationBasis) setValuationBasis(data.valuationBasis);
            if (data.healthReport) setHealthReport(data.healthReport);
            if (data.content) {
              accumulated += data.content;
              setStreamingContent(accumulated);
            }
            if (data.done) {
              queryClient.invalidateQueries({ queryKey: ["ai-insights"] });
            }
            if (data.error) {
              accumulated += `\n\nError: ${data.error}`;
              setStreamingContent(accumulated);
            }
          } catch {}
        }
      }
      if (!accumulated.trim()) {
        throw new Error("No analysis was returned. Please try again.");
      }
    } catch (error: any) {
      setStreamingContent(prev => prev + `\n\nError: ${error.message}`);
    } finally {
      setIsStreaming(false);
    }
  };

  const handleCustomSubmit = () => {
    if (!customQuestion.trim()) return;
    generateInsight("custom", customQuestion.trim());
    setCustomQuestion("");
  };

  const typeBadgeColor = (type: string) => {
    switch (type) {
      case "portfolio_health": return "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-700 font-semibold";
      case "decision_review": return "bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300";
      case "opportunities": return "bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300";
      case "risk_analysis": return "bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300";
      default: return "bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300";
    }
  };

  const typeLabel = (type: string) => {
    switch (type) {
      case "portfolio_health": return "Health";
      case "decision_review": return "Decisions";
      case "opportunities": return "Opportunities";
      case "risk_analysis": return "Risk";
      case "custom": return "Q&A";
      default: return type;
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <Sparkles className="h-8 w-8 text-primary" />
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-ai-insights-title">AI Insights</h2>
          <p className="text-muted-foreground">AI-powered portfolio analysis based on your real investment data</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        {INSIGHT_TYPES.map((it) => {
          const Icon = it.icon;
          return (
            <Card
              key={it.type}
              className={`cursor-pointer transition-all hover:shadow-md ${activeType === it.type && isStreaming ? "ring-2 ring-primary" : ""} ${it.bg}`}
              onClick={() => !isStreaming && generateInsight(it.type)}
              data-testid={`card-insight-${it.type}`}
            >
              <CardContent className="p-4">
                <div className="flex items-center gap-3 mb-2">
                  <div className={`p-2 rounded-lg bg-background/80`}>
                    <Icon className={`h-5 w-5 ${it.color}`} />
                  </div>
                  <h3 className="font-semibold text-sm">{it.label}</h3>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{it.description}</p>
                {isStreaming && activeType === it.type && (
                  <div className="flex items-center gap-2 mt-2">
                    <Loader2 className="h-3 w-3 animate-spin text-primary" />
                    <span className="text-xs text-primary font-medium">Analyzing...</span>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card data-testid="card-custom-question">
        <CardContent className="p-4">
          <div className="flex items-center gap-2 mb-3">
            <MessageSquare className="h-4 w-4 text-purple-600" />
            <h3 className="font-semibold text-sm">Ask anything about your portfolio</h3>
          </div>
          <div className="flex gap-2">
            <Textarea
              placeholder="e.g., Which PMS has given the best returns? Should I reduce my tech exposure? What's my most concentrated risk?"
              value={customQuestion}
              onChange={(e) => setCustomQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleCustomSubmit();
                }
              }}
              className="min-h-[60px] text-sm"
              data-testid="input-custom-question"
              disabled={isStreaming}
            />
            <Button
              onClick={handleCustomSubmit}
              disabled={!customQuestion.trim() || isStreaming}
              className="self-end"
              data-testid="button-ask"
            >
              {isStreaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          </div>
        </CardContent>
      </Card>

      {(isStreaming || streamingContent) && (
        <Card className="border-primary/20" data-testid="card-streaming-result">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">
                {activeType === "custom" ? "Custom Analysis" : INSIGHT_TYPES.find(t => t.type === activeType)?.label || "Analysis"}
              </CardTitle>
              {isStreaming && (
                <Badge variant="outline" className="ml-auto text-xs">
                  <Loader2 className="h-3 w-3 animate-spin mr-1" />
                  Generating...
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {valuationBasis && <ValuationBasis basis={valuationBasis} />}
            <div ref={streamRef} className="max-h-[600px] overflow-y-auto">
              {activeType === "portfolio_health" && healthReport
                ? <PortfolioHealthReport report={healthReport} />
                : <><MarkdownContent content={streamingContent} />
                    {healthReport && <PortfolioHealthReport report={healthReport} overlapOnly />}</>}
              {isStreaming && <span className="inline-block w-2 h-4 bg-primary animate-pulse ml-0.5" />}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-muted-foreground" />
          <h3 className="font-semibold text-sm text-muted-foreground">Insight History</h3>
          <span className="text-xs text-muted-foreground">({insights.length} insights)</span>
        </div>

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-24 w-full" />)}
          </div>
        ) : insights.length === 0 ? (
          <Card>
            <CardContent className="p-8 text-center">
              <Sparkles className="h-12 w-12 mx-auto text-muted-foreground/30 mb-3" />
              <p className="text-muted-foreground">No insights generated yet. Click one of the analysis cards above to get started.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {insights.map((insight: any) => (
              <Card key={insight.id} data-testid={`card-insight-history-${insight.id}`}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Badge className={`text-[10px] ${typeBadgeColor(insight.type)}`}>
                        {typeLabel(insight.type)}
                      </Badge>
                      <CardTitle className="text-sm">{insight.title}</CardTitle>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">{formatRelativeTime(insight.createdAt)}</span>
                      <DeleteActionMenu
                        itemLabel="insight"
                        onDelete={() => deleteMutation.mutate(insight.id)}
                        triggerTestId={`button-delete-insight-${insight.id}`}
                        className="h-6 w-6"
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {insight.context?.valuationBasis
                    ? <ValuationBasis basis={insight.context.valuationBasis} />
                    : typeof insight.content === "string" && insight.content.trim() && <div className="mb-3 space-y-2">
                        <p className="text-xs text-amber-700">Earlier analysis used the previous valuation basis. Its total and exposure percentages may be incorrect.</p>
                        <Button variant="outline" size="sm" disabled={isStreaming}
                          onClick={() => generateInsight(insight.type, insight.context?.question || (insight.type === "custom" ? insight.title : undefined))}>
                          Generate with Dashboard values
                        </Button>
                      </div>}
                  {typeof insight.content !== "string" || !insight.content.trim() ? (
                    <div className="space-y-2">
                      <p className="text-sm text-muted-foreground">No analysis was saved for this entry.</p>
                      <Button variant="outline" size="sm" disabled={isStreaming}
                        onClick={() => generateInsight(insight.type, insight.context?.question || (insight.type === "custom" ? insight.title : undefined))}>
                        Generate again
                      </Button>
                    </div>
                  ) : <details className="group">
                    <summary className="cursor-pointer text-xs text-primary font-medium hover:underline list-none flex items-center gap-1" data-testid={`button-expand-insight-${insight.id}`}>
                      <span className="group-open:hidden">Show full analysis</span>
                      <span className="hidden group-open:inline">Hide analysis</span>
                    </summary>
                    <div className="mt-3">
                      {insight.type === "portfolio_health" && insight.context?.healthReport
                        ? <PortfolioHealthReport report={insight.context.healthReport} />
                        : <><MarkdownContent content={insight.content} />
                            {insight.context?.healthReport && <PortfolioHealthReport report={insight.context.healthReport} overlapOnly />}</>}
                    </div>
                  </details>}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
