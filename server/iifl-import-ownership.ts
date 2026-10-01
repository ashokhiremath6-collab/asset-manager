export interface IiflTenantEntity {
  id: string;
  name: string;
  tenantId: string | null;
}

export interface IiflOwnershipInput {
  entityName?: unknown;
}

export type IiflOwnershipResolution<T extends IiflOwnershipInput> =
  | { ok: true; rows: Array<Omit<T, "entityName"> & { entityName: string | null }> }
  | { ok: false; rowIndex: number; kind: "unknown" | "ambiguous" | "invalid"; message: string };

const IIFL_OWNER_ERROR =
  "Each IIFL owner must match exactly one entity in this workspace. Choose a known entity or leave the owner blank for explicit review.";
const IIFL_SUMMARY_CONFLICT_ERROR =
  "IIFL summary and detailed holdings overlap between existing and incoming rows. Review or remove the Group total summary explicitly before importing; no rows were changed.";

export interface IiflImportLookup {
  getEntities(tenantId: string): Promise<readonly IiflTenantEntity[]>;
  getExistingRows(tenantId: string): Promise<readonly { notes?: unknown }[]>;
}

function normalizeEntityName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Resolve IIFL statement owners only against exact, normalized names in the
 * active tenant. This deliberately does not use aliases or fuzzy matching.
 * Rows are mapped independently and never grouped by security or cash label.
 */
export function resolveIiflStatementOwnership<T extends IiflOwnershipInput>(
  rows: readonly T[],
  entities: readonly IiflTenantEntity[],
  tenantId: string,
): IiflOwnershipResolution<T> {
  const tenantEntities = entities.filter((entity) => entity.tenantId === tenantId);
  const resolved: Array<Omit<T, "entityName"> & { entityName: string | null }> = [];

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    const supplied = row.entityName;
    if (supplied != null && typeof supplied !== "string") {
      return { ok: false, rowIndex, kind: "invalid", message: IIFL_OWNER_ERROR };
    }

    const normalized = typeof supplied === "string" ? normalizeEntityName(supplied) : "";
    if (!normalized) {
      resolved.push({ ...row, entityName: null });
      continue;
    }

    const matches = tenantEntities.filter(
      (entity) => normalizeEntityName(entity.name) === normalized,
    );
    if (matches.length !== 1) {
      return {
        ok: false,
        rowIndex,
        kind: matches.length > 1 ? "ambiguous" : "unknown",
        message: IIFL_OWNER_ERROR,
      };
    }

    resolved.push({ ...row, entityName: matches[0].name });
  }

  return { ok: true, rows: resolved };
}

function isIiflAggregateRow(row: { notes?: unknown }): boolean {
  return typeof row.notes === "string" && row.notes.startsWith("Group total");
}

/**
 * Validate ownership and aggregate/detail coexistence before invoking the
 * persistence callback. The same preflight is used for all current IIFL
 * import paths so source labels and import order cannot bypass the guard.
 */
export async function orchestrateIiflImport<
  T extends IiflOwnershipInput & { notes?: unknown },
  TResult,
>(
  incomingRows: readonly T[],
  tenantId: string,
  lookup: IiflImportLookup,
  persist: (rows: Array<Omit<T, "entityName"> & { entityName: string | null }>) => Promise<TResult[]>,
): Promise<
  | { ok: true; created: TResult[] }
  | { ok: false; status: 400 | 409; rowIndex?: number; message: string }
> {
  const entities = await lookup.getEntities(tenantId);
  const ownership = resolveIiflStatementOwnership(incomingRows, entities, tenantId);
  if (!ownership.ok) {
    return {
      ok: false,
      status: 400,
      rowIndex: ownership.rowIndex,
      message: ownership.message,
    };
  }

  const existingRows = await lookup.getExistingRows(tenantId);
  const allRows = [...existingRows, ...ownership.rows];
  const hasAggregate = allRows.some(isIiflAggregateRow);
  const hasDetail = allRows.some((row) => !isIiflAggregateRow(row));
  if (hasAggregate && hasDetail) {
    return { ok: false, status: 409, message: IIFL_SUMMARY_CONFLICT_ERROR };
  }

  return { ok: true, created: await persist(ownership.rows) };
}