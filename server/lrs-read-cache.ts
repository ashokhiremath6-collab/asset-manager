type Entry<T> = {
  tenantId: string;
  revision: string;
  promise: Promise<T>;
  expiresAt: number;
};

/**
 * Shares only the unfiltered, authoritative read. Callers still authorize and
 * scope their response. Revisions coordinate writes across autoscale instances;
 * local invalidation also covers a failed revision notification.
 */
export class LrsReadCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(
    private readonly ttlMs = 5_000,
    private readonly maxEntries = 100,
    private readonly clock = Date.now,
  ) {}

  async read(
    tenantId: string,
    userId: string,
    revision: string,
    load: () => Promise<T>,
  ): Promise<T> {
    const key = JSON.stringify([tenantId, userId]);
    let entry = this.entries.get(key);
    if (!entry || entry.revision !== revision || entry.expiresAt <= this.clock()) {
      if (!entry && this.entries.size >= this.maxEntries) {
        const oldest = this.entries.keys().next().value;
        if (oldest !== undefined) this.entries.delete(oldest);
      }
      const pending: Entry<T> = {
        tenantId, revision, expiresAt: Infinity,
        promise: Promise.resolve().then(load),
      };
      this.entries.set(key, pending);
      pending.promise = pending.promise.then(value => {
        // A read started before a write must not repopulate the invalidated
        // cache, or overwrite a newer in-flight read.
        if (this.entries.get(key) === pending) {
          pending.expiresAt = this.clock() + this.ttlMs;
        }
        return value;
      }, error => {
        if (this.entries.get(key) === pending) this.entries.delete(key);
        throw error;
      });
      entry = pending;
    }
    // Headline/category consumers must not mutate another response's rows.
    return structuredClone(await entry.promise);
  }

  invalidateTenant(tenantId: string): void {
    for (const [key, entry] of this.entries) {
      if (entry.tenantId === tenantId) this.entries.delete(key);
    }
  }
}
