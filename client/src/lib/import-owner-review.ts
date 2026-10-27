import { isNameBasedImportConfirmation, type ImportOwnerReviewIssue } from "@shared/import-owner-review";

/** A challenged request has not reached its write handler. It is sent again
 * only after explicit owner choices, never after timeouts or uncertain saves. */
export async function fetchWithImportOwnerReview(
  send: typeof fetch, input: RequestInfo | URL, init?: RequestInit,
): Promise<Response> {
  const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    window.location.origin);
  const enabled = path.origin === window.location.origin && init?.method?.toUpperCase() === "POST" &&
    isNameBasedImportConfirmation(path.pathname) && typeof init.body === "string";
  const response = await send(input, init);
  if (!enabled || response.status !== 409) return response;
  let review: any;
  try { review = await response.clone().json(); } catch { return response; }
  if (review.code !== "IMPORT_OWNER_REVIEW_REQUIRED" || !Array.isArray(review.issues)) return response;
  const decisions: Record<string, string> = Object.create(null);
  for (const issue of review.issues as ImportOwnerReviewIssue[]) {
    if (!Array.isArray(issue.candidates)) return response;
    const options = issue.candidates.map((owner, index) => `${index + 1}. ${owner.name}`).join("\n");
    const answer = window.prompt(
      `Review statement owner: ${issue.name}\n\n${options}\n0. Keep this entry unassigned\n\nEnter the number of the existing owner. Cancel leaves the import unsaved. No new owner will be created.`,
    );
    if (answer === null || !/^\d+$/.test(answer.trim())) return response;
    const index = Number(answer.trim());
    if (index === 0) decisions[issue.name] = "__unassigned";
    else if (issue.candidates[index - 1]) decisions[issue.name] = issue.candidates[index - 1].id;
    else return response;
  }
  if (init?.signal?.aborted) return response;
  if (!window.confirm("Save this import using the owner selections you just reviewed? Existing identifier, transaction and history checks still apply.")) return response;
  const body = JSON.parse(init!.body as string);
  return send(input, { ...init, body: JSON.stringify({ ...body, _importOwnerReview: decisions }) });
}

let installed = false;
export function installImportOwnerReview() {
  if (installed) return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => fetchWithImportOwnerReview(original, input, init);
}
