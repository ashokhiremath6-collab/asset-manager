import { Checkbox } from "@/components/ui/checkbox";
import { formatAssetDate } from "@shared/asset-date";

export interface ExtractedCapitalFlow {
  date: string;
  type: string;
  amount: number;
  description: string | null;
}

const TYPE_LABELS: Record<string, { label: string; className: string }> = {
  INVESTMENT: { label: "Investment", className: "text-blue-500" },
  WITHDRAWAL: { label: "Withdrawal", className: "text-amber-500" },
  DISTRIBUTION: { label: "Distribution", className: "text-emerald-600" },
};

/**
 * Review list for capital flows extracted from a PMS statement.
 * Shown inside the statement import dialogs — every row is checked by
 * default; unchecking a row excludes it from the save.
 */
export function PmsCapitalFlowsReview({
  flows,
  selected,
  onToggle,
  currencySymbol,
}: {
  flows: ExtractedCapitalFlow[];
  selected: boolean[];
  onToggle: (index: number, checked: boolean) => void;
  currencySymbol: string;
}) {
  if (flows.length === 0) return <p className="text-xs text-muted-foreground" data-testid="capital-history-retained">
    No usable dated cash-flow rows were extracted from the supplied file. This does not mean they are absent from the original statement. Previously saved history is retained; the closing value is not a new investment.
  </p>;

  const fmtAmt = (v: number) => {
    if (Math.abs(v) >= 1e7) return `${currencySymbol}${(v / 1e7).toFixed(2)} Cr`;
    if (Math.abs(v) >= 1e5) return `${currencySymbol}${(v / 1e5).toFixed(2)} L`;
    return `${currencySymbol}${v.toLocaleString("en-IN")}`;
  };

  const selectedCount = selected.filter(Boolean).length;

  return (
    <div className="space-y-1.5" data-testid="section-capital-flows-review">
      <p className="text-[11px] font-medium text-muted-foreground">
        Capital flows found in the statement — {selectedCount} of {flows.length} will be recorded (duplicates already on file are skipped automatically)
      </p>
      <p className="text-xs text-muted-foreground">
        Retained history is reused with later statement closing values to calculate XIRR. Excluding a required historical row leaves calculated XIRR unavailable until it is reconciled.
      </p>
      <div className="max-h-40 overflow-y-auto rounded-md border divide-y divide-border/40">
        {flows.map((f, i) => {
          const tc = TYPE_LABELS[f.type] || { label: f.type, className: "" };
          return (
            <label
              key={`${f.date}-${f.type}-${f.amount}-${i}`}
              className="flex items-center gap-2.5 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-muted/40"
              data-testid={`row-capital-flow-${i}`}
            >
              <Checkbox
                checked={selected[i] ?? true}
                onCheckedChange={(c) => onToggle(i, c === true)}
                data-testid={`checkbox-capital-flow-${i}`}
              />
              <span className="font-mono tabular-nums shrink-0">{formatAssetDate(f.date)}</span>
              <span className={`shrink-0 font-medium ${tc.className}`}>{tc.label}</span>
              <span className="font-mono tabular-nums ml-auto shrink-0" data-private>{fmtAmt(f.amount)}</span>
              {f.description && (
                <span className="text-muted-foreground truncate max-w-[120px]" title={f.description}>
                  {f.description}
                </span>
              )}
            </label>
          );
        })}
      </div>
    </div>
  );
}
