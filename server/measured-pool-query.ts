import type { Pool, PoolClient, QueryResult } from "pg";

type QueryPool = Pick<Pool, "connect" | "totalCount" | "idleCount" | "waitingCount">;
export type PoolQueryDiagnostic = {
  operation: string;
  stage: "acquire" | "query";
  outcome: "slow" | "error";
  acquireMs: number;
  queryMs: number;
  total: number;
  idle: number;
  waiting: number;
  errorCode?: string;
};

/** Measure public-cache I/O without logging SQL, parameters or error messages. */
export function createMeasuredPoolQuery(
  pool: QueryPool,
  report: (event: PoolQueryDiagnostic) => void,
  now: () => number = () => performance.now(),
) {
  return async (text: string, values: unknown[], operation = "nav-worker"): Promise<QueryResult> => {
    const start = now();
    let acquiredAt: number | undefined;
    let client: PoolClient | undefined;
    let failure: Error | undefined;
    const onClientError = (error: Error) => { failure = error; };
    const emit = (outcome: "slow" | "error", error?: unknown) => {
      const end = now();
      const acquireMs = Math.round((acquiredAt ?? end) - start);
      const queryMs = Math.round(acquiredAt === undefined ? 0 : end - acquiredAt);
      const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
      try {
        report({
          operation,
          stage: acquiredAt === undefined || (outcome === "slow" && acquireMs > queryMs) ? "acquire" : "query",
          outcome, acquireMs, queryMs,
          total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount,
          ...(typeof code === "string" && /^[A-Z0-9_]{1,32}$/i.test(code) ? { errorCode: code } : {}),
        });
      } catch { /* Logging must not replace the query result or original failure. */ }
    };
    try {
      client = await pool.connect();
      acquiredAt = now();
      client.on("error", onClientError);
      const result = await client.query(text, values);
      if (failure) throw failure;
      if (now() - start >= 1_000) emit("slow");
      return result;
    } catch (error) {
      failure = error instanceof Error ? error : new Error("Public cache query failed");
      emit("error", error);
      throw error;
    } finally {
      if (client) {
        // A timed-out/disconnected checked-out client must not rejoin the pool.
        client.release(failure);
        client.removeListener("error", onClientError);
      }
    }
  };
}
