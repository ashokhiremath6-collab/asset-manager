import { isNameBasedImportConfirmation, type ImportOwnerReviewIssue } from "@shared/import-owner-review";
import type { RecognitionIssue, RecognitionDecisions } from "@shared/import-recognition-review";
import { recoverWorkbookPreview } from "./import-workbook-review";

type Review = (issues: RecognitionIssue[], signal?: AbortSignal) => Promise<RecognitionDecisions | null>;
const showReview: Review = async (issues, signal) => {
  const { requestImportRecognitionReview } = await import("../components/ImportRecognitionDialog");
  return requestImportRecognitionReview(issues, signal);
};

/** A challenged request has not reached its write handler. It is sent again
 * only after explicit owner choices, never after timeouts or uncertain saves. */
export async function fetchWithImportOwnerReview(
  send: typeof fetch, input: RequestInfo | URL, init?: RequestInit,
  requestReview: Review = showReview,
): Promise<Response> {
  const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    window.location.origin);
  const enabled = path.origin === window.location.origin && init?.method?.toUpperCase() === "POST" &&
    isNameBasedImportConfirmation(path.pathname) && typeof init.body === "string";
  let current = init;
  // At most one owner review and one field review. Both challenges are issued
  // before writes. Other conflicts, timeouts and failed saves are never replayed.
  for (let round = 0; ; round++) {
    const response = await send(input, current);
    if (!enabled && path.origin === window.location.origin) {
      return recoverWorkbookPreview(send, path.pathname, current, response, requestReview);
    }
    if (!enabled || response.status !== 409 || round >= 2) return response;
    let review: any;
    try { review = await response.clone().json(); } catch { return response; }
    const ownerReview = review.code === "IMPORT_OWNER_REVIEW_REQUIRED";
    const fieldReview = review.code === "IMPORT_RECOGNITION_REVIEW_REQUIRED" && typeof review.reviewId === "string";
    if ((!ownerReview && !fieldReview) || !Array.isArray(review.issues)) return response;
    if (ownerReview && review.issues.some((issue: any) => !Array.isArray(issue.candidates))) return response;
    const issues: RecognitionIssue[] = ownerReview
      ? review.issues.map((issue: ImportOwnerReviewIssue) => ({
        key: issue.name, field: "Investor", source: issue.name, context: "Statement owner",
        message: "Which existing investor does this document name belong to? No new investor will be created.",
        allowKeep: false,
        choices: [...issue.candidates.map(owner => ({ id: owner.id, label: owner.name })),
          { id: "__unassigned", label: "Keep explicitly unassigned", detail: "Save without assigning an investor; this does not create or merge an owner." }],
      })) : review.issues;
    const decisions = await requestReview(issues, current?.signal || undefined);
    if (!decisions || current?.signal?.aborted) return response;
    const body = JSON.parse(current!.body as string);
    current = { ...current, body: JSON.stringify({
      ...body, ...(ownerReview ? { _importOwnerReview: decisions }
        : { _importRecognitionReview: { reviewId: review.reviewId, decisions } }),
    }) };
  }
}

let installed = false;
export function installImportOwnerReview() {
  if (installed) return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => fetchWithImportOwnerReview(original, input, init);
}
