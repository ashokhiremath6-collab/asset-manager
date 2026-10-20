/** Only a completed, non-empty response may become a saved analysis. */
export function validateInsightResult(content: string, finishReason: string | null): string {
  if (!content.trim()) {
    throw new Error("No analysis was returned. Please generate the analysis again.");
  }
  if (finishReason !== "stop") {
    throw new Error("The analysis did not finish. Please generate the analysis again.");
  }
  return content;
}
