import { balancedRepair as destination } from "./approved-balanced-advantage-repair";
import { overnightRepair as source, overnightSwitches } from "./approved-overnight-repair";
import { selectCurrentLedgerVersions } from "./holding-xirr-cashflows";

export const hdfcSwitchLinkRepair = {
  id: "approved-hdfc-overnight-balanced-switch-links",
  tenantId: source.tenantId, entityId: source.entityId,
  sourceHoldingId: "3eb8ee30-bcbf-4e6d-928a-995f12f682bc",
} as const;

// Exact reviewed destination entries, in workbook instalment order.
// Net allocation is retained; the roughly Rs45 difference is not a fabricated fee.
export const hdfcSwitchDestinations: ReadonlyArray<readonly [string, number, number, number]> = [
  ["53c6a7cb-1e7d-4e4b-b527-43a83e600d12",1594.704,564.34,899955.25],
  ["e339d4f5-9fca-4183-b29d-b41c1089d2ed",1586.268,567.341,899954.9],
  ["031e4de8-855e-449a-bd36-d2b4110448eb",1592.147,565.246,899954.75],
  ["9686ac1b-b4fe-452f-b267-4720a2dd3a00",1600.634,562.249,899954.9],
  ["6dcbbbe3-42f3-4d2a-8b0c-011f615292e1",1613.534,557.754,899955.06],
  ["fd254514-17f0-4788-bf6c-dc282ed18c2f",1600.287,562.371,899955],
  ["c52bfd21-ad1f-4041-b5a8-272efa680fbf",1606.027,560.361,899954.9],
  ["5862224d-6fee-4c95-9a03-caa53416c71e",1600.836,562.178,899954.75],
  ["b20633a1-cce6-48ba-9f89-169ae8146408",1610.162,558.922,899954.94],
  ["3ccb9661-5088-43c5-9256-c2e0bd7d6e9d",1604.375,560.938,899954.9],
  ["efe07072-b653-4df6-b503-c23be7f2042b",1608.272,559.579,899955.25],
  ["444d6c61-a02e-434f-9374-8eb04ee3d5c6",1591.688,565.409,899954.75],
  ["bd64842f-970d-480d-bffc-6db88f136988",1589.31,566.255,899954.75],
  ["070e455f-7b05-4f73-8a51-67fc41d191cf",1598.59,562.968,899955],
  ["0d899beb-8f88-4847-8b58-d2934cfafd25",1617.868,556.26,899955.25],
  ["c6fedc10-e581-47d4-a7d7-ce54b50adfde",1640.257,548.667,899955],
  ["d12894ff-d972-4b97-83f8-d82d1221e985",1637.693,549.526,899955],
  ["825d2bed-1057-4a7c-98a7-04aeaf5759d5",1629.456,552.304,899955],
  ["f76f6df9-9bc8-46f6-9f32-25b0bd330cd0",1634.606,550.564,899955],
  ["38b5aef5-7168-49d7-834f-22cc05bb1e73",1640.999,548.419,899955],
  ["80322616-d4d6-4f01-b615-2a5e51dee9de",1638.355,549.304,899955],
  ["2b6fdb3f-48da-4fec-a07c-ccc7585b8625",1636.267,550.005,899955],
  ["95e3f8fd-127a-4572-8e2c-887d35d17f3c",1634.098,550.735,899955],
  ["3e4b5f19-b203-4546-b288-9f032272bb75",1630.48,551.957,899955],
  ["72187e5e-6c7d-44e4-ac51-14f8bcf57745",1614.101,557.558,899955],
  ["fd6b5144-59f5-4300-a32a-1c77a20ed61f",1619.285,555.773,899955],
  ["1139e53e-c91a-467b-a4a1-2eb44cde972d",1617.519,556.38,899955],
  ["253c2fbf-777f-4a85-b40d-01770e92702e",1632.287,551.346,899955],
  ["78ebbd83-2361-4560-8d52-4c5b1161d805",1640.81,548.482,899955],
  ["642a886c-5d2f-46ab-ba36-588e055e7c50",1637.145,549.71,899955],
  ["2c5cf16f-4d3f-400e-8283-902f03ff8147",1639.077,549.062,899955],
  ["18a7e162-f1e5-4fce-920c-11ead3752018",1635.675,550.204,899955],
  ["d0da58e3-f874-44d4-9adc-8b9dc9445062",1635.619,550.223,899955],
  ["1456fec5-af83-4be2-b754-5b2c6e5e093d",1647.973,546.098,899955],
  ["92dd7aa4-de2e-4cf2-88e1-cfc0bb8d908e",1637.011,549.755,899955],
  ["681054e0-0f5e-45a7-9456-f6a99fbbb859",1641.684,548.19,899955],
  ["73b65d27-aaff-42bc-9976-9c5f5f0ecddf",1645.611,546.882,899955],
  ["2673ab0a-c8a9-4063-952e-b1f6a786e77d",1620.262,555.438,899955],
  ["85efb11b-ead6-49b1-b7d0-b5cb27c87956",1606.913,560.052,899955],
  ["bf64d8cc-b343-4ed0-8cac-e80d0cd6f49e",1600.722,562.218,899955],
];

type Row = {
  id?: string; tenantId?: string | null; entityId?: string | null; currency?: string | null;
  accountId?: string | null; isin?: string | null; action?: string | null;
  tradeDate?: string | null; quantity?: number | null; price?: number | null; amount?: number | null;
  appliedHoldingId?: string | null; portfolioId?: string | null;
  correctionOfTransactionId?: string | null; reversalOfTransactionId?: string | null;
  switchPairId?: string | null; switchLinkState?: string | null;
  rawIdentifiers?: any; evidenceJson?: any; sourceReference?: string | null;
  entryMode?: string | null; positionLinkBlocked?: boolean;
  positionLinkSourceMissing?: boolean; positionLinkReason?: string;
  sourceFileHash?: string | null; linkedEventId?: string | null; legKind?: string | null;
  reconciliationLockExcluded?: boolean;
};
const realEqual = (a: unknown, b: number) =>
  typeof a === "number" && Number.isFinite(a) && Math.fround(a) === Math.fround(b);
export const switchDestinationDate = (i: number) =>
  new Date(Date.parse(overnightSwitches[i][0]) + 86400000).toISOString().slice(0, 10);
function matches(row: Row, i: number, incoming: boolean) {
  const [id, units, price, amount] = hdfcSwitchDestinations[i];
  const out = overnightSwitches[i];
  return row.tenantId === source.tenantId && row.entityId === source.entityId &&
    row.currency === "INR" &&
    (row.accountId === source.accountId || (incoming && i < 15 && row.accountId == null)) &&
    !row.reversalOfTransactionId && !row.positionLinkBlocked &&
    row.action === (incoming ? "SWITCH_IN" : "SWITCH_OUT") &&
    row.isin === (incoming ? destination.isin : source.isin) &&
    row.appliedHoldingId === (incoming ? destination.holdingId : hdfcSwitchLinkRepair.sourceHoldingId) &&
    row.tradeDate === (incoming ? switchDestinationDate(i) : out[0]) &&
    realEqual(row.quantity, incoming ? units : out[1]) &&
    realEqual(row.price, incoming ? price : out[2]) &&
    realEqual(row.amount, incoming ? amount : 900000) &&
    (incoming
      ? row.portfolioId === destination.portfolioId &&
        (row.id === id || (row.correctionOfTransactionId === id &&
          row.sourceReference === hdfcSwitchLinkRepair.id))
      : row.portfolioId == null && row.rawIdentifiers?.repairId === source.id &&
        row.rawIdentifiers?.installment === i + 1);
}

/** Narrow exception for the reviewed dated/gross-net differences, never a general tolerance. */
export function isReviewedHdfcSwitchPair(pair: Row[]): boolean {
  if (pair.length !== 2) return false;
  const incoming = pair.find(r => r.action === "SWITCH_IN");
  const outgoing = pair.find(r => r.action === "SWITCH_OUT");
  if (!incoming || !outgoing) return false;
  const i = hdfcSwitchDestinations.findIndex(([id]) => incoming.correctionOfTransactionId === id);
  // This reviewed source is a historical position, not a new current-holding
  // association. The ordinary resolver cannot load its old holding record.
  // Only that precise generated missing-source diagnostic may be ignored:
  // both immutable audited legs must still pass every reviewed identity,
  // date, amount and correction check. Explicit rejections remain blocked.
  const historicalOutgoing = outgoing.positionLinkBlocked &&
    outgoing.positionLinkSourceMissing &&
    outgoing.positionLinkReason === "The original holding record is unavailable; this history must reconcile as a separate closed position."
    ? { ...outgoing, positionLinkBlocked: false } : outgoing;
  if (i < 0 || !matches(incoming, i, true) || !matches(historicalOutgoing, i, false)) return false;
  return [incoming, outgoing].every(r => r.switchLinkState === "LINKED" &&
    r.switchPairId === hdfcSwitchDestinations[i][0] &&
    r.sourceReference === hdfcSwitchLinkRepair.id &&
    r.evidenceJson?.approvedHdfcSwitchLink?.repairId === hdfcSwitchLinkRepair.id &&
    r.evidenceJson?.approvedHdfcSwitchLink?.installment === i + 1) &&
    outgoing.correctionOfTransactionId === incoming.evidenceJson?.approvedHdfcSwitchLink?.outgoingId &&
    outgoing.correctionOfTransactionId === outgoing.evidenceJson?.approvedHdfcSwitchLink?.outgoingId;
}

export function planHdfcSwitchLinks<T extends Row>(rows: T[]) {
  const active = selectCurrentLedgerVersions(rows);
  const pairs = hdfcSwitchDestinations.map(([pairId], i) => {
    const outs = active.filter(r => matches(r, i, false));
    const ins = active.filter(r => matches(r, i, true));
    if (outs.length !== 1 || ins.length !== 1)
      throw new Error(`Instalment ${i + 1} changed or is missing. No links were saved.`);
    const outgoing = outs[0], incoming = ins[0];
    const applied = isReviewedHdfcSwitchPair([outgoing, incoming]);
    if (!applied && ([outgoing, incoming].some(r => r.switchPairId || r.switchLinkState !== "UNLINKED") ||
        incoming.id !== pairId || outgoing.sourceReference !== `${source.id}:${i + 1}`))
      throw new Error("A reviewed switch has already changed. No links were saved.");
    return { outgoing, incoming, pairId, installment: i + 1, applied };
  });
  if (pairs.some(p => p.applied) && !pairs.every(p => p.applied))
    throw new Error("The reviewed links are only partially present. No links were saved.");
  return { pairs, applied: pairs.every(p => p.applied),
    difference: pairs.reduce((sum, p) => sum + Number(p.outgoing.amount) - Number(p.incoming.amount), 0) };
}
