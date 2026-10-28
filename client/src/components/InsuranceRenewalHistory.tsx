import { useMemo } from "react";
import { History, Link2Off } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { InsurancePolicyViewer } from "@/components/InsurancePolicyViewer";
import { formatAssetDate } from "@shared/asset-date";

type RenewalRecord = {
  id: string;
  policyName: string;
  policyNumber?: string | null;
  insurer?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  maturityDate?: string | null;
  createdAt?: string | Date | null;
  archivedAt?: string | Date | null;
  renewedFromId?: string | null;
  renewedFromPolicyId?: string | null;
  previousPolicyId?: string | null;
  parentPolicyId?: string | null;
  renewalOfPolicyId?: string | null;
  renewedToId?: string | null;
  renewedByPolicyId?: string | null;
  document?: { fileName?: string | null; filename?: string | null } | null;
  attachment?: { fileName?: string | null; filename?: string | null } | null;
  documentMetadata?: { fileName?: string | null; filename?: string | null } | null;
};

const parentFields = ["renewedFromId", "renewedFromPolicyId", "previousPolicyId", "parentPolicyId", "renewalOfPolicyId"];
const childFields = ["renewedToId", "renewedByPolicyId"];

function relatedId(record: RenewalRecord, fields: string[]) {
  const values = record as unknown as Record<string, unknown>;
  for (const field of fields) {
    const value = values[field];
    if (typeof value === "string" && value) return value;
    if (value && typeof value === "object" && "id" in value) {
      const id = (value as { id?: unknown }).id;
      if (typeof id === "string" && id) return id;
    }
  }
  return null;
}

function documentName(record: RenewalRecord) {
  const metadata = record.document || record.attachment || record.documentMetadata;
  return metadata?.fileName || metadata?.filename || `${record.policyName} policy document`;
}

export function InsuranceRenewalHistory({ policy, policies }: {
  policy: RenewalRecord;
  policies: RenewalRecord[];
}) {
  const chain = useMemo(() => {
    const byId = new Map(policies.map((record) => [record.id, record]));
    const ancestors: RenewalRecord[] = [];
    const visited = new Set<string>([policy.id]);
    let cursor = policy;
    let missingParent = false;
    let cycleDetected = false;
    while (true) {
      const parentId = relatedId(cursor, parentFields);
      if (!parentId) break;
      if (visited.has(parentId)) {
        cycleDetected = true;
        break;
      }
      visited.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) {
        missingParent = true;
        break;
      }
      ancestors.unshift(parent);
      cursor = parent;
    }
    const records = [...ancestors, policy];
    cursor = policy;
    while (true) {
      const explicitChild = relatedId(cursor, childFields);
      const child = (explicitChild && byId.get(explicitChild)) ||
        policies.find((candidate) => relatedId(candidate, parentFields) === cursor.id);
      if (!child) break;
      if (visited.has(child.id)) {
        cycleDetected = true;
        break;
      }
      visited.add(child.id);
      records.push(child);
      cursor = child;
    }
    return { records, missingParent, cycleDetected };
  }, [policy, policies]);

  const hasHistory = chain.records.length > 1 || chain.missingParent || chain.cycleDetected;
  const isRenewedRecord = !!relatedId(policy, parentFields);
  if (!hasHistory && !isRenewedRecord) return null;

  return (
    <div className="mt-2 rounded-md border border-border/70 bg-muted/20 p-3" data-testid={`renewal-history-${policy.id}`}>
      <div className="flex items-center gap-2">
        <History className="h-4 w-4 shrink-0 text-muted-foreground" />
        <p className="text-xs font-semibold">Linked renewal history</p>
        <Badge variant="outline" className="ml-auto text-[10px]">{chain.records.length} {chain.records.length === 1 ? "version" : "versions"}</Badge>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Renewal versions remain linked to the selected policy record. Cover effective dates and record dates are shown separately.
      </p>
      {chain.missingParent && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-800 dark:text-amber-300" role="status">
          <Link2Off className="h-3.5 w-3.5 shrink-0" /> Earlier linked policy is not present in this register view.
        </p>
      )}
      {chain.cycleDetected && <p className="mt-2 text-xs text-destructive" role="alert">A renewal link cycle was detected; remaining records are not repeated.</p>}
      {chain.records.length > 1 && (
        <ol className="mt-3 space-y-2 border-l pl-3">
          {chain.records.map((record, index) => {
            const end = record.endDate || record.maturityDate;
            const renewalStart = index > 0;
            return (
              <li key={record.id} className="relative">
                <span className={`absolute -left-[17px] top-1.5 h-2 w-2 rounded-full ${record.id === policy.id ? "bg-primary" : "bg-muted-foreground/40"}`} />
                <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs font-medium">{record.policyName} {record.id === policy.id && <span className="text-muted-foreground">(selected)</span>}</p>
                    <p className="font-mono text-[10px] text-muted-foreground">{record.policyNumber || "Policy number not recorded"}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {renewalStart ? "Renewal effective" : "Cover period"}: {formatAssetDate(record.startDate)} – {formatAssetDate(end)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">Recorded {formatAssetDate(record.createdAt instanceof Date ? record.createdAt.toISOString() : record.createdAt)}</p>
                  </div>
                  <div className="shrink-0">
                    <InsurancePolicyViewer policyId={record.id} policyName={record.policyName} fileName={documentName(record)} />
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
