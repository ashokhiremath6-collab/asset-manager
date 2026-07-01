import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/hooks/use-toast";

interface DeleteAllButtonProps {
  endpoint: string;
  queryKey: string;
  count: number;
  itemLabel: string;
  label?: string;
  extraInvalidateKeys?: string[];
}

export function DeleteAllButton({ endpoint, queryKey, count, itemLabel, label = "Delete All", extraInvalidateKeys = [] }: DeleteAllButtonProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(endpoint, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || "Delete failed");
      }
      return res.json().catch(() => ({}));
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: [queryKey] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard"] });
      for (const k of extraInvalidateKeys) queryClient.invalidateQueries({ queryKey: [k] });
      const n = typeof data?.deleted === "number" ? data.deleted : count;
      toast({ title: `Deleted ${n} ${itemLabel}${n === 1 ? "" : "s"}` });
    },
    onError: (err: any) => {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    },
  });

  return (
    <>
      <Button
        variant="outline"
        className="text-destructive hover:text-destructive"
        disabled={count === 0 || mutation.isPending}
        onClick={() => setConfirmOpen(true)}
        data-testid="button-delete-all"
      >
        {mutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Trash2 className="h-4 w-4 mr-2" />}
        {label}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete all ${count} ${itemLabel}${count === 1 ? "" : "s"}?`}
        description={`This permanently removes every ${itemLabel} in this section. This action cannot be undone.`}
        confirmLabel={label}
        onConfirm={() => mutation.mutate()}
      />
    </>
  );
}
