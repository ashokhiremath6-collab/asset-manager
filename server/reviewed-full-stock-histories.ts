// Immutable user-supplied evidence. This is not an inferred opening or a market valuation.
type Receipt = [string, "BUY" | "SELL" | "DIVIDEND", number, number];
export const fullHistoryScope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe",
};
export const virtualGalaxyHistory = {
  key: "virtual-galaxy-ashok", name: "Virtual Galaxy Infotech Ltd.", isin: "INE0VRH01015",
  portfolioType: "DIRECT_EQUITY", holdingIds: [] as string[], closingUnits: 0,
  receipts: [
    ["2025-06-18", "BUY", 19000, 3399100],
    ["2025-06-19", "BUY", 18000, 3063240],
    ["2025-06-20", "BUY", 40000, 6810400],
    ["2025-06-24", "BUY", 56000, 9824080],
    ["2025-09-04", "SELL", 73000, 12956770],
    ["2025-09-05", "SELL", 60000, 10681200],
  ] as Receipt[],
  brokerReceipts: [
    { id: "ff69f756-8f2a-4b5a-b51d-282cdbb5ac0b", date: "2025-09-04", count: 8, units: 73000, cash: 12956536.515625 },
    { id: "e5cf550c-41d3-4e59-bee9-4fd62228d946", date: "2025-09-05", count: 11, units: 60000, cash: 10681005.390625 },
  ],
};
export const reviewedFullStockHistories = [
  {
    key: "astec-promoter", name: "Astec Lifesciences Ltd.", isin: "INE563J01010",
    portfolioType: "PROMOTER", holdingIds: ["55a3ae4b-0c49-4207-b573-92fb64deefca"], closingUnits: 290802,
    receipts: [
      ["1994-02-01","BUY",1945506,1000000],
      ["2018-07-19","DIVIDEND",0,2918259], ["2019-07-22","DIVIDEND",0,2918259],
      ["2020-07-16","DIVIDEND",0,2918259],
      ["2020-08-05","SELL",86275,86770643.07], ["2020-08-06","SELL",48600,49367722.15],
      ["2020-08-10","SELL",29303,29162455.29], ["2020-08-14","SELL",1750,1760430],
      ["2020-08-17","SELL",32568,32896173.20], ["2020-08-19","SELL",10000,10572204.50],
      ["2020-08-20","SELL",10000,11255842], ["2020-08-21","SELL",20648,27471618.72],
      ["2020-08-24","SELL",9000,11296447.30], ["2020-08-25","SELL",7250,8883294.46],
      ["2020-09-11","SELL",13203,15184427.46], ["2020-09-14","SELL",55000,64120222.95],
      ["2020-09-15","SELL",47000,57496757.10], ["2020-09-16","SELL",56000,71492811.81],
      ["2020-09-17","SELL",7703,9673086.91], ["2020-09-18","SELL",16987,21481468],
      ["2020-09-21","SELL",1232,1545524], ["2020-11-06","SELL",5473,6079969],
      ["2020-11-13","SELL",520000,527189374], ["2020-12-15","SELL",400000,439937982],
      ["2021-05-11","SELL",200000,239400000], ["2021-07-22","DIVIDEND",0,551271],
      ["2022-03-24","BUY",18453,31440580], ["2022-03-25","BUY",3108,5224588],
      ["2022-03-28","BUY",1727,2899228],
      ["2022-07-19","DIVIDEND",0,586203], ["2022-07-19","DIVIDEND",0,586203],
      ["2023-07-21","DIVIDEND",0,586203], ["2023-07-21","DIVIDEND",0,586203],
      ["2025-12-02","SELL",5100,4088551.59], ["2025-12-03","SELL",94900,81078229.97],
    ] as Receipt[],
  },
  {
    key: "agarwal-ashok", name: "Dr Agarwals Eye Hospital Ltd.", isin: "INE934C01018",
    portfolioType: "DIRECT_EQUITY", closingUnits: 188,
    holdingIds: ["24cb4f5d-65b1-4d43-952b-67cf0c71ccf3","134864e0-0f6a-477a-bb3e-3d10d4b607c2",
      "eddaed8c-c877-4660-9179-d46042bcb4a8","c36ec12d-f2f6-4cec-b872-5327255b8e48",
      "72357def-fd54-4542-a589-11d4d4391a28","e5242263-5894-408c-8fe6-8d9dd162e274"],
    receipts: [
      ["2022-11-02","BUY",35,45495], ["2023-09-14","DIVIDEND",0,105], ["2023-09-14","DIVIDEND",0,105],
      ["2023-10-31","DIVIDEND",0,88], ["2023-10-31","DIVIDEND",0,87.5],
      ["2024-01-25","BUY",3300,9836770], ["2024-04-16","BUY",477,1576450],
      ["2024-04-19","BUY",319,1046831], ["2024-04-22","BUY",483,1579634],
      ["2024-04-26","BUY",500,1777663],
      ["2024-08-19","DIVIDEND",0,12785], ["2024-08-19","DIVIDEND",0,12785],
      ["2024-09-25","BUY",1230,5393156.40], ["2024-09-25","BUY",420,1802342.77],
      ["2024-11-08","DIVIDEND",0,16910], ["2024-11-08","DIVIDEND",0,16910],
      ["2025-01-03","SELL",3969,27465393.73], ["2025-01-20","SELL",1986,13157834.99],
      ["2025-01-21","SELL",621,4108643.31],
      ["2025-09-18","DIVIDEND",0,658], ["2025-09-27","DIVIDEND",0,658],
      ["2025-11-07","DIVIDEND",0,564], ["2025-11-08","DIVIDEND",0,564],
      ["2026-09-02","DIVIDEND",0,752],
    ] as Receipt[],
  },
  virtualGalaxyHistory,
];

// The approved 188-share baseline must not be mutated by consumers or imports.
const lockedAgarwalHistory = reviewedFullStockHistories.find(history => history.key === "agarwal-ashok")!;
lockedAgarwalHistory.receipts.forEach(receipt => Object.freeze(receipt));
Object.freeze(lockedAgarwalHistory.receipts);
Object.freeze(lockedAgarwalHistory.holdingIds);
Object.freeze(lockedAgarwalHistory);

export function reviewedScreenshotHistoryForHolding(holdingId: string, tenantId: string) {
  if (tenantId !== fullHistoryScope.tenantId) return undefined;
  return reviewedFullStockHistories.find(history => history.holdingIds.includes(holdingId));
}

/** Explicit screenshot receipts reused across reads; never insert another copy of an existing event. */
export function projectReviewedFullStockHistories<T extends Record<string, any>>(rows: T[], tenantId: string): T[] {
  if (tenantId !== fullHistoryScope.tenantId) return rows;
  // Explicit user rejection: retire only this reviewed sale, retaining its raw audit evidence.
  const disputedSale = rows.filter(row => row.tenantId === tenantId
    && row.entityId === fullHistoryScope.entityId && row.portfolioId === fullHistoryScope.portfolioId
    && row.isin === "INE934C01018" && row.currency === "INR"
    && row.contractNoteImportId === "7752638f-0243-4516-aaef-7ffe97343d8a"
    && row.action === "SELL" && row.tradeDate === "2025-07-15"
    && !row.correctionOfTransactionId && !row.reversalOfTransactionId);
  if (disputedSale.reduce((sum, row) => sum + Number(row.quantity), 0) === 2200
    && Math.abs(disputedSale.reduce((sum, row) => sum + Number(row.amount), 0) - 9664918.158691406) < 2) {
    const retiredIds = new Set(disputedSale.map(row => row.id));
    rows = rows.filter(row => !retiredIds.has(row.id));
  }
  const added: T[] = [];
  const used = new Set<string>();
  const links = new Map<string, any>();
  for (const history of reviewedFullStockHistories) {
    if (history.key === virtualGalaxyHistory.key) {
      const scoped = rows.filter(row => row.tenantId === tenantId && row.entityId === fullHistoryScope.entityId
        && row.portfolioId === fullHistoryScope.portfolioId && row.currency === "INR"
        && row.isin === history.isin && row.tradeDate <= "2026-10-10");
      const valid = virtualGalaxyHistory.brokerReceipts.every(note => {
        const fills = scoped.filter(row => row.contractNoteImportId === note.id);
        return fills.length === note.count && new Set(fills.map(row => row.id)).size === note.count
          && fills.every(row => row.action === "SELL" && row.tradeDate === note.date
            && row.quantity > 0 && Number.isFinite(row.amount) && row.amount > 0
            && !row.correctionOfTransactionId && !row.reversalOfTransactionId)
          && fills.reduce((sum, row) => sum + row.quantity, 0) === note.units
          && Math.abs(fills.reduce((sum, row) => sum + Math.fround(row.amount), 0) - note.cash) < 0.02;
      }) && scoped.every(row => virtualGalaxyHistory.brokerReceipts.some(note => note.id === row.contractNoteImportId)
        || history.receipts.some(([date, action, quantity, amount], index) =>
          row.id === `reviewed-screenshot:${history.key}:${index}` && row.tradeDate === date
          && row.action === action && row.quantity === quantity && row.amount === amount))
        && !rows.some(row => scoped.some(source =>
          row.correctionOfTransactionId === source.id || row.reversalOfTransactionId === source.id));
      if (!valid) {
        scoped.forEach(row => links.set(row.id, { positionLinkBlocked: true, positionLinkHistorical: false,
          positionLinkReason: "Reviewed Virtual Galaxy broker receipts differ; explicit review required." }));
        continue;
      }
    }
    history.receipts.forEach(([date, action, quantity, amount], index) => {
      const candidates = rows.filter(row => !used.has(row.id)
        && row.tenantId === tenantId && row.entityId === fullHistoryScope.entityId
        && row.portfolioId === fullHistoryScope.portfolioId && row.currency === "INR"
        && (history.holdingIds.includes(row.appliedHoldingId) || row.isin === history.isin)
        && row.action === action && row.tradeDate === date && row.quantity === quantity
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId
        && Math.abs(Number(row.amount) - amount) < 2000).sort((a, b) =>
          Math.abs(Number(a.amount) - amount) - Math.abs(Number(b.amount) - amount));
      // Multi-fill Astec sales already have protected authoritative broker cash.
      const fills = rows.filter(row => row.tenantId === tenantId && row.entityId === fullHistoryScope.entityId
        && row.isin === history.isin && row.currency === "INR" && row.portfolioId === fullHistoryScope.portfolioId
        && row.contractNoteImportId && row.action === action && row.tradeDate === date
        && !row.correctionOfTransactionId && !row.reversalOfTransactionId);
      const repeatedId = `reviewed-screenshot:${history.key}:${index}`;
      const existingReceipt = rows.find(row => row.id === repeatedId);
      const matching = candidates[0] ? [candidates[0]] : fills.length
        && fills.reduce((sum, row) => sum + row.quantity, 0) === quantity
        && Math.abs(fills.reduce((sum, row) => sum + Number(row.amount), 0) - amount) < 2000
        ? fills : existingReceipt ? [existingReceipt] : [];
      const annotation = {
        isin: history.isin, appliedHoldingId: history.holdingIds[0], portfolioType: history.portfolioType,
        reviewedScreenshotHistory: history.key, reviewedScreenshotOrdinal: index,
        positionLinkBlocked: false, positionLinkSourceMissing: false,
        notes: history.key === virtualGalaxyHistory.key
          ? "User-confirmed full history: purchase cash derived from supplied shares × unit price; original broker sale settlements retained."
          : "User-supplied full transaction screenshot history. Original saved cash is preserved where available.",
      };
      const corrected = matching.some(original => rows.some(row =>
        row.correctionOfTransactionId === original.id || row.reversalOfTransactionId === original.id));
      if (corrected) {
        matching.forEach(row => links.set(row.id, { positionLinkBlocked: true,
          positionLinkReason: "Reviewed screenshot evidence has a later correction; explicit review is required." }));
        return;
      }
      if (matching.length) matching.forEach(row => {
        used.add(row.id); links.set(row.id, annotation);
      });
      else added.push({
        id: repeatedId, tenantId, entityId: fullHistoryScope.entityId, entityName: "Ashok Hiremath",
        portfolioId: fullHistoryScope.portfolioId, name: history.name, currency: "INR",
        action, tradeDate: date, quantity, amount, price: action === "DIVIDEND" ? 0 : amount / quantity,
        entryMode: "HISTORY_ONLY", assetType: "equity",
        sourceReference: history.key === virtualGalaxyHistory.key ? "USER_CONFIRMED_HISTORY" : "USER_REVIEWED_SCREENSHOT",
        ...(history.key === virtualGalaxyHistory.key ? { evidenceJson: {
          source: "USER_CONFIRMED_HISTORY", cashBasis: "REPORTED_UNIT_PRICE", quantity,
          reportedPrice: amount / quantity, separateChargesSupplied: false,
        } } : {}),
        correctionOfTransactionId: null, reversalOfTransactionId: null, createdAt: new Date("2026-10-10T00:00:00Z"),
        ...annotation,
      } as unknown as T);
    });
  }
  return [...rows.map(row => {
    if (links.has(row.id)) return { ...row, ...links.get(row.id), notes: row.notes ?? links.get(row.id).notes };
    if (row.tenantId === tenantId && row.entityId === fullHistoryScope.entityId
      && row.portfolioId === fullHistoryScope.portfolioId && row.isin === "INE934C01018"
      && row.contractNoteImportId === "7752638f-0243-4516-aaef-7ffe97343d8a") return {
      ...row, positionLinkBlocked: true, positionLinkHistorical: true,
      positionHistoryKey: "unmatched-broker:agarwal-ashok:2025-07-15",
      positionLinkReason: "The 2,200-share broker sale is absent from the supplied 188-share history. Preserved separately pending owner/opening-history review.",
    };
    return row;
  }), ...added];
}

export function reviewedFullHistoryMutationBlocked(row: Record<string, any>, kind: string) {
  if (row.tenantId !== fullHistoryScope.tenantId) return false;
  if (String(row.id || "").startsWith("reviewed-screenshot:") || row.reviewedScreenshotHistory) return true;
  return row.entityId === fullHistoryScope.entityId && row.currency === "INR"
    && row.portfolioId === fullHistoryScope.portfolioId
    && reviewedFullStockHistories.some(history => (history.holdingIds.includes(row.appliedHoldingId)
      || row.isin === history.isin) && (kind !== "create" || row.tradeDate <= "2026-10-10"));
}

/** Promoter cash-flow consumers use the same recorded trade evidence, without merging it into IIFL. */
export function reviewedPromoterCashFlows(ledger: Record<string, any>[], existing: Record<string, any>[], tenantId: string) {
  if (tenantId !== fullHistoryScope.tenantId) return existing;
  const flows = ledger.filter(row => row.reviewedScreenshotHistory === "astec-promoter")
    .map(row => ({
      id: row.id, tenantId, assetClass: "PROMOTER", assetId: reviewedFullStockHistories[0].holdingIds[0],
      entityId: fullHistoryScope.entityId, date: row.tradeDate, amount: row.amount, currency: "INR",
      type: row.action === "BUY" ? "INVESTMENT" : row.action === "SELL" ? "WITHDRAWAL" : "DIVIDEND",
      sourceReference: "USER_REVIEWED_SCREENSHOT", notes: row.notes, createdAt: row.createdAt,
    }));
  const consumed = new Set<number>();
  return [...existing, ...flows.filter(flow => {
    const index = existing.findIndex((row, index) => !consumed.has(index) && (row.id === flow.id
      || row.assetId === flow.assetId && row.date === flow.date && row.type === flow.type && row.amount === flow.amount));
    if (index < 0) return true;
    consumed.add(index); return false;
  })];
}
