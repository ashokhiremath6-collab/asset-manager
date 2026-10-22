/** Complete single-page UNIFI Blended-Rangoli appraisal, not investor cash-flow history. */
export function extractUnifiAppraisal(layout: string, pageCount: number): any {
  const fail = () => { throw new Error("The UNIFI appraisal columns or totals could not be reconciled. No partial figures were accepted."); };
  if (pageCount !== 1 || layout.split("\f").filter(page => page.trim()).length !== 1 ||
      !/PORTFOLIO APPRAISAL/.test(layout) || !/BLENDED-\s*RANGOLI/.test(layout) ||
      !/Account\s*:/.test(layout) || !/Unit Cost\s+Cost\s+Price\s+Market Value\s+Gain \/ Loss/.test(layout) ||
      !/Accrued Income/.test(layout) || !/Cash and Equivalent/.test(layout)) fail();
  const date = layout.match(/As of (\d{2})\/(\d{2})\/(\d{4})/);
  if (!date) fail();
  const asOfDate = `${date![3]}-${date![2]}-${date![1]}`;
  if (new Date(asOfDate).toISOString().slice(0, 10) !== asOfDate) fail();
  const number = (s: string) => Number(s.replaceAll(",", "").replace("(", "-").replace(")", ""));
  const numeric = String.raw`-?[\d,]+(?:\.\d+)?|\([\d,]+(?:\.\d+)?\)`;
  const totals: number[][] = [];
  const reportWarnings: string[] = [];
  const rows: Array<{ cost: number; value: number; gain: number; accrued: number }> = [];
  const header = layout.split("\n").find(line => /Unit Cost\s+Cost\s+Price\s+Market Value/.test(line))!;
  const marketColumn = header.indexOf("Market Value");
  const gainColumn = header.indexOf("Gain / Loss");
  for (const line of layout.split("\n")) {
    const total = line.match(new RegExp(`^\\s+(${numeric})\\s+(${numeric})\\s+(${numeric})\\s+(-?[\\d.]+)%\\s+(-?[\\d.]+)%\\s*$`));
    if (total) { totals.push(total.slice(1).map(number)); continue; }
    const row = line.match(new RegExp(`^\\s*\\S.*?\\s+(${numeric})\\s+(${numeric})\\s+(${numeric})\\s+(${numeric})\\s+(${numeric})\\s+(${numeric})\\s+-?[\\d.]+%\\s+-?[\\d.]+%\\s*$`));
    if (row) {
      rows.push({ cost: number(row[3]), value: number(row[5]), gain: number(row[6]), accrued: 0 });
      continue;
    }
    const accrued = line.match(new RegExp(`^(\\s+)(${numeric})\\s*$`));
    if (accrued) {
      const end = accrued[1].length + accrued[2].length;
      if (!rows.length || accrued[1].length < marketColumn || end > gainColumn || rows.at(-1)!.accrued) fail();
      rows.at(-1)!.accrued = number(accrued[2]);
    } else if (/%/.test(line) && !/% Assets/.test(line)) fail();
  }
  if (totals.length !== 3 || rows.length < 3 || !/Cash\s+/.test(layout) || !/Cash Rec\/Payable/.test(layout)) fail();
  const close = (a: number, b: number, tolerance = 0.02) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
  if (rows.some(row => !close(row.cost + row.gain, row.value, 0.51)))
    reportWarnings.push("Some UNIFI holding rows have a cost plus unrealised gain different from their printed market value. Review the original row figures before confirming the report total.");
  const [equity, cash, grand] = totals;
  const equityRows = rows.slice(0, -2), cashRows = rows.slice(-2);
  const sum = (items: typeof rows, key: keyof typeof rows[number]) => items.reduce((s, row) => s + row[key], 0);
  if (!close(sum(equityRows, "cost"), equity[0]) || !close(sum(equityRows, "value") + sum(equityRows, "accrued"), equity[1]) ||
      !close(sum(cashRows, "cost"), cash[0]) || !close(sum(cashRows, "value"), cash[1]) ||
      !close(equity[0] + cash[0], grand[0]) || !close(equity[1] + cash[1], grand[1]) ||
      !close(equity[2] + cash[2], grand[2]) || !close(equity[4] + cash[4], 100) || grand[4] !== 100)
    reportWarnings.push("The complete UNIFI appraisal's printed holding, section or allocation totals do not reconcile. Confirm the printed closing value; the original totals will be retained unchanged.");
  const accruedIncome = sum(rows, "accrued");
  if (!close(grand[0] + grand[2] + accruedIncome, grand[1], 0.51))
    reportWarnings.push("The UNIFI appraisal's printed cost, gain and accrued income differ from its closing total.");
  return {
    isPmsDocument: true, fundName: "UNIFI PMS — Blended-Rangoli", asOfDate,
    statementKind: "holdings", initialInvestment: null, initialInvestmentLabel: null,
    holdingsCost: grand[0], unrealizedGain: grand[2], currentValue: grand[1],
    currentValueLabel: "Complete appraisal total, including accrued income",
    irrPct: null, r1m: null, r3m: null, r1y: null, r3y: null, r5y: null, rSI: null,
    capitalFlows: [], unifiAppraisal: { accruedIncome, pagesReviewed: [1] }, reportWarnings,
  };
}
