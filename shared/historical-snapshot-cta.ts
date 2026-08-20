type ValuationSource = {
  portfolioType?: string | null;
  status?: string | null;
};

type BoundaryValuation = {
  requestedDate?: string | null;
  sources?: ValuationSource[] | null;
};

export function findDirectSnapshotUploadDate(
  summary: {
    period?: { openingDate?: string | null } | null;
    valuations?: {
      opening?: BoundaryValuation | null;
      closing?: BoundaryValuation | null;
    } | null;
  } | null | undefined,
  fallback: { openingDate: string; closingDate: string },
): string | null {
  const needsSnapshot = (source: ValuationSource) =>
    source.portfolioType === "DIRECT_EQUITY"
    && !["complete", "empty_snapshot"].includes(String(source.status || ""));

  const opening = summary?.valuations?.opening;
  if ((opening?.sources || []).some(needsSnapshot)) {
    return opening?.requestedDate
      || summary?.period?.openingDate
      || fallback.openingDate;
  }

  const closing = summary?.valuations?.closing;
  if ((closing?.sources || []).some(needsSnapshot)) {
    return closing?.requestedDate || fallback.closingDate;
  }

  return null;
}