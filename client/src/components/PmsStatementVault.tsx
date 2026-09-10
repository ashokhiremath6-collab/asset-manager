import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Download, Eye, FileText, Folder, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatAssetDate } from "@shared/asset-date";
import { groupPmsVaultStatements, type PmsVaultStatement } from "@/lib/pms-statement-vault";

function countStatements(value: { entities: Array<{ months: Array<{ statements: unknown[] }> }> }) {
  return value.entities.reduce(
    (yearTotal, entity) => yearTotal + entity.months.reduce((entityTotal, month) => entityTotal + month.statements.length, 0),
    0,
  );
}

export function PmsStatementVault() {
  const [open, setOpen] = useState(false);
  const [selectedFund, setSelectedFund] = useState("");
  const { data = [], isLoading, isError, refetch } = useQuery<PmsVaultStatement[]>({
    queryKey: ["/api/pms/statements/vault"],
    enabled: open,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async () => {
      const response = await fetch("/api/pms/statements/vault", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load PMS statements");
      return response.json();
    },
  });
  // A fund can have separate portfolio IDs for each owner and statement import.
  const funds = Array.from(new Set(data.map((statement) => statement.portfolioName)))
    .sort((a, b) => a.localeCompare(b));
  const filteredStatements = selectedFund
    ? data.filter((statement) => statement.portfolioName === selectedFund)
    : data;
  const folders = groupPmsVaultStatements(filteredStatements);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      setOpen(nextOpen);
      if (!nextOpen) setSelectedFund("");
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" data-testid="button-pms-statement-vault">
          <FolderOpen className="mr-2 size-4" /> Statement Vault
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[88vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>PMS Statement Vault</DialogTitle>
          <DialogDescription>
            Statements are filed automatically by financial year, entity, and statement month.
          </DialogDescription>
        </DialogHeader>

        {!isLoading && !isError && data.length > 0 && (
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1 space-y-1.5">
              <label htmlFor="pms-vault-fund" className="text-sm font-medium">Filter by fund</label>
              <select
                id="pms-vault-fund"
                value={selectedFund}
                onChange={(event) => setSelectedFund(event.target.value)}
                className="flex h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">All funds</option>
                {funds.map((fund) => <option key={fund} value={fund}>{fund}</option>)}
              </select>
            </div>
            <p role="status" className="py-2 text-sm text-muted-foreground">
              Showing {filteredStatements.length} of {data.length} statements
            </p>
            {selectedFund && (
              <Button variant="ghost" onClick={() => setSelectedFund("")}>Clear filter</Button>
            )}
          </div>
        )}

        {isLoading ? (
          <div className="space-y-3 py-3"><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
        ) : isError ? (
          <div className="py-12 text-center">
            <p className="font-medium">Statements could not be loaded</p>
            <p className="mt-1 text-sm text-muted-foreground">Your stored documents have not been changed.</p>
            <Button variant="outline" className="mt-4" onClick={() => refetch()}>Try again</Button>
          </div>
        ) : folders.length === 0 ? (
          <div className="py-12 text-center">
            <FileText className="mx-auto mb-3 size-10 text-muted-foreground" />
            <p className="font-medium">{selectedFund ? "No statements for this fund" : "No stored PMS statements yet"}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {selectedFund ? "Choose another fund or clear the filter." : "Statements uploaded with PMS snapshots will appear here automatically."}
            </p>
          </div>
        ) : (
          <div key={selectedFund} className="space-y-3 pt-2" data-testid="pms-statement-vault-folders">
            {folders.map((year, yearIndex) => (
              <details key={year.key} open={yearIndex === 0} className="group rounded-lg border bg-card">
                <summary className="flex cursor-pointer list-none items-center gap-3 p-4">
                  <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" />
                  <Folder className="size-5 text-amber-500" />
                  <span className="font-semibold">{year.label}</span>
                  <Badge variant="secondary" className="ml-auto">{countStatements(year)} statements</Badge>
                </summary>
                <div className="space-y-3 border-t p-3 sm:p-4">
                  {year.entities.map((entity) => (
                    <details key={entity.key} className="group/entity rounded-md border bg-muted/15">
                      <summary className="flex cursor-pointer list-none items-center gap-3 p-3">
                        <ChevronRight className="size-4 shrink-0 transition-transform group-open/entity:rotate-90" />
                        <Folder className="size-4 text-primary" />
                        <span className="font-medium">{entity.label}</span>
                        <Badge variant="outline" className="ml-auto">{entity.months.length} month{entity.months.length === 1 ? "" : "s"}</Badge>
                      </summary>
                      <div className="space-y-3 border-t p-3">
                        {entity.months.map((month) => (
                          <div key={month.key} className="rounded-md border bg-background">
                            <div className="flex items-center gap-2 border-b px-3 py-2">
                              <FolderOpen className="size-4 text-muted-foreground" />
                              <span className="text-sm font-medium">{month.label}</span>
                              <span className="ml-auto text-xs text-muted-foreground">{month.statements.length}</span>
                            </div>
                            <div className="divide-y">
                              {month.statements.map((statement) => (
                                <div key={statement.attachmentId} className="flex items-center gap-3 p-3">
                                  <FileText className="size-5 shrink-0 text-muted-foreground" />
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium">{statement.portfolioName}</p>
                                    <p className="truncate text-xs text-muted-foreground">
                                      {formatAssetDate(statement.statementDate)} · {statement.fileName} · {(statement.fileSize / 1024 / 1024).toFixed(2)} MB
                                    </p>
                                  </div>
                                  <Button variant="ghost" size="icon" asChild title="View statement">
                                    <a href={`/api/snapshots/${statement.snapshotId}/attachment?inline=1`} target="_blank" rel="noreferrer">
                                      <Eye className="size-4" />
                                    </a>
                                  </Button>
                                  <Button variant="ghost" size="icon" asChild title="Download statement">
                                    <a href={`/api/snapshots/${statement.snapshotId}/attachment`}>
                                      <Download className="size-4" />
                                    </a>
                                  </Button>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              </details>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}