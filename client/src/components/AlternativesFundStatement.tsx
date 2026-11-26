import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatAssetDate } from "@shared/asset-date";
import { Button } from "@/components/ui/button";

export type AlternativeFundStatement = {
  capitalBasis?: string | null;
  capitalBasisLabel?: string | null;
  unavailableReasons?: Partial<Record<"unitsAllotted" | "realized" | "totalGain" | "returned" | "netInvested", string | null>>;
  asOfDate: string | null;
  commitment: number | null;
  called: number | null;
  outstanding: number | null;
  returned: number | null;
  netInvested: number | null;
  unitsHeld: number | null;
  navPerUnit: number | null;
  value: number | null;
  distributions: number | null;
  unrealized: number | null;
};

const headers = [
  "S.No.", "Fund / Scheme Name", "Category", "Investment Date", "Capital Committed",
  "Capital Called", "Outstanding Commitment", "Capital Returned", "Net Capital Invested",
  "Total Units Allotted", "Current Units Held", "Latest NAV / Unit", "Current Value",
  "Cumulative Distributions", "Realized G/L", "Unrealized G/L", "Total G/L", "XIRR %", "Fund Maturity Date",
];

const numbers = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 6 });
const missing = <span className="text-muted-foreground" title="Not recorded or not reliably calculable">—</span>;
const unavailable = (reason?: string | null) => reason
  ? <span className="text-muted-foreground cursor-help" tabIndex={0} title={reason} aria-label={`Unavailable: ${reason}`}>—</span>
  : missing;

function money(value: number | null | undefined, currency: string, nav = false) {
  if (value == null || !Number.isFinite(value)) return missing;
  return <span data-private>{new Intl.NumberFormat("en-IN", {
    style: "currency", currency: /^[A-Z]{3}$/.test(currency) ? currency : "INR",
    minimumFractionDigits: 2, maximumFractionDigits: nav ? 6 : 2,
  }).format(value)}</span>;
}

export function AlternativesFundStatement({ investments, detailBasePath = "/alternatives", basisText, statementDatePrefix = "As of" }: {
  detailBasePath?: string;
  basisText?: string;
  statementDatePrefix?: string;
  investments: {
    id: string; name: string; entityName: string | null; category: string | null;
    purchaseDate: string | null; currency: string; irr: number | null;
    maturityDate?: string | null;
    statement?: AlternativeFundStatement | null;
  }[];
}) {
  const tableScroll = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = tableScroll.current;
    if (!el) return;
    const update = () => setEdges({
      left: el.scrollLeft > 1,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
    });
    const resize = new ResizeObserver(update);
    resize.observe(el);
    if (el.firstElementChild) resize.observe(el.firstElementChild);
    el.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      resize.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, []);
  const scroll = (direction: -1 | 1) => {
    const el = tableScroll.current;
    if (el) el.scrollBy({ left: direction * Math.max(120, Math.floor(el.clientWidth * 0.75)) });
  };

  return (
    <section className="rounded-lg border border-border bg-card" aria-labelledby="alt-statement-title">
      <div className="space-y-1 px-4 py-3">
        <h2 id="alt-statement-title" className="font-semibold">Fund Statement</h2>
        <p id="alt-statement-basis" className="text-xs text-muted-foreground">
          {basisText || <>
          Each row uses its latest dated valuation. Distributions are recorded net receipts through that date, including any capital paid back.
          {" "}Capital figures use the reviewed opening record and recorded movements; XIRR is the calculated net return.
          {" "}A dash means not recorded or not reliably calculable, not zero.
          </>}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className="text-xs text-muted-foreground">Use the arrows to see all 19 columns.</p>
          <div className="flex gap-2" aria-label="Fund Statement scroll controls" role="group">
            <Button type="button" variant="outline" size="sm" disabled={!edges.left}
              aria-controls="alt-statement-table-scroll" onClick={() => scroll(-1)}>
              <ChevronLeft aria-hidden="true" /> Scroll left
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!edges.right}
              aria-controls="alt-statement-table-scroll" onClick={() => scroll(1)}>
              Scroll right <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
      <div ref={tableScroll} id="alt-statement-table-scroll"
        className="overflow-x-auto border-t border-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        tabIndex={0} role="region" aria-label="Fund Statement — scroll horizontally for more columns">
        <table className="w-full border-collapse text-sm" aria-labelledby="alt-statement-title" aria-describedby="alt-statement-basis">
          <thead className="bg-muted/70">
            <tr>
              {headers.map((label, i) => (
                <th key={label} scope="col"
                  className={`px-3 py-3 align-bottom text-xs font-semibold ${i >= 4 && i < 18 ? "min-w-28 text-right" : "text-left"}`}>
                  {label}
                  {i === 1 && <span className="block font-normal text-muted-foreground">{statementDatePrefix} date shown below</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {investments.map(({ id, name, entityName, category, purchaseDate, currency, irr, statement, maturityDate }, index) => {
              const cells = [
                money(statement?.commitment, currency), money(statement?.called, currency),
                money(statement?.outstanding, currency), statement?.returned == null ? unavailable(statement?.unavailableReasons?.returned) : money(statement.returned, currency),
                statement?.netInvested == null ? unavailable(statement?.unavailableReasons?.netInvested) : money(statement.netInvested, currency), unavailable(statement?.unavailableReasons?.unitsAllotted),
                statement?.unitsHeld == null ? missing : <span data-private>{numbers.format(statement.unitsHeld)}</span>,
                money(statement?.navPerUnit, currency, true), money(statement?.value, currency),
                money(statement?.distributions, currency), unavailable(statement?.unavailableReasons?.realized), money(statement?.unrealized, currency), unavailable(statement?.unavailableReasons?.totalGain),
                irr == null || !Number.isFinite(irr) ? missing : <span data-private>{irr.toFixed(2)}%</span>,
                maturityDate ? <span data-private>{formatAssetDate(maturityDate)}</span> : missing,
              ];
              return (
                <tr key={id} className="border-t border-border hover:bg-muted/30" data-testid={`row-fund-statement-${id}`}>
                  <td className="px-3 py-3 align-top tabular-nums">{index + 1}</td>
                  <th scope="row" className="min-w-[14rem] px-3 py-3 text-left align-top font-normal">
                    <Link href={`${detailBasePath}/${id}`} className="font-semibold text-foreground underline-offset-4 hover:underline focus-visible:underline">{name}</Link>
                    <div className="mt-0.5 text-xs text-muted-foreground">{entityName || "Unassigned"} · {currency}</div>
                    <div className="text-xs text-muted-foreground">{statement?.asOfDate
                      ? `${statementDatePrefix} ${formatAssetDate(statement.asOfDate)}` : "Statement date not recorded"}</div>
                    {statement?.capitalBasis && <div className="mt-1 text-xs text-muted-foreground" title={statement.capitalBasis}>{statement.capitalBasisLabel || "Capital: complete dated history (confirmed)"}</div>}
                  </th>
                  <td className="px-3 py-3 align-top">{category || missing}</td>
                  <td className="whitespace-nowrap px-3 py-3 align-top" data-private>{formatAssetDate(purchaseDate)}</td>
                  {cells.map((cell, i) => (
                    <td key={headers[i + 4]} className={`whitespace-nowrap px-3 py-3 align-top tabular-nums ${i < 14 ? "text-right" : ""}`}>{cell}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
