import { acceptPmsStatement } from "@/components/PmsStatementAcceptance";

/** Shared by all PMS upload screens; cancellations retain their existing draft. */
export async function submitReviewedPmsStatement(url: string, form: FormData) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { method: "POST", body: form });
    const result = await response.json().catch(() => ({ message: response.statusText }));
    if (response.ok) return result;
    if (response.status !== 409 || result.code !== "PMS_CONTINUITY_REVIEW_REQUIRED") {
      throw new Error(result.message || "Failed to save statement");
    }
    if (attempt === 2) break;
    if (!await acceptPmsStatement(result.issues)) {
      throw new Error("Statement not saved. Review or correct the figures; your draft is still available.");
    }
    form.set("continuityToken", result.token);
    form.set("continuityReason", "I have checked and accept the calculation. User accepted the displayed statement figures and all listed review items against the original statement.");
  }
  throw new Error("The statement history changed during review. Reopen the review and try again; nothing was saved by this request.");
}