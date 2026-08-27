type StfTradeIdentity = {
  tenantId: string;
  holding?: { name: string; entityName?: string | null } | null;
  requestedName?: string | null;
  requestedEntityName?: string | null;
};

function normalizeIdentityPart(value: string | null | undefined): string {
  return String(value || "").trim().toLowerCase();
}

/**
 * Every request that can affect the same STF position must acquire the same
 * advisory lock, whether the client addressed it by row ID or by owner/name.
 */
export function stfTradeIdentityLockKey(input: StfTradeIdentity): string {
  const owner = input.holding?.entityName ?? input.requestedEntityName;
  const name = input.holding?.name ?? input.requestedName;
  return `stf-trade:${input.tenantId}:identity:${normalizeIdentityPart(owner)}:${normalizeIdentityPart(name)}`;
}