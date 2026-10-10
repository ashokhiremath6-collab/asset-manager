import { calculateXIRR } from "../shared/xirr";
import { selectLatestActiveManualValuation } from "./manual-asset-ledger";
import { buildRealEstateHistory } from "./real-estate-dated-history";

const outgoing = new Set(["INVESTMENT", "CONTRIBUTION", "TAX_PAYMENT"]);
const active = (rows: any[]) => {
  const superseded = new Set(rows.map(row => row.supersedesId).filter(Boolean));
  return rows.filter(row => row.entryKind !== "REVERSAL" && !superseded.has(row.id));
};

/** Saved evidence only: no inferred purchase, rent, loan, sale or valuation dates. */
export function attachRealEstateXirr(properties: any[], cashFlows: any[], valuations: any[],
  improvements: any[], today: string) {
  return properties.map(property => {
    const flows = cashFlows.filter(row => row.assetId === property.id);
    const marks = valuations.filter(row => row.assetId === property.id);
    const works = improvements.filter(row => row.propertyId === property.id);
    const selected = selectLatestActiveManualValuation(marks);
    const date = selected.latest?.valuationDate;
    const reasons: string[] = [];
    if (!date || selected.malformed) reasons.push("No valid saved dated property valuation.");
    if (date && date > today) reasons.push("The saved property valuation is future-dated.");
    if ([...flows, ...marks, ...works].some(row => row.tenantId !== property.tenantId))
      reasons.push("Property evidence belongs to a different workspace.");
    if (date) {
      const checked = buildRealEstateHistory({ from: date, to: date, today,
        properties: [property], cashFlows: flows, valuations: marks, improvements: works,
        ownerNames: new Map() }).investments[0];
      reasons.push(...checked.reasons);
      if (property.currentValue == null || !Number.isFinite(Number(property.currentValue))
        || Math.fround(Number(selected.latest.amount)) !== Math.fround(Number(property.currentValue)))
        reasons.push("The saved dated valuation does not match the displayed property value.");
    }
    const included = active(flows).filter(row => date && row.date <= date);
    const includedWorks = active(works).filter(row => date && row.improvementDate <= date);
    if (!included.some(row => row.type === "INVESTMENT" || row.type === "CONTRIBUTION"))
      reasons.push("No dated acquisition payment is recorded; purchase price alone is not a transaction.");
    const investorFlows = [
      ...included.map(row => ({ date: row.date,
        amount: Number(row.amount) * (outgoing.has(row.type) ? -1 : 1) })),
      ...includedWorks.map(row => ({ date: row.improvementDate, amount: -Number(row.amount) })),
      ...(date ? [{ date, amount: Number(property.currentValue) }] : []),
    ];
    const rate = reasons.length ? null : calculateXIRR(investorFlows.map(row => ({
      date: new Date(`${row.date}T00:00:00Z`), amount: row.amount,
    })));
    if (!reasons.length && rate == null) reasons.push("Saved cash flows do not produce a solvable XIRR.");
    return { ...property, irrPct: rate == null ? null : rate * 100,
      xirrCashFlows: rate == null ? [] : investorFlows,
      performance: {
        presentation: "calculated-only", rateUnit: "percentage-points",
        reportedXirr: null, calculatedXirr: rate == null ? null : rate * 100,
        asOfDate: date || null, calculationStatus: rate == null ? "unavailable" : "ok",
        unavailableReason: reasons.length ? [...new Set(reasons)].join(" ") : null,
        includedFlowCount: included.length + includedWorks.length,
        afterValuationFlowCount: active(flows).length + active(works).length
          - included.length - includedWorks.length,
        calculationBasis: "Saved dated payments and receipts plus the matching dated property valuation. Completeness of rent, expenses and debt flows is not verified.",
      },
    };
  });
}
