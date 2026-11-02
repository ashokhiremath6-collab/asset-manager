import { createRoot } from "react-dom/client";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction,
} from "@/components/ui/alert-dialog";

/** One shared review for all PMS statement entry points. No write occurs here. */
export function acceptPmsStatement(issues: Array<{ message: string }>): Promise<boolean> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  return new Promise(resolve => {
    let settled = false;
    const finish = (accepted: boolean) => {
      if (settled) return;
      settled = true;
      resolve(accepted);
      // Let the dialog finish its close/focus handling before removing its root.
      setTimeout(() => { root.unmount(); host.remove(); }, 0);
    };
    root.render(
      <AlertDialog defaultOpen onOpenChange={open => { if (!open) finish(false); }}>
        <AlertDialogContent className="max-h-[85dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>Check and accept this statement</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                <p>We presume the fund manager uses the same calculation method across statements. A change in reported return alone does not need your confirmation.</p>
                <p>Please check the following against the original statement:</p>
                <ul className="list-disc space-y-2 pl-5">
                  {issues.map((issue, index) => <li key={index}>{issue.message}</li>)}
                </ul>
                <p>If the statement supports these figures, accept to save it. You do not need to reproduce the fund manager’s calculation.</p>
                <p>Your acceptance, the listed checks and original report evidence are retained in the audit history. This does not change earlier transactions or certify that missing history is complete.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel onClick={() => finish(false)}>Go back and check</AlertDialogCancel>
            <AlertDialogAction className="h-auto whitespace-normal" onClick={() => finish(true)}>
              I have checked and accept the calculation
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    );
  });
}
