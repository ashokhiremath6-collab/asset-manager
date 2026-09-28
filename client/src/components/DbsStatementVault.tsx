import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, FileText, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { useToast } from "@/hooks/use-toast";
import { formatAssetDate } from "@shared/asset-date";

type Statement = {
  id: string;
  entityName: string;
  reportDate: string;
  reportingCurrency: string;
  reportingTotal: number;
  reconciliationStatus: string;
  evidenceKind: string;
  classifications: string[];
  fileName: string;
  fileSize: number;
};

export function DbsStatementVault() {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["/api/lrs/statements"];
  const { data = [], isLoading, isFetching, isError, refetch } = useQuery<Statement[]>({
    queryKey,
    enabled: open,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async () => {
      const response = await fetch("/api/lrs/statements");
      if (!response.ok) throw new Error("Could not load statements");
      return response.json();
    },
  });

  async function remove(statement: Statement) {
    if (!confirm(`Delete the stored PDF “${statement.fileName}”? Historical holdings and reconciliation evidence will remain.`)) return;
    const response = await fetch(`/api/lrs/statements/${statement.id}`, { method: "DELETE" });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      toast({ title: "Statement not deleted", description: body?.message || "Could not delete statement", variant: "destructive" });
      return;
    }
    queryClient.invalidateQueries({ queryKey });
    toast({ title: "Stored PDF deleted", description: "Historical portfolio evidence was retained." });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><FolderOpen className="size-4 mr-2" /> Statement Vault</Button>
      </DialogTrigger>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>DBS Statement Vault</DialogTitle>
          <DialogDescription>Original statements retained securely within this workspace.</DialogDescription>
        </DialogHeader>
        {isLoading || (isFetching && data.length === 0) ? <p className="py-10 text-center text-sm text-muted-foreground">Loading statements…</p> :
          isError ? (
            <div className="py-10 text-center">
              <p className="font-medium">Statements could not be loaded</p>
              <p className="text-sm text-muted-foreground mt-1">Your stored documents have not been removed.</p>
              <Button variant="outline" className="mt-4" onClick={() => refetch()}>Try again</Button>
            </div>
          ) :
          data.length === 0 ? (
            <div className="py-10 text-center">
              <FileText className="size-9 mx-auto text-muted-foreground mb-3" />
              <p className="font-medium">No stored statements yet</p>
              <p className="text-sm text-muted-foreground mt-1">Statements confirmed after this vault is published will appear here.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {data.map((statement) => (
                <div key={statement.id} className="rounded-lg border p-4 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{statement.entityName}</span>
                      <Badge variant={statement.evidenceKind === "DBS_RECONCILED" ? "default" : "secondary"}>
                        {statement.reconciliationStatus === "APRIL_2025_OPENING" ? "Reconciled April 2025 opening" :
                          statement.evidenceKind === "DBS_RECONCILED" ? "Current source of truth" : "Historical evidence"}
                      </Badge>
                    </div>
                    <p className="text-sm mt-1">{formatAssetDate(statement.reportDate)} · {statement.reportingCurrency} {Number(statement.reportingTotal).toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>
                    <p className="text-xs text-muted-foreground mt-1 truncate">{statement.fileName} · {(statement.fileSize / 1024 / 1024).toFixed(2)} MB</p>
                    <p className="text-xs text-muted-foreground mt-1">{(statement.classifications || []).join(" · ")}</p>
                  </div>
                  <div className="flex shrink-0">
                    <Button variant="ghost" size="icon" asChild title="View statement">
                      <a href={`/api/lrs/statements/${statement.id}/file`} target="_blank" rel="noreferrer"><Eye className="size-4" /></a>
                    </Button>
                    <Button variant="ghost" size="icon" asChild title="Download statement">
                      <a href={`/api/lrs/statements/${statement.id}/file?download=true`}><Download className="size-4" /></a>
                    </Button>
                    <DeleteActionMenu
                      itemLabel="stored PDF"
                      triggerLabel={`${statement.fileName} actions`}
                      onDelete={() => remove(statement)}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
      </DialogContent>
    </Dialog>
  );
}