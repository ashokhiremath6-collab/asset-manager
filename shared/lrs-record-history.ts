export const LRS_RECORD_HISTORY_ACTIONS = ["BUY", "SELL", "DIVIDEND", "SPLIT"] as const;

export type LrsRecordHistoryAction = typeof LRS_RECORD_HISTORY_ACTIONS[number];

export const isLrsSplitAction = (
  action: string | null | undefined,
): action is "SPLIT" => action === "SPLIT";