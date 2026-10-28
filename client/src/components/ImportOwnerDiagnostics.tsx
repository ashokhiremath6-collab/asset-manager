import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type OwnerUsage = {
  id: string;
  name: string;
  savedStockRows: number;
  tradeRows: number;
  ownedPortfolios: number;
};

type OwnerIssue = {
  kind: "name_variant" | "shared_identifier" | "alias_conflict";
  reason: string;
  owners: OwnerUsage[];
  brokerNames: string[];
};

type DiagnosticsResponse = {
  checkedOwners: number;
  readOnly: true;
  coverage: string;
  issues: OwnerIssue[];
};

const issueLabels: Record<OwnerIssue["kind"], string> = {
  name_variant: "Possible name variant",
  shared_identifier: "Shared identifier",
  alias_conflict: "Alias points to multiple owners",
};

export function ImportOwnerDiagnostics() {
  const { data, error, isPending, isFetching, refetch } = useQuery<DiagnosticsResponse>({
    queryKey: ["import-owner-diagnostics"],
    queryFn: async () => {
      const response = await fetch("/api/import-owner-diagnostics", { credentials: "include" });
      if (!response.ok) {
        throw new Error("Owner diagnostics are currently unavailable.");
      }
      return response.json();
    },
    retry: false,
  });

  return (
    <Card data-testid="card-import-owner-diagnostics">
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div>
              <CardTitle className="text-base">Import owner check</CardTitle>
              <CardDescription className="mt-1">
                Read-only suggestions to review similar owner names and conflicting aliases.
              </CardDescription>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void refetch()}
            disabled={isFetching}
            data-testid="button-refresh-owner-diagnostics"
          >
            <RefreshCw className={`mr-1.5 size-4 ${isFetching ? "animate-spin" : ""}`} />
            {isFetching ? "Checking…" : "Refresh"}
          </Button>
        </div>
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          Possible matches only. No profiles are merged and no financial data is changed. Similarity is not proof of identity.
        </div>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <div className="space-y-3" role="status" aria-label="Checking import owners">
            <div className="h-4 w-2/5 animate-pulse rounded bg-muted" />
            <div className="h-20 animate-pulse rounded-md bg-muted/70" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-destructive" role="alert">
              Owner diagnostics are unavailable. No changes were made.
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void refetch()}>
              Retry
            </Button>
          </div>
        ) : data?.issues.length ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Checked {data.checkedOwners} owners · {data.coverage}
            </p>
            {data.issues.map((issue, index) => (
              <section
                key={`${issue.kind}-${index}`}
                className="min-w-0 rounded-md border p-3"
                data-testid={`owner-diagnostic-${issue.kind}-${index}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{issueLabels[issue.kind]}</span>
                  {issue.brokerNames.map((name) => (
                    <span key={name} className="max-w-full break-words rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                      Broker name: {name}
                    </span>
                  ))}
                </div>
                <p className="mt-1 break-words text-sm text-muted-foreground">{issue.reason}</p>
                <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2">
                  {issue.owners.map((owner) => (
                    <div key={owner.id} className="min-w-0 rounded-md bg-muted/50 p-2.5">
                      <p className="break-words text-sm font-medium">{owner.name}</p>
                      <dl className="mt-2 grid grid-cols-1 gap-y-1 text-xs sm:grid-cols-2 sm:gap-x-3">
                        <dt className="text-muted-foreground">Saved stock rows</dt>
                        <dd className="tabular-nums sm:text-right">{owner.savedStockRows}</dd>
                        <dt className="text-muted-foreground">Recorded trade rows</dt>
                        <dd className="tabular-nums sm:text-right">{owner.tradeRows}</dd>
                        <dt className="text-muted-foreground">Owned portfolios</dt>
                        <dd className="tabular-nums sm:text-right">{owner.ownedPortfolios}</dd>
                      </dl>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Saved stock rows include historical snapshots; they are not current positions. Recorded trade rows are fills.
                </p>
              </section>
            ))}
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-md border border-emerald-600/25 bg-emerald-600/5 p-3">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <div>
              <p className="text-sm font-medium">No possible owner conflicts found</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Checked {data?.checkedOwners ?? 0} owners · {data?.coverage || "No owner records were checked."}
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
