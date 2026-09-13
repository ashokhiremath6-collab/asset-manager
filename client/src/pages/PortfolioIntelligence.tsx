import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Brain, ArrowUpRight, Loader2, Send, ShieldCheck } from "lucide-react";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { IntelligenceResult } from "@shared/portfolio-intelligence";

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
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const submit = async () => {
    if (pending || question.trim().length < 3) return;
    setPending(true); setError(""); setResult(null);
    controller.current = new AbortController();
    const query = new URLSearchParams();
    if (entityIds !== null) query.set("entityIds", entityIds.join(","));
    if (includeUnassigned) query.set("includeUnassigned", "1");
    try {
      const response = await fetch(`/api/portfolio-intelligence?${query}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.trim() }), signal: controller.current.signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || "The question could not be completed.");
      setResult(body);
    } catch (err: any) {
      if (err.name !== "AbortError") setError(err.message || "Unable to reach Portfolio Intelligence.");
    } finally { setPending(false); }
  };
  const money = (value: number | null, currency: string) => value == null ? "Unavailable" :
    `${currency} ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return <div className="mx-auto max-w-6xl space-y-6 pb-12">
    <header className="space-y-2">
      <div className="flex items-center gap-2 text-primary"><Brain className="size-6" /><h1 className="text-2xl font-bold tracking-tight">Portfolio Intelligence</h1></div>
      <p className="text-muted-foreground">Ask about your portfolio. Get calculations backed by your investment records.</p>
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span className="rounded-full border px-3 py-1">Scope: {label}</span>
        <span className="flex items-center gap-1"><ShieldCheck className="size-3.5" />Read-only · no trades or record changes</span>
      </div>
    </header>
    <Card><CardContent className="space-y-4 pt-6">
      <form onSubmit={e => { e.preventDefault(); void submit(); }} className="space-y-3">
        <label htmlFor="intelligence-question" className="font-medium">What would you like to know?</label>
        <Textarea id="intelligence-question" data-testid="intelligence-question" value={question} maxLength={1000}
          onChange={e => setQuestion(e.target.value)} className="min-h-28 text-base"
          placeholder="Ask about an investment’s period XIRR or compare your best and worst performers…" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">No period specified? We use the last 12 months. Rankings use annualized XIRR.</p>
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
    {pending && <p role="status" className="text-sm text-muted-foreground">Interpreting your question and checking dated values and cash flows. Historical pricing can take a little longer.</p>}
    {error && <div role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{error}</div>}
    {result && <section aria-live="polite" data-testid="intelligence-answer" className="space-y-4">
      <Card><CardContent className="space-y-3 pt-6">
        <p className="text-sm text-muted-foreground">{result.question}</p>
        <h2 className="text-lg font-semibold">{result.answer}</h2>
        {result.requestedStartDate && (result.requestedStartDate !== result.startDate || result.requestedEndDate !== result.endDate) &&
          <p className="text-sm text-muted-foreground">Requested: {result.requestedStartDate} to {result.requestedEndDate}. Showing the period supported by available statements, not the full requested period.</p>}
        <p className="text-sm">{result.responseKind === "coverage" ? "Requested window" : "Measured window"}: <strong>{result.startDate}</strong> to <strong>{result.endDate}</strong></p>
        <Link href="/period-performance" className="inline-flex items-center gap-1 text-sm text-primary underline">Open Period Performance<ArrowUpRight className="size-3.5" /></Link>
      </CardContent></Card>
      <div className="grid gap-4 md:grid-cols-2">{result.rows.map((row, i) => <Card key={`${row.name}-${row.currency}-${i}`}><CardContent className="space-y-3 pt-5">
        {row.rank && <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{row.rank} · {row.currency}</p>}
        <div className="flex justify-between gap-3"><h3 className="font-semibold">{row.name}</h3>
          <p className="shrink-0 text-lg font-semibold">{row.xirr == null ? "Unavailable" : `${row.xirr.toFixed(2)}%`}</p></div>
        <p className="text-xs text-muted-foreground">Annualized period XIRR · recorded cash flows and dated valuations</p>
        <dl className="grid grid-cols-2 gap-3 text-sm">{[
          ["Opening value", row.opening], ["Closing value", row.closing],
          ["Invested in period", row.invested], ["Withdrawn in period", row.withdrawn],
        ].map(([name, value]) => <div key={String(name)}><dt className="text-xs text-muted-foreground">{name}</dt><dd>{money(value as number | null, row.currency)}</dd></div>)}</dl>
        {row.reasons.length > 0 && <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">{row.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
        <Link href={row.href} className="text-sm text-primary underline">View source investment</Link>
      </CardContent></Card>)}</div>
      {result.notes.length > 0 && <Card><CardContent className="pt-5">
        <h3 className="mb-2 text-sm font-semibold">Calculation basis & coverage</h3>
        <ul className="list-disc space-y-2 pl-4 text-sm text-muted-foreground">{result.notes.map((note, i) => <li key={i}>{note}</li>)}</ul>
      </CardContent></Card>}
    </section>}
    {!result && !pending && <p className="text-sm text-muted-foreground">AI interprets the question; the app calculates the figures. Missing history is reported—not guessed. Supports PMS, direct stocks, mutual funds and foreign stocks. Questions do not share your portfolio records with the language model.</p>}
  </div>;
}