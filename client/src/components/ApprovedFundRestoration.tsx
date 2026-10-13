import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";

const endpoints = {
  "digital-india": "/api/portfolio-integrity/digital-india-restoration",
  "hdfc-overnight": "/api/portfolio-integrity/hdfc-overnight-repair",
  "hdfc-flexi-october": "/api/portfolio-integrity/hdfc-flexi-october-purchase",
  "hdfc-balanced-advantage": "/api/portfolio-integrity/hdfc-balanced-advantage-repair",
  "hdfc-switch-links": "/api/portfolio-integrity/hdfc-switch-links",
};
type RepairStatus = {
  applicable: boolean; applied?: boolean; appliedAt?: string | null; canApply?: boolean; message?: string;
};
async function statusRequest(endpoint: string): Promise<RepairStatus> {
  const response = await fetch(endpoint, { credentials: "include" });
  const data = await response.json();
  if (!response.ok && response.status !== 409) throw new Error("Could not check the approved fund repair.");
  return data;
}

/** Execution of an already approved, fixed-scope repair, not a reconciliation review. */
export function ApprovedFundRestoration({ kind = "digital-india" }: {
  kind?: keyof typeof endpoints;
} = {}) {
  const endpoint = endpoints[kind];
  const overnight = kind === "hdfc-overnight";
  const hdfcFlexiOctober = kind === "hdfc-flexi-october";
  const balanced = kind === "hdfc-balanced-advantage";
  const switchLinks = kind === "hdfc-switch-links";
  const client = useQueryClient();
  const status = useQuery({ queryKey: [`approved-${kind}-restoration`],
    queryFn: () => statusRequest(endpoint), retry: false, staleTime: 0 });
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
  // Expire only completed notices, using the saved audit date rather than a
  // browser-local dismissal. Pending repairs and errors remain visible.
  const appliedAt = status.data?.appliedAt ? Date.parse(status.data.appliedAt) : NaN;
  if (!status.isError && !status.data?.message && !apply.isError &&
      status.data?.applied && Number.isFinite(appliedAt) &&
      Date.now() >= appliedAt + 7 * 24 * 60 * 60 * 1000) return null;
  return <section className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 space-y-2"
    aria-label={switchLinks ? "Approved HDFC fund switch links" : balanced ? "Approved HDFC Balanced Advantage fund repair" : overnight ? "Approved HDFC Overnight fund repair" : hdfcFlexiOctober
      ? "Approved HDFC Flexi Cap October SIP repair" : "Approved Digital India fund repair"}
    data-testid="approved-fund-restoration">
    <h2 className="font-semibold text-sm">{switchLinks ? "HDFC Overnight → Balanced Advantage — approved switch links" : balanced
      ? "HDFC Balanced Advantage — approved history correction" : overnight
      ? "HDFC Overnight fund — approved statement repair" : hdfcFlexiOctober
        ? "HDFC Flexi Cap — approved October SIP" : "Digital India fund — approved restoration"}</h2>
    {status.isError || status.data?.message ?
      <p role="alert" className="text-sm">{status.data?.message || status.error?.message}</p> :
      <>
        {switchLinks ? <>
          <p className="text-sm">
            {status.data?.applied ? "Applied: " : "Ready to apply: "}
            Link all 40 reviewed instalments for Chitra, folio 42021379.
            Original dates, units, NAVs and amounts are preserved.
          </p>
          <p className="text-sm text-muted-foreground">
            The one-day posting difference and approximately ₹45 net-allocation difference per instalment
            do not block these reviewed links. No holding or bank balance changes; no trades are re-entered.
            Period XIRR retains each fund's actual recorded dates and cash amounts.
          </p>
        </> : balanced ? <>
          <p className="text-sm">
            {status.data?.applied ? "Applied: " : "Ready to apply: "}
            Folio 42021379: restore 64,360.13 units and the original saved purchase basis of ₹3,57,46,889.39.
            Reverse only the four rejected July–September redemptions and correct 15 purchase entries to switch-ins.
          </p>
          <p className="text-sm text-muted-foreground">
            All original evidence and June redemptions are retained. No other fund or bank balance changes.
            This earlier correction alone did not link source-fund switches or verify combined-fund XIRR.
            {status.data?.applied && " This confirms the saved repair; subsequent activity may change the balance."}
          </p>
        </> : hdfcFlexiOctober ? <>
          <p className="text-sm">
            {status.data?.applied ? "Applied: " : "Ready to apply: "}
            Folio 42892646. Purchase dated 7 October 2026: 1.016 units at NAV ₹1,967.695;
            statement amount ₹1,999.90. Quantity changes from 3.954 to 4.970 units.
          </p>
          <p className="text-sm text-muted-foreground">
            {status.data?.applied && "Historical balance updated at approval; later activity may change current units. "}
            Earlier purchases, the R031 exclusion and other funds are unchanged.
            This repair does not verify XIRR.
          </p>
        </> : overnight ? <>
          <p className="text-sm">
            {status.data?.applied ? "Applied: " : "Ready to apply: "}
            38.759 remaining units, folio 42021379. One purchase and 40 switches use the approved statement.
            Original records and correction history are preserved.
          </p>
          <p className="text-sm text-muted-foreground">
            Purchase cash paid ₹3,60,00,024 is retained separately from statement allocation ₹3,59,98,200.09.
            Remaining cost is derived proportionately from that single purchase.
            No bank credits or destination-fund units are created; other positions are unchanged.
            Destination links and combined-fund XIRR are not verified by this repair.
          </p>
        </> : <>
        <p className="text-sm">
          {status.data?.applied ? "Applied: " : "Ready to apply: "}
          40,400 units, invested value ₹8,81,459.94, confirmed folio.
          The 20 original purchases and correction history are preserved.
        </p>
        <p className="text-sm text-muted-foreground">
          Original purchases and correction history are preserved. No other holding is changed.
        </p>
        </>}
        {!status.data?.applied && status.data?.canApply &&
          <Button onClick={() => apply.mutate()} disabled={apply.isPending}
            data-testid="apply-approved-fund-repair">
            {apply.isPending ? "Applying…" : switchLinks ? "Link 40 approved switches" : "Apply approved repair"}
          </Button>}
      </>}
    {apply.isError && <p role="alert" className="text-sm">{apply.error.message}</p>}
  </section>;
}
