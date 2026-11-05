import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

interface CorrectionPreview {
  version: number;
  canDirectEdit: boolean;
  effectiveValues: { quantity: number; purchaseValue: number; currentValue: number };
}

interface AlternativeUnitsDialogProps {
  holdingId: string;
  name: string;
  onClose: () => void;
}

const reason = "Correct fund units; retain investment totals and history";

function perUnit(total: number, units: number) {
  return units > 0 ? total / units : null;
}

function formatRate(value: number | null) {
  return value == null || !Number.isFinite(value)
    ? "—"
    : value.toLocaleString("en-IN", { maximumFractionDigits: 4, minimumFractionDigits: 2 });
}

export function AlternativeUnitsDialog({ holdingId, name, onClose }: AlternativeUnitsDialogProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [units, setUnits] = useState("");
  const [inlineError, setInlineError] = useState("");
  const preview = useQuery<CorrectionPreview>({
    queryKey: ["holding-correction", "equity_holding", holdingId],
    queryFn: async () => (await apiRequest("GET", `/api/holding-corrections/equity_holding/${encodeURIComponent(holdingId)}`)).json(),
    retry: false,
  });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/holding-corrections/equity_holding/${encodeURIComponent(holdingId)}`, {
      expectedVersion: preview.data!.version,
      reason,
      unitsOnly: true,
      changes: { quantity: Number(units) },
    })).json(),
    retry: false,
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      toast({ title: "Fund units corrected", description: "Investment totals and history were retained." });
      onClose();
    },
    onError: (error: Error) => setInlineError(error.message || "Could not save the unit correction."),
  });

  const beforeUnits = preview.data?.effectiveValues.quantity;
  const purchaseValue = preview.data?.effectiveValues.purchaseValue;
  const currentValue = preview.data?.effectiveValues.currentValue;
  const nextUnits = Number(units);
  const validUnits = units.trim() !== "" && Number.isFinite(nextUnits) && nextUnits > 0;
  const isVersionConflict = /409|version|stale|conflict/i.test(inlineError);
  const formatTotal = (value: number | undefined) => value == null
    ? "—"
    : value.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Correct fund units</DialogTitle>
          <DialogDescription>{name}. This correction changes units only; saved investment totals and history remain unchanged.</DialogDescription>
        </DialogHeader>

        {preview.isLoading ? (
          <div className="space-y-3 py-3" aria-label="Loading correction preview">
            <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-10 animate-pulse rounded bg-muted" />
            <div className="h-20 animate-pulse rounded bg-muted" />
          </div>
        ) : preview.isError ? (
          <div className="space-y-3 rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <p className="text-destructive">Could not load the saved holding values.</p>
            <Button variant="outline" onClick={() => preview.refetch()}>Retry preview</Button>
          </div>
        ) : preview.data ? (
          <div className="space-y-5 pt-1">
            {!preview.data.canDirectEdit && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-800 dark:text-amber-300">
                This holding cannot be directly corrected. No changes can be saved here.
              </p>
            )}
            <div className="space-y-2">
              <label htmlFor="alternative-corrected-units" className="text-sm font-medium">Correct units</label>
              <Input
                id="alternative-corrected-units"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={units}
                onChange={event => { setUnits(event.target.value); if (!isVersionConflict) setInlineError(""); }}
                placeholder={String(beforeUnits ?? "")}
                aria-describedby="alternative-units-note"
              />
              <p id="alternative-units-note" className="text-xs text-muted-foreground">
                Enter a positive number of units. Totals are fixed and cannot be edited.
              </p>
            </div>

            <div className="overflow-hidden rounded-md border text-sm">
              <div className="grid grid-cols-[1fr_auto_auto] gap-x-5 border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
                <span>Per-unit rate</span><span className="text-right">Before</span><span className="text-right">After</span>
              </div>
              <div className="grid grid-cols-[1fr_auto_auto] gap-x-5 px-3 py-2.5">
                <span>Purchase</span>
                <span className="font-mono tabular-nums">{formatRate(beforeUnits && purchaseValue != null ? perUnit(purchaseValue, beforeUnits) : null)}</span>
                <span className="font-mono tabular-nums">{formatRate(validUnits && purchaseValue != null ? perUnit(purchaseValue, nextUnits) : null)}</span>
              </div>
              <div className="grid grid-cols-[1fr_auto_auto] gap-x-5 border-t px-3 py-2.5">
                <span>Current</span>
                <span className="font-mono tabular-nums">{formatRate(beforeUnits && currentValue != null ? perUnit(currentValue, beforeUnits) : null)}</span>
                <span className="font-mono tabular-nums">{formatRate(validUnits && currentValue != null ? perUnit(currentValue, nextUnits) : null)}</span>
              </div>
              <div className="grid grid-cols-2 gap-4 border-t bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                <span>Purchase total <strong className="ml-1 font-mono text-foreground">{formatTotal(purchaseValue)}</strong></span>
                <span>Current total <strong className="ml-1 font-mono text-foreground">{formatTotal(currentValue)}</strong></span>
              </div>
            </div>

            {inlineError && (
              <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
                <p className="text-destructive">{inlineError}</p>
                {isVersionConflict && (
                  <Button variant="outline" size="sm" disabled={preview.isFetching} onClick={async () => {
                    setInlineError("");
                    setUnits("");
                    await preview.refetch();
                  }}>
                    {preview.isFetching ? "Reloading…" : "Reload latest preview"}
                  </Button>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
              <Button
                onClick={() => { setInlineError(""); save.mutate(); }}
                disabled={!preview.data.canDirectEdit || !validUnits || isVersionConflict || preview.isFetching || save.isPending}
              >
                {save.isPending ? "Saving…" : "Save corrected units"}
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
