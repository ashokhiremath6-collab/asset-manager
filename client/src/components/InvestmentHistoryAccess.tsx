import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Navigation only: mounting/opening this component never records transactions. */
export function InvestmentHistoryAccess({ name, children, onOpen, label = "Reconstruct history" }: {
  name: string;
  children?: ReactNode;
  onOpen?: () => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Button data-testid="button-detail-reconstruct-history" onClick={() => onOpen ? onOpen() : setOpen(true)}>{label}</Button>
    {!onOpen && <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-2xl overflow-y-auto" data-testid="dialog-investment-history">
        <DialogHeader>
          <DialogTitle>{name} — History</DialogTitle>
          <DialogDescription>
            Opening history changes nothing. Use the existing reviewed import or entry workflow to add missing records.
            Saving transactions or corrections can change balances and calculated returns; do not enter transactions already recorded.
          </DialogDescription>
        </DialogHeader>
        {open && children}
      </DialogContent>
    </Dialog>}
  </>;
}