import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
      reasons: string[];
    }>;
  };
};

type Position = {
  name: string; quantity: number | null; currency: string; nativeValue: number | null;
  valueInr: number | null; fxRate: number | null; fxDate: string | null;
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
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [requested, setRequested] = useState<{ from: string; to: string } | null>(null);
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
    const response = await fetch(url(range), { credentials: "include" });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || "LRS statement history could not be loaded");
    }
    return response.json();
  };
  const datesQuery = useQuery({
    queryKey: ["lrs-statement-history-dates", scope],
    queryFn: () => load(),
    staleTime: 60_000,
  });
  const bridgeQuery = useQuery({
    queryKey: ["lrs-statement-history-bridge", scope, requested?.from, requested?.to],
    queryFn: () => load(requested!),
    enabled: !!requested,
    retry: false,
    staleTime: 60_000,
  });
  const dates = datesQuery.data?.dates || [];
  const selectedFrom = from || dates[0] || "";
  const selectedTo = to || dates.at(-1) || "";
  const threeYearTarget = selectedTo
    ? `${Number(selectedTo.slice(0, 4)) - 3}${selectedTo.slice(4)}`
    : "";
  const hasThreeYearEvidence = dates.some(date => date <= threeYearTarget);
  const bridge = bridgeQuery.data?.bridge;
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
          Choose any start and end dates. Each is matched to the nearest imported DBS statement (earlier statement
          on a tie). The actual statement dates are shown below; values and INR exchange rates use those dates,
          not the requested dates or today’s prices. This is statement evidence,
          not a replacement for the live LRS total.
        </p>
        <p className="text-xs text-muted-foreground">Review the statement date, owner, holdings and reconciliation before importing. Older dates are retained as history and do not replace newer valuations.</p>
        {datesQuery.isError && <p role="alert" className="text-destructive">{(datesQuery.error as Error).message}</p>}
        {datesQuery.isLoading && <p>Loading statement dates…</p>}
        {!datesQuery.isLoading && dates.length < 2 && (
          <p className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
            {dates.length === 1
              ? `Only ${formatAssetDate(dates[0])} is available. Import another DBS statement to compare values.`
              : "No dated DBS statements have been imported for this scope. Import statements to build the lookback."}
          </p>
        )}
        {!datesQuery.isLoading && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1">Start date
                <input type="date" className="block rounded border bg-background p-2" aria-label="LRS bridge start date" value={selectedFrom}
                  onChange={event => { setFrom(event.target.value); setRequested(null); }} />
              </label>
              <label className="space-y-1">End date
                <input type="date" className="block rounded border bg-background p-2" aria-label="LRS bridge end date" value={selectedTo}
                  onChange={event => { setTo(event.target.value); setRequested(null); }} />
              </label>
              <Button variant="outline" disabled={!hasThreeYearEvidence} onClick={() => {
                const last = dates.at(-1)!;
                const target = `${Number(last.slice(0, 4)) - 3}${last.slice(4)}`;
                setFrom(target);
                setTo(last);
                setRequested(null);
              }}>Three-year lookback</Button>
              <Button disabled={!selectedFrom || !selectedTo || dates.length < 2 || selectedFrom >= selectedTo || bridgeQuery.isFetching}
                onClick={() => setRequested({ from: selectedFrom, to: selectedTo })}>
                {bridgeQuery.isFetching ? "Comparing…" : "Compare statements"}
              </Button>
            </div>
            {selectedFrom && selectedTo && selectedFrom >= selectedTo && <p role="alert" className="text-amber-900">Choose a start date before the end date.</p>}
            {dates.length > 0 && !hasThreeYearEvidence && (
              <p className="text-amber-900">A three-year comparison needs a DBS statement from {formatAssetDate(threeYearTarget)} or earlier. The oldest imported statement here is {formatAssetDate(dates[0])}.</p>
            )}
          </>
        )}
        {bridgeQuery.isError && <p role="alert" className="text-destructive">{(bridgeQuery.error as Error).message}</p>}
        {bridge && requested && (
          <div className="space-y-3" data-testid="lrs-statement-bridge-result">
            <h3 className="font-semibold">{formatAssetDate(bridge.from)} → {formatAssetDate(bridge.to)}</h3>
            <p className="text-xs text-muted-foreground">
              Selected dates: {formatAssetDate(requested.from)} → {formatAssetDate(requested.to)}.
              {" "}Statements used: {formatAssetDate(bridge.from)} → {formatAssetDate(bridge.to)}.
            </p>
            {(bridge.from !== requested.from || bridge.to !== requested.to) && (
              <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
                Nearest available statement evidence is used, not a valuation on your selected dates.
                {" "}Start gap: {Math.abs(Date.parse(bridge.from) - Date.parse(requested.from)) / 86_400_000} days.
                {" "}End gap: {Math.abs(Date.parse(bridge.to) - Date.parse(requested.to)) / 86_400_000} days.
                A statement may fall before or after your selected date. Import closer statements for a more precise comparison.
              </p>
            )}
            {bridge.complete ? (
              <div className="grid gap-2 rounded border p-3 sm:grid-cols-3" data-testid="lrs-statement-bridge-total">
                <p>Opening statement<br /><strong>{money(bridge.startValueInr)}</strong></p>
                <p>Closing statement<br /><strong>{money(bridge.endValueInr)}</strong></p>
                <p>Change in statement value<br /><strong>{money(bridge.changeInr)}</strong></p>
              </div>
            ) : (
              <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
                Complete LRS comparison unavailable: one or more sections lack a statement or dated exchange rate.
                Available sections are shown below, but no partial sum is presented as a total.
              </p>
            )}
            <p className="text-xs text-muted-foreground">{bridge.note}</p>
            <div className="space-y-2">
              {bridge.groups.map(group => (
                <div key={`${group.entityId}:${group.name}`} className="rounded border p-3">
                  <p className="font-medium">{group.name} · {group.entityId ? entityName.get(group.entityId) || "Entity" : "Unassigned"}</p>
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