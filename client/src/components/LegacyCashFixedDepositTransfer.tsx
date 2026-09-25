import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BankCashAccount } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Preview = {
  sourceId: string; name: string; ownerId: string; ownerName: string;
  amount: number; currency: string; source?: string | null; sourceDate: string | null;
  accountType?: string | null;
};

async function apiJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: "include", ...init });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "Could not review the deposit");
  return result;
}

export function LegacyCashFixedDepositTransfer({ account, privacyMode, onClose }: {
  account: BankCashAccount | null; privacyMode: boolean; onClose: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const legacy = !!account?.legacy;
  const sourceId = account ? legacy ? account.id.replace(/^legacy:/, "") : account.id : null;
  const baseUrl = legacy
    ? `/api/bank-cash/legacy/${encodeURIComponent(sourceId || "")}`
    : `/api/bank-cash/${encodeURIComponent(sourceId || "")}`;
  const { data: preview, isLoading, error } = useQuery<Preview>({
    queryKey: ["bank-cash-fd-preview", legacy, sourceId],
    queryFn: () => apiJson(`${baseUrl}/fixed-income-preview`),
    enabled: !!sourceId,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const [instrumentName, setInstrumentName] = useState("");
  const [depositSuffix, setDepositSuffix] = useState("");
  const [valuationDate, setValuationDate] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    setInstrumentName(preview?.name || "");
    setDepositSuffix("");
    setValuationDate(legacy ? "" : preview?.sourceDate || "");
    setConfirmed(false);
  }, [preview?.sourceId, preview?.amount, preview?.name, preview?.sourceDate, legacy]);
  const move = useMutation({
    mutationFn: () => apiJson(`${baseUrl}/move-to-fixed-income`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ownerId: preview!.ownerId, expectedAmount: preview!.amount,
        instrumentName: instrumentName.trim(), depositSuffix: depositSuffix.trim(),
        valuationDate,
      }),
    }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/bank-cash"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/fixed-income"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/fixed-income/history"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/portfolio"] }),
        queryClient.invalidateQueries({ queryKey: ["family-summary"] }),
      ]);
      toast({ title: "Moved to Fixed Income", description: "The original bank record remains available as audit evidence." });
      onClose();
    },
    onError: (e: Error) => toast({ title: "Transfer not completed", description: e.message, variant: "destructive" }),
  });
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  return <Dialog open={!!account} onOpenChange={open => { if (!open && !move.isPending) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Move confirmed fixed deposit</DialogTitle>
        <DialogDescription>
          Review {legacy ? "this legacy cash row" : "this reviewed bank account"} against a deposit certificate or statement. No account will be matched by name alone.
        </DialogDescription>
      </DialogHeader>
      {isLoading && <p className="text-sm text-muted-foreground">Checking the source row…</p>}
      {error && <p className="text-sm text-destructive" role="alert">{(error as Error).message}</p>}
      {preview && !error && <div className="space-y-4">
        <div className="rounded-lg border bg-muted/30 p-3 text-sm">
          <div><strong>Source:</strong> {preview.name}</div>
          <div><strong>Recorded owner:</strong> {preview.ownerName}</div>
          <div><strong>Recorded value:</strong> {privacyMode ? "••••••" : new Intl.NumberFormat("en-IN", { style: "currency", currency: preview.currency }).format(preview.amount)}</div>
          <div><strong>Source date:</strong> {preview.sourceDate || "Not recorded — enter the date verified on your document"}</div>
          {privacyMode && <p className="mt-2 text-xs text-muted-foreground">Turn off privacy mode to review the value before transferring.</p>}
          {!legacy && <p className="mt-2 text-xs text-muted-foreground">Currently classified as {preview.accountType || "bank cash"}. Confirm from your deposit document that this is a fixed deposit; the account name alone is not proof. Accounts with linked statement history cannot be moved by this action.</p>}
          <p className="mt-2 text-xs text-muted-foreground">This amount is a recorded balance, not verified principal or accrued interest. No opening date, interest rate, or maturity date will be inferred.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fd-transfer-name">Fixed deposit name</Label>
          <Input id="fd-transfer-name" value={instrumentName} onChange={e => setInstrumentName(e.target.value)}
            placeholder="Bank and deposit identifier" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fd-transfer-reference">Verified deposit reference — last 4 characters</Label>
          <Input id="fd-transfer-reference" value={depositSuffix} onChange={e => setDepositSuffix(e.target.value)}
            maxLength={4} autoComplete="off" placeholder="Last four" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fd-transfer-date">Date this value was verified</Label>
          <Input id="fd-transfer-date" type="date" max={today} value={valuationDate} readOnly={!legacy}
            onChange={e => setValuationDate(e.target.value)} />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="mt-1" />
          <span>I checked the document: this is a fixed deposit belonging to {preview.ownerName}, with this reference and value on the date shown. It is not already recorded in Fixed Income{legacy ? " or a reviewed bank account" : ""}.</span>
        </label>
        <p className="text-xs text-muted-foreground">After transfer, the row leaves current Bank & Cash totals and appears under Fixed Income → FDs. Its original {legacy ? "Wealth Register" : "bank"} record is retained.</p>
      </div>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={move.isPending}>Cancel</Button>
        <Button onClick={() => move.mutate()} disabled={!preview || !!error || move.isPending || privacyMode
          || instrumentName.trim().length < 3 || !/^[A-Za-z0-9]{4}$/.test(depositSuffix.trim())
          || !valuationDate || valuationDate > today || !confirmed}>
          {move.isPending ? "Moving…" : "Move to Fixed Income"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}