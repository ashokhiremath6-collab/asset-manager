import { useEffect, useRef, useState } from "react";
import { Brain, ArrowUpRight, Loader2, Send, ShieldCheck } from "lucide-react";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { IntelligenceResult } from "@shared/portfolio-intelligence";
import { IntelligenceAnswer } from "@/components/IntelligenceAnswer";

const examples = [
  "What was Wallfort PMS's XIRR for the last 6 months?",
  "What was Stocks 2's XIRR for the last 18 months?",
  "Which are my worst 4 and best 4 performing equity mutual funds?",
];

export default function PortfolioIntelligence() {
  const scope = useEntityFilter();
  const key = JSON.stringify([scope.selection, scope.entityIds, scope.includeUnassigned]);
  return <IntelligenceWorkspace key={key} entityIds={scope.entityIds} includeUnassigned={scope.includeUnassigned} label={scope.label} />;
}

export function IntelligenceWorkspace({ entityIds, includeUnassigned, label }: {
  entityIds: string[] | null; includeUnassigned: boolean; label: string;
}) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<IntelligenceResult | null>(null);
  const [history, setHistory] = useState<IntelligenceResult[]>([]);
  const [conversationId, setConversationId] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const submit = async () => {
    if (pending || question.trim().length < 3) return;
    setPending(true); setError("");
    controller.current = new AbortController();
    const query = new URLSearchParams();
    if (entityIds !== null) query.set("entityIds", entityIds.join(","));
    if (includeUnassigned) query.set("includeUnassigned", "1");
    try {
      const response = await fetch(`/api/portfolio-intelligence?${query}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.trim(), conversationId }), signal: controller.current.signal,
      });
      const body = await response.json();
      if (!response.ok) {
        const requestId = body.requestId || response.headers.get("X-Request-ID");
        const reference = typeof requestId === "string" && /^[a-f0-9-]{36}$/.test(requestId)
          ? ` Reference: ${requestId}` : "";
        throw new Error((body.message || "The question could not be completed.") + reference);
      }
      if (result) setHistory(previous => [...previous, result]);
      setResult(body);
      setConversationId(body.conversationId);
      if (body.conversationId) setQuestion("");
    } catch (err: any) {
      if (err.name !== "AbortError") setError(err.message || "Unable to reach Portfolio Intelligence.");
    } finally { setPending(false); }
  };
  return <div className="mx-auto max-w-6xl space-y-6 pb-12">
    <header className="space-y-2">
      <div className="flex items-center gap-2 text-primary"><Brain className="size-6" /><h1 className="text-2xl font-bold tracking-tight">Portfolio Intelligence</h1></div>
      <p className="text-muted-foreground">Discuss your portfolio, ask follow-up questions, and get answers grounded in your records.</p>
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span className="rounded-full border px-3 py-1">Scope: {label}</span>
        <span className="flex items-center gap-1"><ShieldCheck className="size-3.5" />Read-only · no trades or record changes</span>
      </div>
      <p className="text-xs text-muted-foreground">Relevant records from this scope may be shared with the AI to answer you. Calculations come from the app. Conversations are temporary and reset when you change scope or refresh.</p>
      {(result || history.length > 0 || error) && <Button variant="outline" size="sm" disabled={pending} onClick={() => {
        setHistory([]); setResult(null); setConversationId(undefined); setQuestion(""); setError("");
      }}>New conversation</Button>}
    </header>
    <Card><CardContent className="space-y-4 pt-6">
      <form onSubmit={e => { e.preventDefault(); void submit(); }} className="space-y-3">
        <label htmlFor="intelligence-question" className="font-medium">What would you like to know?</label>
        <Textarea id="intelligence-question" data-testid="intelligence-question" value={question} maxLength={4000}
          onChange={e => setQuestion(e.target.value)} className="min-h-28 text-base"
          placeholder={conversationId ? "Ask a follow-up, compare another period, or explore what the records mean…" : "Ask about an investment, compare periods, or ask what history is needed…"} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">No period specified? We use the last 12 months. Scheme NAV returns and your personal XIRR are shown separately.</p>
          <Button type="submit" disabled={pending || question.trim().length < 3} data-testid="intelligence-submit">
            {pending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Send className="mr-2 size-4" />}
            {pending ? "Checking records…" : "Ask portfolio"}
          </Button>
        </div>
      </form>
      <div className="grid gap-2 md:grid-cols-3">{examples.map(example => <button type="button" key={example}
        disabled={pending} onClick={() => setQuestion(example)}
        className="rounded-lg border p-3 text-left text-sm text-muted-foreground transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        {example}<ArrowUpRight className="mt-2 size-3.5" />
      </button>)}</div>
    </CardContent></Card>
    {history.length > 0 && <section aria-label="Earlier conversation" className="space-y-3">
      {history.map((answer, i) => <details key={i} className="rounded-lg border p-4">
        <summary className="cursor-pointer text-sm font-medium">{answer.question}</summary>
        <div className="mt-4"><IntelligenceAnswer result={answer} /></div>
      </details>)}
    </section>}
    {pending && <p role="status" className="text-sm text-muted-foreground">Thinking through your question and consulting relevant records or calculations. Historical pricing can take a little longer.</p>}
    {error && <div role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{error}</div>}
    {result && <section aria-live="polite" data-testid="intelligence-answer" className="space-y-4">
      <IntelligenceAnswer result={result} />
    </section>}
    {!result && !pending && <p className="text-sm text-muted-foreground">Ask naturally: “How did our direct stocks perform over two years?”, “What was my personal return?”, or “Compare that with the previous period.” The assistant can use historical stock prices, linked scheme NAVs, saved transactions and XIRR tools. It cannot open original PDFs, browse arbitrary websites, or change your records.</p>}
  </div>;
}