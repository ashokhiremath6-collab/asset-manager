// GPT-5's completion budget includes reasoning as well as the visible analysis.
export const INSIGHT_COMPLETION_OPTIONS = {
  model: "gpt-5",
  reasoning_effort: "minimal",
  max_completion_tokens: 8192,
} as const;

export class InsightResultError extends Error {}

/** Only a completed, non-empty response may become a saved analysis. */
export function validateInsightResult(content: string, finishReason: string | null): string {
  if (!content.trim()) {
    throw new InsightResultError("No analysis was returned. Please generate the analysis again.");
  }
  if (finishReason !== "stop") {
    throw new InsightResultError("The analysis did not finish. Please generate the analysis again.");
  }
  return content;
}
