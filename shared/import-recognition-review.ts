export type RecognitionChoice = { id: string; label: string; detail?: string };
export type RecognitionIssue = {
  key: string;
  field: string;
  source: string;
  context: string;
  message: string;
  choices: RecognitionChoice[];
  allowKeep: boolean;
};
export type RecognitionDecisions = Record<string, string>;
export type RecognitionChallenge = {
  code: "IMPORT_RECOGNITION_REVIEW_REQUIRED";
  message: string;
  reviewId: string;
  issues: RecognitionIssue[];
};
