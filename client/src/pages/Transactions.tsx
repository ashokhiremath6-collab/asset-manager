import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { Search, Trash2, Pencil, TrendingUp, TrendingDown, ArrowLeftRight } from "lucide-react";
import { EditTradeTransactionDialog } from "@/components/EditTradeTransactionDialog";
import { currencySymbol, type CurrencyCode } from "@/lib/utils";

function fmtMoney(v: number | null | undefined, cur: string) {
  if (v == null) return "—";
  const sym = currencySymbol((cur || "INR") as CurrencyCode);
  const abs = Math.abs(v);
  let s: string;
  if (cur === "INR" || !cur) {
    if (abs >= 1e7) s = `${(abs / 1e7).toFixed(2)} Cr`;
    else if (abs >= 1e5) s = `${(abs / 1e5).toFixed(2)} L`;
    else s = abs.toLocaleString("en-IN", { maximumFractionDigits: 0 });
  } else {
    s = abs.toLocaleString(undefined, { maximumFractionDigits: 0 });
  }
  return `${v < 0 ? "−" : ""}${sym}${s}`;
}

function fmtDate(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

const gainClass = (v: number) => (v >= 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400");

export default function Transactions() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const globalEntityFilter = useEntityFilter();
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("all");
  const [entityFilter, setEntityFilter] = useState("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editTxn, setEditTxn] = useState<any | null>(null);

  const { data: txns, isLoading } = useQuery<any[]>({
    queryKey: ["trade-transactions"],
    queryFn: api.getTradeTransactions,
  });
  const { data: summary } = useQuery<any>({
    queryKey: ["gains-summary"],
    queryFn: api.getGainsSummary,
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteTradeTransaction(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trade-transactions"] });
      queryClient.invalidateQueries({ queryKey: ["gains-summary"] });
      toast({ title: "Transaction record deleted", description: "The holding itself was not changed." });
    },
    onError: (e: any) => toast({ title: "Could not delete", description: e?.message, variant: "destructive" }),
  });

  const entityOptions = useMemo(
    () => Array.from(new Set((txns || []).map((t: any) => t.entityName).filter(Boolean))).sort() as string[],
    [txns],
  );

  const filtered = useMemo(() => (txns || []).filter((t: any) => {
    if (!globalEntityFilter.matchesName(t.entityName)) return false;
    if (actionFilter !== "all" && t.action !== actionFilter) return false;
    if (entityFilter !== "all" && t.entityName !== entityFilter) return false;
    if (search && !`${t.name} ${t.ticker || ""}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }), [txns, globalEntityFilter, actionFilter, entityFilter, search]);

  const realizedTotals: Record<string, number> = summary?.realized?.totals || {};
  const unrealized: Record<string, { gain: number; cost: number; value: number }> = summary?.unrealized || {};
  const byFy: Record<string, Record<string, number>> = summary?.realized?.byFinancialYear || {};
  const fyKeys = Object.keys(byFy).sort().reverse();
  const byHolding: Array<{ name: string; currency: string; realizedGain: number; sellCount: number }> = summary?.realized?.byHolding || [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid="text-transactions-title">Transactions &amp; Gains</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Every manual buy and sell is recorded here permanently. Realised gains are locked in at each sale; unrealised gains come from your current holdings.
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card data-testid="card-realized">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <TrendingUp className="size-4 text-primary" /> Realised Gains / Losses
            </CardTitle>
            <CardDescription className="text-xs">From recorded sales ({summary?.sellCount ?? 0} sale{(summary?.sellCount ?? 0) === 1 ? "" : "s"})</CardDescription>
          </CardHeader>
          <CardContent data-private>
            {Object.keys(realizedTotals).length === 0 ? (
              <p className="text-sm text-muted-foreground">No sales recorded yet.</p>
            ) : (
              <div className="space-y-1">
                {Object.entries(realizedTotals).map(([cur, v]) => (
                  <p key={cur} className={`text-2xl font-bold tracking-tight ${gainClass(v)}`}>{fmtMoney(v, cur)}</p>
                ))}
              </div>
            )}
            {fyKeys.length > 0 && (
              <div className="mt-3 space-y-1 border-t pt-2">
                {fyKeys.map(fy => (
                  <div key={fy} className="flex justify-between text-sm">
                    <span className="text-muted-foreground">{fy} <span className="text-xs">(Apr–Mar)</span></span>
                    <span className="font-medium">
                      {Object.entries(byFy[fy]).map(([cur, v]) => (
                        <span key={cur} className={`ml-2 ${gainClass(v)}`}>{fmtMoney(v, cur)}</span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="card-unrealized">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <TrendingDown className="size-4 text-primary" /> Unrealised Gains / Losses
            </CardTitle>
            <CardDescription className="text-xs">Current holdings: value minus cost (equity, mutual funds, LRS)</CardDescription>
          </CardHeader>
          <CardContent data-private>
            {Object.keys(unrealized).length === 0 ? (
              <p className="text-sm text-muted-foreground">No holdings found.</p>
            ) : (
              <div className="space-y-2">
                {Object.entries(unrealized).map(([cur, u]) => (
                  <div key={cur}>
                    <p className={`text-2xl font-bold tracking-tight ${gainClass(u.gain)}`}>{fmtMoney(u.gain, cur)}</p>
                    <p className="text-xs text-muted-foreground">
                      Cost {fmtMoney(u.cost, cur)} → Value {fmtMoney(u.value, cur)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Realised by holding */}
      {byHolding.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Realised by Holding</CardTitle>
          </CardHeader>
          <CardContent className="p-0" data-private>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Holding</TableHead>
                  <TableHead className="text-right">Sales</TableHead>
                  <TableHead className="text-right">Realised Gain/Loss</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {byHolding.map((h) => (
                  <TableRow key={`${h.name}-${h.currency}`}>
                    <TableCell className="font-medium">{h.name}</TableCell>
                    <TableCell className="text-right">{h.sellCount}</TableCell>
                    <TableCell className={`text-right font-medium ${gainClass(h.realizedGain)}`}>{fmtMoney(h.realizedGain, h.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Transaction history */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <ArrowLeftRight className="size-4 text-primary" /> Transaction History
          </CardTitle>
          <div className="flex flex-wrap gap-3 items-center pt-2">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Search holding..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10 w-[220px]" data-testid="input-txn-search" />
            </div>
            <Select value={actionFilter} onValueChange={setActionFilter}>
              <SelectTrigger className="w-[130px]" data-testid="select-txn-action"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All actions</SelectItem>
                <SelectItem value="BUY">Buys</SelectItem>
                <SelectItem value="SELL">Sells</SelectItem>
              </SelectContent>
            </Select>
            {entityOptions.length > 0 && (
              <Select value={entityFilter} onValueChange={setEntityFilter}>
                <SelectTrigger className="w-[200px]" data-testid="select-txn-entity"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All entities</SelectItem>
                  {entityOptions.map(e => <SelectItem key={e} value={e}>{e}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4"><Skeleton className="h-[200px] w-full rounded-lg" /></div>
          ) : filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-10">
              No transactions yet. Use “Record Buy / Sell” on My Portfolio, Mutual Funds, or LRS — every trade will appear here.
            </p>
          ) : (
            <div className="overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Holding</TableHead>
                    <TableHead>Entity</TableHead>
                    <TableHead>Portfolio</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">Realised G/L</TableHead>
                    <TableHead className="w-[40px]" />
                  </TableRow>
                </TableHeader>
                <TableBody data-private>
                  {filtered.map((t: any) => (
                    <TableRow key={t.id} data-testid={`row-txn-${t.id}`}>
                      <TableCell className="whitespace-nowrap text-sm">{fmtDate(t.tradeDate)}</TableCell>
                      <TableCell>
                        <Badge variant={t.action === "BUY" ? "secondary" : "outline"} className={t.action === "SELL" ? "border-amber-500/50 text-amber-600 dark:text-amber-400" : ""}>
                          {t.action === "BUY" ? "Buy" : "Sell"}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-medium">{t.name}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{t.entityName || "—"}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{t.portfolioName || "—"}</TableCell>
                      <TableCell className="text-right">{t.quantity?.toLocaleString("en-IN")}</TableCell>
                      <TableCell className="text-right">{t.price != null ? `${currencySymbol((t.currency || "INR") as CurrencyCode)}${t.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "—"}</TableCell>
                      <TableCell className="text-right">{fmtMoney(t.amount, t.currency)}</TableCell>
                      <TableCell className={`text-right font-medium ${t.realizedGain != null ? gainClass(t.realizedGain) : ""}`}>
                        {t.realizedGain != null ? fmtMoney(t.realizedGain, t.currency) : "—"}
                      </TableCell>
                      <TableCell>
                        {t.contractNoteImportId ? (
                          <span className="text-[10px] text-muted-foreground whitespace-nowrap" title="This entry came from a contract note import — undo the import to reverse it.">from import</span>
                        ) : (
                          <div className="flex items-center gap-1">
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" onClick={() => setEditTxn(t)} data-testid={`button-edit-txn-${t.id}`}>
                              <Pencil className="size-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => setConfirmDeleteId(t.id)} data-testid={`button-delete-txn-${t.id}`}>
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <EditTradeTransactionDialog txn={editTxn} open={!!editTxn} onOpenChange={(o) => { if (!o) setEditTxn(null); }} />
      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(o) => { if (!o) setConfirmDeleteId(null); }}
        title="Delete this transaction record?"
        description="This removes only the ledger record (and its realised gain, if any). It does NOT reverse the buy/sell itself — your holdings stay as they are."
        onConfirm={() => { if (confirmDeleteId) deleteMut.mutate(confirmDeleteId); setConfirmDeleteId(null); }}
      />
    </div>
  );
}
