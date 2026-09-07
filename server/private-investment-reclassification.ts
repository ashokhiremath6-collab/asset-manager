export type PrivateInvestmentForMove = {
  companyName: string;
  entityId?: string | null;
  sector?: string | null;
  stage?: string | null;
  instrumentType?: string | null;
  investmentDate?: string | null;
  exitDate?: string | null;
  amountInvested?: number | null;
  currentValuation?: number | null;
  exitAmount?: number | null;
  currency?: string | null;
  status?: string | null;
  irr?: number | null;
  notes?: string | null;
  contactPerson?: string | null;
};

export function privateInvestmentToPrivateEquityFund(
  source: PrivateInvestmentForMove,
  context?: { sourceRecordId?: string },
) {
  const status = source.status === "Exited" || source.status === "Written Off"
    ? "Fully Realized"
    : source.status === "Partially Exited"
      ? "Partially Realized"
      : "Active";
  const sourceDetail = [
    source.instrumentType ? `Instrument: ${source.instrumentType}` : null,
    source.stage ? `Stage: ${source.stage}` : null,
    source.sector ? `Sector: ${source.sector}` : null,
  ].filter(Boolean).join(" · ");
  const moveNote = `Moved from Private Investments${sourceDetail ? ` (${sourceDetail})` : ""}.`;
  const auditDetail = [
    source.exitDate ? `Exit date: ${source.exitDate}.` : null,
    context?.sourceRecordId ? `Source record: private_investment:${context.sourceRecordId}.` : null,
  ].filter(Boolean).join(" ");

  return {
    fundName: source.companyName,
    entityId: source.entityId || null,
    fundManager: source.contactPerson || null,
    strategy: "Other",
    vintageYear: source.investmentDate
      ? Number.parseInt(source.investmentDate.slice(0, 4), 10) || null
      : null,
    committedCapital: source.amountInvested ?? null,
    calledCapital: source.amountInvested ?? null,
    distributions: source.exitAmount ?? 0,
    nav: status === "Fully Realized" ? 0 : source.currentValuation ?? null,
    irr: source.irr ?? null,
    currency: source.currency || "INR",
    status,
    investmentDate: source.investmentDate || null,
    notes: [source.notes?.trim(), moveNote, auditDetail].filter(Boolean).join("\n"),
  };
}