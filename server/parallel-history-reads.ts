/** Bound database/API pressure while loading independent, read-only histories.
 * Results retain input order; callers must apply them only after this resolves.
 */
export async function parallelHistoryReads<T extends readonly (() => Promise<unknown>)[]>(
  readers: T,
  concurrency = 3,
): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("History read concurrency must be a positive integer");
  }
  const results: unknown[] = new Array(readers.length);
  let next = 0;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(concurrency, readers.length) }, async () => {
    while (!failed && next < readers.length) {
      const index = next++;
      try {
        results[index] = await readers[index]();
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }));
  return results as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}
