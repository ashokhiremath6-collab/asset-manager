import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";

const endpoint = "/api/portfolio-integrity/digital-india-restoration";
type RepairStatus = {
  applicable: boolean; applied?: boolean; canApply?: boolean; message?: string;
};
async function statusRequest(): Promise<RepairStatus> {
  const response = await fetch(endpoint, { credentials: "include" });
  const data = await response.json();
  if (!response.ok && response.status !== 409) throw new Error("Could not check the approved fund repair.");
  return data;
}

/** Execution of an already approved, fixed-scope repair, not a reconciliation review. */
export function ApprovedFundRestoration() {
  const client = useQueryClient();
  const status = useQuery({ queryKey: ["approved-digital-india-restoration"],
    queryFn: statusRequest, retry: false, staleTime: 0 });
  const apply = useMutation({
    mutationFn: async () => {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Nothing was changed.");
      return data;
    },
    onSuccess: async () => {
      // Include all current-value readers, not only the fund table.
      await client.invalidateQueries();
    },
  });
  if (status.isPending || (!status.isError && !status.data?.applicable)) return null;
  return <section className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 space-y-2"
    aria-label="Approved Digital India fund repair" data-testid="approved-fund-restoration">
    <h2 className="font-semibold text-sm">Digital India fund — approved restoration</h2>
    {status.isError || status.data?.message ?
      <p role="alert" className="text-sm">{status.data?.message || status.error?.message}</p> :
      <>
        <p className="text-sm">
          {status.data?.applied ? "Applied: " : "Ready to apply: "}
          40,400 units, invested value ₹8,81,459.94, confirmed folio.
          The 20 original purchases and correction history are preserved.
        </p>
        <p className="text-sm text-muted-foreground">
          History differs by 0.971 units and ₹24.27. These differences remain unresolved;
          this repair does not establish verified XIRR. No other holding is changed.
        </p>
        {!status.data?.applied && status.data?.canApply &&
          <Button onClick={() => apply.mutate()} disabled={apply.isPending}
            data-testid="apply-approved-fund-repair">
            {apply.isPending ? "Applying…" : "Apply approved repair"}
          </Button>}
      </>}
    {apply.isError && <p role="alert" className="text-sm">{apply.error.message}</p>}
  </section>;
}
