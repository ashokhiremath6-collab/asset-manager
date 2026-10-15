export const STATEMENT_READING_LIMIT_MS = 90_000;

export class StatementReadingTimeoutError extends Error {
  readonly code = "STATEMENT_PROCESSING_LIMIT";
  constructor() {
    super("Statement reading exceeded the processing limit. No import or review session was created. Retry the same file once.");
    this.name = "StatementReadingTimeoutError";
  }
}

export interface StatementReadBudget {
  signal: AbortSignal;
  check(): void;
  requestOptions(): { signal: AbortSignal; timeout: number; maxRetries: 0 };
}

export function isStatementReadingTimeout(error: unknown): boolean {
  return error instanceof StatementReadingTimeoutError ||
    (error instanceof Error && error.name === "APIConnectionTimeoutError");
}

/** One budget for extraction and all fallback/split calls, not one per call.
 * Parsing only: callers must await this before creating a session or saving.
 * The race bounds readers even when an upstream operation ignores cancellation.
 */
export async function runStatementReadWithDeadline<T>(
  read: (budget: StatementReadBudget) => Promise<T>,
  budgetMs = STATEMENT_READING_LIMIT_MS,
): Promise<T> {
  const controller = new AbortController();
  const deadline = Date.now() + budgetMs;
  const error = new StatementReadingTimeoutError();
  const check = () => {
    if (controller.signal.aborted || Date.now() >= deadline) {
      controller.abort(error);
      throw error;
    }
  };
  const budget: StatementReadBudget = {
    signal: controller.signal,
    check,
    requestOptions() {
      check();
      return { signal: controller.signal, timeout: Math.max(1, deadline - Date.now()), maxRetries: 0 };
    },
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort(error);
      reject(error);
    }, Math.max(0, budgetMs));
  });
  try {
    return await Promise.race([
      (async () => {
        check();
        const result = await read(budget);
        check(); // Never accept a late result, even if cancellation was ignored.
        return result;
      })(),
      timeout,
    ]);
  } catch (failure: any) {
    if (controller.signal.aborted || Date.now() >= deadline || isStatementReadingTimeout(failure)) {
      controller.abort(error);
      throw error;
    }
    throw failure;
  } finally {
    clearTimeout(timer);
    controller.abort(); // Cancel outstanding sibling calls after any failure.
  }
}
