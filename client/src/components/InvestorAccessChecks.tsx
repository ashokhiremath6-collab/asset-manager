import { useState } from "react";
import { Button } from "@/components/ui/button";
import { runInvestorAccessChecks, type AccessCheckReport } from "@shared/investor-access-checks";

const statusLabel: Record<AccessCheckReport["checks"][number]["status"], string> = {
  pass: "Passed",
  fail: "Failed",
  not_tested: "Not tested",
};

const statusStyle: Record<AccessCheckReport["checks"][number]["status"], string> = {
  pass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  fail: "border-rose-200 bg-rose-50 text-rose-800",
  not_tested: "border-slate-200 bg-slate-100 text-slate-700",
};

export default function InvestorAccessChecks() {
  const [report, setReport] = useState<AccessCheckReport | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  const runChecks = async () => {
    setReport(null);
    setError(false);
    setPending(true);
    try {
      setReport(await runInvestorAccessChecks());
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  };

  const counts = report?.checks.reduce(
    (total, check) => ({ ...total, [check.status]: total[check.status] + 1 }),
    { pass: 0, fail: 0, not_tested: 0 },
  );
  const checkedAt = report ? new Date(report.checkedAt) : null;
  const timestamp = checkedAt && !Number.isNaN(checkedAt.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(checkedAt)
    : report?.checkedAt;

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:p-5"
      data-testid="investor-access-checks"
      aria-labelledby="access-checks-title"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-3xl">
          <h3 id="access-checks-title" className="text-base font-semibold text-slate-900">Access checks</h3>
          <p className="mt-1 text-sm text-slate-600">
            Run read-only checks for this signed-in account. No records or permissions are changed.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={runChecks} disabled={pending}>
          {pending ? "Checking access…" : "Run access checks"}
        </Button>
      </div>

      <p className="mt-3 border-l-2 border-slate-300 pl-3 text-xs leading-relaxed text-slate-600">
        These checks test broad-data denial and ignored scope overrides; they are not a complete database or
        tenant-isolation certification. The owner should compare displayed holdings with the expected assigned
        owner, and test forwarding and revocation separately.
      </p>

      {pending && (
        <div className="mt-4 space-y-2" role="status" aria-live="polite" aria-label="Checking access">
          <div className="h-4 w-44 animate-pulse rounded bg-slate-100" />
          <div className="h-10 animate-pulse rounded-md bg-slate-100" />
          <div className="h-10 animate-pulse rounded-md bg-slate-100" />
        </div>
      )}

      {error && (
        <p className="mt-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">
          Access checks could not be completed. Please try again.
        </p>
      )}

      {report && counts && (
        <div className="mt-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" role="status" aria-label="Access check results">
            <span className="font-medium text-slate-800">Results</span>
            <span className="text-emerald-800">{counts.pass} passed</span>
            <span className="text-rose-800">{counts.fail} failed</span>
            <span className="text-slate-600">{counts.not_tested} not tested</span>
            {timestamp && <span className="text-xs text-slate-500">Checked {timestamp}</span>}
          </div>
          <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
            {report.checks.map((check) => (
              <li
                key={check.id}
                data-testid={`access-check-result-${check.id}`}
                className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div>
                  <p className="text-sm font-medium text-slate-800">{check.label}</p>
                  <p className="mt-1 text-sm leading-relaxed text-slate-600">{check.detail}</p>
                </div>
                <span className={`w-fit shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${statusStyle[check.status]}`}>
                  {statusLabel[check.status]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
