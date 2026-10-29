import type { Pool, PoolClient, QueryResult } from "pg";

/**
 * One deadline covers pool acquisition and execution. A client arriving after
 * the deadline is released without running SQL. An execution timeout destroys
 * the checked-out connection: pg's query_timeout alone only rejects the caller.
 *
 * For background cache operations only. Never retry here: after a timeout a
 * write's outcome may be unknown, and its existing database fence must remain
 * authoritative.
 */
export async function boundedPoolQuery(
  pool: Pick<Pool, "connect">,
  text: string,
  values: unknown[],
  timeoutMs = 5_000,
): Promise<QueryResult> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("Background database deadline must be positive");
  }
  let client: PoolClient | undefined;
  let failure: Error | undefined;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = performance.now() + timeoutMs;
  const onError = (error: Error) => { failure = error; };
  const work = (async () => {
    const acquired = await pool.connect();
    if (expired || performance.now() >= deadline) {
      acquired.release();
      throw new Error("Background database deadline exceeded during acquisition");
    }
    client = acquired;
    client.on("error", onError);
    const result = await client.query({ text, values });
    if (failure) throw failure;
    if (performance.now() >= deadline) {
      throw new Error("Background database deadline exceeded during execution");
    }
    return result;
  })();
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          failure = new Error("Background database deadline exceeded");
          reject(failure);
        }, timeoutMs);
      }),
    ]);
  } catch (error) {
    failure = error instanceof Error ? error : new Error("Background database query failed");
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (client) {
      client.release(failure);
      client.removeListener("error", onError);
    }
  }
}
