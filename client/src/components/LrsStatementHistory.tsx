import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useHistoryPanelActive } from "@/components/HistoryModeControls";
import { formatAssetDate } from "@shared/asset-date";
import { Button } from "@/components/ui/button";

type HistoryResponse = {
  dates: string[];
  requestedFrom?: string;
  requestedTo?: string;
  activityCount?: number;
  activity?: Array<{
    date: string; action: string; name: string; currency: string;
    nativeCash: number | null; legKind: string | null; classification: string | null;
  }>;
  bridge: null | {
    from: string;
    to: string;
    complete: boolean;
    startValueInr: number | null;
    endValueInr: number | null;
    changeInr: number | null;
    note: string;
    groups: Array<{
      entityId: string | null;
      name: string;
      startValueInr: number | null;
      endValueInr: number | null;
      changeInr: number | null;
      startHoldings: number | null;
      endHoldings: number | null;
      startPositions: Position[];
      endPositions: Position[];
      startStatementDate: string | null;
      endStatementDate: string | null;
      reasons: string[];
    }>;
  };
};

type Position = {
  name: string; quantity: number | null; currency: string; nativeValue: number | null;
  valueInr: number | null; fxRate: number | null; fxDate: string | null;
  markDate?: string; markSource?: "statement" | "market" | "eln-face";
};

function money(value: number | null): string {
  return value == null ? "Unavailable" : `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function LrsStatementHistory({
  entityIds,
  includeUnassigned,
  entities,
  onImportHistorical,
  embedded = false,
}: {
  entityIds: string[] | null;
  includeUnassigned: boolean;
  entities: Array<{ id: string; name: string }>;
  onImportHistorical: () => void;
  embedded?: boolean;
}) {
  const panelActive = useHistoryPanelActive();
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const scope = `${entityIds === null ? "all" : entityIds.join(",")}|${includeUnassigned}`;
  const url = (range?: { from: string; to: string }) => {
    const params = new URLSearchParams();
    if (entityIds !== null) {
      params.set("entityIds", entityIds.join(","));
      if (includeUnassigned) params.set("includeUnassigned", "1");
    }
    if (range) {
      params.set("from", range.from);
      params.set("to", range.to);
    }
    return `/api/lrs/statement-history?${params}`;
  };
  const load = async (range?: { from: string; to: string }): Promise<HistoryResponse> => {
    const response = await fetch(url(range), { credentials: "include", signal: AbortSignal.timeout(40_000) })
      .catch(error => {
        if (error.name === "TimeoutError") throw new Error("The comparison timed out. Click Compare again to retry.");
        throw error;
      });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || "LRS statement history could not be loaded");
    }
    return response.json();
  };
  const datesQuery = useQuery({
    queryKey: ["lrs-statement-history-dates", scope],
    queryFn: () => load(),
    enabled: panelActive,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const bridgeQuery = useMutation({
    mutationFn: ({ from, to }: { from: string; to: string; scope: string }) => load({ from, to }),
    retry: false,
    networkMode: "always",
  });
  const dates = datesQuery.data?.dates || [];
  const selectedFrom = from ?? dates.at(-2) ?? dates[0] ?? "";
  const selectedTo = to ?? dates.at(-1) ?? "";
  const threeYearTarget = selectedTo
    ? `${Number(selectedTo.slice(0, 4)) - 3}${selectedTo.slice(4)}`
    : "";
  const hasThreeYearEvidence = dates.some(date => date <= threeYearTarget);
  const currentComparison = bridgeQuery.variables?.scope === scope;
  const bridge = currentComparison ? bridgeQuery.data?.bridge : null;
  const entityName = new Map(entities.map(entity => [entity.id, entity.name]));

  const Panel = embedded ? "section" : "details";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
        <div>
          <p className="text-sm font-semibold">Have earlier DBS statements?</p>
          <p className="text-xs text-muted-foreground">Add them by statement date for the historical value bridge.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onImportHistorical} data-testid="button-import-historic-lrs">
          Upload historic DBS statement
        </Button>
      </div>
    <Panel className={embedded ? "" : "rounded-lg border bg-card p-4"} data-testid="lrs-statement-history">
      {!embedded && <summary className="cursor-pointer font-semibold">DBS statement history &amp; value bridge</summary>}
      <div className="mt-4 space-y-4 text-sm">
        <p className="text-muted-foreground">
          Choose the two valuation dates. The bridge uses dated closing prices and NAVs where available,
          or carries the previous month-end statement value. On a month-end date it can use that day’s statement.
          ELNs use documented face value before maturity. Both sides use the opening exchange rate.
          Missing cash-flow history can still prevent XIRR; it does not by itself prevent a valuation.
        </p>
        <p className="text-xs text-muted-foreground">Review the statement date, owner, holdings and reconciliation before importing. Older dates are retained as history and do not replace newer valuations.</p>
        {datesQuery.isError && <p role="alert" className="text-destructive">{(datesQuery.error as Error).message}</p>}
        {datesQuery.isLoading && <p>Loading statement dates…</p>}
        {!datesQuery.isLoading && dates.length === 0 && (
          <p className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
            No dated DBS statements have been imported for this scope. Import a month-end statement to build the lookback.
          </p>
        )}
        {!datesQuery.isLoading && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1">Start date
                <input type="date" className="block rounded border bg-background p-2" aria-label="LRS bridge start date" value={selectedFrom}
                  onChange={event => { setFrom(event.target.value); bridgeQuery.reset(); }} />
              </label>
              <label className="space-y-1">End date
                <input type="date" className="block rounded border bg-background p-2" aria-label="LRS bridge end date" value={selectedTo}
                  onChange={event => { setTo(event.target.value); bridgeQuery.reset(); }} />
              </label>
              <Button variant="outline" disabled={!hasThreeYearEvidence} onClick={() => {
                const last = dates.at(-1)!;
                const target = `${Number(last.slice(0, 4)) - 3}${last.slice(4)}`;
                setFrom(target);
                setTo(last);
                bridgeQuery.reset();
              }}>Three-year lookback</Button>
              <Button type="button" disabled={!selectedFrom || !selectedTo || !dates.length || selectedFrom >= selectedTo || bridgeQuery.isPending}
                onClick={() => {
                  setFrom(selectedFrom);
                  setTo(selectedTo);
                  bridgeQuery.mutate({ from: selectedFrom, to: selectedTo, scope });
                }}>
                {currentComparison && bridgeQuery.isPending ? "Comparing…" : "Compare values"}
              </Button>
            </div>
            {selectedFrom && selectedTo && selectedFrom >= selectedTo && <p role="alert" className="text-amber-900">Choose a start date before the end date.</p>}
            {dates.length > 0 && !hasThreeYearEvidence && (
              <p className="text-amber-900">A three-year comparison needs a DBS statement from {formatAssetDate(threeYearTarget)} or earlier. The oldest imported statement here is {formatAssetDate(dates[0])}.</p>
            )}
          </>
        )}
        {currentComparison && bridgeQuery.isError && <p role="alert" className="text-destructive">{(bridgeQuery.error as Error).message}</p>}
        {bridge && (
          <div className="space-y-3" data-testid="lrs-statement-bridge-result">
            <h3 className="font-semibold">{formatAssetDate(bridge.from)} → {formatAssetDate(bridge.to)}</h3>
            {bridge.complete ? (
              <div className="grid gap-2 rounded border p-3 sm:grid-cols-3" data-testid="lrs-statement-bridge-total">
                <p>Opening value · {formatAssetDate(bridge.from)}<br /><strong>{money(bridge.startValueInr)}</strong></p>
                <p>Closing value · {formatAssetDate(bridge.to)}<br /><strong>{money(bridge.endValueInr)}</strong></p>
                <p>Change at opening FX rates<br /><strong>{money(bridge.changeInr)}</strong></p>
              </div>
            ) : (
              <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
                Complete DBS comparison unavailable: one or more sections lack a statement, usable valuation or dated exchange rate.
                Available sections are shown below, but no partial sum is presented as a total.
              </p>
            )}
            <p className="text-xs text-muted-foreground">{bridge.note}</p>
            <div className="space-y-2">
              {bridge.groups.map(group => (
                <div key={`${group.entityId}:${group.name}`} className="rounded border p-3">
                  <p className="font-medium">{group.name} · {group.entityId ? entityName.get(group.entityId) || "Entity" : "Unassigned"}</p>
                  <p className="text-xs text-muted-foreground">Statements used: {formatAssetDate(group.startStatementDate, "Unavailable")} → {formatAssetDate(group.endStatementDate, "Unavailable")}</p>
                  {group.reasons.length ? (
                    <p className="text-amber-900">{group.reasons.join("; ")}</p>
                  ) : (
                    <p>{money(group.startValueInr)} → {money(group.endValueInr)}
                      {" · "}Change {money(group.changeInr)}
                      {" · "}{group.startHoldings} → {group.endHoldings} holdings
                    </p>
                  )}
                  {(group.startPositions.length > 0 || group.endPositions.length > 0) && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs underline">Inspect dated holding marks</summary>
                      <div className="mt-2 grid gap-3 md:grid-cols-2">
                        {([
                          [bridge.from, group.startPositions],
                          [bridge.to, group.endPositions],
                        ] as const).map(([date, positions]) => (
                          <div key={date} className="space-y-1">
                            <h4 className="font-medium">{formatAssetDate(date)} · {positions.length} positions</h4>
                            {positions.map((position, index) => (
                              <div key={`${position.name}-${index}`} className="border-b pb-1 text-xs">
                                <strong>{position.name}</strong>
                                <span className="block">{position.quantity == null ? "" : `${position.quantity} units · `}
                                  {position.nativeValue == null ? "Native mark unavailable" :
                                    `${position.currency} ${position.nativeValue.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`}
                                  {" → "}{money(position.valueInr)}
                                  {position.markDate && ` · ${position.markSource === "market" ? "Market close / NAV" : position.markSource === "eln-face" ? "ELN face value" : "Statement value"}: ${formatAssetDate(position.markDate)}`}
                                  {position.currency !== "INR" && position.fxDate &&
                                    ` · FX ${position.fxRate?.toFixed(4)} on ${formatAssetDate(position.fxDate)}`}
                                </span>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              ))}
            </div>
            <details className="rounded border p-3">
              <summary className="cursor-pointer font-medium">
                Recorded DBS activity in this interval ({bridgeQuery.data?.activityCount || 0} rows)
              </summary>
              <p className="mt-2 text-xs text-muted-foreground">
                These are source rows, not verified external contributions or withdrawals. Paired security/cash/FX legs
                and reimports can overlap; they are not subtracted from the value change or labeled investment gain.
                {Number(bridgeQuery.data?.activityCount || 0) > 200 && " Showing the first 200 rows."}
              </p>
              <div className="mt-2 max-h-72 overflow-auto space-y-1">
                {bridgeQuery.data?.activity?.map((row, index) => (
                  <p key={index} className="border-b py-1 text-xs">
                    {formatAssetDate(row.date)} · {row.classification || "DBS"} · {row.action} · {row.name}
                    {" · "}{row.legKind || "Unclassified leg"} · {row.nativeCash == null
                      ? "Native cash unavailable"
                      : `${row.currency} ${row.nativeCash.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`}
                  </p>
                ))}
              </div>
            </details>
          </div>
        )}
      </div>
    </Panel>
    </div>
  );
}