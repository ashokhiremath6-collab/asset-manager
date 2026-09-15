export const DASHBOARD_RESPONSE_CACHE_TTL_MS = 2_000;

export function dashboardScopeKey(
  tenantId: string,
  entityIds: Iterable<string>,
  includeUnassigned: boolean,
): string {
  const scope = Array.from(new Set(entityIds)).sort().join(",");
  return `${tenantId}::${scope || "all"}::${includeUnassigned ? "u1" : "u0"}`;
}

type Entry<T> = { value: T; expiresAt: number };

export class DashboardResponseCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private revision = 0;

  /** Capture before reading data; do not cache a response spanning a mutation. */
  get generation(): number { return this.revision; }

  constructor(
    readonly ttlMs = DASHBOARD_RESPONSE_CACHE_TTL_MS,
    private readonly maxEntries = 200,
  ) {}

  get(key: string, now = Date.now()): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, now = Date.now(), generation = this.revision): void {
    if (generation !== this.revision) return;
    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      const oldest = this.entries.keys().next().value;
      if (oldest) this.entries.delete(oldest);
    }
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: now + this.ttlMs });
  }

  invalidateTenant(tenantId: string): void {
    this.revision++;
    const prefix = `${tenantId}::`;
    this.entries.forEach((_entry, key) => {
      if (key.startsWith(prefix)) this.entries.delete(key);
    });
  }

  clear(): void {
    this.revision++;
    this.entries.clear();
  }
}