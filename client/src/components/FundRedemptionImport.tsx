import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

type Candidate = { id: string; kind: "EQUITY_MF" | "DEBT_FUND" | "STF"; name: string; owner: string; folio: string | null; units: number | null; asOfDate: string | null; exact: boolean; version: string; folioAlias: boolean };
type Row = { fingerprint: string; owner: string; pan: string; folio: string; scheme: string; date: string; units: number; amount: number; price: number; duplicate: boolean; candidates: Candidate[]; suggestedId: string };
const money = (value: number) => `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function FundRedemptionImport({ file, onClose }: { file: File | null; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [choices, setChoices] = useState<Record<string, { fundId: string; verified: boolean; version: string }>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    setRows([]); setChoices({}); setError(""); setLoading(true);
    const body = new FormData(); body.append("file", file);
    fetch("/api/fund-redemptions/preview", { method: "POST", body, signal: controller.signal })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.message); return data; })
      .then(data => {
        setRows(data.rows);
        setChoices(Object.fromEntries(data.rows.map((r: Row) => [r.fingerprint, { fundId: r.suggestedId, verified: false, version: r.candidates.find(c => c.id === r.suggestedId)?.version || "" }])));
      })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [file]);
  const save = async () => {
    if (!file) return;
    setSaving(true); setError("");
    try {
      const body = new FormData(); body.append("file", file);
      body.append("selections", JSON.stringify(rows.map(r => ({ fingerprint: r.fingerprint, ...choices[r.fingerprint] }))));
      const response = await fetch("/api/fund-redemptions/confirm", { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      toast({ title: "Redemption import completed", description: `${result.saved} recorded; ${result.duplicates} already imported and skipped.` });
      onClose();
      // The shared workspace fetch coordinator refreshes reads after this write;
      // it never invalidates signed reviews or replays a committed transaction.
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not confirm the import. The file and review have been retained.");
    } finally { setSaving(false); }
  };
  return <Dialog open={!!file} onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto" data-testid="redemption-import">
      <DialogHeader><DialogTitle>Review redemption statement</DialogTitle><DialogDescription>
        Equity, debt and Short Term Fund transactions, not a holdings replacement. Confirm the owner, folio and scheme for every row.
        All new rows save together. A newer holdings statement or conflicting transaction may block the import. No bank credit is created.
      </DialogDescription></DialogHeader>
      <p className="text-sm">{file?.name}</p>
      {loading && <p role="status">Reading statement and checking holdings…</p>}
      {error && <p role="alert" className="rounded border border-destructive p-3 text-sm text-destructive">{error}</p>}
      {!!rows.length && <p className="text-sm font-medium">{rows.length} redemptions · Statement total {money(rows.reduce((s, r) => s + r.amount, 0))}</p>}
      {rows.map((r, index) => <section key={r.fingerprint} className="space-y-3 rounded border p-3">
        <div><h3 className="font-semibold">{index + 1}. {r.scheme}</h3>
          <p className="text-sm">{r.owner} · PAN {r.pan} · Folio {r.folio}</p>
          <p className="text-sm">{r.date} · {r.units.toLocaleString("en-IN", { maximumFractionDigits: 6 })} units · NAV {r.price} · Proceeds {money(r.amount)}</p>
        </div>
        {r.duplicate ? <p className="text-sm text-green-700">Already imported — will be skipped without changing balances.</p> : <>
          <label className="block space-y-1 text-sm"><span>Match to an existing mutual-fund holding</span>
            <select className="w-full rounded border bg-background p-2" disabled={saving}
              value={choices[r.fingerprint]?.fundId || ""}
              onChange={e => setChoices(c => ({ ...c, [r.fingerprint]: { fundId: e.target.value, verified: false, version: r.candidates.find(f => f.id === e.target.value)?.version || "" } }))}>
              <option value="">Choose the matching owner and fund</option>
              {r.candidates.map(c => <option key={c.id} value={c.id}>{c.kind === "EQUITY_MF" ? "Equity Mutual Funds" : c.kind === "STF" ? "Short Term Funds" : "Debt Funds"} — {c.owner} — {c.name} — Folio {c.folio || "not recorded"} — {c.units ?? "unknown"} units</option>)}
            </select>
          </label>
          {!r.candidates.length && <p className="text-sm text-destructive">No eligible holding. Check the recorded owner/PAN, scheme, folio and units in Equity Mutual Funds, Debt Funds or Short Term Funds; nothing can be saved until matched.</p>}
          <p className="text-xs text-muted-foreground">Different PANs or unrelated folios are excluded. Equity fund matches require exact ISIN and verified PAN. Names alone are not an automatic match. A newer holdings statement may already include this redemption; such imports are blocked.</p>
          {r.candidates.find(c => c.id === choices[r.fingerprint]?.fundId)?.folioAlias && <p className="text-sm text-amber-700">Folio format differs: the statement and holding share the same numeric base, but only one includes a suffix. The PAN matches. Verify both refer to the same folio before confirming.</p>}
          {r.candidates.find(c => c.id === choices[r.fingerprint]?.fundId)?.kind === "STF" &&
            !r.candidates.find(c => c.id === choices[r.fingerprint]?.fundId)?.folio &&
            <p className="text-sm text-amber-700">This Short Term Fund holding has no recorded folio. Verify the statement's folio, owner and scheme against your source records before confirming; it was not matched automatically.</p>}
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={saving || !choices[r.fingerprint]?.fundId}
            checked={choices[r.fingerprint]?.verified || false}
            onChange={e => setChoices(c => ({ ...c, [r.fingerprint]: { ...c[r.fingerprint], verified: e.target.checked } }))} />
            I verified this owner, folio and scheme against the selected holding and source records, and this redemption is not already reflected in its units.
          </label>
        </>}
      </section>)}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={loading || saving || !rows.length || rows.some(r => !r.duplicate && (!choices[r.fingerprint]?.fundId || !choices[r.fingerprint]?.verified))}>
          {saving ? "Recording…" : "Confirm redemptions"}
        </Button>
      </div>
    </DialogContent>
  </Dialog>;
}