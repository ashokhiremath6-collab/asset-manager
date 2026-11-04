import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";

const columns = ["name", "isin", "exchange", "action", "quantity", "price", "netAmount", "tradeId"] as const;
const labels = ["Security name", "ISIN", "Exchange", "BUY or SELL", "Quantity", "Price per share", "Net amount", "Broker trade ID"];

/** Deliberate recovery, not a second automatic parser or a financial write. */
export function ContractNoteManualEntry({ fileName, entities, busy, onReview, onCancel, initial }: {
  fileName: string;
  entities: Array<{ name: string }>;
  busy: boolean;
  onReview: (details: unknown) => void;
  onCancel: () => void;
  initial?: { broker: string | null; noteNumber: string | null; tradeDate: string | null; clientName: string | null;
    trades: Array<{ name: string; isin?: string | null; exchange?: string | null; action: string; quantity: number; price: number; netAmount: number; tradeId?: string | null }> };
}) {
  const [broker, setBroker] = useState(initial?.broker || "");
  const [noteNumber, setNoteNumber] = useState(initial?.noteNumber || "");
  const [tradeDate, setTradeDate] = useState(initial?.tradeDate || "");
  const [clientName, setClientName] = useState(entities.find(entity => entity.name === initial?.clientName)?.name || "");
  const [rows, setRows] = useState(initial?.trades.map(row => columns.map(column => row[column] ?? "").join("\t")).join("\n") || "");
  const [fill, setFill] = useState<string[]>(["", "", "NSE", "BUY", "", "", "", ""]);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const review = () => {
    setError("");
    const lines = rows.trim().split(/\r?\n/).filter(line => line.trim());
    const trades = lines.map(line => {
      const values = line.split("\t").map(value => value.trim());
      return Object.fromEntries(columns.map((column, index) => [column,
        ["quantity", "price", "netAmount"].includes(column)
          ? Number((values[index] || "").replace(/,/g, ""))
          : ["isin", "exchange", "action"].includes(column) ? values[index]?.toUpperCase() : values[index],
      ]));
    });
    if (!rows.trim() || lines.some(line => line.split("\t").length !== columns.length)) {
      setError("Enter eight tab-separated columns per fill, in the order shown. Paste spreadsheet cells without a header row.");
      return;
    }
    if (!accepted || !clientName || !broker.trim() || !noteNumber.trim() || !tradeDate ||
      trades.some(row => !row.name || !/^IN[A-Z0-9]{10}$/.test(String(row.isin)) ||
        !["NSE", "BSE"].includes(String(row.exchange)) || !["BUY", "SELL"].includes(String(row.action)) ||
        !row.tradeId || ["quantity", "price", "netAmount"].some(key => !Number.isFinite(row[key]) || Number(row[key]) <= 0))) {
      setError("Complete the note details, select the investor and check each fill's ISIN, exchange, side, positive quantity, price, net amount and trade ID. Then confirm you checked the original.");
      return;
    }
    onReview({ broker, noteNumber, tradeDate, clientName, trades, accepted });
  };
  return <section className="space-y-3 rounded-md border p-3" aria-label="Enter contract note from original">
    <div>
      <h3 className="font-medium">Enter from the original document</h3>
      <p className="text-xs text-muted-foreground">Source: {fileName}. No automatic reading is needed. The original file is retained when you save. These figures will be marked user-entered, not automatically verified.</p>
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Label>Broker<Input value={broker} onChange={e => { setBroker(e.target.value); setAccepted(false); }} disabled={busy} /></Label>
      <Label>Note number<Input value={noteNumber} onChange={e => { setNoteNumber(e.target.value); setAccepted(false); }} disabled={busy} /></Label>
      <Label>Trade date<Input type="date" value={tradeDate} onChange={e => { setTradeDate(e.target.value); setAccepted(false); }} disabled={busy} /></Label>
      <div><Label htmlFor="manual-note-investor">Investor</Label><select id="manual-note-investor" className="mt-1 flex h-10 w-full rounded-md border bg-background px-3 text-sm" value={clientName} onChange={e => { setClientName(e.target.value); setAccepted(false); }} disabled={busy}>
        <option value="">Choose existing investor</option>
        {entities.map(entity => <option key={entity.name} value={entity.name}>{entity.name}</option>)}
      </select></div>
    </div>
    <Label htmlFor="manual-contract-note-fills">Trade fills from your spreadsheet</Label>
    <p className="text-xs text-muted-foreground">Paste one row per broker fill, without headers. Keep these eight columns in this order:</p>
    <p className="text-xs font-medium">{labels.join(" · ")}</p>
    <p className="text-xs text-muted-foreground">Net amount is the actual positive debit for a purchase or credit for a sale, including allocated charges. Do not replace fills with a combined total.</p>
    <details>
      <summary className="cursor-pointer text-sm font-medium">Enter a fill without a spreadsheet</summary>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {labels.map((label, index) => <Label key={label}>{label}<Input value={fill[index]} disabled={busy} onChange={e => setFill(current => current.map((value, column) => column === index ? e.target.value.replace(/[\t\r\n]/g, " ") : value))} /></Label>)}
      </div>
      <Button variant="outline" className="mt-2" disabled={busy || fill.some(value => !value.trim())} onClick={() => {
        setRows(current => `${current.trim() ? `${current.trim()}\n` : ""}${fill.join("\t")}`);
        setFill(["", "", "NSE", "BUY", "", "", "", ""]);
        setAccepted(false);
      }}>Add fill to review</Button>
    </details>
    <Textarea id="manual-contract-note-fills" value={rows} onChange={e => { setRows(e.target.value); setAccepted(false); }} disabled={busy} rows={6} placeholder={"Example Ltd\tINE000A01010\tNSE\tBUY\t10\t100\t1002\t123456"} />
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} disabled={busy} />
      I have checked every fill, the investor and the net amounts against the original document.
    </label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button onClick={review} disabled={busy || !accepted}>{busy ? "Preparing review…" : "Review entered trades"}</Button>
      <Button variant="outline" onClick={onCancel} disabled={busy}>Back to automatic reading</Button>
    </div>
    <p className="text-xs text-muted-foreground">This step does not save trades or change holdings. The next review checks existing history for duplicates before you confirm.</p>
  </section>;
}
