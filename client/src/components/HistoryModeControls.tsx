import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export type HistoryMode = "position" | "bridge" | "period";
const choices: Array<{ mode: HistoryMode; label: string }> = [
  { mode: "position", label: "Position on a date" },
  { mode: "bridge", label: "Movement bridge" },
  { mode: "period", label: "Period XIRR" },
];
const HistoryPanelActive = createContext(true);

export function useHistoryPanelActive(): boolean {
  return useContext(HistoryPanelActive);
}

export function HistoryModeControls({ mode, onPosition, onBridge, onPeriod, periodTestId }: {
  mode: HistoryMode; onPosition?: () => void; onBridge?: () => void; onPeriod?: () => void;
  periodTestId?: string;
}) {
  const actions = { position: onPosition, bridge: onBridge, period: onPeriod };
  const missing = choices.filter(choice => !actions[choice.mode]);
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2" role="group" aria-label="History view">
      {choices.map(choice => <Button key={choice.mode} type="button"
        data-testid={choice.mode === "period" ? periodTestId : undefined}
        variant={mode === choice.mode && actions[choice.mode] ? "default" : "outline"}
        aria-pressed={mode === choice.mode && !!actions[choice.mode]} disabled={!actions[choice.mode]}
        title={!actions[choice.mode] ? `${choice.label} is not yet available in this section.` : undefined}
        onClick={actions[choice.mode]}>{choice.label}</Button>)}
    </div>
    {!!missing.length && <p className="text-xs text-muted-foreground">
      Not yet available in this section: {missing.map(choice => choice.label).join(", ")}.
    </p>}
  </div>;
}

/** Keep each slot mounted to preserve its date fields and results on tab changes. */
export function HistoryWorkspace({ label, scope, position, bridge, period }: {
  label: string; scope?: string; position?: ReactNode; bridge?: ReactNode; period?: ReactNode;
}) {
  const [mode, setMode] = useState<HistoryMode>(position ? "position" : bridge ? "bridge" : "period");
  const [expanded, setExpanded] = useState(false);
  const content = { position, bridge, period };
  return <details className="rounded-lg border bg-card p-4" data-testid="history-workspace"
    onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{label} period XIRR, historical positions &amp; bridge</summary>
    <div className="mt-4 space-y-4">
      {scope && <p className="text-sm">Scope: {scope}.</p>}
      <HistoryModeControls mode={mode}
        onPosition={position ? () => setMode("position") : undefined}
        onBridge={bridge ? () => setMode("bridge") : undefined}
        onPeriod={period ? () => setMode("period") : undefined} />
      {choices.map(choice => content[choice.mode] && <div key={choice.mode} hidden={mode !== choice.mode}>
        <HistoryPanelActive.Provider value={expanded && mode === choice.mode}>
          {content[choice.mode]}
        </HistoryPanelActive.Provider>
      </div>)}
    </div>
  </details>;
}
