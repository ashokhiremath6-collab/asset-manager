// Contract-note import + undo core, shared by the /api/contract-notes routes
// and the integration tests. Both operations run inside a caller-provided
// tenant transaction (withTenantDbContext) and serialize on a per-tenant+bucket
// Postgres advisory lock so a concurrent import can never interleave with an
// undo's ambiguity check.
import { sql, and, eq, inArray } from "drizzle-orm";
import { contractNoteImports, tradeTransactions, equityLineHoldings } from "@shared/schema";
import { storage } from "./storage";

export type ContractNoteTrade = {
  name: string;
  symbol?: string | null;
  action: "BUY" | "SELL";
  quantity: number;
  price: number;
  netAmount: number;
};

const bucketLabels: Record<string, string> = {
  PROMOTER: "Promoter Stocks", IIFL: "IIFL Stocks", CASH: "Bank & Cash", STF: "Short Term Funds",
};

const norm = (s: string) => s.toLowerCase().replace(/\b(ltd|limited|pvt|private)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
const entNorm = (s: string | null | undefined) => (s || "").trim().toLowerCase();

function httpError(message: string, statusCode: number): Error {
  return Object.assign(new Error(message), { statusCode });
}

// Serializes all contract-note writes for one tenant+bucket. Advisory (not
// row) locking is required: FOR UPDATE can't lock rows that don't exist yet
// (a note whose BUYs create new holdings), and the undo ambiguity check must
// not read ledger rows while a concurrent import is mid-flight.
async function acquireBucketLock(tx: any, tenantId: string, bucket: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`contract-note:${tenantId}:${bucket}`}))`);
}

function makeFindHolding(held: any[], entityName: string | null | undefined) {
  return (t: { name: string; symbol?: string | null; ticker?: string | null }) => {
    const sym = (t as any).symbol ?? (t as any).ticker;
    const nameMatches = held.filter((h: any) => {
      if (h.__deleted) return false;
      if (sym && h.name && h.name.toUpperCase() === String(sym).toUpperCase()) return true;
      return norm(h.name || "") === norm(t.name);
    });
    if (nameMatches.length === 0) return undefined;
    let candidates = nameMatches;
    if (entityName) {
      const exact = nameMatches.filter((h: any) => entNorm(h.entityName) === entNorm(entityName));
      candidates = exact.length > 0 ? exact : nameMatches.filter((h: any) => !entNorm(h.entityName));
    }
    if (candidates.length === 0) return undefined;
    if (candidates.length > 1) {
      const owners = Array.from(new Set(candidates.map((h: any) => h.entityName || "Unassigned")));
      if (owners.length > 1) {
        throw httpError(`"${t.name}" is held by multiple family members (${owners.join(", ")}). Select the family member above so the right holding is updated.`, 400);
      }
    }
    return candidates[0];
  };
}

/**
 * Applies reviewed contract-note trades inside `tx`: inserts the dedup
 * fingerprint (with a pre-image of every touched holding for undo), mutates
 * the bucket's holdings (weighted-avg cost on buys, deletion at zero on
 * sells), and writes the ledger rows linked to the fingerprint.
 */
export async function applyContractNoteImport(tx: any, args: {
  tenantId: string;
  userId: string;
  broker?: string | null;
  noteNumber: string;
  tradeDate: string;
  bucket: string;
  entityName?: string | null;
  trades: ContractNoteTrade[];
}): Promise<{ noteImportId: string; results: any[] }> {
  const { tenantId, userId, broker, noteNumber, tradeDate, bucket, entityName, trades } = args;

  await acquireBucketLock(tx, tenantId, bucket);

  // Fingerprint first — unique index makes concurrent double-imports fail too.
  let noteImportId: string;
  try {
    const [fp] = await tx.insert(contractNoteImports).values({
      tenantId, broker: broker || null, noteNumber, tradeDate, bucket, entityName: entityName || null, tradesCount: trades.length,
    }).returning();
    noteImportId = fp.id;
  } catch (e: any) {
    if (String(e?.code) === "23505" || /duplicate key/i.test(String(e?.message))) {
      throw httpError("This contract note has already been imported.", 409);
    }
    throw e;
  }

  const held = await tx.select().from(equityLineHoldings)
    .where(and(eq(equityLineHoldings.tenantId, tenantId), eq(equityLineHoldings.bucket, bucket)))
    .for("update");
  const findHolding = makeFindHolding(held, entityName);

  // Undo pre-images: full prior rows of every holding this note mutates or
  // deletes, and the ids of holdings it creates.
  const priorById = new Map<string, any>();
  const createdIds: string[] = [];
  const snapshotPrior = (h: any) => {
    if (!priorById.has(h.id)) {
      const { __deleted, ...row } = h;
      priorById.set(h.id, JSON.parse(JSON.stringify(row)));
    }
  };

  const results: any[] = [];
  for (const t of trades) {
    const existing = findHolding(t);
    let avgCostAtSale: number | null = null;
    let realizedGain: number | null = null;
    if (t.action === "BUY") {
      if (existing) {
        snapshotPrior(existing);
        const oldQty = existing.quantity || 0;
        const oldCostTotal = existing.purchaseValue ?? ((existing.avgCost || 0) * oldQty);
        const newQty = oldQty + t.quantity;
        const newCostTotal = oldCostTotal + t.netAmount;
        const newAvg = newQty > 0 ? newCostTotal / newQty : null;
        const marketPrice = existing.marketPrice || t.price;
        const [updated] = await tx.update(equityLineHoldings).set({
          quantity: newQty,
          avgCost: newAvg,
          purchaseValue: newCostTotal,
          marketPrice,
          currentValue: marketPrice ? newQty * marketPrice : (existing.currentValue || 0) + t.netAmount,
          updatedAt: new Date(),
        }).where(eq(equityLineHoldings.id, existing.id)).returning();
        Object.assign(existing, updated);
        results.push({ name: t.name, action: "BUY", applied: "updated" });
      } else {
        const [created] = await tx.insert(equityLineHoldings).values({
          bucket,
          name: t.name,
          entityName: entityName || null,
          quantity: t.quantity,
          avgCost: t.netAmount / t.quantity,
          marketPrice: t.price,
          purchaseValue: t.netAmount,
          currentValue: t.quantity * t.price,
          purchaseDate: tradeDate,
          source: `Contract note${broker ? ` — ${broker}` : ""}`,
          userId,
          tenantId,
        }).returning();
        held.push(created);
        createdIds.push(created.id);
        results.push({ name: t.name, action: "BUY", applied: "created" });
      }
    } else {
      // SELL
      if (!existing || !(existing.quantity > 0)) {
        throw httpError(`Cannot sell "${t.name}" — no matching holding with quantity in this section. Deselect that row or add the holding first.`, 400);
      }
      if (t.quantity > existing.quantity * 1.000001) {
        throw httpError(`Cannot sell ${t.quantity} of "${t.name}" — only ${existing.quantity} held.`, 400);
      }
      snapshotPrior(existing);
      const sellQty = Math.min(t.quantity, existing.quantity);
      const avgCost = existing.avgCost ?? (existing.purchaseValue && existing.quantity ? existing.purchaseValue / existing.quantity : 0);
      const newQty = existing.quantity - sellQty;
      const fullyExited = newQty <= existing.quantity * 0.000001;
      if (fullyExited) {
        await tx.delete(equityLineHoldings).where(eq(equityLineHoldings.id, existing.id));
        existing.quantity = 0;
        existing.__deleted = true;
      } else {
        const newCostTotal = avgCost * newQty;
        const marketPrice = existing.marketPrice || t.price;
        const [updated] = await tx.update(equityLineHoldings).set({
          quantity: newQty,
          purchaseValue: newCostTotal,
          marketPrice,
          currentValue: marketPrice ? newQty * marketPrice : existing.currentValue,
          updatedAt: new Date(),
        }).where(eq(equityLineHoldings.id, existing.id)).returning();
        Object.assign(existing, updated);
      }
      avgCostAtSale = avgCost;
      realizedGain = t.netAmount - avgCost * sellQty;
      results.push({ name: t.name, action: "SELL", applied: fullyExited ? "removed" : "reduced", realizedGain });
    }

    await storage.createTradeTransaction({
      tenantId,
      portfolioId: null,
      portfolioName: bucketLabels[bucket] || bucket,
      portfolioType: "DIRECT_EQUITY",
      entityId: null,
      entityName: entityName || null,
      action: t.action,
      name: t.name,
      ticker: t.symbol || null,
      assetType: "equity",
      quantity: t.quantity,
      price: t.price,
      amount: t.netAmount,
      avgCostAtSale,
      realizedGain,
      currency: "INR",
      tradeDate,
      contractNoteImportId: noteImportId,
    }, tx);
  }

  // Created rows may have been mutated again by later trades in the same note
  // (BUY new then SELL part) — a created id must never also appear in `prior`.
  const createdSet = new Set(createdIds);
  const prior = Array.from(priorById.values()).filter((r) => !createdSet.has(r.id));
  await tx.update(contractNoteImports)
    .set({ undoState: { prior, createdIds } })
    .where(eq(contractNoteImports.id, noteImportId));

  return { noteImportId, results };
}

/**
 * Undoes a contract-note import inside `tx`: restores every touched holding
 * to its exact pre-import state (re-inserting deleted rows with their original
 * ids), deletes holdings the import created, deletes the note's ledger rows
 * and its fingerprint. Blocked (409) when later trades exist on any stock in
 * the note — the current position no longer derives from this note alone.
 */
export async function undoContractNoteImport(tx: any, args: {
  tenantId: string;
  noteId: string;
}): Promise<{ reversed: number }> {
  const { tenantId, noteId } = args;

  const [note] = await tx.select().from(contractNoteImports).where(and(
    eq(contractNoteImports.id, noteId),
    eq(contractNoteImports.tenantId, tenantId),
  ));
  if (!note) throw httpError("Contract note import not found.", 404);

  // Serialize with imports BEFORE reading ledger rows: a concurrent import
  // holding this lock could otherwise add a later trade after our blocker
  // check but before our writes.
  await acquireBucketLock(tx, tenantId, note.bucket);

  const ledgerRows = await tx.select().from(tradeTransactions).where(and(
    eq(tradeTransactions.tenantId, tenantId),
    eq(tradeTransactions.contractNoteImportId, noteId),
  ));
  const undoState = note.undoState as { prior: any[]; createdIds: string[] } | null;
  if (ledgerRows.length === 0 || !undoState) {
    throw httpError("This note was imported before undo was supported — its holding changes weren't recorded. Please adjust the holdings and delete the ledger entries manually.", 400);
  }

  // Ambiguity guard: any later trade on the same stock (a later trade date,
  // or same-day rows recorded after this import) means the current holding
  // state no longer derives from this note alone — block undo.
  const noteNames = new Set(ledgerRows.map((r: any) => norm(r.name)));
  const allTrades = await tx.select().from(tradeTransactions)
    .where(eq(tradeTransactions.tenantId, tenantId));
  const noteCreatedMs = new Date(note.createdAt).getTime();
  const blockers = allTrades.filter((r: any) => {
    if (r.contractNoteImportId === noteId) return false;
    if (!noteNames.has(norm(r.name))) return false;
    if (r.tradeDate > note.tradeDate) return true;
    return new Date(r.createdAt).getTime() > noteCreatedMs;
  });
  if (blockers.length > 0) {
    const names = Array.from(new Set(blockers.map((r: any) => r.name))).slice(0, 5);
    throw httpError(`Cannot undo: later trades exist on ${names.join(", ")} — reversing this note would corrupt those positions. Delete or undo the newer trades first.`, 409);
  }

  // Delete holdings the import created.
  if (undoState.createdIds.length > 0) {
    await tx.delete(equityLineHoldings).where(and(
      eq(equityLineHoldings.tenantId, tenantId),
      inArray(equityLineHoldings.id, undoState.createdIds),
    ));
  }

  // Restore each touched holding to its exact pre-import row: update in place
  // when it still exists, re-insert (original id included) when the import's
  // full-exit SELL deleted it.
  for (const prior of undoState.prior) {
    if (prior.tenantId !== tenantId) continue; // defense in depth
    const row = {
      ...prior,
      createdAt: prior.createdAt ? new Date(prior.createdAt) : undefined,
      updatedAt: prior.updatedAt ? new Date(prior.updatedAt) : new Date(),
    };
    const [existing] = await tx.select().from(equityLineHoldings)
      .where(eq(equityLineHoldings.id, prior.id)).for("update");
    if (existing) {
      const { id, ...rest } = row;
      await tx.update(equityLineHoldings).set(rest).where(eq(equityLineHoldings.id, id));
    } else {
      await tx.insert(equityLineHoldings).values(row);
    }
  }

  await tx.delete(tradeTransactions).where(inArray(tradeTransactions.id, ledgerRows.map((r: any) => r.id)));
  await tx.delete(contractNoteImports).where(eq(contractNoteImports.id, noteId));
  return { reversed: ledgerRows.length };
}
