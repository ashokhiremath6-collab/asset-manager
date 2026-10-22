/** Only an explicit user confirmation may resubmit a challenged financial write. */
export async function submitWithDiscrepancyReview(send: (review?: { discrepancyToken: string; acknowledgeDiscrepancies: true }) => Promise<Response>) {
  const response = await send();
  const data = await response.json();
  if (response.ok) return data;
  if (response.status !== 409 || data.code !== "REPORT_DISCREPANCY_REVIEW_REQUIRED" ||
    typeof data.token !== "string" || !Array.isArray(data.issues)) throw new Error(data.message || "Could not save report.");
  if (!window.confirm(`Review report differences\n\n${data.issues.join("\n\n")}\n\nConfirm and save the displayed figures? The original report, differences and your confirmation will be retained. No balancing entries will be created. Confirmation does not independently verify the report.`)) {
    throw new Error("Report not saved. Your draft remains available for correction.");
  }
  const confirmed = await send({ discrepancyToken: data.token, acknowledgeDiscrepancies: true });
  const result = await confirmed.json();
  if (!confirmed.ok) throw new Error(result.message || "The report or records changed. Review again before saving.");
  return result;
}
