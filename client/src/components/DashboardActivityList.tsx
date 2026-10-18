import { useMemo, type ReactNode } from "react";
import { formatAssetDate } from "@shared/asset-date";
import { groupDashboardActivity, type DashboardActivityItem } from "@shared/dashboard-activity-groups";
import { Badge } from "@/components/ui/badge";

type Props = {
  items: DashboardActivityItem[];
  renderAmount: (value: number, currency: string) => ReactNode;
};

function ActivityLine({ item, renderAmount, fillCount, mixedFx = false }: {
  item: DashboardActivityItem; renderAmount: Props["renderAmount"]; fillCount?: number; mixedFx?: boolean;
}) {
  return <div className="grid grid-cols-[82px_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 transition-colors hover:bg-muted/35">
    <span className="text-[11px] font-mono text-muted-foreground">{formatAssetDate(item.date)}</span>
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="truncate text-xs font-semibold">{item.name}</span>
        <Badge variant="outline" className="h-4 rounded-sm px-1 text-[9px] font-medium">{item.action}</Badge>
        {item.isCorrection && <span className="text-[9px] font-semibold uppercase tracking-wide text-amber-700">Correction</span>}
        {item.isReversal && <span className="text-[9px] font-semibold uppercase tracking-wide text-red-600">Reversal</span>}
        {fillCount && <span className="text-[10px] text-muted-foreground">{fillCount} fills · Show details</span>}
      </div>
      <p className="truncate text-[10px] text-muted-foreground">
        {[item.assetClass, item.entityName, item.accountName, item.source].filter(Boolean).join(" · ")}
      </p>
    </div>
    <span className="text-right">
      {item.amountInr == null ? <span className="text-amber-700">INR unavailable</span> : renderAmount(item.amountInr, "INR")}
      {item.amountInr == null && item.amount != null && item.currency !== "INR" &&
        <span className="block text-xs">{renderAmount(item.amount, item.currency)}</span>}
      {item.currency !== "INR" && <span className="block text-[10px] text-muted-foreground">
        {mixedFx ? "See fill-level FX evidence" : item.amount == null ? "Cash amount not recorded" :
          item.amount === 0 ? "Recorded zero cash; no FX conversion needed" :
          item.fxDate ? `${item.currency}/INR ${Number(item.fxRateToInr).toFixed(4)} · ${formatAssetDate(item.fxDate)}` : "Dated FX unavailable"}
      </span>}
    </span>
  </div>;
}

export function DashboardActivityList({ items, renderAmount }: Props) {
  const groups = useMemo(() => groupDashboardActivity(items), [items]);
  return <div className="divide-y" data-testid="dashboard-activity-list">
    {groups.map(group => group.fills.length === 1
      ? <div key={group.item.id} data-testid="activity-single"><ActivityLine item={group.item} renderAmount={renderAmount} /></div>
      : <details key={group.item.id} data-testid="activity-trade-group">
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden"
          aria-label={`${group.item.name}: ${group.item.action}, ${group.fills.length} fills`}>
          <ActivityLine item={group.item} renderAmount={renderAmount} fillCount={group.fills.length} mixedFx={group.mixedFx} />
        </summary>
        <div className="divide-y border-t bg-muted/20 pl-3" data-testid="activity-fills">
          <p className="px-5 py-2 text-xs text-muted-foreground">
            Original recorded fills. This grouping changes the display only; reconciliations and transactions are unchanged.
          </p>
          {group.fills.map(fill => <div key={fill.id} data-testid="activity-fill">
            <ActivityLine item={fill} renderAmount={renderAmount} />
          </div>)}
        </div>
      </details>)}
  </div>;
}
