import { useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Upload } from "lucide-react";

/**
 * Shared contract-note import panel: upload a broker contract note PDF,
 * review the extracted trades, and confirm — trades are added to the trade
 * ledger and the matching equity-line holdings (PROMOTER or IIFL bucket)
 * are updated automatically. Includes recent imports with one-click Undo.
 */

function fmtINR(val: number | null | undefined) {
  if (val == null) return "—";
  return `₹${val.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}
function fmtUnit(val: number | null | undefined) {
  if (val == null) return "—";
  return `₹${val.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}
function fmtQty(val: number | null | undefined) {
  if (val == null) return "—";
  return val.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

type ContractNoteTrade = {
  name: string;
  symbol: string | null;
  action: "BUY" | "SELL";
  quantity: number;
  price: number;
  netAmount: number;
};

type ContractNoteParse = {
  broker: string | null;
  noteNumber: string | null;
  tradeDate: string | null;
  clientName: string | null;
  trades: ContractNoteTrade[];
  warnings: string[];
  alreadyImported: boolean;
};

type RecentContractNote = {
  id: string;
  broker: string | null;
  noteNumber: string;
  tradeDate: string;
  bucket: string;
  entityName: string | null;
  tradesCount: number;
  createdAt: string;
};

export type ContractNoteBucket = "PROMOTER" | "IIFL";

/** Where the note's trades land: an equity-line bucket or a snapshot-based direct-equity portfolio. */
export type ContractNoteTarget =
  | { bucket: ContractNoteBucket }
  | { portfolioId: string };

// Recent contract-note imports for this target, each with a one-click Undo
// that reverses the holding mutations and removes the ledger rows + fingerprint.
export function RecentContractNotes({ target, invalidateKeys = [] }: { target: ContractNoteTarget; invalidateKeys?: string[] }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const recentKey = "bucket" in target
    ? `/api/contract-notes/recent?bucket=${target.bucket}`
    : `/api/contract-notes/recent?portfolioId=${target.portfolioId}`;
  const { data: recent = [] } = useQuery<RecentContractNote[]>({
    queryKey: [recentKey],
    queryFn: () => fetch(recentKey, { credentials: "include" }).then((r) => r.json()),
  });
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const undoMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/contract-notes/${id}/undo`, { method: "POST", credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Undo failed");
      return data;
    },
    onSuccess: (data) => {
      toast({ title: "Import undone", description: `Reversed ${data.reversed} trade${data.reversed === 1 ? "" : "s"} — holdings and ledger restored.` });
      queryClient.invalidateQueries({ queryKey: [recentKey] });
      for (const k of invalidateKeys) queryClient.invalidateQueries({ queryKey: [k] });
      queryClient.invalidateQueries({ queryKey: ["/api/trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
    },
    onError: (err: any) => {
      toast({ title: "Cannot undo", description: err.message, variant: "destructive" });
    },
    onSettled: () => setUndoingId(null),
  });

  if (recent.length === 0) return null;
  return (
    <div className="space-y-2" data-testid="section-recent-contract-notes">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Recent imports</p>
      <div className="border rounded-md divide-y max-h-48 overflow-auto">
        {recent.map((n) => (
          <div key={n.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs" data-testid={`row-recent-note-${n.id}`}>
            <div className="min-w-0">
              <div className="font-medium truncate">
                Note {n.noteNumber} · {n.tradeDate}
                {n.broker && <span className="text-muted-foreground font-normal"> — {n.broker}</span>}
              </div>
              <div className="text-muted-foreground">
                {n.tradesCount} trade{n.tradesCount === 1 ? "" : "s"}
                {n.entityName ? ` · ${n.entityName}` : ""}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 h-7 text-xs"
              disabled={undoMutation.isPending}
              onClick={() => {
                if (confirm(`Undo contract note ${n.noteNumber} (${n.tradeDate})? This reverses its holding changes and removes its ${n.tradesCount} ledger entr${n.tradesCount === 1 ? "y" : "ies"}.`)) {
                  setUndoingId(n.id);
                  undoMutation.mutate(n.id);
                }
              }}
              data-testid={`button-undo-note-${n.id}`}
            >
              {undoMutation.isPending && undoingId === n.id ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
              Undo
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ContractNotePanel({ target, invalidateKeys = [], onDone }: {
  target: ContractNoteTarget;
  invalidateKeys?: string[];
  onDone: () => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [password, setPassword] = useState("");
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [parsed, setParsed] = useState<ContractNoteParse | null>(null);
  const [selected, setSelected] = useState<boolean[]>([]);
  const [noteNumber, setNoteNumber] = useState("");
  const [tradeDate, setTradeDate] = useState("");
  const [entityName, setEntityName] = useState("");
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParsing(true);
    setParsed(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (password) fd.append("password", password);
      const res = await fetch("/api/contract-notes/parse", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Could not read the contract note");
      const p: ContractNoteParse = data;
      if (p.trades.length === 0) {
        toast({ title: "No trades found", description: "Couldn't detect any stock trades in that PDF.", variant: "destructive" });
      }
      setParsed(p);
      setSelected(p.trades.map(() => true));
      setNoteNumber(p.noteNumber || "");
      setTradeDate(p.tradeDate || "");
    } catch (err: any) {
      toast({ title: "Parse failed", description: err.message, variant: "destructive" });
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const chosen = parsed ? parsed.trades.filter((_, i) => selected[i]) : [];

  const handleImport = async () => {
    if (!parsed || chosen.length === 0) return;
    if (!noteNumber.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) {
      toast({ title: "Missing details", description: "Please fill the note number and trade date (YYYY-MM-DD).", variant: "destructive" });
      return;
    }
    setImporting(true);
    try {
      const res = await fetch("/api/contract-notes/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          broker: parsed.broker,
          noteNumber: noteNumber.trim(),
          tradeDate,
          ...("bucket" in target ? { bucket: target.bucket } : { portfolioId: target.portfolioId }),
          entityName: entityName || null,
          trades: chosen,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Import failed");
      toast({ title: `Imported ${data.imported} trade${data.imported === 1 ? "" : "s"}`, description: "Ledger and holdings updated." });
      onDone();
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Contract note PDF</Label>
          <input ref={fileRef} type="file" accept=".pdf" onChange={handleFile} className="hidden" data-testid="input-contract-note-file" />
          <Button variant="outline" className="w-full justify-start" onClick={() => fileRef.current?.click()} disabled={parsing} data-testid="button-choose-contract-note">
            {parsing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Upload className="h-4 w-4 mr-2" />}
            {fileName || "Choose PDF"}
          </Button>
        </div>
        <div className="space-y-1.5">
          <Label>PDF password (if protected)</Label>
          <Input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Usually your PAN" data-testid="input-contract-note-password" />
        </div>
      </div>

      {parsed && parsed.trades.length > 0 && (
        <div className="space-y-3">
          {parsed.alreadyImported && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400" data-testid="text-already-imported">
              This contract note looks like it was already imported — confirming again will be blocked to prevent double-counting.
            </div>
          )}
          {parsed.warnings.map((w, i) => (
            <div key={i} className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{w}</div>
          ))}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label>Note number</Label>
              <Input value={noteNumber} onChange={(e) => setNoteNumber(e.target.value)} data-testid="input-note-number" />
            </div>
            <div className="space-y-1.5">
              <Label>Trade date</Label>
              <Input type="date" value={tradeDate} onChange={(e) => setTradeDate(e.target.value)} data-testid="input-trade-date" />
            </div>
            <div className="space-y-1.5">
              <Label>Family member (optional)</Label>
              <Select value={entityName || "__none__"} onValueChange={(v) => setEntityName(v === "__none__" ? "" : v)}>
                <SelectTrigger data-testid="select-entity"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Not specified</SelectItem>
                  {entities.map((e) => <SelectItem key={e.id} value={e.name}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="text-xs text-muted-foreground">
            {parsed.broker && <span className="mr-3">Broker: <span className="font-medium text-foreground">{parsed.broker}</span></span>}
            {parsed.clientName && <span>Client: <span className="font-medium text-foreground">{parsed.clientName}</span></span>}
          </div>
          <div className="border rounded-md max-h-64 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr className="text-left">
                  <th className="px-2 py-1.5 w-8"></th>
                  <th className="px-2 py-1.5 font-semibold">Stock</th>
                  <th className="px-2 py-1.5 font-semibold">Side</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Qty</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Price</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Net Amount</th>
                </tr>
              </thead>
              <tbody>
                {parsed.trades.map((t, i) => (
                  <tr key={i} className="border-t" data-testid={`row-cn-trade-${i}`}>
                    <td className="px-2 py-1.5">
                      <input type="checkbox" checked={selected[i]} onChange={(e) => setSelected((s) => s.map((v, j) => (j === i ? e.target.checked : v)))} data-testid={`checkbox-cn-trade-${i}`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{t.name}</div>
                      {t.symbol && <div className="text-muted-foreground">{t.symbol}</div>}
                    </td>
                    <td className="px-2 py-1.5">
                      <Badge variant="outline" className={t.action === "BUY" ? "text-emerald-700 border-emerald-300" : "text-red-700 border-red-300"}>{t.action}</Badge>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtQty(t.quantity)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtUnit(t.price)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtINR(t.netAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button onClick={handleImport} disabled={importing || chosen.length === 0} className="w-full" data-testid="button-confirm-contract-note">
            {importing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Confirm {chosen.length} trade{chosen.length === 1 ? "" : "s"} — update ledger & holdings
          </Button>
        </div>
      )}

      <RecentContractNotes target={target} invalidateKeys={invalidateKeys} />
    </div>
  );
}
