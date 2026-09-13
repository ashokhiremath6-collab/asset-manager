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
    const warnings = result.issues.map((issue: { message: string }, i: number) => `${i + 1}. ${issue.message}`).join("\n\n");
    if (!window.confirm(`Please check this statement before saving:\n\n${warnings}\n\nHave you checked the original statement and want to continue? Existing evidence will be retained.`)) {
      throw new Error("Statement not saved. Review or correct the figures; your draft is still available.");
    }
    const reason = window.prompt("Record why these warnings are acceptable (8–1000 characters). This explanation will be saved with the statement.");
    if (!reason || reason.trim().length < 8 || reason.trim().length > 1000) {
      throw new Error("Statement not saved. A review explanation of 8–1000 characters is required.");
    }
    form.set("continuityToken", result.token);
    form.set("continuityReason", reason.trim());
  }
  throw new Error("The statement history changed during review. Reopen the review and try again; nothing was saved by this request.");
}