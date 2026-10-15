/** Bound upload and response-body reading; this endpoint only prepares review. */
export async function uploadBankStatementPreview<T>(
  url: string,
  body: FormData,
  timeoutMs = 120_000,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = Object.assign(new Error(
        "Reading the bank statement timed out. No bank balances have been saved. Retry the same file.",
      ), { code: "STATEMENT_PROCESSING_LIMIT" });
      controller.abort();
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([timeout, (async () => {
      const response = await fetcher(url, { method: "POST", body, credentials: "include", signal: controller.signal });
      let data: any;
      try {
        data = await response.json();
      } catch {
        throw new Error(`The server returned an unreadable response (HTTP ${response.status}). Retry the file; no bank balances have been saved.`);
      }
      if (!response.ok) {
        throw Object.assign(new Error(data.message || data.error || "Could not read statement"), { code: data.code });
      }
      return data as T;
    })()]);
  } finally {
    clearTimeout(timer);
  }
}
