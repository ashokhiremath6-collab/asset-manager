/**
 * Unit tests for the pure MF reconciliation helpers.
 * Run with: npx tsx --test server/mfReconciliation.test.ts
 *
 * Covers:
 *   - normalizePan / normalizeNameForMatch
 *   - sourceKey / holdingKey normalisation
 *   - classifySourceDuplicates — A pure-helper for source-level duplicate detection
 *   - extractHoldingIsin multi-source priority
 *   - computeEntityMatch — PAN/name/alias/conflict/none
 *   - toEntityMatchResult UI contract shape
 *   - compareSourceToCurrentHoldings — all status paths + precedence rules
 *   - buildComparisonEvidence — shape validation
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  computeEntityMatch,
  toEntityMatchResult,
  classifySourceDuplicates,
  compareSourceToCurrentHoldings,
  buildComparisonEvidence,
  extractHoldingIsin,
  sourceKey,
  positionIdentityLockKey,
  investmentIdentityWriteLockKey,
  parseReconciliationDateMs,
  evaluateSourceDateFreshness,
  holdingKey,
  normalizePan,
  normalizeNameForMatch,
  normalizeSchemeNameForSuggestion,
  candidateMatchReasons,
  compareSourceToCurrentDebtFunds,
  deriveDebtInvestedAmount,
  normalizeDematClientId,
  holdingDematClientId,
  compareDematSourceToCurrentHoldings,
  classifyDematSourceDuplicates,
  UNITS_TOLERANCE,
  VALUE_TOLERANCE,
  type EntityRecord,
  type AliasRecord,
  type CurrentHolding,
  type ComparisonResult,
} from "./mf-reconciliation";
import {
  assertItemDestinationFromLookup,
  buildReconciliationTally,
  buildReconciliationBlockers,
  cacheCasSession,
  computeFileHash,
  getCasSession,
  reconciliationRunLockKey,
  requiredReconciliationInputs,
} from "./mf-reconciliation-routes";
import type { AmfiReconciliationLookup } from "./mf-data";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeHolding(
  id: string,
  portfolioId: string,
  entityId: string | null,
  isin: string,
  accountId: string | null,
  quantity: number,
  currentValue: number,
): CurrentHolding {
  return {
    id,
    portfolioId,
    snapshotId: `snap-${portfolioId}`,
    entityId,
    isin,
    accountId,
    quantity,
    currentValue,
  };
}

// ─── normalizePan ─────────────────────────────────────────────────────────────

test("normalizePan trims and uppercases", () => {
  assert.equal(normalizePan("  aactc5455d  "), "AACTC5455D");
  assert.equal(normalizePan(null), "");
  assert.equal(normalizePan(undefined), "");
  assert.equal(normalizePan(""), "");
});

// ─── normalizeNameForMatch ────────────────────────────────────────────────────

test("normalizeNameForMatch collapses whitespace and uppercases", () => {
  assert.equal(normalizeNameForMatch("  Rahul  Sharma  "), "RAHUL SHARMA");
  assert.equal(normalizeNameForMatch(null), "");
});

test("candidate scheme normalization ignores non-authoritative plan labels", () => {
  assert.equal(
    normalizeSchemeNameForSuggestion(" Axis   Short-Term Fund - Direct Growth Plan "),
    normalizeSchemeNameForSuggestion("AXIS SHORT TERM FUND REGULAR IDCW"),
  );
});

test("candidate suggestions explain name and close-unit signals without identity", () => {
  assert.deepEqual(
    candidateMatchReasons("Axis Short Term Fund Direct Growth", 100, "AXIS SHORT-TERM FUND REGULAR", 100.5),
    ["normalized_scheme_name", "close_units"],
  );
  assert.deepEqual(candidateMatchReasons("Unrelated fund", 100, "Other fund", 150), []);
});

test("exact debt identities compare by entity and normal tolerances", () => {
  const funds = [{ id: "d1", entityId: "e1", sourceIsin: ISIN, sourceFolio: FOLIO, units: 100, currentValue: 5000 }];
  assert.equal(compareSourceToCurrentDebtFunds(ISIN, FOLIO, 100, 5000, "e1", funds), "MATCHED");
  assert.equal(compareSourceToCurrentDebtFunds(ISIN, FOLIO, 101, 5000, "e1", funds), "DIFFERENT");
  assert.equal(compareSourceToCurrentDebtFunds(ISIN, FOLIO, 100, 5000, "e2", funds), "ENTITY_CONFLICT");
  assert.equal(compareSourceToCurrentDebtFunds(ISIN.toLowerCase(), ` ${FOLIO} `, 100, 5000, "e1", funds), "MATCHED");
});

test("debt invested amount never treats average cost as total", () => {
  assert.equal(deriveDebtInvestedAmount(900, 10, 100, 0), 900);
  assert.equal(deriveDebtInvestedAmount(null, 10, 100, 0), 1000);
  assert.equal(deriveDebtInvestedAmount(null, 10, null, 777), 777);
});

// ─── sourceKey ───────────────────────────────────────────────────────────────

test("sourceKey normalises ISIN and folio", () => {
  assert.equal(sourceKey("INF200K01RR0", "1234/56"), "INF200K01RR0::1234/56");
  assert.equal(sourceKey(" inf200k01rr0 ", " 1234/56 "), "INF200K01RR0::1234/56");
  assert.equal(sourceKey("INF200K01RR0", null), "INF200K01RR0::");
  assert.equal(sourceKey("INF200K01RR0", undefined), "INF200K01RR0::");
});

test("sourceKey is the same regardless of case", () => {
  assert.equal(sourceKey("inf200k01rr0", "1234/56"), sourceKey("INF200K01RR0", "1234/56"));
});

test("position identity lock is tenant-scoped and normalizes ISIN+folio", () => {
  assert.equal(
    positionIdentityLockKey("tenant-a", " inf200k01rr0 ", " 1234/56 "),
    positionIdentityLockKey("tenant-a", "INF200K01RR0", "1234/56"),
  );
  assert.notEqual(
    positionIdentityLockKey("tenant-a", "INF200K01RR0", "1234/56"),
    positionIdentityLockKey("tenant-b", "INF200K01RR0", "1234/56"),
  );
});

test("investment identity write lock shares the database guard namespace", () => {
  assert.equal(investmentIdentityWriteLockKey("tenant-a"), "investment-identity-write:tenant-a");
  assert.notEqual(investmentIdentityWriteLockKey("tenant-a"), investmentIdentityWriteLockKey("tenant-b"));
});

test("reconciliation identity writes take portfolio/snapshot locks before shared tenant and position locks", () => {
  const source = readFileSync("server/mf-reconciliation-routes.ts", "utf8");
  const link = source.slice(source.indexOf('if (action === "LINK_EXISTING")'), source.indexOf('if (action === "ADD_NEW" && destination === "SHORT_TERM_FUND")'));
  const sharedLock = "acquireReconciliationInvestmentIdentityLock";
  const helper = source.slice(source.indexOf(`async function ${sharedLock}`), source.indexOf("// ─── In-memory"));
  assert.ok(helper.indexOf("investmentIdentityWriteLockKey") >= 0);
  assert.ok(helper.indexOf("investmentIdentityWriteLockKey") < helper.indexOf("overlayHoldingRows"));
  assert.ok(link.indexOf(sharedLock) >= 0);
  assert.ok(link.indexOf("acquireTenantMfSnapshotWriteLock") < link.indexOf(sharedLock));
  assert.ok(link.indexOf(sharedLock) < link.indexOf("positionIdentityLockKey"));

  const apply = source.slice(source.indexOf("// ── APPLY"), source.indexOf("// ── Error handling"));
  assert.ok(apply.indexOf(sharedLock) >= 0);
  assert.ok(apply.indexOf("acquireTenantMfSnapshotWriteLock") < apply.indexOf(sharedLock));
  assert.ok(apply.indexOf(sharedLock) < apply.indexOf("positionIdentityLockKey"));
});

test("run allocation rejects public evidence bound to an older ISIN", () => {
  const item: any = {
    id: "item-1",
    sourceIsin: "INF000A01002",
    sourceFolio: "FOLIO-1",
    sourceValue: 5000,
    assignedEntityId: "entity-1",
    matchStatus: "MATCHED",
    resolution: "PENDING",
    sourceRawJson: {},
  };
  const staleLookup: AmfiReconciliationLookup = {
    status: "EXACT_ISIN",
    source: "AMFI",
    recommended: {
      schemeCode: "100001",
      schemeName: "Example Equity Fund",
      navName: "Example Equity Fund - Direct - Growth",
      isin: "INF000A01001",
      isinVariant: "GROWTH",
      category: "Equity Scheme - Large Cap Fund",
      destination: "MUTUAL_FUND",
      confidence: "EXACT",
      reasons: ["exact_isin"],
    },
    candidates: [],
    requiresConfirmation: false,
    message: "Exact",
  };

  assert.ok(requiredReconciliationInputs(item, staleLookup).includes("public_match_confirmation"));
  const tally: any = buildReconciliationTally([item], new Map([[item.id, staleLookup]]));
  assert.equal(tally.readyToConfirm, false);
  assert.equal(tally.unresolvedCount, 1);
  assert.equal(tally.unresolvedValue, 5000);
});

test("run allocation tallies every confirmed source row into equity or debt once", () => {
  const equity: any = {
    id: "equity",
    sourceIsin: "INF000A01001",
    sourceFolio: "EQ-1",
    sourceValue: 6000,
    assignedEntityId: "entity-1",
    matchStatus: "MATCHED",
    resolution: "PENDING",
    sourceRawJson: {},
  };
  const debt: any = {
    id: "debt",
    sourceIsin: "INF000A01002",
    sourceFolio: "DEBT-1",
    sourceValue: 4000,
    assignedEntityId: "entity-1",
    matchStatus: "MISSING",
    resolution: "ASSIGNED",
    sourceRawJson: {
      reconciliationDestination: "SHORT_TERM_FUND",
      publicIdentity: {
        source: "AMFI",
        isin: "INF000A01002",
        destination: "SHORT_TERM_FUND",
        confirmedAt: "2026-09-05T00:00:00.000Z",
      },
    },
  };
  const equityLookup: AmfiReconciliationLookup = {
    status: "EXACT_ISIN",
    source: "AMFI",
    recommended: {
      schemeCode: "1",
      schemeName: "Equity",
      navName: "Equity Growth",
      isin: equity.sourceIsin,
      isinVariant: "GROWTH",
      category: "Equity Scheme",
      destination: "MUTUAL_FUND",
      confidence: "EXACT",
      reasons: ["exact_isin"],
    },
    candidates: [],
    requiresConfirmation: false,
    message: "Exact",
  };
  const debtLookup: AmfiReconciliationLookup = {
    ...equityLookup,
    status: "NOT_FOUND",
    recommended: null,
    message: "Confirmed from an AMFI suggestion",
  };

  const tally: any = buildReconciliationTally(
    [equity, debt],
    new Map([[equity.id, equityLookup], [debt.id, debtLookup]]),
  );
  assert.equal(tally.sourceCount, 2);
  assert.equal(tally.sourceValue, 10000);
  assert.equal(tally.equityValue, 6000);
  assert.equal(tally.debtValue, 4000);
  assert.equal(tally.readyToConfirm, true);
});

test("run blocker projection is run-specific and exposes non-actionable blockers honestly", () => {
  const lookup: AmfiReconciliationLookup = {
    status: "EXACT_ISIN", source: "AMFI", recommended: {
      schemeCode: "1", schemeName: "Equity", navName: "Equity", isin: "INF000A01001",
      isinVariant: "GROWTH", category: "Equity Scheme", destination: "MUTUAL_FUND",
      confidence: "EXACT", reasons: ["exact_isin"],
    }, candidates: [], requiresConfirmation: false, message: "Exact",
  };
  const missingFolio: any = {
    id: "run-a-row", runId: "run-a", sourceIndex: 0, sourceSchemeName: "HSBC",
    sourceIsin: "INF000A01001", sourceFolio: null, sourceKind: "SOA",
    assignedEntityId: "entity-1", matchStatus: "MATCHED", resolution: "PENDING", sourceRawJson: {},
  };
  const ignored: any = { ...missingFolio, id: "run-b-row", runId: "run-b", sourceFolio: "F-2", resolution: "IGNORED" };
  const blockers: any[] = buildReconciliationBlockers(
    [missingFolio, ignored],
    new Map([[missingFolio.id, lookup], [ignored.id, lookup]]),
  );
  assert.deepEqual(blockers.map(blocker => blocker.runId), ["run-a", "run-b"]);
  assert.ok(blockers[0].requiredInputs.includes("folio"));
  assert.equal(blockers[0].actionable, true);
  assert.ok(blockers[1].requiredInputs.includes("ignored"));
  assert.equal(blockers[1].actionable, false);
  assert.equal(
    (buildReconciliationTally([missingFolio], new Map([[missingFolio.id, lookup]])) as any).readyToConfirm,
    false,
  );
  const readyOtherRun = {
    ...missingFolio,
    id: "run-c-row",
    runId: "run-c",
    sourceFolio: "F-3",
  };
  assert.equal(
    (buildReconciliationTally([readyOtherRun], new Map([[readyOtherRun.id, lookup]])) as any).readyToConfirm,
    true,
  );
});

test("all reconciliation mutations share one run lock and final writes reload AMFI evidence", () => {
  const source = readFileSync("server/mf-reconciliation-routes.ts", "utf8");
  assert.notEqual(
    reconciliationRunLockKey("tenant-a", "run-1"),
    reconciliationRunLockKey("tenant-b", "run-1"),
  );
  assert.match(
    source,
    /async function assertRunTallyReadyTx[\s\S]*loadAmfiLookupsForItems\(items\)[\s\S]*buildReconciliationTally/,
  );
  for (const marker of [
    "// ── CONFIRM SOURCE IDENTITY",
    "// ── ASSIGN",
    "// ── IGNORE",
    'if (action === "LINK_EXISTING")',
    'if (action === "ADD_NEW" && destination === "SHORT_TERM_FUND")',
    "// ── APPLY",
  ]) {
    const start = source.indexOf(marker);
    assert.ok(start >= 0, `missing route marker ${marker}`);
    assert.ok(
      source.slice(start, start + 9000).includes("acquireReconciliationRunLock"),
      `${marker} must acquire the run lock`,
    );
  }
});

test("the final locked destination check rejects a route changed after preflight", () => {
  const item: any = {
    id: "item-1",
    sourceIsin: "INF000A01002",
    sourceFolio: "DEBT-1",
    sourceValue: 4000,
    assignedEntityId: "entity-1",
    matchStatus: "MISSING",
    resolution: "ASSIGNED",
    sourceRawJson: {
      reconciliationDestination: "SHORT_TERM_FUND",
      publicIdentity: {
        source: "AMFI",
        isin: "INF000A01002",
        destination: "SHORT_TERM_FUND",
        confirmedAt: "2026-09-05T00:00:00.000Z",
      },
    },
  };
  const lookup: AmfiReconciliationLookup = {
    status: "NOT_FOUND",
    source: "AMFI",
    recommended: null,
    candidates: [],
    requiresConfirmation: true,
    message: "The reviewer confirmed a public AMFI candidate.",
  };

  assert.throws(
    () => assertItemDestinationFromLookup(item, "MUTUAL_FUND", lookup),
    /AMFI classifies this scheme as debt/,
  );
  assert.doesNotThrow(
    () => assertItemDestinationFromLookup(item, "SHORT_TERM_FUND", lookup),
  );
});

test("CAS parse sessions retain the exact source PDF until the durable run is created", () => {
  const fileData = Buffer.from("%PDF-1.7 source evidence");
  const sessionId = cacheCasSession(
    "tenant-a",
    "user-a",
    { mutualFunds: { folios: [] } } as any,
    computeFileHash(fileData),
    "mf-central.pdf",
    "application/pdf",
    fileData,
  );
  const session = getCasSession(sessionId);
  assert.ok(session);
  assert.equal(session.fileName, "mf-central.pdf");
  assert.equal(session.mimeType, "application/pdf");
  assert.deepEqual(session.fileData, fileData);
});

test("MF Central source documents are tenant-scoped, immutable, and downloadable", () => {
  const schemaSource = readFileSync("shared/schema.ts", "utf8");
  const routeSource = readFileSync("server/mf-reconciliation-routes.ts", "utf8");
  const rlsSource = readFileSync("scripts/applyRlsPolicies.ts", "utf8");
  const table = schemaSource.slice(
    schemaSource.indexOf('pgTable("mf_reconciliation_documents"'),
    schemaSource.indexOf("// One item per source folio row"),
  );
  assert.match(table, /tenantId: varchar\("tenant_id"\)\.notNull\(\)/);
  assert.match(table, /fileData: bytea\("file_data"\)\.notNull\(\)/);
  assert.match(table, /uniqueIndex\("uq_mf_recon_documents_run"\)/);

  assert.match(routeSource, /tx\.insert\(mfReconciliationDocuments\)[\s\S]*runId: r\.id[\s\S]*fileData: session\.fileData/);
  assert.match(routeSource, /\/api\/mf-reconciliations\/:id\/document[\s\S]*eq\(mfReconciliationDocuments\.tenantId, tenantId\)/);
  assert.match(routeSource, /res\.setHeader\("Content-Type", "application\/pdf"\)/);
  assert.match(routeSource, /res\.setHeader\("X-Content-Type-Options", "nosniff"\)/);
  assert.match(routeSource, /sourceDocumentRestored[\s\S]*onConflictDoNothing/);

  assert.match(rlsSource, /mf_reconciliation_documents_select_policy/);
  assert.match(rlsSource, /mf_reconciliation_documents_insert_policy/);
  assert.match(rlsSource, /ALTER TABLE mf_reconciliation_documents FORCE ROW LEVEL SECURITY/);
  assert.doesNotMatch(rlsSource, /CREATE POLICY mf_reconciliation_documents_(update|delete)_policy/);
});

test("reconciliation date parsing accepts ISO and statement dates", () => {
  assert.equal(
    parseReconciliationDateMs("2026-08-04"),
    parseReconciliationDateMs("04-Aug-2026"),
  );
  assert.equal(parseReconciliationDateMs("not-a-date"), null);
  assert.equal(parseReconciliationDateMs("2026-02-30"), null);
  assert.equal(parseReconciliationDateMs("31-Feb-2026"), null);
  assert.equal(parseReconciliationDateMs("08/04/2026"), null);
});

test("source date freshness rejects older or unknown CAS dates", () => {
  assert.deepEqual(
    evaluateSourceDateFreshness("03-Aug-2026", ["04-Aug-2026"]),
    { ok: false, reason: "SOURCE_IS_STALE", latestCurrentDate: "04-Aug-2026" },
  );
  assert.deepEqual(
    evaluateSourceDateFreshness(null, ["04-Aug-2026"]),
    { ok: false, reason: "SOURCE_DATE_MISSING" },
  );
  assert.deepEqual(
    evaluateSourceDateFreshness("04-Aug-2026", ["bad-date"]),
    { ok: false, reason: "CURRENT_DATE_INVALID", latestCurrentDate: "bad-date" },
  );
});

test("source date freshness allows equal, newer, and first snapshots", () => {
  assert.deepEqual(evaluateSourceDateFreshness("04-Aug-2026", ["04-Aug-2026"]), { ok: true });
  assert.deepEqual(evaluateSourceDateFreshness("05-Aug-2026", ["04-Aug-2026"]), { ok: true });
  assert.deepEqual(evaluateSourceDateFreshness("04-Aug-2026", []), { ok: true });
});

// ─── holdingKey ──────────────────────────────────────────────────────────────

test("holdingKey matches sourceKey for same isin+folio", () => {
  assert.equal(sourceKey("INF200K01RR0", "1234/56"), holdingKey("inf200k01rr0", " 1234/56 "));
});

test("demat client identities require a DP-qualified custody account", () => {
  assert.equal(normalizeDematClientId(" 00-123 456 "), "00123456");
  assert.equal(holdingDematClientId({
    ...makeHolding("h1", "p1", "e1", ISIN, "IN301234:00123456", 100, 5000),
    custodySource: "NSDL_CDSL_CAS",
  }), "00123456");
  assert.equal(holdingDematClientId({
    ...makeHolding("h1", "p1", "e1", ISIN, "00123456", 100, 5000),
    custodySource: "NSDL_CDSL_CAS",
  }), null);
  assert.equal(holdingDematClientId(
    makeHolding("h1", "p1", "e1", ISIN, "IN301234:00123456", 100, 5000),
  ), null);
});

test("demat rows match only one exact client account and ISIN", () => {
  const exact = {
    ...makeHolding("h1", "p1", "e1", ISIN, "IN301234:00123456", 100, 5000),
    custodySource: "NSDL_CDSL_CAS" as const,
  };
  assert.equal(
    compareDematSourceToCurrentHoldings(ISIN, "00123456", 100, 5000, [exact]).status,
    "MATCHED",
  );
  assert.equal(
    compareDematSourceToCurrentHoldings(ISIN, "00123456", 101, 5000, [exact]).status,
    "DIFFERENT",
  );
  assert.equal(
    compareDematSourceToCurrentHoldings("INF200K01SS0", "00123456", 100, 5000, [exact]).status,
    "MISSING",
  );
  const collision = {
    ...makeHolding("h2", "p2", "e2", ISIN, "IN309999:00123456", 100, 5000),
    custodySource: "NSDL_CDSL_CAS" as const,
  };
  assert.equal(
    compareDematSourceToCurrentHoldings(ISIN, "00123456", 100, 5000, [exact, collision]).status,
    "ENTITY_CONFLICT",
  );
});

test("manual lookalike custody strings cannot automatically verify a demat row", () => {
  const lookalike = makeHolding("h1", "p1", "e1", ISIN, "IN301234:00123456", 100, 5000);
  const result = compareDematSourceToCurrentHoldings(
    ISIN, "00123456", 100, 5000, [lookalike],
  );
  assert.equal(result.status, "MISSING");
  assert.equal(result.matchedHoldings.length, 0);
});

test("an empty trusted account with the same client ID blocks automatic verification", () => {
  const matchingHolding = {
    ...makeHolding("h1", "p1", "e1", ISIN, "IN301234:00123456", 100, 5000),
    custodySource: "NSDL_CDSL_CAS" as const,
  };
  const emptyCollidingAccount: CurrentHolding = {
    id: "custody-account:p2",
    portfolioId: "p2",
    snapshotId: "",
    entityId: "e2",
    isin: null,
    accountId: "IN309999:00123456",
    custodySource: "NSDL_CDSL_CAS",
    isCustodyAccountIdentity: true,
    quantity: null,
    currentValue: null,
  };
  const result = compareDematSourceToCurrentHoldings(
    ISIN, "00123456", 100, 5000, [matchingHolding, emptyCollidingAccount],
  );
  assert.equal(result.status, "ENTITY_CONFLICT");
  assert.equal(result.matchedHoldings.length, 0);
});

test("custody authority is bound to the server-owned CAS parse session", () => {
  const source = readFileSync("server/routes.ts", "utf8");
  const importRoute = source.slice(
    source.indexOf('app.post("/api/cas/import"'),
    source.indexOf('app.post("/api/cas/import"', source.indexOf('app.post("/api/cas/import"') + 1),
  );
  assert.match(importRoute, /getCasSession\(reconciliationSessionId\)/);
  assert.match(importRoute, /session\.tenantId !== tenantId \|\| session\.userId !== userId/);
  assert.match(importRoute, /session\.result\.dpAccounts/);
  assert.match(importRoute, /\.\.\.source,/);
  assert.match(importRoute, /custodyEvidenceHash = session\.fileHash/);
});

test("demat duplicate detection uses the same normalized client identity as matching", () => {
  const duplicates = classifyDematSourceDuplicates([
    { isin: ISIN, clientId: "00123456" },
    { isin: ISIN.toLowerCase(), clientId: "001-23 456" },
  ]);
  assert.deepEqual(duplicates.get(0), [1]);
  assert.deepEqual(duplicates.get(1), [0]);
});

test("demat rows are tallied separately and cannot be allocated as folio funds", () => {
  const demat: any = {
    id: "demat", sourceKind: "DEMAT", sourceIsin: ISIN,
    sourceDematClientId: "00123456", sourceValue: 5000,
    matchStatus: "MATCHED", resolution: "PENDING", sourceRawJson: {},
  };
  const tally: any = buildReconciliationTally([demat], new Map());
  assert.equal(tally.dematCount, 1);
  assert.equal(tally.dematValue, 5000);
  assert.equal(tally.equityCount, 0);
  assert.equal(tally.debtCount, 0);
  assert.equal(tally.readyToConfirm, true);
});

test("same-file re-upload upgrades legacy runs with auditable demat items", () => {
  const source = readFileSync("server/mf-reconciliation-routes.ts", "utf8");
  const duplicateRecovery = source.slice(
    source.indexOf('if (err?.code === "DUPLICATE_FILE")'),
    source.indexOf('if (err?.code === "23505")'),
  );
  assert.match(duplicateRecovery, /!existingItems\.some\(item => item\.sourceKind === "DEMAT"\)/);
  assert.match(duplicateRecovery, /buildDematItemInserts/);
  assert.match(duplicateRecovery, /action: "AUTO_VERIFY_DEMAT"/);
  assert.match(duplicateRecovery, /refreshRunStatusTx/);
});

// ─── classifySourceDuplicates ────────────────────────────────────────────────

test("classifySourceDuplicates: empty list → empty map", () => {
  const result = classifySourceDuplicates([]);
  assert.equal(result.size, 0);
});

test("classifySourceDuplicates: all unique → empty map", () => {
  const folios = [
    { isin: "INF200K01RR0", folioNo: "111" },
    { isin: "INF200K01SS0", folioNo: "222" },
    { isin: "INF200K01TT0", folioNo: "333" },
  ];
  const result = classifySourceDuplicates(folios);
  assert.equal(result.size, 0);
});

test("classifySourceDuplicates: two rows with same ISIN+folio → both flagged", () => {
  const folios = [
    { isin: "INF200K01RR0", folioNo: "111" },
    { isin: "INF200K01RR0", folioNo: "111" },
    { isin: "INF200K01SS0", folioNo: "222" },
  ];
  const result = classifySourceDuplicates(folios);
  assert.equal(result.size, 2);
  assert.deepEqual(result.get(0), [1]);
  assert.deepEqual(result.get(1), [0]);
  assert.equal(result.get(2), undefined);
});

test("classifySourceDuplicates: three rows with same key → all three flagged with correct 'other' indexes", () => {
  const folios = [
    { isin: "INF200K01RR0", folioNo: "111" },
    { isin: "INF200K01RR0", folioNo: "111" },
    { isin: "INF200K01RR0", folioNo: "111" },
  ];
  const result = classifySourceDuplicates(folios);
  assert.equal(result.size, 3);
  assert.deepEqual(result.get(0), [1, 2]);
  assert.deepEqual(result.get(1), [0, 2]);
  assert.deepEqual(result.get(2), [0, 1]);
});

test("classifySourceDuplicates: normalises ISIN+folio for comparison (case-insensitive)", () => {
  const folios = [
    { isin: "inf200k01rr0", folioNo: " 111 " },
    { isin: "INF200K01RR0", folioNo: "111" },
  ];
  const result = classifySourceDuplicates(folios);
  assert.equal(result.size, 2);
});

test("classifySourceDuplicates: different folio → not duplicates", () => {
  const folios = [
    { isin: "INF200K01RR0", folioNo: "111" },
    { isin: "INF200K01RR0", folioNo: "222" },
  ];
  const result = classifySourceDuplicates(folios);
  assert.equal(result.size, 0);
});

test("classifySourceDuplicates: null/undefined folio treated as empty", () => {
  const folios = [
    { isin: "INF200K01RR0", folioNo: null },
    { isin: "INF200K01RR0", folioNo: undefined },
  ];
  const result = classifySourceDuplicates(folios);
  assert.equal(result.size, 2);
});

// ─── extractHoldingIsin ───────────────────────────────────────────────────────

test("extractHoldingIsin: top-level isin wins", () => {
  assert.equal(extractHoldingIsin("INF200K01RR0", { isin: "OTHER" }, "ISIN: THIRD"), "INF200K01RR0");
});

test("extractHoldingIsin: rawRowJson.isin when no top-level", () => {
  assert.equal(extractHoldingIsin(null, { isin: "INF200K01RR0" }, null), "INF200K01RR0");
});

test("extractHoldingIsin: rawRowJson.ISIN (uppercase key)", () => {
  assert.equal(extractHoldingIsin(null, { ISIN: "INF200K01RR0" }, null), "INF200K01RR0");
});

test("extractHoldingIsin: rawRowJson 'ISIN / CUSIP / Symbol'", () => {
  assert.equal(extractHoldingIsin(null, { "ISIN / CUSIP / Symbol": "US123456789" }, null), "US123456789");
});

test("extractHoldingIsin: rawHoldingText fallback", () => {
  assert.equal(extractHoldingIsin(null, null, "ISIN: INF200K01RR0, Folio: 123"), "INF200K01RR0");
});

test("extractHoldingIsin: returns null when nothing present", () => {
  assert.equal(extractHoldingIsin(null, {}, "no isin here"), null);
});

// ─── computeEntityMatch ──────────────────────────────────────────────────────

const entities: EntityRecord[] = [
  { id: "e1", name: "Rahul Sharma", panNumber: "ABCDE1234F" },
  { id: "e2", name: "Priya Sharma", panNumber: "XYZAB5678G" },
  { id: "e3", name: "Rahul Sharma", panNumber: null }, // duplicate name, no PAN
];
const aliases: AliasRecord[] = [
  { entityId: "e2", alias: "Priya S" },
];

test("exact PAN → EXACT_PAN", () => {
  const r = computeEntityMatch("Rahul Sharma", "ABCDE1234F", entities, aliases);
  assert.equal(r.kind, "EXACT_PAN");
  if (r.kind === "EXACT_PAN") assert.equal(r.entityId, "e1");
});

test("PAN case-insensitive match", () => {
  const r = computeEntityMatch("Rahul Sharma", " abcde1234f ", entities, aliases);
  assert.equal(r.kind, "EXACT_PAN");
  if (r.kind === "EXACT_PAN") assert.equal(r.entityId, "e1");
});

test("PAN ambiguity (two entities same PAN) → CONFLICT", () => {
  const ambiguous: EntityRecord[] = [
    { id: "e1", name: "A", panNumber: "ABCDE1234F" },
    { id: "e2", name: "B", panNumber: "ABCDE1234F" },
  ];
  const r = computeEntityMatch("A", "ABCDE1234F", ambiguous, []);
  assert.equal(r.kind, "CONFLICT");
});

test("no PAN, unique name → SUGGESTION", () => {
  const r = computeEntityMatch("Priya Sharma", null, entities, aliases);
  assert.equal(r.kind, "SUGGESTION");
  if (r.kind === "SUGGESTION") assert.equal(r.entityId, "e2");
});

test("alias match → SUGGESTION", () => {
  const r = computeEntityMatch("Priya S", null, entities, aliases);
  assert.equal(r.kind, "SUGGESTION");
  if (r.kind === "SUGGESTION") assert.equal(r.entityId, "e2");
});

test("name matches two entities (e1 and e3 both named Rahul Sharma) → CONFLICT", () => {
  const r = computeEntityMatch("Rahul Sharma", null, entities, aliases);
  assert.equal(r.kind, "CONFLICT");
});

test("no PAN, unknown name → NONE", () => {
  const r = computeEntityMatch("Unknown Person", null, entities, aliases);
  assert.equal(r.kind, "NONE");
});

test("null holderName and null PAN → NONE", () => {
  const r = computeEntityMatch(null, null, entities, aliases);
  assert.equal(r.kind, "NONE");
});

// ─── toEntityMatchResult UI contract ─────────────────────────────────────────

test("toEntityMatchResult: EXACT_PAN → method=PAN, requiresConfirmation=false", () => {
  const decision = computeEntityMatch("Rahul Sharma", "ABCDE1234F", entities, aliases);
  const r = toEntityMatchResult(decision, entities);
  assert.equal(r.method, "PAN");
  assert.equal(r.requiresConfirmation, false);
  assert.equal(r.entityId, "e1");
  assert.equal(r.entityName, "Rahul Sharma");
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].method, "PAN");
});

test("toEntityMatchResult: SUGGESTION → method=NAME, requiresConfirmation=true", () => {
  const decision = computeEntityMatch("Priya Sharma", null, entities, aliases);
  const r = toEntityMatchResult(decision, entities);
  assert.equal(r.method, "NAME");
  assert.equal(r.requiresConfirmation, true);
  assert.equal(r.entityId, "e2");
  assert.equal(r.entityName, "Priya Sharma");
});

test("toEntityMatchResult: CONFLICT → method=CONFLICT, requiresConfirmation=true, no single entityId", () => {
  const decision = computeEntityMatch("Rahul Sharma", null, entities, aliases);
  const r = toEntityMatchResult(decision, entities);
  assert.equal(r.method, "CONFLICT");
  assert.equal(r.requiresConfirmation, true);
  assert.equal(r.entityId, undefined);
  assert.ok(r.candidates.length >= 1);
});

test("toEntityMatchResult: NONE → method=NONE, no entityId, empty candidates", () => {
  const decision = computeEntityMatch("Unknown", null, entities, aliases);
  const r = toEntityMatchResult(decision, entities);
  assert.equal(r.method, "NONE");
  assert.equal(r.requiresConfirmation, false);
  assert.equal(r.entityId, undefined);
  assert.equal(r.candidates.length, 0);
});

// ─── compareSourceToCurrentHoldings ─────────────────────────────────────────

const PORT_E1 = "port-e1";
const PORT_E2 = "port-e2";

const e1PortfolioIds = new Set([PORT_E1]);
const e2PortfolioIds = new Set([PORT_E2]);

const ISIN = "INF200K01RR0";
const FOLIO = "1234567/56";

test("UNMATCHED_ENTITY when no entity assigned", () => {
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, null, e1PortfolioIds, []);
  assert.equal(r.status, "UNMATCHED_ENTITY");
});

test("MISSING when entity assigned but no holding", () => {
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, []);
  assert.equal(r.status, "MISSING");
});

test("MATCHED when a zero-balance historical folio has no current holding", () => {
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 0, 0, "e1", e1PortfolioIds, []);
  assert.equal(r.status, "MATCHED");
  assert.equal(r.matchedHoldings.length, 0);
});

test("MATCHED when units and value within tolerance", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, FOLIO, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "MATCHED");
  assert.equal(r.matchedHoldings.length, 1);
});

test("MATCHED when difference is within tolerance", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, FOLIO, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(
    ISIN, FOLIO,
    100 + UNITS_TOLERANCE * 0.5,
    5000 + VALUE_TOLERANCE * 0.5,
    "e1", e1PortfolioIds, holdings,
  );
  assert.equal(r.status, "MATCHED");
});

test("DIFFERENT when units differ beyond tolerance", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, FOLIO, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 110, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "DIFFERENT");
});

test("DIFFERENT when value differs beyond tolerance", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, FOLIO, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5100, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "DIFFERENT");
});

test("DUPLICATE when two holdings have same ISIN+folio in entity portfolio", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, FOLIO, 50, 2500),
    makeHolding("h2", PORT_E1, "e1", ISIN, FOLIO, 50, 2500),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "DUPLICATE");
  assert.equal(r.matchedHoldings.length, 2);
});

test("ENTITY_CONFLICT when ISIN+folio is only in another entity's portfolio", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E2, "e2", ISIN, FOLIO, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "ENTITY_CONFLICT");
  assert.equal(r.conflictHoldings.length, 1);
  assert.equal(r.conflictHoldings[0].portfolioId, PORT_E2);
});

test("ENTITY_CONFLICT wins even when assigned entity also has a match", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, FOLIO, 100, 5000),
    makeHolding("h2", PORT_E2, "e2", ISIN, FOLIO, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "ENTITY_CONFLICT");
  assert.equal(r.conflictHoldings.length, 1);
  assert.equal(r.conflictHoldings[0].portfolioId, PORT_E2);
  assert.equal(r.matchedHoldings.length, 1);
  assert.equal(r.matchedHoldings[0].portfolioId, PORT_E1);
});

test("DUPLICATE beats ENTITY_CONFLICT when assigned entity has >1 matches", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, FOLIO, 50, 2500),
    makeHolding("h2", PORT_E1, "e1", ISIN, FOLIO, 50, 2500),
    makeHolding("h3", PORT_E2, "e2", ISIN, FOLIO, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "DUPLICATE");
  assert.equal(r.matchedHoldings.length, 2);
});

test("ISIN normalisation: lowercase ISIN in holding still matches uppercase source", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN.toLowerCase(), FOLIO, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "MATCHED");
});

test("folio normalisation: whitespace-padded folio still matches", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, `  ${FOLIO}  `, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "MATCHED");
});

test("empty folio source matches empty folio holding", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, null, 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, null, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "MATCHED");
});

test("different folio numbers do not match", () => {
  const holdings: CurrentHolding[] = [
    makeHolding("h1", PORT_E1, "e1", ISIN, "OTHER_FOLIO", 100, 5000),
  ];
  const r = compareSourceToCurrentHoldings(ISIN, FOLIO, 100, 5000, "e1", e1PortfolioIds, holdings);
  assert.equal(r.status, "MISSING");
});

test("an unresolved source ISIN never matches a current holding with a missing ISIN", () => {
  const holdingWithMissingIsin: CurrentHolding = {
    ...makeHolding("h1", "p1", "e1", "", FOLIO, 100, 5000),
    isin: null,
  };
  const comparison = compareSourceToCurrentHoldings(
    "",
    FOLIO,
    100,
    5000,
    "e1",
    new Set(["p1"]),
    [holdingWithMissingIsin],
  );
  assert.equal(comparison.status, "MISSING");
  assert.deepEqual(comparison.matchedHoldings, []);
});

// ─── buildComparisonEvidence ──────────────────────────────────────────────────

test("buildComparisonEvidence: MATCHED shape", () => {
  const result: ComparisonResult = {
    status: "MATCHED",
    matchedHoldings: [makeHolding("h1", "p1", "e1", ISIN, FOLIO, 100, 5000)],
    conflictHoldings: [],
  };
  const ev = buildComparisonEvidence(result);
  assert.equal(ev.matchedHoldings.length, 1);
  assert.equal(ev.matchedHoldings[0].holdingId, "h1");
  assert.equal(ev.matchedHoldings[0].portfolioId, "p1");
  assert.equal(ev.conflictHoldings.length, 0);
  assert.equal(ev.duplicateSourceIndexes, undefined);
});

test("buildComparisonEvidence: ENTITY_CONFLICT includes conflict holding detail", () => {
  const result: ComparisonResult = {
    status: "ENTITY_CONFLICT",
    matchedHoldings: [],
    conflictHoldings: [makeHolding("h2", "p2", "e2", ISIN, FOLIO, 100, 5000)],
  };
  const ev = buildComparisonEvidence(result);
  assert.equal(ev.conflictHoldings.length, 1);
  assert.equal(ev.conflictHoldings[0].holdingId, "h2");
  assert.equal(ev.conflictHoldings[0].entityId, "e2");
});

test("buildComparisonEvidence: SOURCE_DUPLICATE includes duplicateSourceIndexes", () => {
  const result: ComparisonResult = {
    status: "SOURCE_DUPLICATE",
    matchedHoldings: [],
    conflictHoldings: [],
  };
  const ev = buildComparisonEvidence(result, [3, 7]);
  assert.deepEqual(ev.duplicateSourceIndexes, [3, 7]);
});
