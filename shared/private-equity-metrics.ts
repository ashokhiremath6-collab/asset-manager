/** Recalculate multiples from effective register amounts, preserving unknowns. */
export function effectivePrivateEquityMultiples(fund: Record<string, any>) {
  const amount = (value: unknown) =>
    value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
  const called = amount(fund.calledCapital);
  const nav = amount(fund.nav);
  const distributions = amount(fund.distributions);
  return {
    dpi: called != null && called > 0 && distributions != null ? distributions / called : null,
    rvpi: called != null && called > 0 && nav != null ? nav / called : null,
    tvpi: called != null && called > 0 && nav != null && distributions != null
      ? (distributions + nav) / called : null,
  };
}
