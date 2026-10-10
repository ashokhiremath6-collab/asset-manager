// Explicitly approved baselines. These are protection metadata, not new
// financial transactions. A later audited lock receipt supersedes them.
import { reviewedShivalikHistoryProtection } from "./reviewed-shivalik-history-protection";
import { reviewedIrbHistoryProtection } from "./reviewed-irb-history";
import { reviewedArtemisHistoryProtection } from "./reviewed-artemis-history";

export const reviewedStockHistoryProtection = [
  {
    entityId: "385d6231-c13c-476c-85b1-5e5035137e62",
    positionId: "0939d54d-4334-4694-a0e9-3484b8e8fc70",
    baseline: {
      quantity: 540, purchaseValue: 215100, purchaseDate: "03-08-2026",
      accountId: "18536078", securityId: "be6b29cf-ecbc-4be2-abd9-088059bf2b89",
      isin: null, ticker: null, companyName: "Sealmatic India Ltd",
      reviewedEvidenceIsin: "INE0O4601016",
    },
    transactions: [{
      id: "5674b7f3-494b-4049-b825-7e733bb80da3", name: "Sealmatic India Ltd",
      action: "BUY", tradeDate: "2026-08-03", quantity: 540, price: 398.73, amount: 215314.2,
      entryMode: "HISTORY_ONLY", appliedSnapshotId: "bbb81404-eb2f-49fe-89bb-b877fce53444",
      correctionOfTransactionId: null, reversalOfTransactionId: null,
    }],
    retiredTransactionIds: [
      "84ad25aa-bd7c-4cf0-b3f3-3a26695f6f8c", "f182ddc5-70a6-4b27-ac57-b48a121b0ba0",
    ],
  },
  {
    entityId: "d084b7a2-da10-4648-9469-df199d14ebf9",
    positionId: "ecff90e7-14f0-48d2-a77f-e44f5a5fea5b",
    baseline: {
      quantity: 37352, purchaseValue: 135699816, purchaseDate: "2024-04-01",
      accountId: null, securityId: "ad8f2f07-e147-441e-bf8e-cadd7c797a25",
      isin: null, ticker: null, companyName: "Dr Agarwals Eye Hospital Ltd.",
    },
    transactions: [
      {
        id: "a47af264-9744-4801-be95-132eeedfe11b", name: "Dr Agarwals Eye Hospital Ltd.",
        action: "BUY", tradeDate: "2022-10-19", quantity: 36502, price: 800, amount: 29201600,
        entryMode: "HISTORY_ONLY", appliedSnapshotId: "b1d16579-db51-4352-911c-80b988231674",
        correctionOfTransactionId: null, reversalOfTransactionId: null,
      },
      {
        id: "e91c59ef-af5a-413c-8d0d-cd40f59edc0e", name: "Dr Agarwals Eye Hospital Ltd.",
        action: "BUY", tradeDate: "2022-10-19", quantity: 850, price: 779.63, amount: 662685.5,
        entryMode: "HISTORY_ONLY", appliedSnapshotId: "b1d16579-db51-4352-911c-80b988231674",
        correctionOfTransactionId: "a95edd1a-8e45-44af-8ac4-548538340b54", reversalOfTransactionId: null,
      },
    ],
    retiredTransactionIds: [
      "f190598a-9394-41d5-8ae1-93a246b8bff1", "59077ddd-db61-4ea0-8f26-73d831e8f72c",
      "90faf17f-0091-4457-94c7-3906984b3125", "a95edd1a-8e45-44af-8ac4-548538340b54",
    ],
  },
  reviewedShivalikHistoryProtection,
  reviewedIrbHistoryProtection,
  reviewedArtemisHistoryProtection,
];
export const reviewedStockProtectionScope = {
  tenantId: "e873be72-912d-4be9-adb8-79667d3b0c55",
  portfolioId: "c74a73a1-7f38-4fcb-b8a5-8dcb4975dcfe", currency: "INR",
  throughDate: "2026-10-10", confirmedAt: "2026-10-10T00:00:00+05:30",
};
