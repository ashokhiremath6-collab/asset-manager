/** Bound upload AND response reading. Parsing previews never import trades. */
export async function uploadContractNotePreview<T>(
  body: FormData,
  timeoutMs: number,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Reading the contract note timed out. Retry the same file; no trades have been imported."));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([deadline, (async () => {
      const response = await fetcher("/api/contract-notes/parse", {
        method: "POST", body, credentials: "include", signal: controller.signal,
      });
      let data: any;
      try {
        data = await response.json();
      } catch {
        throw new Error(`The server returned an unreadable response (HTTP ${response.status}). Retry the file; no trades have been imported.`);
      }
      if (!response.ok) throw new Error(data?.message || `Could not read the contract note (HTTP ${response.status}).`);
      if (!data || !Array.isArray(data.trades)) {
        throw new Error("The server returned an incomplete contract-note preview. Retry the file; no trades have been imported.");
      }
      return data as T;
    })()]);
  } finally {
    clearTimeout(timer);
  }
}