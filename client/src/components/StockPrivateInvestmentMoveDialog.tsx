import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { StockPrivateInvestmentMovePreview } from "@shared/stock-private-investment-move";
import { apiRequest } from "@/lib/queryClient";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";

export function StockPrivateInvestmentMoveDialog({ holdingId, onClose }: {
  holdingId: string; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { privacyMode } = usePrivacy();
  const [preview, setPreview] = useState<StockPrivateInvestmentMovePreview | null>(null);
  const [reviewError, setReviewError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setPreview(null); setConfirmed(false); setReviewError("");
    // Reviews are intentionally not background-refreshed or silently replaced.
    apiRequest("GET", `/api/holdings/${encodeURIComponent(holdingId)}/private-investment-move-preview`, undefined, controller.signal)
      .then(response => response.json())
      .then(data => { if (!controller.signal.aborted) setPreview(data); })
      .catch(error => { if (!controller.signal.aborted) setReviewError(error.message || "Could not review the transfer."); });
    return () => controller.abort();
  }, [holdingId, attempt]);
  const move = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!preview || !confirmed) throw new Error("Review and confirm the transfer first.");
      return (await apiRequest("POST", `/api/holdings/${encodeURIComponent(holdingId)}/move-to-private-investments`,
        { reviewToken: preview.reviewToken }, AbortSignal.timeout(45_000))).json();
    },
    onSuccess: async () => {
      // Source selection/rows must settle before derived wealth and returns.
      try {
        await queryClient.invalidateQueries({ predicate: q => q.queryKey.some(k =>
          typeof k === "string" && /snapshot-index/.test(k)) });
        await queryClient.invalidateQueries({ predicate: q => q.queryKey.some(k =>
          typeof k === "string" && /holdings|snapshots/.test(k)) });
        await queryClient.invalidateQueries();
        toast({ title: "Moved to Private Investments", description: "Jagruti’s values and history were preserved. No sale or purchase was created." });
      } catch {
        toast({ title: "Transfer saved", description: "Refresh the page to load the updated totals. Do not repeat the transfer." });
      }
      onClose();
    },
  });
  const money = (value: number) => privacyMode ? "••••" : new Intl.NumberFormat("en-IN", {
    style: "currency", currency: preview?.currency || "INR", maximumFractionDigits: 0,
  }).format(value);
  return <Dialog open onOpenChange={open => { if (!open && !move.isPending) onClose(); }}>
    <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto" data-testid="stock-private-move-dialog">
      <DialogHeader>
        <DialogTitle>Move Jagruti to Private Investments</DialogTitle>
        <DialogDescription>This changes the asset section, not its financial value. Review the saved details before confirming.</DialogDescription>
      </DialogHeader>
      {!preview && !reviewError && <p role="status" className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading saved details…</p>}
      {reviewError && <div role="alert"><p>{reviewError}</p>
        <Button variant="outline" onClick={() => setAttempt(n => n + 1)}>Retry review</Button>
      </div>}
      {preview && <>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>Investment</dt><dd>{preview.name}</dd>
          <dt>Owner</dt><dd>{preview.entityName}</dd>
          <dt>Currency</dt><dd>{preview.currency}</dd>
          <dt>Quantity</dt><dd data-private>{privacyMode ? "••••" : preview.quantity.toLocaleString("en-IN")}</dd>
          <dt>Average cost per unit</dt><dd data-private>{privacyMode ? "••••" : preview.avgCost?.toLocaleString("en-IN", { maximumFractionDigits: 6 }) ?? "Not recorded"}</dd>
          <dt>Saved price per unit</dt><dd data-private>{privacyMode ? "••••" : preview.marketPrice?.toLocaleString("en-IN", { maximumFractionDigits: 6 }) ?? "Not recorded"}</dd>
          <dt>Purchase value</dt><dd data-private>{money(preview.purchaseValue)}</dd>
          <dt>Current valuation</dt><dd data-private>{money(preview.currentValue)}</dd>
          <dt>Purchase date</dt><dd>{preview.purchaseDate || "Not recorded"}</dd>
          <dt>Valuation date</dt><dd>{preview.valuationDate}</dd>
          <dt>Recorded cash flows</dt><dd>{preview.cashFlowCount}</dd>
          <dt>Dated valuations</dt><dd>{preview.valuationCount}</dd>
        </dl>
        <p className="rounded border bg-muted/40 p-3 text-sm">
          The transfer saves the Private Investments entry and its recorded cash flows and valuations, then archives the Direct Stocks entry in the same transaction.
          Original statements, corrections and reversal evidence remain retained. There is no new purchase, sale, cash receipt or change to total wealth.
          Future valuations belong in Private Investments.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={confirmed} disabled={move.isPending}
            onCheckedChange={value => setConfirmed(value === true)} aria-label="Confirm reviewed transfer" />
          I have reviewed these details and want to move this entry with its saved history.
        </label>
      </>}
      {move.isError && <p role="alert" className="text-sm text-destructive">
        {move.error?.name === "TimeoutError"
          ? "The transfer acknowledgement timed out. Check Direct Stocks and Private Investments before trying again; it may already have saved."
          : move.error.message}
      </p>}
      <DialogFooter>
        <Button variant="outline" disabled={move.isPending} onClick={onClose}>Cancel</Button>
        <Button disabled={!preview || !confirmed || move.isPending || move.isSuccess} onClick={() => move.mutate()}>
          {move.isPending && <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />}
          {move.isPending ? "Moving…" : "Move to Private Investments"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
