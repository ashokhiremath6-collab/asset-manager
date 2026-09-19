import { Fragment, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { ChevronDown, ChevronRight, Pencil } from "lucide-react";
import { formatAssetDate } from "@shared/asset-date";
import { transactionLabel } from "@shared/transaction-label";
import type { TransactionDisplayGroup } from "@shared/transaction-display-groups";
import { currencySymbol, type CurrencyCode } from "@/lib/utils";

type Props = {
  grouped: [string, TransactionDisplayGroup[]][];
  currentIds: Set<string>;
  onEdit: (row: any) => void;
  onRemove: (id: string) => void;
};
const money = (value: number | null | undefined, currency: string) => value == null ? "Unavailable"
  : `${currencySymbol((currency || "INR") as CurrencyCode)}${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function TransactionExecutionTable({ grouped, currentIds, onEdit, onRemove }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (key: string) => setExpanded(previous => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  function row(t: any, group?: TransactionDisplayGroup, child = false) {
    const aggregate = !!group && group.rows.length > 1;
    const open = aggregate && expanded.has(group.key);
    return <TableRow key={t.id} data-testid={`row-txn-${t.id}`} className={child ? "bg-muted/20" : "hover:bg-accent/40"}>
      <TableCell className="whitespace-nowrap text-sm">{formatAssetDate(t.tradeDate)}</TableCell>
      <TableCell><Badge variant={t.action === "BUY" ? "secondary" : "outline"}>{transactionLabel(t)}</Badge></TableCell>
      <TableCell className={`font-medium ${child ? "pl-8" : ""}`}>
        {aggregate ? <Button variant="ghost" className="h-auto justify-start gap-1 p-0 text-left whitespace-normal"
          aria-expanded={open} onClick={() => toggle(group.key)} aria-label={`${open ? "Collapse" : "Expand"} ${group.rows.length} executions for ${t.name}`}>
          {open ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
          {t.name}
        </Button> : t.name}
        <span className="block text-[11px] text-muted-foreground">{t.ticker || t.isin || ""}</span>
        {aggregate && <span className="block text-xs text-muted-foreground">{group.rows.length} executions</span>}
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">{t.entityName || "Unassigned"}</TableCell>
      <TableCell className="text-sm text-muted-foreground">{t.portfolioName || "—"}</TableCell>
      <TableCell className="text-right tabular-nums">{t.quantity == null ? "Unavailable" : t.quantity.toLocaleString("en-IN", { maximumFractionDigits: 6 })}</TableCell>
      <TableCell className="text-right tabular-nums">{money(t.price, t.currency)}{aggregate && <span className="block text-[10px] text-muted-foreground">Weighted average</span>}</TableCell>
      <TableCell className="text-right tabular-nums">{money(t.amount, t.currency)}</TableCell>
      <TableCell className="max-w-[260px] text-xs text-muted-foreground">
        <span className="line-clamp-2">{t.notes || ""}</span>
        {!aggregate && (t.brokerTradeId || t.sourceReference || t.accountId) && <span className="block break-all">{[t.brokerTradeId, t.sourceReference, t.accountId].filter(Boolean).join(" · ")}</span>}
        {(t.switchPairId || t.rawIdentifiers?.switchPairId) && <span className="block text-primary">Linked: {t.switchPairId || t.rawIdentifiers.switchPairId}</span>}
      </TableCell>
      <TableCell>
        {aggregate ? <span className="text-xs text-muted-foreground">Expand for record actions</span>
          : <div data-testid={`transaction-actions-${t.id}`}>
            {currentIds.has(t.id) ? <div className="flex items-center gap-1">
              {t.contractNoteImportId && <Badge variant="outline" className="text-[10px]">from import</Badge>}
              <Button variant="ghost" size="icon" aria-label={`Edit transaction for ${t.name}`}
                onClick={() => onEdit(t)} data-testid={`button-edit-txn-${t.contractNoteImportId ? "current-" : ""}${t.id}`}><Pencil className="size-3.5" /></Button>
              <DeleteActionMenu itemLabel="transaction record" onDelete={() => onRemove(t.id)}
                triggerLabel="Transaction record actions" triggerTestId={`button-delete-txn-${t.contractNoteImportId ? "current-" : ""}${t.id}`} />
            </div> : <Badge variant="outline" data-testid={`badge-txn-audit-${t.id}`}>{t.reversalOfTransactionId ? "Reversal" : "Superseded"}</Badge>}
          </div>}
      </TableCell>
    </TableRow>;
  }
  return <div className="overflow-auto"><Table>
    <TableHeader><TableRow>
      {["Date", "Type", "Fund / holding", "Entity", "Portfolio", "Units", "NAV / price", "Amount", "Notes / reference", "Actions"].map(label => <TableHead key={label}>{label}</TableHead>)}
    </TableRow></TableHeader>
    <TableBody data-private>{grouped.map(([fy, groups]) => <Fragment key={fy}>
      <TableRow className="bg-muted/40"><TableCell colSpan={10} className="text-xs font-semibold">
        {fy} · Indian financial year (Apr–Mar) · {groups.length} transactions
      </TableCell></TableRow>
      {groups.map(group => <Fragment key={group.key}>
        {row(group.summary, group)}
        {group.rows.length > 1 && expanded.has(group.key) && group.rows.map(child => row(child, undefined, true))}
      </Fragment>)}
    </Fragment>)}</TableBody>
  </Table></div>;
}