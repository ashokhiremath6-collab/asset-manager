import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2, Loader2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/hooks/use-toast";
import { ActionsMenu } from "@/components/ActionsMenu";

interface DeleteAllButtonProps {
  endpoint: string;
  queryKey: string;
  count: number;
  itemLabel: string;
  label?: string;
  extraInvalidateKeys?: string[];
}

function pluralize(label: string) {
  if (label.endsWith("s")) return label;
  if (/[bcdfghjklmnpqrstvwxyz]y$/i.test(label)) return `${label.slice(0, -1)}ies`;
  return `${label}s`;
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
      toast({ title: `Deleted ${n} ${n === 1 ? itemLabel : pluralize(itemLabel)}` });
    },
    onError: (err: any) => {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    },
  });
  const pluralLabel = pluralize(itemLabel);
  const actionLabel = label === "Delete All" ? `Delete all ${pluralLabel}` : label;

  return (
    <>
      <ActionsMenu
        triggerLabel="Page actions"
        triggerTestId="button-page-actions"
        items={[
          {
            label: mutation.isPending ? `Deleting ${pluralLabel}…` : actionLabel,
            destructive: true,
            disabled: count === 0 || mutation.isPending,
            onSelect: () => setConfirmOpen(true),
            icon: mutation.isPending
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <Trash2 className="h-4 w-4" />,
            testId: "menu-delete-all",
          },
        ]}
      />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete all ${count} ${count === 1 ? itemLabel : pluralLabel}?`}
        description={`This permanently removes all ${pluralLabel} in this section from the active workspace, including records not shown by filters. This action cannot be undone.`}
        confirmLabel={actionLabel}
        onConfirm={() => mutation.mutate()}
      />
    </>
  );
}
