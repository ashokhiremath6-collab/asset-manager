/** Progress records keep transport alive; only a final complete report becomes query data. */
export async function fetchDashboardBridge(url: string) {
  const response = await fetch(url, {
    credentials: "include", headers: { Accept: "application/x-ndjson" },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message || "The bridge connection failed before the report arrived. Please retry.");
  }
  // Compatibility with an older server during a rolling publish.
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return response.json();
  if (!response.body) throw new Error("The bridge response was empty. Please retry.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const record = (line: string): { ready: boolean; report?: any } => {
    if (!line.trim()) return { ready: false };
    const value = JSON.parse(line);
    if (value.type === "progress") return { ready: false };
    if (value.type === "error") throw new Error(value.message || "The bridge calculation failed. Please retry.");
    if (value.type === "result" && value.report && typeof value.report === "object") return { ready: true, report: value.report };
    throw new Error("The bridge returned an invalid response. Please retry.");
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const parsed = record(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (parsed.ready) return parsed.report;
      }
      if (done) {
        const parsed = record(buffer);
        if (parsed.ready) return parsed.report;
        throw new Error("The bridge connection ended before calculation finished. Please retry; no financial records were changed.");
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
