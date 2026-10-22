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
    if (!window.confirm(`Review report discrepancies:\n\n${warnings}\n\nConfirm and save these figures? By confirming, you acknowledge the listed discrepancies. The report, original figures and your confirmation will be retained in the audit history. These warnings will be marked as reviewed, not erased.`)) {
      throw new Error("Statement not saved. Review or correct the figures; your draft is still available.");
    }
    form.set("continuityToken", result.token);
    form.set("continuityReason", "User explicitly confirmed the displayed report figures and acknowledged all listed discrepancies.");
  }
  throw new Error("The statement history changed during review. Reopen the review and try again; nothing was saved by this request.");
}