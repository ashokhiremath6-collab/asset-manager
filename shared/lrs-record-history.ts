export const LRS_RECORD_HISTORY_ACTIONS = ["BUY", "SELL", "DIVIDEND", "INTEREST", "SPLIT"] as const;

export type LrsRecordHistoryAction = typeof LRS_RECORD_HISTORY_ACTIONS[number];

export const isLrsIncomeAction = (action: string | null | undefined): action is "DIVIDEND" | "INTEREST" =>
  action === "DIVIDEND" || action === "INTEREST";

export const isLrsSplitAction = (
  action: string | null | undefined,
): action is "SPLIT" => action === "SPLIT";