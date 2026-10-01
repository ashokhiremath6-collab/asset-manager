import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  assetValuationObservations,
  contractNoteImports,
  entities,
  equityLineHoldings,
  holdingCorrections,
  manualAssetCashFlows,
  tradeTransactions,
} from "@shared/schema";
import {
  applyHoldingCorrectionOverlay,
  applyIiflOwnershipCorrection,
  createIiflOwnershipCorrectionStore,
  iiflOwnershipCorrectionApplyRequestSchema,
  iiflOwnershipCorrectionPreviewRequestSchema,
  previewIiflOwnershipCorrection,
  registerHoldingCorrectionRoutes,
  type IiflOwnershipCorrectionStore,
} from "./holding-corrections";

type FixtureHolding = Record<string, any> & { id: string; tenantId: string; bucket: string };

class HoldingStoreSpy implements IiflOwnershipCorrectionStore {
  entities: Array<{ id: string; name: string; tenantId: string | null }>;
  holdings: FixtureHolding[];
  correctionHistory = new Map<string, Array<{ version: number; afterValues: unknown }>>();
  boundHistory = new Set<string>();
  appended: Array<Record<string, unknown>> = [];
  locks: string[] = [];

  constructor(input: {
    entities?: Array<{ id: string; name: string; tenantId: string | null }>;
    holdings?: FixtureHolding[];
  } = {}) {
    this.entities = input.entities || [
      { id: "owner-a", name: "Owner A", tenantId: "tenant-a" },
      { id: "owner-b", name: "Owner B", tenantId: "tenant-a" },
      { id: "foreign-owner", name: "Foreign Owner", tenantId: "tenant-b" },
    ];
    this.holdings = input.holdings || [
      {
        id: "holding-1", tenantId: "tenant-a", bucket: "IIFL", name: "Reviewed instrument",
        entityName: "Owner A", currentValue: 12345.67, purchaseValue: 9876.54,
        purchaseDate: "2020-02-03", quantity: 12.5, avgCost: 790.123,
        source: "IIFL Statement", notes: "Original notes",
      },
    ];
  }

  async lockBook(_tenantId: string) { this.locks.push("book"); }
  async lockHolding(_tenantId: string, holdingId: string) { this.locks.push(`holding:${holdingId}`); }
  async lockHistory(_tenantId: string, holdingId: string) { this.locks.push(`history:${holdingId}`); }
  async getEntities(_tenantId: string) { return this.entities; }
  async getHolding(tenantId: string, holdingId: string) {
    return this.holdings.find(row => row.id === holdingId && row.tenantId === tenantId);
  }
  async getCorrections(_tenantId: string, holdingId: string) {
    return this.correctionHistory.get(holdingId) || [];
  }
  async hasBoundHistory(_tenantId: string, holdingId: string) { return this.boundHistory.has(holdingId); }
  async appendCorrection(values: Record<string, unknown>) { this.appended.push(values); }
}

test("IIFL owner preview is read-only and reports the reviewed effective values", async () => {
  const store = new HoldingStoreSpy();
  store.correctionHistory.set("holding-1", [{
    version: 1,
    afterValues: { notes: "Latest audited note", currentValue: 13579.24 },
  }]);

  const preview = await previewIiflOwnershipCorrection(store, "tenant-a", {
    holdingIds: ["holding-1"], targetEntityId: "owner-b",
  });

  assert.deepEqual(preview.targetOwner, { id: "owner-b", name: "Owner B" });
  assert.deepEqual(preview.rows, [{
    id: "holding-1",
    name: "Reviewed instrument",
    fromOwner: "Owner A",
    toOwner: "Owner B",
    expectedVersion: "1",
    currentValue: 13579.24,
    purchaseValue: 9876.54,
    purchaseDate: "2020-02-03",
  }]);
  assert.equal(store.appended.length, 0);
});

test("IIFL owner apply appends only the entity delta and preserves all source and earlier overlay fields", async () => {
  const store = new HoldingStoreSpy();
  store.correctionHistory.set("holding-1", [{
    version: 1,
    afterValues: { notes: "Latest audited note", currentValue: 13579.24 },
  }]);
  const original = { ...store.holdings[0] };

  const result = await applyIiflOwnershipCorrection(store, "tenant-a", "actor-1", {
    holdingIds: ["holding-1"],
    targetEntityId: "owner-b",
    reason: "Reviewed ownership correction",
    expectedVersions: { "holding-1": "1" },
  });

  assert.deepEqual(result, { updated: 1, holdingIds: ["holding-1"] });
  assert.equal(store.appended.length, 1);
  const correction = store.appended[0];
  assert.equal(correction.holdingFamily, "equity_line");
  assert.equal(correction.correctionMode, "OVERLAY");
  assert.equal(correction.version, 2);
  assert.deepEqual(correction.afterValues, { entityName: "Owner B" });
  assert.deepEqual(correction.beforeValues, {
    ...original,
    notes: "Latest audited note",
    currentValue: 13579.24,
  });

  const effective = applyHoldingCorrectionOverlay(
    original,
    [
      ...(store.correctionHistory.get("holding-1") || []),
      { afterValues: correction.afterValues },
    ],
    "equity_line",
  );
  assert.equal(effective.entityName, "Owner B");
  assert.equal(effective.quantity, original.quantity);
  assert.equal(effective.avgCost, original.avgCost);
  assert.equal(effective.purchaseValue, original.purchaseValue);
  assert.equal(effective.currentValue, 13579.24);
  assert.equal(effective.purchaseDate, original.purchaseDate);
  assert.equal(effective.notes, "Latest audited note");
});

test("IIFL owner apply checks every expected version before appending any audit row", async () => {
  const store = new HoldingStoreSpy({
    holdings: [
      { id: "holding-1", tenantId: "tenant-a", bucket: "IIFL", name: "First", entityName: "Owner A" },
      { id: "holding-2", tenantId: "tenant-a", bucket: "IIFL", name: "Second", entityName: "Owner A" },
    ],
  });
  store.correctionHistory.set("holding-2", [{ version: 2, afterValues: { notes: "existing" } }]);

  await assert.rejects(
    applyIiflOwnershipCorrection(store, "tenant-a", "actor-1", {
      holdingIds: ["holding-1", "holding-2"],
      targetEntityId: "owner-b",
      reason: "Reviewed ownership correction",
      expectedVersions: { "holding-1": "0", "holding-2": "1" },
    }),
    /changed since preview/,
  );
  assert.equal(store.appended.length, 0);
});

test("IIFL owner apply rejects missing or extra expected-version IDs without writes", async () => {
  const store = new HoldingStoreSpy();
  await assert.rejects(
    applyIiflOwnershipCorrection(store, "tenant-a", "actor-1", {
      holdingIds: ["holding-1"],
      targetEntityId: "owner-b",
      reason: "Reviewed ownership correction",
      expectedVersions: { "holding-1": "0", extra: "0" },
    }),
    /match the selected holding IDs exactly/,
  );
  assert.equal(store.appended.length, 0);
});

test("IIFL owner correction enforces tenant ownership and rejects ambiguous target entity names", async () => {
  const store = new HoldingStoreSpy();
  await assert.rejects(
    previewIiflOwnershipCorrection(store, "tenant-a", {
      holdingIds: ["holding-1"], targetEntityId: "foreign-owner",
    }),
    /Choose an entity in this workspace/,
  );
  await assert.rejects(
    previewIiflOwnershipCorrection(store, "tenant-a", {
      holdingIds: ["foreign-holding"], targetEntityId: "owner-b",
    }),
    /not found in this workspace/,
  );

  store.entities.push({ id: "owner-b-duplicate", name: "  owner   b ", tenantId: "tenant-a" });
  await assert.rejects(
    previewIiflOwnershipCorrection(store, "tenant-a", {
      holdingIds: ["holding-1"], targetEntityId: "owner-b",
    }),
    /target owner name is ambiguous/,
  );
  assert.equal(store.appended.length, 0);
});

test("IIFL owner correction rejects manual rows and holdings with bound history", async () => {
  const manual = new HoldingStoreSpy({
    holdings: [{ id: "manual", tenantId: "tenant-a", bucket: "IIFL", name: "Manual", source: "MANUAL" }],
  });
  await assert.rejects(
    previewIiflOwnershipCorrection(manual, "tenant-a", {
      holdingIds: ["manual"], targetEntityId: "owner-b",
    }),
    /Manual IIFL holdings cannot be reassigned/,
  );

  const ledger = new HoldingStoreSpy();
  ledger.boundHistory.add("holding-1");
  await assert.rejects(
    previewIiflOwnershipCorrection(ledger, "tenant-a", {
      holdingIds: ["holding-1"], targetEntityId: "owner-b",
    }),
    /IIFL book history exists/,
  );
  assert.equal(ledger.appended.length, 0);
});

test("Drizzle-backed IIFL guard rejects a null-linked HISTORY_ONLY destination trade under the shared book lock", async () => {
  const tenantId = "tenant-a";
  const holding = {
    id: "holding-1", tenantId, bucket: "IIFL", name: "Reviewed instrument",
    entityName: "Owner A", currentValue: 100, purchaseValue: 80, purchaseDate: "2020-01-01",
    source: "IIFL Statement",
  };
  const destinationKey = createHash("sha256").update(`dest:${tenantId}:IIFL`, "utf8").digest("hex");
  const historyTrade = {
    id: "trade-history-only",
    tenantId,
    destinationKey,
    entryMode: "HISTORY_ONLY",
    appliedHoldingId: null,
    entityName: "Owner A",
    name: "Reviewed instrument",
  };
  const dialect = new PgDialect();
  const executedLocks: Array<{ sql: string; params: unknown[] }> = [];
  const tradePredicates: Array<{ sql: string; params: unknown[] }> = [];
  const inserts: Array<{ table: unknown; values: unknown }> = [];

  class SelectSpy {
    table: unknown;
    condition: any;
    constructor(readonly selection?: unknown) {}
    from(table: unknown) { this.table = table; return this; }
    innerJoin() { return this; }
    where(condition: any) { this.condition = condition; return this; }
    async limit() { return this.run(); }
    async orderBy() { return this.run(); }
    then(resolve?: (value: any) => unknown, reject?: (error: unknown) => unknown) {
      return this.run().then(resolve, reject);
    }
    private async run(): Promise<any[]> {
      const rendered = this.condition ? dialect.sqlToQuery(this.condition) : { sql: "", params: [] };
      if (this.table === entities) return [
        { id: "owner-a", name: "Owner A", tenantId },
        { id: "owner-b", name: "Owner B", tenantId },
      ];
      if (this.table === equityLineHoldings) return [holding];
      if (this.table === holdingCorrections) return [];
      if (this.table === tradeTransactions) {
        tradePredicates.push(rendered);
        // The per-row appliedHoldingId probe must not match a null-linked
        // HISTORY_ONLY row. The book destination probe must match it.
        if (rendered.sql.includes('"destination_key"') && rendered.params.includes(destinationKey)) {
          return [historyTrade];
        }
        return [];
      }
      if (this.table === contractNoteImports
        || this.table === manualAssetCashFlows
        || this.table === assetValuationObservations) return [];
      return [];
    }
  }

  const tx = {
    select: (selection?: unknown) => new SelectSpy(selection),
    execute: async (statement: any) => { executedLocks.push(dialect.sqlToQuery(statement)); },
    insert: (table: unknown) => ({
      values: async (values: unknown) => { inserts.push({ table, values }); return []; },
    }),
  };
  const store = createIiflOwnershipCorrectionStore(tx);

  await assert.rejects(
    applyIiflOwnershipCorrection(store, tenantId, "actor-1", {
      holdingIds: ["holding-1"],
      targetEntityId: "owner-b",
      reason: "Reviewed ownership correction",
      expectedVersions: { "holding-1": "0" },
    }),
    /IIFL book history exists/,
  );

  assert.equal(inserts.length, 0);
  assert.ok(executedLocks[0]?.params.includes(`contract-note:${tenantId}:IIFL`));
  assert.ok(tradePredicates.some(predicate =>
    predicate.sql.includes('"destination_key"') && predicate.params.includes(destinationKey)));
  assert.equal(historyTrade.appliedHoldingId, null);
  assert.equal(historyTrade.entryMode, "HISTORY_ONLY");
});

test("IIFL ownership selection uses the source bucket, not family or title-like text", async () => {
  const store = new HoldingStoreSpy({
    holdings: [{
      id: "not-iifl", tenantId: "tenant-a", bucket: "PROMOTER",
      name: "Group total IIFL investments", entityName: "Owner A",
    }],
  });
  await assert.rejects(
    previewIiflOwnershipCorrection(store, "tenant-a", {
      holdingIds: ["not-iifl"], targetEntityId: "owner-b",
    }),
    /not found in this workspace/,
  );
  assert.equal(store.appended.length, 0);
});

test("IIFL ownership request DTOs are strict and require exact selected IDs", () => {
  assert.equal(iiflOwnershipCorrectionPreviewRequestSchema.safeParse({
    holdingIds: ["a"], targetEntityId: "owner", reason: "Reviewed",
  }).success, true);
  assert.equal(iiflOwnershipCorrectionPreviewRequestSchema.safeParse({
    holdingIds: ["a", "a"], targetEntityId: "owner", reason: "Reviewed",
  }).success, false);
  assert.equal(iiflOwnershipCorrectionPreviewRequestSchema.safeParse({
    holdingIds: ["a"], targetEntityId: "owner", reason: "Reviewed", tenantId: "other",
  }).success, false);
  assert.equal(iiflOwnershipCorrectionApplyRequestSchema.safeParse({
    holdingIds: ["a"], targetEntityId: "owner", reason: "Reviewed",
    expectedVersions: { a: "0" },
  }).success, true);
  assert.equal(iiflOwnershipCorrectionApplyRequestSchema.safeParse({
    holdingIds: ["a"], targetEntityId: "owner", reason: "Reviewed",
    expectedVersions: { a: "0", b: "0" },
  }).success, true); // The service rejects the mismatched key set before any insert.
});

test("holding correction route registration includes both authenticated IIFL batch endpoints", () => {
  const registered: Array<{ method: string; path: string; handler: Function }> = [];
  const app = {
    get(path: string, handler: Function) { registered.push({ method: "GET", path, handler }); },
    post(path: string, handler: Function) { registered.push({ method: "POST", path, handler }); },
  };

  registerHoldingCorrectionRoutes(app as any);
  assert.ok(registered.some(route => route.method === "POST"
    && route.path === "/api/iifl-investments/ownership-corrections/preview"));
  assert.ok(registered.some(route => route.method === "POST"
    && route.path === "/api/iifl-investments/ownership-corrections/apply"));
});