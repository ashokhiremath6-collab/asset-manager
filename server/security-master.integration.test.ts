// DB-backed backfill invariant; run after `npm run db:push`.
import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { equityHoldings, securityAliases, securityMaster, snapshots } from "@shared/schema";
import { syncSecurityMaster } from "./security-master";

test("security-master backfill is idempotent and persists ISIN and aliases", async () => {
  const rollback = new Error("ROLLBACK_SECURITY_MASTER_TEST");
  await assert.rejects(db.transaction(async (tx) => {
    const tag = `Security Master Test ${Date.now()}`;
    const [snapshot] = await tx.insert(snapshots).values({ asOfDate: "2026-01-01" }).returning();
    const [holding] = await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id,
      companyName: "Alphabet Class A",
      ticker: "GOOGL",
      isin: " US02 079K 3059 ",
      quantity: 1,
    }).returning();
    const ambiguousTicker = `DUP${Date.now()}`;
    await tx.insert(securityMaster).values([
      { canonicalName: `${tag} Duplicate A`, providerTicker: ambiguousTicker, status: "listed", source: "test" },
      { canonicalName: `${tag} Duplicate B`, providerTicker: ambiguousTicker, status: "listed", source: "test" },
    ]);
    const [ambiguousHolding] = await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id,
      companyName: `${tag} No Approved Alias`,
      ticker: ambiguousTicker,
      quantity: 1,
    }).returning();

    const first = await syncSecurityMaster(tx);
    const [linked] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, holding.id));
    assert.ok(linked.securityId);
    const [master] = await tx.select().from(securityMaster).where(eq(securityMaster.id, linked.securityId!));
    assert.equal(master.normalizedIsin, "US02079K3059", "curated ISIN is persisted in the global identity");
    const aliases = await tx.select().from(securityAliases).where(eq(securityAliases.securityId, master.id));
    assert.ok(aliases.some((alias) => alias.normalizedAlias === "alphabet class a"));
    const [rejected] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, ambiguousHolding.id));
    assert.equal(rejected.securityId, null, "an ambiguous ticker must not be auto-assigned");
    const [verified] = await tx.select().from(securityMaster).where(eq(securityMaster.normalizedIsin, "US02079K3059"));
    assert.equal(verified.providerTicker, "GOOGL", "curated ISIN is persisted by the trusted seed");
    const [polarRx] = await tx.select().from(securityMaster).where(eq(securityMaster.normalizedIsin, "IE0003BWGFN3"));
    assert.equal(polarRx.canonicalName, "Polar Capital Artificial Intelligence Fund RX Acc");
    assert.equal(polarRx.currency, "USD");
    assert.equal(polarRx.providerTicker, null, "a different Polar share class must not be substituted");

    const [siemens] = await tx.select().from(securityMaster).where(eq(securityMaster.normalizedIsin, "INE003A01024"));
    await tx.update(securityMaster).set({
      providerTicker: "SIEMENS",
      source: "trusted_ticker_map",
    }).where(eq(securityMaster.id, siemens.id));
    await syncSecurityMaster(tx);
    const [correctedSiemens] = await tx.select().from(securityMaster).where(eq(securityMaster.id, siemens.id));
    assert.equal(correctedSiemens.providerTicker, "SIEMENS.NS");
    assert.equal(correctedSiemens.source, "verified_reference");

    const [coromandel] = await tx.select().from(securityMaster)
      .where(eq(securityMaster.providerTicker, "COROENGG.BO"));
    await tx.update(securityMaster).set({ providerTicker: "COROENGG.NS" })
      .where(eq(securityMaster.id, coromandel.id));
    await syncSecurityMaster(tx);
    const [correctedCoromandel] = await tx.select().from(securityMaster)
      .where(eq(securityMaster.id, coromandel.id));
    assert.equal(correctedCoromandel.providerTicker, "COROENGG.BO");

    const [unknownHolding] = await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id,
      companyName: `${tag} Tenant-only Unknown`,
      isin: "ZZ00 0000 0000",
      quantity: 1,
    }).returning();
    const [aliasHolding] = await tx.insert(equityHoldings).values({
      snapshotId: snapshot.id,
      companyName: "Alphabet Inc Class A",
      quantity: 1,
    }).returning();
    const second = await syncSecurityMaster(tx);
    const [aliasLinked] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, aliasHolding.id));
    assert.equal(aliasLinked.securityId, master.id, "an approved normalized alias should link to the same security");
    const [unknown] = await tx.select().from(equityHoldings).where(eq(equityHoldings.id, unknownHolding.id));
    assert.equal(unknown.securityId, null, "unknown tenant holdings must not create or link global identities");
    assert.equal(second.holdingsLinked, 1);
    const third = await syncSecurityMaster(tx);
    assert.equal(third.securitiesCreated, 0);
    assert.equal(third.aliasesCreated, 0);
    assert.equal(third.holdingsLinked, 0);
    assert.equal(second.securitiesCreated, 0);
    assert.equal(second.aliasesCreated, 0);
    assert.ok(first.holdingsLinked >= 1);
    throw rollback;
  }), rollback);
});