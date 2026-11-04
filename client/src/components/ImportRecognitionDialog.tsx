import { createRoot, type Root } from "react-dom/client";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  RecognitionChoice,
  RecognitionDecisions,
  RecognitionIssue,
} from "../../../shared/import-recognition-review";

const KEEP_VALUE = "__keep";
const CHOICE_VALUE_PREFIX = "choice:";

type ReviewProps = {
  issues: RecognitionIssue[];
  onFinish: (decisions: RecognitionDecisions | null) => void;
};

function RecognitionReview({ issues, onFinish }: ReviewProps) {
  const [selections, setSelections] = useState<Record<string, string>>({});
  const allSelected = issues.every((issue) => selections[issue.key] !== undefined);
  const selectedCount = issues.filter(
    (issue) => selections[issue.key] !== undefined,
  ).length;

  const makeOptions = (issue: RecognitionIssue) => {
    const options: Array<{ value: string; choice: RecognitionChoice }> =
      issue.choices.map((choice, index) => ({
        value: `${CHOICE_VALUE_PREFIX}${index}`,
        choice,
      }));
    if (issue.allowKeep) {
      options.push({
        value: KEEP_VALUE,
        choice: {
          id: KEEP_VALUE,
          label: "Keep as a distinct/new label",
          detail:
            "Use the source label as a separate item. This will not overwrite an existing record.",
        },
      });
    }
    return options;
  };

  const confirm = () => {
    if (!allSelected) return;
    const decisions: RecognitionDecisions = {};
    issues.forEach((issue) => {
      const value = selections[issue.key];
      if (value === KEEP_VALUE) {
        decisions[issue.key] = KEEP_VALUE;
      } else if (value?.startsWith(CHOICE_VALUE_PREFIX)) {
        const index = Number(value.slice(CHOICE_VALUE_PREFIX.length));
        const choice = issue.choices[index];
        if (choice) decisions[issue.key] = choice.id;
      }
    });
    if (Object.keys(decisions).length === issues.length) onFinish(decisions);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onFinish(null)}>
      <DialogContent className="max-h-[88dvh] max-w-3xl overflow-y-auto">
        <DialogHeader className="pr-7 text-left">
          <DialogTitle>Review import recognition</DialogTitle>
          <DialogDescription>
            Choose how each source value should be recognised before continuing.
            Nothing is written to your financial records at this step.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-md border border-border bg-muted/40 px-4 py-3 text-sm text-foreground">
          Existing duplicate and import-history guards remain in place. These
          selections resolve recognition only; they do not approve a financial
          write.
        </div>

        <div className="space-y-4">
          {issues.map((issue, index) => {
            const options = makeOptions(issue);
            const labelId = `recognition-choice-${index}`;
            const sourceId = `recognition-source-${index}`;
            return (
              <section
                key={`${issue.key}-${index}`}
                className="space-y-3 rounded-lg border border-border bg-card p-4"
                aria-labelledby={sourceId}
              >
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {issue.field}
                    </p>
                    <h3
                      id={sourceId}
                      className="mt-1 break-words text-sm font-semibold"
                    >
                      Source: <span className="font-normal">{issue.source}</span>
                    </h3>
                  </div>
                  <span className="shrink-0 rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">
                    Review {index + 1} of {issues.length}
                  </span>
                </div>

                <p className="text-sm leading-relaxed text-foreground">
                  {issue.message}
                </p>
                {issue.context ? (
                  <p className="whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-sm leading-relaxed text-muted-foreground">
                    {issue.context}
                  </p>
                ) : null}

                <div className="space-y-2 pt-1">
                  <Label htmlFor={labelId}>Recognition choice</Label>
                  <Select
                    value={selections[issue.key] ?? ""}
                    onValueChange={(value) =>
                      setSelections((current) => ({
                        ...current,
                        [issue.key]: value,
                      }))
                    }
                  >
                    <SelectTrigger id={labelId} className="h-auto min-h-10">
                      <SelectValue placeholder="Select how to handle this value" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {options.map(({ value, choice }) => (
                        <SelectItem
                          key={value}
                          value={value}
                          textValue={choice.label}
                          className="py-2"
                        >
                          <span className="block font-medium">{choice.label}</span>
                          {choice.detail ? (
                            <span className="mt-0.5 block whitespace-normal text-xs leading-relaxed text-muted-foreground">
                              {choice.detail}
                            </span>
                          ) : null}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </section>
            );
          })}
        </div>

        <DialogFooter className="flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between sm:space-x-0">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {selectedCount} of {issues.length} selections made
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" onClick={() => onFinish(null)}>
              Go back without saving
            </Button>
            <Button disabled={!allSelected} onClick={confirm}>
              Confirm selections and continue
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type QueueEntry = {
  issues: RecognitionIssue[];
  signal?: AbortSignal;
  resolve: (value: RecognitionDecisions | null) => void;
  abortHandler?: () => void;
  root?: Root;
  host?: HTMLDivElement;
  settled: boolean;
};

const reviewQueue: QueueEntry[] = [];
let activeReview: QueueEntry | undefined;

function cleanupReview(entry: QueueEntry) {
  entry.signal?.removeEventListener("abort", entry.abortHandler!);
  if (entry.root && entry.host) {
    const root = entry.root;
    const host = entry.host;
    entry.root = undefined;
    entry.host = undefined;
    // Allow Radix to complete its close/focus restoration before unmounting.
    setTimeout(() => {
      root.unmount();
      host.remove();
    }, 0);
  }
}

function finishReview(
  entry: QueueEntry,
  decisions: RecognitionDecisions | null,
) {
  if (entry.settled) return;
  entry.settled = true;
  if (activeReview === entry) activeReview = undefined;
  const queuedIndex = reviewQueue.indexOf(entry);
  if (queuedIndex >= 0) reviewQueue.splice(queuedIndex, 1);
  cleanupReview(entry);
  entry.resolve(decisions);
  pumpQueue();
}

function pumpQueue() {
  if (activeReview || reviewQueue.length === 0) return;
  const entry = reviewQueue.shift()!;
  if (entry.settled || entry.signal?.aborted) {
    if (!entry.settled) finishReview(entry, null);
    else pumpQueue();
    return;
  }

  activeReview = entry;
  const host = document.createElement("div");
  host.dataset.importRecognitionReview = "true";
  document.body.appendChild(host);
  entry.host = host;
  entry.root = createRoot(host);
  entry.root.render(
    <RecognitionReview
      issues={entry.issues}
      onFinish={(decisions) => finishReview(entry, decisions)}
    />,
  );
}

/**
 * Opens a serialized recognition review. Resolves to an explicit decision for
 * every issue, or null when dismissed or aborted.
 */
export function requestImportRecognitionReview(
  issues: RecognitionIssue[],
  signal?: AbortSignal,
): Promise<RecognitionDecisions | null> {
  if (issues.length === 0) return Promise.resolve({});
  if (signal?.aborted) return Promise.resolve(null);

  return new Promise((resolve) => {
    const entry: QueueEntry = {
      issues,
      signal,
      resolve,
      settled: false,
    };
    entry.abortHandler = () => finishReview(entry, null);
    signal?.addEventListener("abort", entry.abortHandler, { once: true });
    reviewQueue.push(entry);
    pumpQueue();
  });
}
