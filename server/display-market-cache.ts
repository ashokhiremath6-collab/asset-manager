/**
 * A warm display read must not wait behind a shared-cache reload.
 * Cold reads still await initialization; financial review callers do not use this.
 * The supplied loader owns single-flight reloading and error reporting.
 */
export async function loadMarketCacheForDisplay(warm: boolean, load: () => Promise<void>): Promise<void> {
  const pending = load();
  if (!warm) await pending;
  else void pending.catch(() => { /* Loader reports refresh errors; keep the last-good snapshot. */ });
}
