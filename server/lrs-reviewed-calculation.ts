/**
 * Calculation-only approval boundary. These source holding IDs belong to the
 * reviewed exclusions; source records, corrections and balances are immutable.
 * An exact statement successor may inherit approval through its existing lineage.
 */
const approvedHoldingIds = new Set([
  "c60e3906-b6ae-49ed-97e9-f3f7b4002683", "b94dd2d5-9c8f-4216-926b-fcdfee85ae42",
  "6d93156a-4d98-49b4-baf3-2311cfd1e338", "dcbaabbb-33bc-4068-8401-2cbcd4290445",
  "0bb5ce13-6e4d-4481-a84f-a8c380b4e703", "fb83755f-a613-44d9-ba7d-5d5bf71ad9d3",
  "352c9941-1cae-401e-a084-ecda37b6d292", "e83d2a1c-a643-41b2-a93d-63841d9e165f",
  "a460a706-96bd-4c84-9f93-95fe1b477c7c", "6933adfd-ee2f-49b7-a6d7-64d7ad0b9668",
  "42c0e25a-0898-4645-946b-7d14cd2cd5ee", "ab2c4c19-edb5-4463-beb8-f2425ef9f82e",
  "2a7764ef-b580-4ccf-b2e3-fcd0e1e080d9", "e5341b2d-6921-449c-ab65-77f656fa6616",
  "a75c2624-03c4-4096-ac14-61ee5dabc731", "8c8f84b0-9125-4cb6-8a5e-98c21a6cc69f",
  "bde65b8f-6683-4cf4-9f7e-a00cd146d74b", "7a1e220c-a701-4ee2-9774-f9c1918c5505",
  "a4704c32-d0de-4052-a415-8c925977739a", "645dab66-14bb-48d7-b233-3a42719dfa4e",
  "2f4ac2b1-aa60-4f63-b4ae-1430e05eb9fd", "68d119af-2280-4e8e-acde-2345e95cdefd",
  "328b4b75-63c9-4e01-89c8-f59d9bf71b08", "5d0e205c-11e6-4104-8f89-45a9163053a2",
  "cae1e256-f3c1-4ad5-9cd7-14ce2c2eb4ba", "6c5766e9-dea6-4aa4-a7c1-3763fd0dd176",
]);

export const isReviewedLrsPosition = (id: string) => approvedHoldingIds.has(id);

type Row = {
  id?: string; tenantId?: string | null; entityId?: string | null;
  portfolioId?: string | null; appliedHoldingId?: string | null;
  action?: string | null; currency?: string | null; quantity?: number | null;
  price?: number | null; amount?: number | null; signedCashAmount?: number | null;
  nativeCredit?: number | null; tradeDate?: string | null; valueDate?: string | null;
  legKind?: string | null; linkedEventId?: string | null;
  correctionOfTransactionId?: string | null;
  sourceFileHash?: string | null;
  evidenceJson?: { settlementStatus?: string; reviewedHistoryCashAmount?: boolean } | null;
};

const unitAction = (action?: string | null) =>
  action === "SUBSCRIPTION" ? "BUY" : action === "REDEMPTION" ? "SELL" : action;
const income = (row: Row) => ["DIVIDEND", "INTEREST", "COUPON", "INCOME"].includes(row.action || "");
const cash = (row: Row) => row.signedCashAmount ?? row.amount;
const days = (a?: string | null, b?: string | null) => {
  if (!a || !b || !/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return Infinity;
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;
};
const samePosition = (a: Row, b: Row) => a.tenantId === b.tenantId && a.entityId === b.entityId
  && a.portfolioId === b.portfolioId && a.appliedHoldingId === b.appliedHoldingId && a.currency === b.currency;
const sameUnits = (a: Row, b: Row) => samePosition(a, b)
  && unitAction(a.action) === unitAction(b.action) && days(a.tradeDate, b.tradeDate) <= 3
  && Number(a.quantity) > 0 && Math.abs(Number(a.quantity) - Number(b.quantity)) < 0.0001
  && (a.action === "SPLIT" || (a.price != null && b.price != null
    && Math.abs(a.price - b.price) <= Math.max(0.01, Math.abs(a.price) * 0.02)));

/**
 * Applied only after exact lineage/owner scoping and correction resolution.
 * Prefer actual statement settlement evidence over a redundant legacy purchase.
 * Never match on amount alone or suppress an explicitly corrected transaction.
 */
export function selectReviewedLrsCalculationRows<T extends Row>(source: T[]): T[] {
  const normalized = source.map(row =>
    income(row) && row.legKind === "CASH" && row.signedCashAmount == null
      && row.nativeCredit != null && Number.isFinite(row.nativeCredit) && row.nativeCredit > 0
      ? { ...row, signedCashAmount: row.nativeCredit } : row);
  const seen = new Set<string>();
  const sourceRows = normalized.filter(row => {
    if (!row.linkedEventId || row.correctionOfTransactionId) return true;
    const key = JSON.stringify([
      row.tenantId, row.entityId, row.portfolioId, row.appliedHoldingId,
      row.linkedEventId, row.legKind, row.action, row.currency,
      row.tradeDate, row.valueDate, row.quantity, row.price, cash(row),
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // The same dated receipt can be repeated in overlapping statements with
  // different generated event IDs. Preserve same-file multiplicity; count the
  // maximum receipt count from one file, not the sum across statement files.
  const receipts = new Map<string, Map<string, T[]>>();
  for (const row of sourceRows) {
    if (!income(row) || row.legKind !== "CASH" || !row.sourceFileHash
      || row.evidenceJson?.settlementStatus === "PENDING"
      || row.evidenceJson?.settlementStatus === "UNPRICED"
      || row.signedCashAmount == null || !Number.isFinite(row.signedCashAmount)
      || row.signedCashAmount <= 0) continue;
    const key = JSON.stringify([row.tenantId, row.entityId, row.portfolioId, row.appliedHoldingId,
      row.action, row.currency, row.valueDate || row.tradeDate, row.signedCashAmount]);
    const files = receipts.get(key) || new Map<string, T[]>();
    const fileRows = files.get(row.sourceFileHash) || [];
    fileRows.push(row);
    files.set(row.sourceFileHash, fileRows);
    receipts.set(key, files);
  }
  const repeated = new Set<T>();
  for (const files of receipts.values()) {
    const groups = [...files.values()].sort((a, b) => b.length - a.length);
    for (const group of groups.slice(1)) for (const row of group) repeated.add(row);
  }
  const rows = sourceRows.filter(row => !repeated.has(row));
  // A confirmed correction takes precedence over the redundant statement
  // version. Keep the correction and retire only the matching read-time pair.
  const redundantEvents = new Set<string>();
  for (const corrected of rows.filter(row => row.correctionOfTransactionId && !row.legKind)) {
    const matches = rows.filter(other => other.legKind === "SECURITY"
      && other.linkedEventId && !other.correctionOfTransactionId && sameUnits(corrected, other));
    if (matches.length === 1) redundantEvents.add(matches[0].linkedEventId!);
  }
  const selected = rows.filter(row => !(row.linkedEventId && redundantEvents.has(row.linkedEventId)
    && !row.correctionOfTransactionId));
  return selected.filter(row => {
    if (row.legKind || row.linkedEventId || row.correctionOfTransactionId) return true;
    const matches = selected.filter(other => other !== row && other.linkedEventId
      && other.tenantId === row.tenantId && other.entityId === row.entityId
      && other.portfolioId === row.portfolioId && other.appliedHoldingId === row.appliedHoldingId
      && other.currency === row.currency && unitAction(other.action) === unitAction(row.action)
      && days(other.tradeDate, row.tradeDate) <= 3
      && (income(row)
        ? other.legKind === "CASH" && cash(row) != null && cash(other) != null
          && Math.abs(Number(cash(row)) - Number(cash(other))) < 0.00001
        : other.legKind === "SECURITY" && ["BUY", "SELL", "SPLIT"].includes(unitAction(row.action) || "")
          && sameUnits(row, other)));
    // Ambiguous same-sized purchases are not permission to discard anything.
    return matches.length !== 1;
  });
}

/** Individual rows stay visible; the combined return counts an exact lineage once. */
export function uniqueReviewedLrsLineages<T extends { holdingId: string }>(
  rows: T[], aliases: Map<string, string>,
): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const key = aliases.get(row.holdingId) || row.holdingId;
    if (!byKey.has(key) || row.holdingId === key) byKey.set(key, row);
  }
  return [...byKey.values()];
}

/**
 * Item-specific, user-confirmed Meta history. Originals remain audit evidence.
 * Apply only while all nine reviewed source records are still unchanged;
 * later user corrections must never be overwritten by this read-time repair.
 */
export function applyConfirmedMetaHistory<T extends Row>(source: T[]): T[] {
  const facts = [
    ["8d3a143e-11bf-471e-a6ea-c9a3be4957c8", "BUY", "2020-08-10", 70, 274.53, 19217.1, "2020-09-10", 274.53, 19217.18],
    ["4c42c128-cc33-490a-9642-9d81028300a3", "BUY", "2021-03-31", 240, 121.12, 29068.8, "2021-03-31", 121.12, 29067.83],
    ["f96d3fc1-2c57-40ff-b704-795fc5630092", "BUY", "2021-05-21", 150, 299.12, 44868, "2021-05-21", 313.83, 47074.50],
    ["ff991f37-b45c-413d-9a76-6480c34b4118", "SELL", "2025-11-04", 50, 636.04, 31802, "2025-11-04", 636.04, 31802.23],
    ["22733f4d-52c5-4c3b-a924-dedb23c5b2d0", "SELL", "2025-11-05", 19, 630.96, 11988.24, "2025-11-05", 630.96, 11988.29],
    ["fb12bc17-6591-42e1-9678-a2bd9a6e7a92", "SELL", "2025-11-10", 200, 630.05, 126010, "2025-11-10", 630.05, 126010.70],
    ["0088f5c8-1f04-4354-a0e2-aa20a071013e", "BUY", "2026-05-18", 60, 614.08, 36844.8, "2026-05-18", 614.08, 36844.78],
    ["47d703ce-65b8-45d4-8000-2e17b4580bf3", "BUY", "2026-06-03", 80, 614.08, 49126.4, "2026-06-03", 616.61, 49329.08],
    ["767c6b34-ac1d-4763-b40f-de996fa68667", "SELL", "2026-08-07", 0, null, 1974535.6, "2026-08-06", 594.10, 20793.34],
  ] as const;
  const selected = selectReviewedLrsCalculationRows(source);
  const byId = new Map(selected.map(row => [row.id, row]));
  const anchor = byId.get(facts[0][0]);
  if (!anchor || anchor.tenantId !== "e873be72-912d-4be9-adb8-79667d3b0c55" ||
    anchor.entityId !== "385d6231-c13c-476c-85b1-5e5035137e62") return source;
  for (const [id, action, date, quantity, price, amount] of facts) {
    const row = byId.get(id);
    if (!row || !samePosition(anchor, row) || row.currency !== "USD" ||
      row.action !== action || row.tradeDate !== date || row.quantity !== quantity ||
      (price === null ? row.price != null : row.price == null || Math.fround(row.price) !== Math.fround(price)) ||
      row.amount == null || Math.fround(row.amount) !== Math.fround(amount)) return source;
  }
  const sale = byId.get(facts[8][0])!;
  if (sale.legKind !== "CASH" || sale.signedCashAmount == null ||
    Math.fround(sale.signedCashAmount) !== Math.fround(20793.34)) return source;
  const approved = new Map(facts.map(fact => [fact[0], fact]));
  const incomeDuplicates = [
    ["0967370b-3ac4-4da7-bf0f-457c1f74454d", "2025-06-26", 169.05, "2f4bc553-7fd8-4057-a98d-1aa79f430ada"],
    ["a4fe5de3-d1b0-4310-8513-52b4efc2a5f9", "2025-06-26", 169.05, "2f4bc553-7fd8-4057-a98d-1aa79f430ada"],
    ["3691c3c4-e6bf-4f4a-9469-ec5423632fcf", "2026-03-25", 70.19, "94efeec4-f031-465f-aa0a-ab0a7650c6f3"],
  ] as const;
  const redundantIncomeIds = new Set<string>();
  for (const [id, date, amount, receiptId] of incomeDuplicates) {
    const duplicate = byId.get(id), receipt = byId.get(receiptId);
    if (duplicate && receipt && samePosition(anchor, duplicate) && samePosition(anchor, receipt) &&
      duplicate.action === "DIVIDEND" && receipt.action === "DIVIDEND" &&
      duplicate.tradeDate === date && duplicate.currency === "USD" && receipt.currency === "USD" &&
      Math.fround(Number(duplicate.amount)) === Math.fround(amount) &&
      Math.fround(Number(receipt.signedCashAmount)) === Math.fround(amount) &&
      days(receipt.valueDate || receipt.tradeDate, date) <= 1 &&
      receipt.evidenceJson?.settlementStatus === "SETTLED") redundantIncomeIds.add(id);
  }
  return selected.filter(row => !redundantIncomeIds.has(row.id || "")).map(row => {
    const fact = approved.get(row.id as typeof facts[number][0]);
    if (!fact) return row;
    const amount = fact[8], quantity = fact[0] === facts[8][0] ? 35 : fact[3];
    return { ...row, tradeDate: fact[6], valueDate: fact[6], quantity, price: fact[7], amount,
      signedCashAmount: fact[1] === "BUY" ? -amount : amount,
      legKind: null, linkedEventId: null,
      evidenceJson: { ...row.evidenceJson, reviewedHistoryCashAmount: true } };
  });
}

/** The reviewed 35-share sale's cash evidence survives only automatic companion retirement. */
export function isReviewedMetaSettlement(row: Row): boolean {
  return row.id === "767c6b34-ac1d-4763-b40f-de996fa68667" &&
    row.tenantId === "e873be72-912d-4be9-adb8-79667d3b0c55" &&
    row.entityId === "385d6231-c13c-476c-85b1-5e5035137e62" &&
    row.currency === "USD" && row.action === "SELL" && row.tradeDate === "2026-08-07" &&
    row.valueDate === "2026-08-07" && row.quantity === 0 && row.legKind === "CASH" &&
    row.linkedEventId === "08320a7714e8dd8aa4cbeffb24648ce8" &&
    row.amount != null && Math.fround(row.amount) === Math.fround(1974535.6) &&
    row.signedCashAmount != null && Math.fround(row.signedCashAmount) === Math.fround(20793.34);
}

/** Exact, user-reviewed Gold subscription; repeated valuations are not trades. */
export function applyConfirmedGoldHistory<T extends Row>(source: T[], retainSettlementEvidence = false): T[] {
  const legacy = source.find(row => row.id === "79163d72-161f-4862-bdb1-e110f071a654");
  const security = source.find(row => row.id === "cd640df9-2780-48da-a6d1-87f7a5292f2b");
  const settlement = source.find(row => row.id === "b9a25853-a34e-43e5-bf1a-ecedd51cfbed");
  const real = (actual: number | null | undefined, expected: number) =>
    actual != null && Number.isFinite(actual) && Math.fround(actual) === Math.fround(expected);
  if (!legacy || !security || !settlement ||
    legacy.tenantId !== "e873be72-912d-4be9-adb8-79667d3b0c55" ||
    legacy.entityId !== "385d6231-c13c-476c-85b1-5e5035137e62" ||
    !samePosition(legacy, security) || !samePosition(legacy, settlement) ||
    legacy.currency !== "USD" || legacy.action !== "BUY" || legacy.tradeDate !== "2025-05-22" ||
    !real(legacy.quantity, 450.656) || !real(legacy.price, 55.02) || !real(legacy.amount, 24795.094) ||
    security.action !== "SUBSCRIPTION" || security.tradeDate !== "2026-05-19" ||
    security.valueDate !== "2026-05-22" || security.legKind !== "SECURITY" ||
    !real(security.quantity, 450.656) || !real(security.price, 55.02) ||
    !real(security.amount, 2401205) || !real(security.signedCashAmount, -25000) ||
    settlement.action !== "SUBSCRIPTION" || settlement.tradeDate !== "2026-05-20" ||
    settlement.valueDate !== "2026-05-22" || settlement.legKind !== "CASH" ||
    settlement.quantity !== 0 || !real(settlement.amount, 2401205) ||
    !real(settlement.signedCashAmount, -25000) ||
    !security.linkedEventId || security.linkedEventId !== settlement.linkedEventId ||
    security.evidenceJson?.settlementStatus !== "SETTLED" ||
    settlement.evidenceJson?.settlementStatus !== "SETTLED") return source;
  return source.filter(row => row !== legacy && (retainSettlementEvidence || row !== settlement)).map(row =>
    row === settlement ? { ...row, action: "BUY", amount: 25000 } : row !== security ? row : {
    ...row, action: "BUY", tradeDate: settlement.tradeDate, amount: 25000,
    // Effective acquisition cost, not a claim about the quoted dealing NAV.
    price: 25000 / Number(security.quantity), signedCashAmount: -25000,
    legKind: retainSettlementEvidence ? row.legKind : null,
    linkedEventId: retainSettlementEvidence ? row.linkedEventId : null,
    evidenceJson: { ...row.evidenceJson, reviewedHistoryCashAmount: true },
  });
}

/** Only the two screenshot-reviewed Chitra positions; source evidence stays immutable. */
export function applyConfirmedChitraHistory<T extends Row>(source: T[], retainSettlementEvidence = false): T[] {
  const byId = new Map(source.map(row => [row.id, row]));
  const real = (actual: number | null | undefined, expected: number) =>
    actual != null && Number.isFinite(actual) && Math.fround(actual) === Math.fround(expected);
  const owner = (row?: T): row is T => !!row &&
    row.tenantId === "e873be72-912d-4be9-adb8-79667d3b0c55" &&
    row.entityId === "428bb4b2-6b7a-452f-96a8-8c97e8408888" && row.currency === "USD";
  const pinnedBuy = (row: T | undefined, date: string, quantity: number, price: number, amount: number) =>
    owner(row) && row.action === "BUY" && row.tradeDate === date &&
    real(row.quantity, quantity) && real(row.price, price) && real(row.amount, amount);
  const first = byId.get("743b60ce-ae3c-4eb6-9781-8e1d41fd4a38");
  const legacy = byId.get("1457c9ec-20d3-43b6-a581-c0d64cfec9f6");
  const security = byId.get("0e094e25-855b-4ab3-8cb2-b57e6b12251a");
  const settlement = byId.get("ef38d407-eff4-4124-a15c-3e720ceb7c53");
  if (pinnedBuy(first, "2024-09-24", 130, 190.4, 24752) &&
    pinnedBuy(legacy, "2025-05-18", 77, 264.94, 20400.38) &&
    pinnedBuy(security, "2026-05-18", 77, 264.94, 1962358.9) &&
    owner(settlement) && first && legacy && security && samePosition(first, legacy) &&
    samePosition(first, security) && samePosition(first, settlement) &&
    security.legKind === "SECURITY" && settlement.legKind === "CASH" &&
    settlement.action === "BUY" && settlement.quantity === 0 &&
    security.linkedEventId && security.linkedEventId === settlement.linkedEventId &&
    settlement.tradeDate === "2026-05-19" && settlement.valueDate === "2026-05-19" &&
    security.valueDate === "2026-05-19" &&
    real(security.signedCashAmount, -20430.98) && real(settlement.signedCashAmount, -20430.98) &&
    security.evidenceJson?.settlementStatus === "SETTLED" && settlement.evidenceJson?.settlementStatus === "SETTLED") {
    return source.filter(row => row !== legacy && (retainSettlementEvidence || row !== settlement)).map(row =>
      row === first ? { ...row, tradeDate: "2024-09-25", price: 190.69, amount: 24789.12,
        signedCashAmount: -24789.12, evidenceJson: { ...row.evidenceJson, reviewedHistoryCashAmount: true } } :
      row === security ? { ...row, price: 265.34, amount: 20430.98,
        signedCashAmount: -20430.98, legKind: retainSettlementEvidence ? row.legKind : null,
        linkedEventId: retainSettlementEvidence ? row.linkedEventId : null,
        evidenceJson: { ...row.evidenceJson, reviewedHistoryCashAmount: true } } : row);
  }
  const nvidia = byId.get("362ae69a-a350-4e0c-8aa0-4609ab989892");
  if (!pinnedBuy(nvidia, "2024-09-23", 263, 115.39, 30347.57) || !nvidia) return source;
  const excluded = new Set<string>();
  const duplicateReceipts = [
    ["63266548-8e99-4ff7-9fd1-1c9fa1d1f681", "1cbf0e41-0c47-4087-b3e7-20bf21d48b6a", "2024-12-26"],
    ["24f7f517-5dad-43da-b8b4-3cefb2ae9258", "cf000e40-f75e-47ca-8b21-06444e55ad03", "2025-04-02"],
    ["ffdba6e4-5004-4aea-a18e-189929cefca6", "cf000e40-f75e-47ca-8b21-06444e55ad03", "2025-04-02"],
    ["e972f2c4-ac80-4948-ae4e-4c12273c7fd9", "f2087918-9c5b-4fd7-91af-becdbf040d28", "2025-12-24"],
    ["13fa8e31-dab1-42f1-803a-f0ab23c941f9", "3fa56e5e-ab42-426c-922d-07fd07e100bd", "2026-03-31"],
  ] as const;
  for (const [id, receiptId, date] of duplicateReceipts) {
    const duplicate = byId.get(id), receipt = byId.get(receiptId);
    if (duplicate && receipt && samePosition(nvidia, duplicate) && samePosition(nvidia, receipt) &&
      duplicate.action === "DIVIDEND" && receipt.action === "DIVIDEND" &&
      duplicate.tradeDate === date && receipt.tradeDate === date &&
      real(duplicate.amount, 1.84) && real(receipt.signedCashAmount ?? receipt.amount, 1.84) &&
      (receipt.legKind == null || receipt.evidenceJson?.settlementStatus === "SETTLED")) excluded.add(id);
  }
  // These exact notices record no paid cash. Never manufacture a receipt or a zero payment.
  for (const [id, date, valueDate] of [
    ["5ed2300d-dd87-481d-8ae7-d2551bdd5a28", "2026-03-31", "2026-04-01"],
    ["928e9332-e630-4c2f-ad74-82ad76e8d904", "2026-09-30", "2026-10-01"],
  ] as const) {
    const notice = byId.get(id);
    if (notice && samePosition(nvidia, notice) && notice.action === "DIVIDEND" &&
      notice.tradeDate === date && notice.valueDate === valueDate && notice.legKind === "CASH" &&
      notice.amount == null && notice.signedCashAmount == null &&
      notice.evidenceJson?.settlementStatus === "PENDING") excluded.add(id);
  }
  return source.filter(row => !excluded.has(row.id || "")).map(row => row !== nvidia ? row : {
    ...row, tradeDate: "2024-09-24", price: 115.56, amount: 30393.09, signedCashAmount: -30393.09,
    evidenceJson: { ...row.evidenceJson, reviewedHistoryCashAmount: true },
  });
}
