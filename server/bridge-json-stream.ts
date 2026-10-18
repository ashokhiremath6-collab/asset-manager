import type { Response } from "express";

/** Keeps a slow read-only calculation responsive without jobs, cache tables or partial reports. */
export function startBridgeJsonStream(res: Response, intervalMs = 2_000) {
  let ended = false;
  const writable = () => !ended && !res.destroyed && !res.writableEnded;
  const headers = () => {
    if (res.headersSent) return;
    res.status(200);
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
  };
  const write = (record: unknown) => {
    if (!writable()) return;
    headers();
    res.write(`${JSON.stringify(record)}\n`);
  };
  const timer = setInterval(() => write({ type: "progress" }), intervalMs);
  timer.unref();
  const stop = () => { clearInterval(timer); ended = true; };
  res.once("close", stop);
  return {
    complete(report: unknown) {
      if (!writable()) { stop(); return; }
      write({ type: "result", report });
      stop();
      res.end();
    },
    fail(status: number, message: string) {
      if (!writable()) { stop(); return; }
      // Fast validation failures preserve their HTTP status. Once streaming,
      // an explicit error record must never be mistaken for a completed report.
      const requestId = res.getHeader("X-Request-ID");
      if (!res.headersSent) {
        stop();
        res.status(status).json({ message, ...(requestId ? { requestId } : {}) });
      } else {
        write({ type: "error", message, status, ...(requestId ? { requestId } : {}) });
        stop();
        res.end();
      }
    },
  };
}
