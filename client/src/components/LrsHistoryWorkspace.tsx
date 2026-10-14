import { HistoryWorkspace } from "@/components/HistoryModeControls";
import { LrsPeriodReturns } from "@/components/LrsPeriodReturns";
import { LrsStatementHistory } from "@/components/LrsStatementHistory";

export function LrsHistoryWorkspace(props: {
  entityIds: string[] | null; includeUnassigned: boolean; advisorId: string; investmentType: string;
  entities: Array<{ id: string; name: string }>; onImportHistorical: () => void;
}) {
  return <HistoryWorkspace label="LRS"
    bridge={<LrsStatementHistory {...props} embedded />}
    period={<LrsPeriodReturns {...props} embedded />} />;
}
