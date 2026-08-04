// AI Analyst Forecast panel — the user pastes qualitative research they've
// gathered (concall takeaways, news, channel checks, guidance) and the app
// combines it with the historic financials to produce a realistic 3-year view.
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Sparkles, Loader2, TrendingDown, TrendingUp, Minus, History, ChevronDown, ChevronUp, FileText, Upload, X } from "lucide-react";

interface Scenario { epsCagrPct: number | null; exitPE: number | null; priceTarget3y: number | null; rationale: string }
interface ForensicSnapshot {
  beneishScore: number | null;
  beneishVerdict: string;
  cfoToPat: number | null;
  accrualRatio: number | null;
  debtToEquity: number | null;
  fcfYield: number | null;
  redFlags: Array<{ flag: string; severity: string; detail: string }>;
}
interface AiResult {
  summary: string;
  bear: Scenario; base: Scenario; bull: Scenario;
  keyDrivers: string[]; risks: string[]; watchItems: string[];
  qualitativeImpact: string;
  valuationCrossCheck?: string;
  accountingIntegrity?: string;
  forensicSnapshot?: ForensicSnapshot | null;
  transcriptDate?: string | null;
  confidence: "low" | "medium" | "high";
}
interface SavedAnalysis { id: string; createdAt: string; userInput: string; result: AiResult; companyName: string | null }

const fmt = (v: number | null | undefined, d = 1) => (v == null || !isFinite(v) ? "—" : v.toFixed(d));

function ScenarioRow({ label, icon, s, tone }: { label: string; icon: React.ReactNode; s: Scenario; tone: string }) {
  return (
    <div className="grid grid-cols-[80px_1fr] gap-2 items-start py-2 border-b border-border/50 last:border-0">
      <div className={`flex items-center gap-1.5 text-sm font-medium ${tone}`}>{icon}{label}</div>
      <div className="text-sm">
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-xs">
          <span>EPS CAGR: <span className="font-semibold">{fmt(s.epsCagrPct)}%</span></span>
          <span>Exit P/E: <span className="font-semibold">{fmt(s.exitPE)}</span></span>
          <span>3Y Target: <span className="font-semibold">{fmt(s.priceTarget3y, 0)}</span></span>
        </div>
        {s.rationale && <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{s.rationale}</p>}
      </div>
    </div>
  );
}

function ResultView({ result }: { result: AiResult }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Badge variant={result.confidence === "high" ? "default" : "outline"} className="text-xs capitalize">
          {result.confidence} confidence
        </Badge>
        {result.transcriptDate && (
          <Badge variant="outline" className="text-xs">
            <FileText className="h-3 w-3 mr-1" />Concall {result.transcriptDate === "attached" ? "transcript" : result.transcriptDate}
          </Badge>
        )}
      </div>
      <p className="text-sm leading-relaxed" data-testid="text-ai-forecast-summary">{result.summary}</p>
      <div className="rounded-md border border-border/60 px-3 py-1">
        <ScenarioRow label="Bear" icon={<TrendingDown className="h-3.5 w-3.5" />} s={result.bear} tone="text-red-500" />
        <ScenarioRow label="Base" icon={<Minus className="h-3.5 w-3.5" />} s={result.base} tone="text-foreground" />
        <ScenarioRow label="Bull" icon={<TrendingUp className="h-3.5 w-3.5" />} s={result.bull} tone="text-emerald-500" />
      </div>
      {result.qualitativeImpact && (
        <div className="rounded-md bg-primary/5 border border-primary/20 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-primary mb-1">How your research changed the forecast</div>
          <p className="text-xs leading-relaxed text-foreground/85">{result.qualitativeImpact}</p>
        </div>
      )}
      {result.valuationCrossCheck && (
        <div className="rounded-md bg-blue-500/5 border border-blue-500/20 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400 mb-1">DCF reality check</div>
          <p className="text-xs leading-relaxed text-foreground/85">{result.valuationCrossCheck}</p>
        </div>
      )}
      {(result.accountingIntegrity || result.forensicSnapshot) && (
        <div className="rounded-md bg-amber-500/5 border border-amber-500/20 p-3 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">Accounting integrity</div>
          {result.forensicSnapshot && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
              <span>Beneish M-Score: <span className="font-semibold">{fmt(result.forensicSnapshot.beneishScore, 2)}</span>{" "}
                <Badge variant={result.forensicSnapshot.beneishVerdict === "clean" ? "outline" : "destructive"} className="text-[10px] ml-1 capitalize">{result.forensicSnapshot.beneishVerdict}</Badge>
              </span>
              <span>CFO/PAT: <span className="font-semibold">{fmt(result.forensicSnapshot.cfoToPat, 2)}</span></span>
              <span>D/E: <span className="font-semibold">{fmt(result.forensicSnapshot.debtToEquity, 2)}</span></span>
              <span>FCF yield: <span className="font-semibold">{fmt(result.forensicSnapshot.fcfYield)}%</span></span>
            </div>
          )}
          {result.accountingIntegrity && <p className="text-xs leading-relaxed text-foreground/85">{result.accountingIntegrity}</p>}
          {result.forensicSnapshot && result.forensicSnapshot.redFlags.length > 0 && (
            <ul className="text-[11px] space-y-0.5 text-foreground/75">
              {result.forensicSnapshot.redFlags.slice(0, 5).map((r, i) => (
                <li key={i}>⚠ <span className="font-medium">{r.flag}</span> — {r.detail}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="grid sm:grid-cols-3 gap-3 text-xs">
        {([["Key Drivers", result.keyDrivers], ["Risks", result.risks], ["Watch Items", result.watchItems]] as const).map(([title, items]) =>
          items.length > 0 ? (
            <div key={title}>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">{title}</div>
              <ul className="space-y-1">
                {items.map((it, i) => <li key={i} className="leading-snug">• {it}</li>)}
              </ul>
            </div>
          ) : null
        )}
      </div>
    </div>
  );
}

export interface ConcallOption { date: string; transcriptUrl: string | null }

export function AiForecastPanel({ ticker, companyName, context, concalls = [] }: {
  ticker: string;
  companyName: string | null;
  context: Record<string, unknown>;
  concalls?: ConcallOption[];
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState("");
  const [transcriptUrl, setTranscriptUrl] = useState<string>("");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const transcriptOptions = concalls.filter((c) => c.transcriptUrl);
  const [generating, setGenerating] = useState(false);
  const [latest, setLatest] = useState<AiResult | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [openHistoryId, setOpenHistoryId] = useState<string | null>(null);

  const { data: history = [] } = useQuery<SavedAnalysis[]>({
    queryKey: ["ai-forecast", ticker],
    queryFn: () => fetch(`/api/forecast/${encodeURIComponent(ticker)}/ai-analysis`, { credentials: "include" }).then((r) => r.json()),
    enabled: !!ticker,
  });

  const generate = async () => {
    if (notes.trim().length < 20 && !transcriptUrl && !uploadedFile) {
      toast({ title: "Add more detail", description: "Write a few sentences of research, or attach a concall transcript.", variant: "destructive" });
      return;
    }
    setGenerating(true);
    try {
      const selected = transcriptOptions.find((c) => c.transcriptUrl === transcriptUrl);
      const url = `/api/forecast/${encodeURIComponent(ticker)}/ai-analysis`;
      let res: Response;
      if (uploadedFile) {
        // Uploaded transcript PDF → multipart; the server extracts the text.
        const fd = new FormData();
        fd.append("transcriptFile", uploadedFile);
        fd.append("notes", notes);
        if (companyName) fd.append("companyName", companyName);
        fd.append("context", JSON.stringify(context));
        fd.append("transcriptDate", uploadedFile.name.replace(/\.pdf$/i, "").slice(0, 40));
        res = await fetch(url, { method: "POST", credentials: "include", body: fd });
      } else {
        res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            notes, companyName, context,
            ...(transcriptUrl ? { transcriptUrl, transcriptDate: selected?.date ?? null } : {}),
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to generate forecast");
      setLatest(data.result);
      queryClient.invalidateQueries({ queryKey: ["ai-forecast", ticker] });
      toast({ title: "AI forecast generated" });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Card data-testid="card-ai-forecast">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          AI Analyst Forecast
          <span className="text-xs font-normal text-muted-foreground">your research + historic financials</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={`Paste what you've gathered about ${companyName || ticker}: concall takeaways, management guidance, order wins, capacity expansion, industry news, channel checks, competitive moves...`}
          className="min-h-[110px] text-sm"
          data-testid="input-ai-forecast-notes"
        />
        <div className="flex items-center gap-2 flex-wrap">
          <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
          {transcriptOptions.length > 0 && !uploadedFile && (
            <Select value={transcriptUrl || "__none__"} onValueChange={(v) => setTranscriptUrl(v === "__none__" ? "" : v)}>
              <SelectTrigger className="h-8 text-xs w-auto min-w-[240px]" data-testid="select-ai-forecast-transcript">
                <SelectValue placeholder="Attach concall transcript (optional)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">No transcript</SelectItem>
                {transcriptOptions.map((c) => (
                  <SelectItem key={c.transcriptUrl!} value={c.transcriptUrl!}>Concall transcript — {c.date}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {uploadedFile ? (
            <span className="flex items-center gap-1.5 text-xs rounded-md border border-border px-2 py-1.5 bg-muted/40" data-testid="text-uploaded-transcript">
              <FileText className="h-3.5 w-3.5 text-primary" />
              <span className="max-w-[220px] truncate">{uploadedFile.name}</span>
              <button
                type="button"
                onClick={() => { setUploadedFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Remove uploaded transcript"
                data-testid="button-remove-uploaded-transcript"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => fileInputRef.current?.click()}
              data-testid="button-upload-transcript"
            >
              <Upload className="h-3.5 w-3.5 mr-1.5" />Upload transcript PDF
            </Button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              if (f) { setUploadedFile(f); setTranscriptUrl(""); }
            }}
            data-testid="input-upload-transcript"
          />
          {(transcriptUrl || uploadedFile) && <span className="text-[11px] text-muted-foreground">full transcript text will be read by the AI</span>}
        </div>
        <div className="flex items-center justify-between gap-2">
          <Button onClick={generate} disabled={generating} size="sm" data-testid="button-generate-ai-forecast">
            {generating ? <><Loader2 className="h-4 w-4 mr-1.5 animate-spin" />Analyzing…</> : <><Sparkles className="h-4 w-4 mr-1.5" />Generate Forecast</>}
          </Button>
          {history.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setShowHistory((v) => !v)} data-testid="button-ai-forecast-history">
              <History className="h-4 w-4 mr-1.5" />
              {history.length} saved {showHistory ? <ChevronUp className="h-3.5 w-3.5 ml-1" /> : <ChevronDown className="h-3.5 w-3.5 ml-1" />}
            </Button>
          )}
        </div>

        {latest && <div className="pt-2 border-t border-border/60"><ResultView result={latest} /></div>}

        {showHistory && history.length > 0 && (
          <div className="pt-2 border-t border-border/60 space-y-2">
            {history.map((h) => (
              <div key={h.id} className="rounded-md border border-border/50">
                <button
                  className="w-full flex items-center justify-between px-3 py-2 text-xs text-left hover:bg-muted/50"
                  onClick={() => setOpenHistoryId(openHistoryId === h.id ? null : h.id)}
                >
                  <span className="text-muted-foreground">{new Date(h.createdAt).toLocaleString()}</span>
                  <span className="truncate ml-3 flex-1 text-foreground/70">{h.userInput.slice(0, 80)}…</span>
                  {openHistoryId === h.id ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
                </button>
                {openHistoryId === h.id && (
                  <div className="px-3 pb-3 pt-1"><ResultView result={h.result} /></div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
