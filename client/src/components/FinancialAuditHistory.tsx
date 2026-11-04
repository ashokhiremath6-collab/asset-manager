import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

type Change = {
  id: string; kind: string; actor: string; createdAt: string; resource: string;
  recordId: string | null; description: string; version?: number;
  changes: { field: string; before: unknown; after: unknown }[];
};
const display = (value: unknown) => value === null || value === undefined ? "—" :
  typeof value === "object" ? JSON.stringify(value) : String(value);

export function FinancialAuditHistory() {
  const [actor, setActor] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filters, setFilters] = useState({ actor: "", from: "", to: "" });
  const history = useQuery<{ rows: Change[]; hasMore: boolean }>({
    queryKey: ["financial-audit", filters],
    queryFn: async () => {
      const response = await fetch(`/api/financial-audit?${new URLSearchParams(filters)}`, { credentials: "include" });
      if (!response.ok) throw new Error("Unable to load audit history. Please retry.");
      return response.json();
    },
    refetchOnMount: "always",
  });
  return <Card>
    <CardHeader>
      <CardTitle>Financial change history</CardTitle>
      <p className="text-sm text-muted-foreground">
        Entries take effect immediately. No approval is required. Holding corrections show recorded before/after values;
        contract notes show their saved import and holding-application events, including historical records.
        The event timestamp is when the action occurred, not the note's trade date. Older imports may not identify the uploader.
        successful request receipts identify who used a save, import or other action, but do not prove which rows changed.
        Receipts are saved separately after the request and can be missing if saving the receipt fails.
        This is not a complete database recovery log. Earlier changes without saved evidence cannot be reconstructed.
      </p>
    </CardHeader>
    <CardContent className="space-y-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault(); setFilters({ actor, from, to });
      }}>
        <label className="text-sm space-y-1">Staff username
          <Input value={actor} onChange={event => setActor(event.target.value)} placeholder="All staff" />
        </label>
        <label className="text-sm space-y-1">From (India time)
          <Input type="date" value={from} onChange={event => setFrom(event.target.value)} />
        </label>
        <label className="text-sm space-y-1">To (India time)
          <Input type="date" value={to} onChange={event => setTo(event.target.value)} />
        </label>
        <Button type="submit">Apply filters</Button>
        <Button type="button" variant="outline" onClick={() => void history.refetch()}>Refresh history</Button>
      </form>
      {history.isPending && <p role="status">Loading financial history…</p>}
      {history.isError && <p role="alert" className="text-destructive">Audit history could not be loaded. Retry with Refresh history.</p>}
      {history.data && <>
        <p className="text-xs text-muted-foreground">
          {history.data.hasMore ? "Showing the latest 200 matching records. Narrow the date range or staff filter to see older history." :
            `${history.data.rows.length} matching records.`} Times below are in India time. Evidence events and request receipts can describe the same operation; they are not additional financial transactions.
        </p>
        {!history.data.rows.length && <p>No recorded changes match these filters.</p>}
        <div className="space-y-2">
          {history.data.rows.map(row => <details key={row.id} className="rounded border p-3">
            <summary className="cursor-pointer text-sm">
              <strong>{row.actor}</strong> · {new Date(row.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · {row.resource} · {row.kind === "correction" ? "Recorded correction" : row.kind === "contract_note" ? row.description : row.kind === "recognition" ? "Import recognition reviewed" : "Successful request"}
            </summary>
            <p className="mt-2 text-sm break-words">{row.description}</p>
            <p className="text-xs text-muted-foreground break-all">Record: {row.recordId || "Multiple or unspecified"}{row.version ? ` · Correction version ${row.version}` : ""}</p>
            {row.changes.length > 0 && <div className="overflow-auto mt-3"><table className="w-full text-sm text-left">
              <thead><tr><th className="p-2">Field</th><th className="p-2">Before</th><th className="p-2">After</th></tr></thead>
              <tbody>{row.changes.map(change => <tr key={change.field} className="border-t">
                <td className="p-2">{change.field}</td><td className="p-2 break-words">{display(change.before)}</td><td className="p-2 break-words">{display(change.after)}</td>
              </tr>)}</tbody>
            </table></div>}
            {row.kind === "receipt" && <p className="text-xs text-muted-foreground mt-2">Request receipt only. No before/after values are available in this receipt.</p>}
            {row.kind === "contract_note" && <p className="text-xs text-muted-foreground mt-2">Saved contract-note evidence. Import and application are separate actions; neither creates another trade here.</p>}
          </details>)}
        </div>
      </>}
    </CardContent>
  </Card>;
}
