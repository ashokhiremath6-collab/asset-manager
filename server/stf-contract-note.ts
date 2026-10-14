import type { ContractNoteParseResult } from "./contract-note-parser";

/** Use the definitive bill, not the pre-levy fill value, for fund cash flows. */
export function prepareShortTermContractNote(result: ContractNoteParseResult, text: string): void {
  if (result.sourceMetadata?.verificationMethod !== "KOTAK_PHYSICAL_FILLS_AND_SUMMARY") {
    throw new Error("Short Term Funds currently supports verified Kotak PDF contract notes. This layout has not been verified; nothing was saved.");
  }
  if (!result.trades.length || result.trades.some(t =>
    !/^INF[A-Z0-9]{9}$/.test(t.isin || "") || !["NSE", "BSE"].includes(t.exchange || ""))) {
    throw new Error("This Short Term Funds note must contain only exchange-traded fund units with verified fund ISINs. Stock or unsupported rows cannot be silently skipped.");
  }
  const bills = [...text.matchAll(/\bDue to (you|us)\s+(-?[\d,]+\.\d{2})\b/gi)];
  if (bills.length !== 1) throw new Error("The contract note's final settlement could not be uniquely verified. Nothing was saved.");
  const settlement = Math.round(Math.abs(Number(bills[0][2].replace(/,/g, ""))) * 100) *
    (bills[0][1].toLowerCase() === "you" ? -1 : 1);
  const base = result.trades.map(t => Math.round(t.netAmount * 100));
  const total = base.reduce((sum, amount) => sum + amount, 0);
  const obligation = base.reduce((sum, amount, i) => sum + (result.trades[i].action === "BUY" ? amount : -amount), 0);
  const levies = settlement - obligation;
  if (!Number.isSafeInteger(settlement) || total <= 0 || levies < 0 || levies > total * 0.1) {
    throw new Error("The final settlement does not reconcile to the verified fund fills and charges. Nothing was saved.");
  }
  // Allocate only the bill's remaining levies. Brokerage is already in each fill.
  // Cumulative rounding guarantees all row cash amounts sum to the exact bill.
  let cumulativeBase = 0, allocated = 0;
  result.trades.forEach((trade, i) => {
    cumulativeBase += base[i];
    const cumulativeAllocation = Math.round(levies * cumulativeBase / total);
    const rowLevies = cumulativeAllocation - allocated;
    allocated = cumulativeAllocation;
    const finalAmount = base[i] + (trade.action === "BUY" ? rowLevies : -rowLevies);
    if (finalAmount <= 0) throw new Error("Settlement charges exceed a fund fill's value. Nothing was saved.");
    trade.rawIdentifiers = { ...trade.rawIdentifiers,
      preLevyNetAmount: trade.netAmount, allocatedSettlementLevies: rowLevies / 100,
      finalSignedSettlement: settlement / 100, settlementAllocation: "PROPORTIONAL_PRE_LEVY_VALUE" };
    trade.netAmount = finalAmount / 100;
    trade.charges = (trade.charges || 0) + rowLevies / 100;
  });
  result.sourceMetadata = { ...result.sourceMetadata, finalSignedSettlement: settlement / 100,
    settlementLevies: levies / 100, settlementAllocation: "PROPORTIONAL_PRE_LEVY_VALUE" };
  result.parserVersion += "-stf-settlement-v1";
  result.warnings.push("Fund cash amounts use the final bill after all charges. For multiple fills, remaining levies are allocated by pre-levy value; original fill amounts remain in the evidence.");
}
