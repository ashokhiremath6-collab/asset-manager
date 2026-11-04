import { workbookProfile } from "@shared/import-workbook-review";
import type { RecognitionDecisions, RecognitionIssue } from "@shared/import-recognition-review";

/** Recovery is restricted to read-only editable previews, never financial saves. */
export async function recoverWorkbookPreview(
  send: typeof fetch, path: string, init: RequestInit | undefined, original: Response,
  review: (issues: RecognitionIssue[], signal?: AbortSignal) => Promise<RecognitionDecisions | null>,
): Promise<Response> {
  const profile = workbookProfile(path);
  if (!profile || init?.method?.toUpperCase() !== "POST" || !(init.body instanceof FormData)) return original;
  const files = init.body.getAll("file");
  const file = files[0];
  if (files.length !== 1 || !(file instanceof File) || !/\.(?:csv|xls|xlsx)$/i.test(file.name)) return original;
  if (original.ok) {
    let parsed: any;
    try { parsed = await original.clone().json(); } catch { return original; }
    if (!Array.isArray(parsed[profile.collection]) || parsed[profile.collection].length > 0) return original;
  } else if (![400, 422, 500, 504].includes(original.status)) return original;
  let mapping: RecognitionDecisions | undefined;
  for (let round = 0; round < 4; round++) {
    if (init.signal?.aborted) return original;
    const body = new FormData();
    body.append("file", file);
    body.append("reader", path);
    if (mapping) body.append("mapping", JSON.stringify(mapping));
    const response = await send("/api/imports/workbook-review", { method: "POST", credentials: "include", body, signal: init.signal });
    let data: any;
    try { data = await response.clone().json(); } catch { return response; }
    if (!response.ok || !Array.isArray(data.issues)) return response;
    const decisions = await review(data.issues, init.signal || undefined);
    if (!decisions || init.signal?.aborted) return original;
    mapping = { ...mapping, ...decisions };
  }
  return original;
}
