import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetSerialNumber } from "@/components/AssetSerialNumber";
import { AssetEntryMenu } from "@/components/AssetEntryMenu";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { ActionsMenu, DeleteActionMenu } from "@/components/ActionsMenu";
import {
  AlertTriangle,
  Archive,
  Download,
  Edit2,
  FileText,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Upload,
} from "lucide-react";
import type { InsurancePolicy } from "@shared/schema";
import { totalInsurancePremiumPaid } from "@shared/insurance-premium";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import {
  groupCarPolicies,
  insuranceCoverageStatus,
  insuranceTodayIso,
} from "@shared/insurance-register-groups";
import {
  insuranceInvestmentValue,
  resolvedInsuranceCategory,
  resolvedInsurancePurpose,
  type InsuranceCategory,
  type InsurancePurpose,
} from "@shared/insurance-policy";
import { AssetPerformanceComparisonCard } from "@/components/AssetPerformanceComparison";
import { ManualCashFlowDialog, type ManualCashFlowTarget } from "@/components/ManualCashFlowDialog";
import { InvestmentHistoryAccess } from "@/components/InvestmentHistoryAccess";
import { manualCashFlowEndpoint } from "@/lib/manualCashFlowEndpoint";
import { ManualCashFlowEntryPanel } from "@/components/ManualCashFlowEntryPanel";
import { InsuranceInvestmentHistoryPanel } from "@/components/InsuranceInvestmentHistoryPanel";
import { InsurancePolicyViewer } from "@/components/InsurancePolicyViewer";
import { InsuranceRenewalHistory } from "@/components/InsuranceRenewalHistory";

const CATEGORY_LABELS: Record<InsuranceCategory, string> = {
  CARS: "Cars",
  HOME: "Home insurance policies",
  MEDICLAIM: "Medical policies",
  TRAVEL: "Travel policies",
  OTHER: "Other protection policies",
};

type DocumentMetadata = {
  fileName?: string | null;
  filename?: string | null;
  originalName?: string | null;
  name?: string | null;
  mimeType?: string | null;
  contentType?: string | null;
  fileSize?: number | null;
  size?: number | null;
  uploadedAt?: string | null;
  createdAt?: string | null;
};

type RegisterPolicy = InsurancePolicy & {
  endDate?: string | null;
  description?: string | null;
  premiumPaid?: number | null;
  sumInsured?: number | null;
  document?: DocumentMetadata | null;
  attachment?: DocumentMetadata | null;
  documentMetadata?: DocumentMetadata | null;
  attachmentMetadata?: DocumentMetadata | null;
  documentAccessStatus?: "available" | "missing" | "unavailable";
};

function fmtINR(value: number | null | undefined) {
  if (value == null) return "—";
  return "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

function fmtPolicyAmount(value: number | null | undefined, currency = "INR") {
  if (value == null) return "—";
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency", currency, currencyDisplay: currency === "USD" ? "code" : "symbol",
    maximumFractionDigits: 2,
  }).format(value);
}

function currencyTotals(policies: RegisterPolicy[], field: "premium" | "cover" | "paidTotal") {
  const totals = new Map<string, number>();
  for (const policy of policies) {
    const currency = (field === "cover" ? policy.sumInsuredCurrency : policy.premiumCurrency) || "INR";
    const value = field === "premium" ? policyPremium(policy)
      : field === "paidTotal" ? totalInsurancePremiumPaid(policyPremium(policy), policy.premiumPaidYears)
      : policyCover(policy);
    totals.set(currency, (totals.get(currency) || 0) + (value || 0));
  }
  return totals.size ? [...totals].sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, value]) => fmtPolicyAmount(value, currency)).join(" · ") : fmtPolicyAmount(0);
}

function policyEndDate(policy: RegisterPolicy) {
  return policy.endDate || policy.maturityDate || null;
}

function renewalParentId(policy: RegisterPolicy) {
  const record = policy as any;
  const value = record.renewedFromId || record.renewedFromPolicyId || record.previousPolicyId || record.parentPolicyId || record.renewalOfPolicyId;
  return typeof value === "string" ? value : value?.id || null;
}

function policyDescription(policy: RegisterPolicy) {
  return policy.description || policy.notes || "";
}

function policyPremium(policy: RegisterPolicy) {
  return policy.premiumPaid ?? policy.premiumAmount ?? null;
}

function policyCover(policy: RegisterPolicy) {
  return policy.sumInsured ?? policy.sumAssured ?? null;
}

function documentMetadata(policy: RegisterPolicy): DocumentMetadata | null {
  return policy.document || policy.attachment || policy.documentMetadata || policy.attachmentMetadata || null;
}

type PolicyState = "Active" | "Renewal due" | "Expired" | "Scheduled" | "Check dates" | "Inactive" | "Archived";

function policyCoverage(policy: RegisterPolicy) {
  return insuranceCoverageStatus(policy, insuranceTodayIso());
}

function policyState(policy: RegisterPolicy): PolicyState {
  const state = policyCoverage(policy).state;
  if (state === "ARCHIVED") return "Archived";
  if (state === "INACTIVE") return "Inactive";
  if (state === "EXPIRED") return "Expired";
  if (state === "RENEWAL_DUE") return "Renewal due";
  if (state === "UPCOMING") return "Scheduled";
  if (state === "UNKNOWN") return "Check dates";
  return "Active";
}

function stateBadge(state: PolicyState) {
  if (state === "Expired") return "bg-destructive/10 text-destructive border-destructive/20";
  if (state === "Renewal due") return "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30";
  if (state === "Archived") return "bg-muted text-muted-foreground border-border";
  if (state === "Scheduled") return "bg-sky-500/10 text-sky-800 dark:text-sky-300 border-sky-500/30";
  if (state === "Check dates" || state === "Inactive") return "bg-muted text-muted-foreground border-border";
  return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30";
}

function formatBytes(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return null;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

async function uploadDocument(policyId: string, file: File) {
  if (!file.size) throw new Error("This file is empty. Please choose the original policy PDF.");
  if (file.size > 10 * 1024 * 1024) throw new Error("Policy documents must be 10 MB or smaller.");
  const data = new FormData();
  data.append("document", file);
  const response = await fetch(`/api/insurance-policies/${policyId}/document`, { method: "PUT", body: data, credentials: "include" });
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    const message = response.status === 401 ? "Your session has expired. Sign in again, then retry the upload."
      : response.status === 403 ? "You do not have permission to attach documents to this policy."
      : response.status === 413 ? "Policy documents must be 10 MB or smaller."
      : details?.message || `Document upload failed (${response.status}). Please retry.`;
    throw new Error(message);
  }
}

export default function InsurancePolicies() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<RegisterPolicy | null>(null);
  const [renewingPolicy, setRenewingPolicy] = useState<RegisterPolicy | null>(null);
  const globalEntityFilter = useEntityFilter();

  const { data: allPolicies = [], isLoading } = useQuery<RegisterPolicy[]>({
    queryKey: ["/api/insurance-policies"],
    queryFn: async () => {
      const response = await fetch("/api/insurance-policies");
      if (!response.ok) throw new Error("Unable to load insurance policies");
      return response.json();
    },
  });
  const policies = allPolicies.filter((policy) => globalEntityFilter.matchesId(policy.entityId));

  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => {
      const response = await fetch("/api/entities", { credentials: "include" });
      if (!response.ok) throw new Error("Unable to load owners");
      return response.json();
    },
  });
  const entityMap = new Map(entities.map((entity) => [entity.id, entity.name]));

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/insurance-policies/${id}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Delete failed");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });
      toast({ title: "Policy deleted" });
    },
    onError: (error: Error) => toast({ title: "Unable to delete policy", description: error.message, variant: "destructive" }),
  });

  const removeDocumentMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/insurance-policies/${id}/document`, { method: "DELETE" });
      if (!response.ok) throw new Error((await response.text()) || "Document removal failed");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });
      toast({ title: "Policy document removed" });
    },
    onError: (error: Error) => toast({ title: "Unable to remove document", description: error.message, variant: "destructive" }),
  });

  const archivedPolicies = policies.filter((policy) => !!policy.archivedAt);
  const currentPolicies = policies.filter((policy) => !policy.archivedAt);
  const protectionPolicies = currentPolicies.filter((policy) => resolvedInsurancePurpose(policy) === "PROTECTION");
  const carProtectionPolicies = policies.filter((policy) =>
    resolvedInsurancePurpose(policy) === "PROTECTION" && resolvedInsuranceCategory(policy) === "CARS");
  const carGroups = groupCarPolicies(carProtectionPolicies);
  const investmentPolicies = currentPolicies.filter((policy) => resolvedInsurancePurpose(policy) === "INVESTMENT");
  const totalPremium = currencyTotals(currentPolicies, "premium");
  const missingPaidYears = currentPolicies.filter(policy =>
    totalInsurancePremiumPaid(policyPremium(policy), policy.premiumPaidYears) == null).length;
  const totalPaid = missingPaidYears ? "Unavailable" : currencyTotals(currentPolicies, "paidTotal");
  const totalCover = currencyTotals(protectionPolicies, "cover");
  const totalInvestmentValue = investmentPolicies.reduce((sum, policy) => sum + insuranceInvestmentValue(policy), 0);
  const activeCount = currentPolicies.filter((policy) => policyState(policy) === "Active").length;
  const dueSoonPolicies = currentPolicies.filter((policy) => policyState(policy) === "Renewal due");
  const expiredPolicies = currentPolicies.filter((policy) => policyState(policy) === "Expired");
  const scheduledCount = currentPolicies.filter((policy) => policyState(policy) === "Scheduled").length;
  const checkDatesCount = currentPolicies.filter((policy) => policyState(policy) === "Check dates").length;
  const inactiveCount = currentPolicies.filter((policy) => policyState(policy) === "Inactive").length;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6" data-testid="page-insurance-policies">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold" data-testid="text-page-title">
            <Shield className="h-6 w-6" />
            Insurance Policy Register
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Keep protection cover and investment-linked insurance records in one secure register.
          </p>
          <p className="mt-2 text-xs font-medium text-muted-foreground">
            Protection cover is excluded from net worth. Only an investment policy's current fund or surrender value is included.
          </p>
        </div>
        <AssetEntryMenu>
          <Dialog open={showAdd} onOpenChange={setShowAdd}>
            <DialogTrigger asChild>
              <Button data-testid="button-add-policy"><Plus className="mr-2 h-4 w-4" />Add Policy</Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
              <DialogHeader><DialogTitle>Add insurance policy</DialogTitle></DialogHeader>
              <PolicyForm onSave={() => { setShowAdd(false); refresh(); }} />
            </DialogContent>
          </Dialog>
        </AssetEntryMenu>
      </div>

      <InsuranceInvestmentHistoryPanel matches={id => globalEntityFilter.matchesId(id)} scopeLabel={globalEntityFilter.label} />
      <ManualCashFlowEntryPanel title="Investment policy cash-flow entry" targets={investmentPolicies.map((policy) => ({ assetClass: "INSURANCE_INVESTMENT" as const, id: policy.id, name: policy.policyName, currency: "INR" }))} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <SummaryCard label="Current policies" value={String(currentPolicies.length)}
          detail={[
            `${activeCount} active`,
            dueSoonPolicies.length ? `${dueSoonPolicies.length} renewal due` : "",
            scheduledCount ? `${scheduledCount} scheduled` : "",
            checkDatesCount ? `${checkDatesCount} check dates` : "",
            inactiveCount ? `${inactiveCount} inactive` : "",
            `${archivedPolicies.length} archived`,
          ].filter(Boolean).join(" · ")}
          testId="text-total-policies" />
        <SummaryCard label="Annual premium paid" value={totalPremium} detail="Separate totals by currency" privateValue testId="text-total-premium" />
        <SummaryCard label="Total premium paid" value={totalPaid}
          detail={missingPaidYears ? `Add paid years for ${missingPaidYears} ${missingPaidYears === 1 ? "policy" : "policies"} to calculate this` : "Annual premium × paid years · separate currencies"}
          privateValue testId="text-total-premium-paid" />
        <SummaryCard label="Protection cover" value={totalCover} detail="Separate currencies · Excluded from net worth" privateValue testId="text-total-cover" />
        <SummaryCard label="Investment value" value={fmtINR(totalInvestmentValue)} detail="Included in net worth" privateValue testId="text-investment-value" />
      </div>

      {(dueSoonPolicies.length > 0 || expiredPolicies.length > 0) && (
        <Card className={expiredPolicies.length > 0 ? "border-destructive/40 bg-destructive/5" : "border-amber-500/40 bg-amber-500/5"}>
          <CardContent className="flex gap-3 py-4">
            <AlertTriangle className={`mt-0.5 h-5 w-5 shrink-0 ${expiredPolicies.length > 0 ? "text-destructive" : "text-amber-600"}`} />
            <div>
              {expiredPolicies.length > 0 && (
                <p className="font-semibold text-destructive">{expiredPolicies.length} {expiredPolicies.length === 1 ? "policy has" : "policies have"} expired — check for replacement cover in the sections below.</p>
              )}
              {dueSoonPolicies.length > 0 && (
                <p className="font-medium text-amber-800 dark:text-amber-300">{dueSoonPolicies.length} {dueSoonPolicies.length === 1 ? "policy is" : "policies are"} due for renewal within 30 days.</p>
              )}
              <p className="mt-1 text-xs text-muted-foreground">Use Renew policy on the current record; saving the replacement will move this version to Archives.</p>
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="space-y-6">
          {policies.length === 0 && (
            <Card><CardContent className="py-5 text-sm text-muted-foreground">
              No insurance policies are recorded in this owner view. Empty categories remain listed below for register completeness.
            </CardContent></Card>
          )}
          <section className="space-y-4">
            <div className="flex items-start gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              <div><h2 className="font-semibold">Protection policies</h2><p className="text-xs text-muted-foreground">Cover and premiums do not count toward net worth.</p></div>
            </div>
            <details open className="rounded-lg border border-border/80 bg-card">
              <summary className="cursor-pointer list-none border-b bg-muted/30 px-4 py-3 font-semibold marker:hidden">
                <span className="flex items-center justify-between gap-3">
                  <span>Cars</span><span className="text-xs font-normal text-muted-foreground">{carGroups.length} recorded vehicle {carGroups.length === 1 ? "group" : "groups"}</span>
                </span>
              </summary>
              <div className="space-y-3 p-3 sm:p-4">
                <p className="text-xs text-muted-foreground">This list is derived from recorded policies and is not a complete vehicle inventory. Status reflects recorded dates, not insurer verification.</p>
                {carGroups.length === 0 ? (
                  <p className="rounded-md border border-dashed px-4 py-5 text-sm text-muted-foreground">No car policies recorded.</p>
                ) : carGroups.map((group) => (
                  <section key={group.key} className="overflow-hidden rounded-md border bg-background">
                    <div className="flex flex-col gap-2 border-b bg-muted/20 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h3 className="font-semibold">{group.title}</h3>
                        <p className="mt-1 text-xs font-medium text-foreground">Recorded cover status: {group.coverage.label}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{group.coverage.comment}</p>
                        {!group.policies.length && (
                          <p className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                            No current recorded cover. Review Archives or record a renewal when available.
                          </p>
                        )}
                      </div>
                      {group.coverage.renewalDate && (
                        <p className="shrink-0 text-xs text-muted-foreground">Renewal due {formatAssetDate(group.coverage.renewalDate)}</p>
                      )}
                    </div>
                    {group.policies.length > 0 && (
                      <div className="p-3 sm:p-4">
                        <PolicySection
                          title="Recorded policies"
                          description={group.title}
                          policies={group.policies}
                          emptyMessage="No current policy records."
                          entityMap={entityMap}
                          showInvestmentValue={false}
                          onEdit={setEditingPolicy}
                          onRenew={setRenewingPolicy}
                          onDelete={(id) => deleteMutation.mutate(id)}
                          onRemoveDocument={(id) => removeDocumentMutation.mutate(id)}
                          onDocumentChanged={refresh}
                        />
                      </div>
                    )}
                  </section>
                ))}
              </div>
            </details>
            {(["MEDICLAIM", "TRAVEL", "HOME", "OTHER"] as InsuranceCategory[]).map((category) => {
              const categoryPolicies = protectionPolicies.filter((policy) => resolvedInsuranceCategory(policy) === category);
              return (
                <details key={category} open className="rounded-lg border border-border/80 bg-card">
                  <summary className="cursor-pointer list-none border-b bg-muted/30 px-4 py-3 font-semibold marker:hidden">
                    <span className="flex items-center justify-between gap-3">
                      <span>{CATEGORY_LABELS[category]}</span>
                      <span className="text-xs font-normal text-muted-foreground">{categoryPolicies.length} {categoryPolicies.length === 1 ? "policy" : "policies"}</span>
                    </span>
                  </summary>
                  <div className="p-3 sm:p-4">
                    {categoryPolicies.length === 0 ? (
                      <p className="rounded-md border border-dashed px-4 py-5 text-sm text-muted-foreground">No {CATEGORY_LABELS[category].toLowerCase()} recorded.</p>
                    ) : (
                      <PolicySection
                        title={CATEGORY_LABELS[category]}
                        description=""
                        policies={categoryPolicies}
                        emptyMessage={`No ${CATEGORY_LABELS[category].toLowerCase()} recorded.`}
                        entityMap={entityMap}
                        showInvestmentValue={false}
                        onEdit={setEditingPolicy}
                        onRenew={setRenewingPolicy}
                        onDelete={(id) => deleteMutation.mutate(id)}
                        onRemoveDocument={(id) => removeDocumentMutation.mutate(id)}
                        onDocumentChanged={refresh}
                      />
                    )}
                  </div>
                </details>
              );
            })}
          </section>
          <PolicySection
            title="Investment policies"
            description="ULIPs, endowment and similar policies. Only current fund or surrender value counts toward net worth."
            policies={investmentPolicies}
            emptyMessage="No investment-linked policies in this owner view."
            entityMap={entityMap}
            showInvestmentValue
            onEdit={setEditingPolicy}
            onRenew={setRenewingPolicy}
            onDelete={(id) => deleteMutation.mutate(id)}
            onRemoveDocument={(id) => removeDocumentMutation.mutate(id)}
            onDocumentChanged={refresh}
          />
          {archivedPolicies.length > 0 && (
            <details className="rounded-lg border bg-card">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-medium">
                <Archive className="h-4 w-4 text-muted-foreground" /> Archives ({archivedPolicies.length})
                <span className="ml-auto text-xs font-normal text-muted-foreground">Previous policy years</span>
              </summary>
              <div className="border-t p-4">
                <PolicySection
                  title="Archived policies"
                  description="Prior versions retained with their documents."
                  policies={archivedPolicies}
                  emptyMessage="No archived policies."
                  entityMap={entityMap}
                  showInvestmentValue
                  readOnly
                  onEdit={setEditingPolicy}
                  onDelete={(id) => deleteMutation.mutate(id)}
                  onRemoveDocument={(id) => removeDocumentMutation.mutate(id)}
                  onDocumentChanged={refresh}
                />
              </div>
            </details>
          )}
        </div>
      )}

      <Dialog open={!!editingPolicy} onOpenChange={(open) => { if (!open) setEditingPolicy(null); }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader><DialogTitle>Edit policy</DialogTitle></DialogHeader>
          {editingPolicy && (
            <PolicyForm
              policy={editingPolicy}
              onSave={() => { setEditingPolicy(null); refresh(); }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={!!renewingPolicy} onOpenChange={(open) => { if (!open) setRenewingPolicy(null); }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader><DialogTitle>Renew policy</DialogTitle></DialogHeader>
          {renewingPolicy && <PolicyForm renewFrom={renewingPolicy} onSave={() => { setRenewingPolicy(null); refresh(); }} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SummaryCard({ label, value, detail, privateValue, testId }: {
  label: string;
  value: string;
  detail?: string;
  privateValue?: boolean;
  testId: string;
}) {
  return (
    <Card className="border-border/60">
      <CardContent className="px-5 py-4">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{label}</p>
        <p className="mt-1.5 text-2xl font-bold tracking-tight" data-testid={testId} data-private={privateValue || undefined}>{value}</p>
        {detail && <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>}
      </CardContent>
    </Card>
  );
}

type PolicyDisplayProps = {
  serialNumber?: number;
  policy: RegisterPolicy;
  ownerName?: string;
  onEdit: () => void;
  onRenew?: () => void;
  onDelete: () => void;
  onRemoveDocument: () => void;
  onDocumentChanged: () => void;
  showInvestmentValue: boolean;
  readOnly?: boolean;
};

function PolicySection({
  title,
  description,
  icon,
  policies,
  emptyMessage,
  entityMap,
  showInvestmentValue,
  readOnly = false,
  onEdit,
  onRenew,
  onDelete,
  onRemoveDocument,
  onDocumentChanged,
}: {
  title: string;
  description: string;
  icon?: React.ReactNode;
  policies: RegisterPolicy[];
  emptyMessage: string;
  entityMap: Map<string, string>;
  showInvestmentValue: boolean;
  readOnly?: boolean;
  onEdit: (policy: RegisterPolicy) => void;
  onRenew?: (policy: RegisterPolicy) => void;
  onDelete: (id: string) => void;
  onRemoveDocument: (id: string) => void;
  onDocumentChanged: () => void;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-start gap-2">
        {icon}
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
      </div>
      {policies.length === 0 ? (
        <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">{emptyMessage}</CardContent></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Policy</th>
                  <th className="px-4 py-3 font-medium">Covered item</th>
                  <th className="px-4 py-3 font-medium">Period</th>
                  <th className="px-4 py-3 text-right font-medium">Annual premium paid</th>
                  <th className="px-4 py-3 text-right font-medium">Total premium paid</th>
                  <th className="px-4 py-3 text-right font-medium">Sum insured</th>
                  {showInvestmentValue && <th className="px-4 py-3 text-right font-medium">Current value</th>}
                  {showInvestmentValue && <th className="px-4 py-3 font-medium">Performance</th>}
                  <th className="w-20 px-4 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {policies.map((policy, serialIndex) => (
                  <PolicyTableRow
                    serialNumber={serialIndex + 1}
                    key={policy.id}
                    policy={policy}
                    ownerName={policy.entityId ? entityMap.get(policy.entityId) : undefined}
                    showInvestmentValue={showInvestmentValue}
                    readOnly={readOnly}
                    onEdit={() => onEdit(policy)}
                    onRenew={onRenew ? () => onRenew(policy) : undefined}
                    onDelete={() => onDelete(policy.id)}
                    onRemoveDocument={() => onRemoveDocument(policy.id)}
                    onDocumentChanged={onDocumentChanged}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <div className="divide-y lg:hidden">
            {policies.map((policy, serialIndex) => (
              <PolicyCard
                serialNumber={serialIndex + 1}
                key={policy.id}
                policy={policy}
                ownerName={policy.entityId ? entityMap.get(policy.entityId) : undefined}
                showInvestmentValue={showInvestmentValue}
                readOnly={readOnly}
                onEdit={() => onEdit(policy)}
                onRenew={onRenew ? () => onRenew(policy) : undefined}
                onDelete={() => onDelete(policy.id)}
                onRemoveDocument={() => onRemoveDocument(policy.id)}
                onDocumentChanged={onDocumentChanged}
              />
            ))}
          </div>
        </Card>
      )}
    </section>
  );
}

function PolicyTableRow(props: PolicyDisplayProps) {
  const { policy, ownerName, onEdit, onRenew, onDelete, onRemoveDocument, onDocumentChanged, showInvestmentValue, readOnly } = props;
  const state = policyState(policy);
  const coverageComment = resolvedInsuranceCategory(policy) !== "CARS" && resolvedInsurancePurpose(policy) === "PROTECTION"
    ? policyCoverage(policy).comment : "";
  return (
    <tr className="align-top hover:bg-muted/20" data-testid={`row-policy-${policy.id}`}>
      <td className="px-4 py-4">
        <div className="flex items-center gap-2">
          {props.serialNumber != null && <AssetSerialNumber number={props.serialNumber} />}<span className="font-semibold" data-testid={`text-policy-name-${policy.id}`}>{policy.policyName}</span>
          <Badge variant="outline" className={stateBadge(state)}>{state}</Badge>
        </div>
        {coverageComment && <p className="mt-1 max-w-sm text-xs leading-5 text-muted-foreground">{coverageComment}</p>}
        <p className="mt-1 text-sm font-semibold text-foreground" data-testid={`text-policy-insurer-${policy.id}`}>{policy.insurer || "Insurer not specified"}</p>
        <p className="mt-0.5 font-mono text-xs text-muted-foreground">{policy.policyNumber}</p>
        {renewalParentId(policy) && <p className="mt-1 text-[11px] text-primary">Renewal effective {formatAssetDate(policy.startDate)} · linked policy history below</p>}
        {ownerName && <Badge variant="secondary" className="mt-2 text-[10px]">{ownerName}</Badge>}
        <div className="mt-3 space-y-2">
          <p className="text-xs text-muted-foreground">Policy attachment</p>
          <PolicyDocument {...{ policy, onRemoveDocument, onDocumentChanged, readOnly }} />
          <PolicyHistoryAccess {...props} />
        </div>
      </td>
      <td className="w-[280px] min-w-[240px] whitespace-normal break-words px-4 py-4 text-sm font-semibold leading-6 text-foreground" data-testid={`text-policy-description-${policy.id}`}>{policyDescription(policy) || "—"}</td>
      <td className="whitespace-nowrap px-4 py-4 text-xs">
        <div>{formatAssetDate(policy.startDate)}</div>
        <div className="my-0.5 text-muted-foreground">to</div>
        <div>{formatAssetDate(policyEndDate(policy))}</div>
      </td>
      <td className="whitespace-nowrap px-4 py-4 text-right font-medium" data-private>{fmtPolicyAmount(policyPremium(policy), policy.premiumCurrency || "INR")}</td>
      <td className="whitespace-nowrap px-4 py-4 text-right" data-private>
        {fmtPolicyAmount(totalInsurancePremiumPaid(policyPremium(policy), policy.premiumPaidYears), policy.premiumCurrency || "INR")}
        {policy.premiumPaidYears == null && <span className="block text-xs text-muted-foreground">Add paid years</span>}
      </td>
      <td className="whitespace-nowrap px-4 py-4 text-right font-semibold" data-private>{fmtPolicyAmount(policyCover(policy), policy.sumInsuredCurrency || "INR")}</td>
      {showInvestmentValue && <td className="whitespace-nowrap px-4 py-4 text-right font-semibold text-blue-700 dark:text-blue-300" data-private>{fmtINR(insuranceInvestmentValue(policy))}</td>}
      {showInvestmentValue && <td className="px-4 py-4"><InsurancePerformanceDialog policy={policy} readOnly={readOnly} /></td>}
      <td className="px-4 py-4">
        {!readOnly && <div className="flex justify-end gap-1">
          {onRenew && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onRenew} aria-label={`Renew ${policy.policyName}`} data-testid={`button-renew-${policy.id}`}><RefreshCw className="h-4 w-4" /></Button>}
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onEdit} aria-label={`Edit ${policy.policyName}`} data-testid={`button-edit-${policy.id}`}>
            <Edit2 className="h-4 w-4" />
          </Button>
          <DeleteActionMenu
            itemLabel="policy"
            triggerLabel={`${policy.policyName} actions`}
            triggerTestId={`button-actions-${policy.id}`}
            menuItemTestId={`button-delete-${policy.id}`}
            onDelete={() => { if (confirm(`Delete "${policy.policyName}"?`)) onDelete(); }}
          />
        </div>}
      </td>
    </tr>
  );
}

function PolicyCard(props: PolicyDisplayProps) {
  const { policy, ownerName, onEdit, onRenew, onDelete, onRemoveDocument, onDocumentChanged, showInvestmentValue, readOnly } = props;
  const state = policyState(policy);
  const coverageComment = resolvedInsuranceCategory(policy) !== "CARS" && resolvedInsurancePurpose(policy) === "PROTECTION"
    ? policyCoverage(policy).comment : "";
  return (
    <div className="space-y-4 p-4" data-testid={`card-policy-${policy.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {props.serialNumber != null && <AssetSerialNumber number={props.serialNumber} />}<h3 className="font-semibold" data-testid={`text-policy-name-${policy.id}`}>{policy.policyName}</h3>
            <Badge variant="outline" className={stateBadge(state)}>{state}</Badge>
          </div>
          {coverageComment && <p className="mt-1 text-xs leading-5 text-muted-foreground">{coverageComment}</p>}
          <p className="mt-1 text-sm leading-5">
            <span className="font-semibold text-foreground" data-testid={`text-policy-insurer-${policy.id}`}>{policy.insurer || "Insurer not specified"}</span>
            <span className="text-muted-foreground"> · <span className="font-mono text-xs">{policy.policyNumber}</span></span>
          </p>
          {renewalParentId(policy) && <p className="mt-1 text-[11px] text-primary">Renewal effective {formatAssetDate(policy.startDate)} · linked policy history below</p>}
          {ownerName && <Badge variant="secondary" className="mt-2 text-[10px]">{ownerName}</Badge>}
        </div>
        {!readOnly && <div className="flex shrink-0">
          {onRenew && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onRenew} aria-label={`Renew ${policy.policyName}`}><RefreshCw className="h-4 w-4" /></Button>}
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onEdit} aria-label={`Edit ${policy.policyName}`}><Edit2 className="h-4 w-4" /></Button>
          <DeleteActionMenu
            itemLabel="policy"
            triggerLabel={`${policy.policyName} actions`}
            triggerTestId={`button-actions-${policy.id}`}
            menuItemTestId={`button-delete-${policy.id}`}
            onDelete={() => { if (confirm(`Delete "${policy.policyName}"?`)) onDelete(); }}
          />
        </div>}
      </div>
      {policyDescription(policy) && <p className="break-words text-base font-semibold leading-6 text-foreground" data-testid={`text-policy-description-${policy.id}`}>{policyDescription(policy)}</p>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div><p className="text-xs text-muted-foreground">Cover period</p><p>{formatAssetDate(policy.startDate)} – {formatAssetDate(policyEndDate(policy))}</p></div>
        <div className="text-right" data-private><p className="text-xs text-muted-foreground">Annual premium paid</p><p className="font-medium">{fmtPolicyAmount(policyPremium(policy), policy.premiumCurrency || "INR")}</p></div>
        <div className="text-right" data-private>
          <p className="text-xs text-muted-foreground">Total premium paid</p>
          <p className="font-medium" data-testid={`text-policy-total-premium-${policy.id}`}>
            {fmtPolicyAmount(totalInsurancePremiumPaid(policyPremium(policy), policy.premiumPaidYears), policy.premiumCurrency || "INR")}
          </p>
          {policy.premiumPaidYears == null && <p className="text-xs text-muted-foreground">Add paid years to calculate</p>}
          {policy.premiumPaidYears != null && <p className="text-xs text-muted-foreground">{policy.premiumPaidYears} paid {policy.premiumPaidYears === 1 ? "year" : "years"}</p>}
        </div>
        <div data-private><p className="text-xs text-muted-foreground">Sum insured</p><p className="font-semibold">{fmtPolicyAmount(policyCover(policy), policy.sumInsuredCurrency || "INR")}</p></div>
        {showInvestmentValue && <div className="text-right" data-private><p className="text-xs text-muted-foreground">Current fund / surrender value</p><p className="font-semibold text-blue-700 dark:text-blue-300">{fmtINR(insuranceInvestmentValue(policy))}</p></div>}
      </div>
      {showInvestmentValue && <InsurancePerformanceDialog policy={policy} readOnly={readOnly} />}
      <PolicyDocument {...{ policy, onRemoveDocument, onDocumentChanged, readOnly }} />
      <PolicyHistoryAccess {...props} />
    </div>
  );
}

function PolicyHistoryAccess({ policy, readOnly, onEdit, onRenew, onRemoveDocument, onDocumentChanged }: {
  policy: RegisterPolicy; readOnly?: boolean; onEdit: () => void; onRenew?: () => void;
  onRemoveDocument: () => void; onDocumentChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const allPolicies = queryClient.getQueryData<RegisterPolicy[]>(["/api/insurance-policies"]) || [];
  return <InvestmentHistoryAccess name={policy.policyName}>
    {resolvedInsurancePurpose(policy) === "INVESTMENT" ? (
      readOnly ? <p className="text-sm">This policy is read-only. Ask a workspace editor to review its cash-flow history.</p> :
      <ManualCashFlowDialog target={{ assetClass: "INSURANCE_INVESTMENT", id: policy.id, name: policy.policyName, currency: (policy as any).currency || "INR" }} />
    ) : <p className="text-sm text-muted-foreground">Protection-policy history is recorded through policy documents and renewals. Protection cover remains excluded from investment value and XIRR.</p>}
    <InsuranceRenewalHistory policy={policy} policies={allPolicies} />
    <PolicyDocument {...{ policy, readOnly, onRemoveDocument, onDocumentChanged }} />
    {!readOnly && <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={onEdit}>Review policy record</Button>{onRenew && <Button variant="outline" onClick={onRenew}>Record renewal</Button>}</div>}
  </InvestmentHistoryAccess>;
}

function InsurancePerformanceDialog({ policy, readOnly = false }: { policy: RegisterPolicy; readOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const target: ManualCashFlowTarget = {
    assetClass: "INSURANCE_INVESTMENT",
    id: policy.id,
    name: policy.policyName,
    currency: (policy as any).currency || "INR",
  };
  const endpoint = manualCashFlowEndpoint(target, "performance");
  const { data: performance, isLoading } = useQuery<any>({
    queryKey: ["asset-performance", endpoint],
    queryFn: async () => {
      const response = await fetch(endpoint, { credentials: "include" });
      if (!response.ok) throw new Error("Unable to load policy performance");
      return response.json();
    },
    enabled: open,
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 text-xs" data-testid={`button-insurance-performance-${policy.id}`}>
          XIRR check
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100vw-1rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{policy.policyName} — Performance</DialogTitle>
        </DialogHeader>
        {!readOnly && <ManualCashFlowDialog target={target} trigger={<Button data-testid="button-detail-reconstruct-history">Reconstruct history</Button>} />}
        <AssetPerformanceComparisonCard
          isLoading={isLoading}
          performance={performance || {
            reportedXirr: null,
            calculatedXirr: null,
            asOfDate: policyEndDate(policy),
            calculationStatus: "incomplete",
            unavailableReason: "Premium totals and the latest fund or surrender value are not a complete dated investment ledger. Record every premium, withdrawal, distribution, charge, and terminal valuation before calculating XIRR.",
          }}
        />
        {!readOnly && <div className="flex justify-end"><ManualCashFlowDialog target={target} /></div>}
      </DialogContent>
    </Dialog>
  );
}

export function PolicyDocument({ policy, onRemoveDocument, onDocumentChanged, readOnly }: {
  policy: RegisterPolicy;
  onRemoveDocument: () => void;
  onDocumentChanged: () => void;
  readOnly?: boolean;
}) {
  const { toast } = useToast();
  const [uploading, setUploading] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const metadata = documentMetadata(policy);
  const fileName = metadata?.fileName || metadata?.filename || metadata?.originalName || metadata?.name || "Policy document";
  const size = formatBytes(metadata?.fileSize ?? metadata?.size);
  const uploadedAt = metadata?.uploadedAt || metadata?.createdAt;
  const documentAccessStatus = policy.documentAccessStatus;

  const statusCheck = <Button
    type="button"
    variant="ghost"
    size="sm"
    className="h-7 px-2 text-xs"
    onClick={() => { void onDocumentChanged(); }}
  >
    <RefreshCw className="mr-1 h-3.5 w-3.5" />
    Check again
  </Button>;

  const replace = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      await uploadDocument(policy.id, file);
      await onDocumentChanged();
      toast({ title: metadata ? "Policy document replaced" : "Policy document uploaded" });
      setUploadOpen(false);
      setSelectedFile(null);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Upload failed. Please retry.");
    } finally {
      setUploading(false);
    }
  };

  const uploadDialog = <Dialog open={uploadOpen} onOpenChange={open => { if (!uploading) setUploadOpen(open); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{metadata ? "Replace policy document" : "Upload policy document"}</DialogTitle></DialogHeader>
      <p className="text-sm">{policy.policyName}</p>
      <Label htmlFor={`policy-file-${policy.id}`}>Policy PDF or image</Label>
      <Input id={`policy-file-${policy.id}`} type="file" accept=".pdf,application/pdf,.jpg,.jpeg,.png,.webp"
        disabled={uploading} onChange={event => {
          const file = event.target.files?.[0];
          if (file) { setSelectedFile(file); setUploadError(null); }
          event.target.value = "";
        }} />
      <p className="text-xs text-muted-foreground">PDF, JPEG, PNG or WebP. Maximum 10 MB. PDFs are stored as documents; text extraction is not required.</p>
      {selectedFile && <p className="text-sm break-all" role="status">Selected: {selectedFile.name} ({formatBytes(selectedFile.size)})</p>}
      {metadata && <p className="text-sm">The existing document stays attached unless this upload succeeds.</p>}
      {uploadError && <p role="alert" className="text-sm text-destructive break-words">{uploadError} Your selected file is retained while this dialog is open.</p>}
      <Button type="button" disabled={!selectedFile || uploading} onClick={() => replace(selectedFile || undefined)}>
        {uploading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Uploading…</> : uploadError ? "Retry upload" : metadata ? "Replace document" : "Attach document"}
      </Button>
    </DialogContent>
  </Dialog>;

  if (!metadata) {
    const statusText = documentAccessStatus === "missing"
      ? "No attachment uploaded."
      : documentAccessStatus === "unavailable"
        ? "Attachment access failed. The document may still be attached."
        : documentAccessStatus === "available"
          ? "Attachment available."
          : "Attachment status not confirmed.";
    return (
      <div className="min-w-[170px]">
        <p className={`text-xs ${documentAccessStatus === "unavailable" ? "text-destructive" : "text-muted-foreground"}`} role={documentAccessStatus === "unavailable" ? "alert" : undefined}>
          {statusText}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <InsurancePolicyViewer policyId={policy.id} policyName={policy.policyName} />
          {statusCheck}
          {documentAccessStatus === "missing" && !readOnly && (
            <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={() => setUploadOpen(true)}>
              <Upload className="h-3.5 w-3.5" />Upload
            </Button>
          )}
        </div>
        {!readOnly && documentAccessStatus === "missing" && uploadDialog}
      </div>
    );
  }

  return (
    <div className="min-w-[170px]">
      <div className="flex items-center gap-2">
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="max-w-[170px] truncate text-xs font-medium" title={fileName}>{fileName}</p>
          <p className="text-[10px] text-muted-foreground">
            {[size || metadata.mimeType || metadata.contentType || "PDF / image", uploadedAt ? `added ${formatAssetDate(uploadedAt)}` : null].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
      {documentAccessStatus === "unavailable" && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <p className="text-xs text-destructive" role="alert">Attachment access failed. The document may still be attached.</p>
          {statusCheck}
        </div>
      )}
      {readOnly && documentAccessStatus !== "unavailable" && (
        <div className="mt-1">{statusCheck}</div>
      )}
      <div className="mt-2 flex flex-wrap gap-1">
        <InsurancePolicyViewer policyId={policy.id} policyName={policy.policyName} fileName={fileName} />
        <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
          <a href={`/api/insurance-policies/${policy.id}/document?download=true`} download><Download className="mr-1 h-3.5 w-3.5" />Download</a>
        </Button>
        {!readOnly && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setUploadOpen(true)}>
          <Paperclip className="mr-1 h-3.5 w-3.5" />Replace
        </Button>}
        {!readOnly && <ActionsMenu
          triggerLabel={`Attachment actions for ${policy.policyName}`}
          className="h-7 w-7"
          items={[{
            label: "Remove attachment",
            destructive: true,
            icon: <Trash2 className="mr-1 h-3.5 w-3.5" />,
            onSelect: () => {
              if (confirm("Remove this policy document?")) onRemoveDocument();
            },
          }]}
        />}
      </div>
      {!readOnly && uploadDialog}
    </div>
  );
}

type RenewalPreview = {
  documentKind: "renewal_policy" | "policy" | "renewal_notice" | "unknown";
  previousPolicyNumber: string | null;
  insuredName: string | null;
  fields: {
    policyNumber: string | null;
    insurer: string | null;
    description: string | null;
    startDate: string | null;
    endDate: string | null;
    premiumAmount: number | null;
    sumAssured: number | null;
    premiumCurrency: string | null;
    sumInsuredCurrency: "INR" | "USD" | null;
  };
  warnings: string[];
};

function PolicyForm({ policy, renewFrom, onSave }: { policy?: RegisterPolicy; renewFrom?: RegisterPolicy; onSave: () => void }) {
  const { toast } = useToast();
  const seedPolicy = policy || renewFrom;
  const [saving, setSaving] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<File | null>(null);
  const [preview, setPreview] = useState<RenewalPreview | null>(null);
  const [readingDocument, setReadingDocument] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [renewalConfirmed, setRenewalConfirmed] = useState(false);
  const previewController = useRef<AbortController | null>(null);
  const previewGeneration = useRef(0);
  useEffect(() => () => {
    previewGeneration.current += 1;
    previewController.current?.abort();
  }, []);
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => {
      const response = await fetch("/api/entities", { credentials: "include" });
      if (!response.ok) throw new Error("Unable to load owners");
      return response.json();
    },
  });
  const [form, setForm] = useState({
    purpose: (!renewFrom && seedPolicy ? resolvedInsurancePurpose(seedPolicy) : "PROTECTION") as InsurancePurpose,
    category: (!renewFrom && seedPolicy ? resolvedInsuranceCategory(seedPolicy) : "OTHER") as InsuranceCategory,
    entityId: !renewFrom ? seedPolicy?.entityId || "" : "",
    policyNumber: renewFrom ? "" : seedPolicy?.policyNumber || "",
    policyName: seedPolicy?.policyName || "",
    insurer: seedPolicy?.insurer || "",
    description: seedPolicy ? policyDescription(seedPolicy) : "",
    premiumPaid: seedPolicy ? policyPremium(seedPolicy)?.toString() || "" : "",
    premiumPaidYears: renewFrom ? "1" : policy ? policy.premiumPaidYears?.toString() || "" : "1",
    premiumCurrency: seedPolicy?.premiumCurrency || "INR",
    sumInsured: seedPolicy ? policyCover(seedPolicy)?.toString() || "" : "",
    sumInsuredCurrency: seedPolicy?.sumInsuredCurrency || "INR",
    investmentValue: seedPolicy && resolvedInsurancePurpose(seedPolicy) === "INVESTMENT"
      ? insuranceInvestmentValue(seedPolicy).toString()
      : "",
    startDate: renewFrom ? "" : seedPolicy?.startDate || "",
    endDate: renewFrom ? "" : seedPolicy ? policyEndDate(seedPolicy) || "" : "",
  });

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const chooseDocument = (file: File | null) => {
    previewGeneration.current += 1;
    previewController.current?.abort();
    previewController.current = null;
    setReadingDocument(false);
    setSelectedDocument(file);
    setPreview(null);
    setPreviewError(null);
    setRenewalConfirmed(false);
  };

  const readRenewalDocument = async () => {
    if (!renewFrom || !selectedDocument || readingDocument) return;
    const generation = ++previewGeneration.current;
    const controller = new AbortController();
    previewController.current?.abort();
    previewController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 100_000);
    setReadingDocument(true);
    setPreview(null);
    setPreviewError(null);
    setRenewalConfirmed(false);
    try {
      const request = new FormData();
      request.append("document", selectedDocument);
      const response = await fetch(`/api/insurance-policies/${encodeURIComponent(renewFrom.id)}/renewal-preview`, {
        method: "POST",
        body: request,
        credentials: "include",
        signal: controller.signal,
      });
      if (!response.ok) {
        const details = await response.json().catch(() => null);
        throw new Error(details?.message || details?.error || `Document read failed (${response.status}).`);
      }
      const result = await response.json() as RenewalPreview;
      if (generation !== previewGeneration.current || controller.signal.aborted) return;
      setPreview(result);
      setRenewalConfirmed(false);
      const fields = result.fields || {};
      setForm((current) => ({
        ...current,
        ...(fields.policyNumber != null ? { policyNumber: fields.policyNumber } : {}),
        ...(fields.insurer != null ? { insurer: fields.insurer } : {}),
        ...(fields.description != null ? { description: fields.description } : {}),
        ...(fields.premiumAmount != null ? { premiumPaid: String(fields.premiumAmount) } : {}),
        ...(fields.sumAssured != null ? { sumInsured: String(fields.sumAssured) } : {}),
        ...(fields.startDate != null ? { startDate: assetDateInputValue(fields.startDate) } : {}),
        ...(fields.endDate != null ? { endDate: assetDateInputValue(fields.endDate) } : {}),
        ...(fields.premiumCurrency != null ? { premiumCurrency: fields.premiumCurrency } : {}),
        ...(fields.sumInsuredCurrency != null ? { sumInsuredCurrency: fields.sumInsuredCurrency } : {}),
      }));
    } catch (error) {
      if (generation !== previewGeneration.current) return;
      setPreviewError(controller.signal.aborted
        ? "Document reading took too long. Your selected file is retained; you can retry."
        : error instanceof Error ? error.message : "Unable to read this document. Your selected file is retained; you can retry.");
    } finally {
      window.clearTimeout(timeout);
      if (generation === previewGeneration.current) {
        setReadingDocument(false);
        if (previewController.current === controller) previewController.current = null;
      }
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (readingDocument) return;
    if (renewFrom && !renewalConfirmed) {
      toast({ title: "Confirm the renewal review", description: "Confirm that the new details and document belong to the selected policy.", variant: "destructive" });
      return;
    }
    if (!selectedDocument && !policy) {
      toast({ title: "Policy document required", description: "Upload the policy PDF or an image before saving.", variant: "destructive" });
      return;
    }
    const startDate = form.startDate ? assetDateToIso(form.startDate) : null;
    const endDate = form.endDate ? assetDateToIso(form.endDate) : null;
    if ((form.startDate && !startDate) || (form.endDate && !endDate)) {
      toast({ title: "Invalid date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    if (renewFrom && startDate && assetDateToIso(renewFrom.startDate) && startDate <= assetDateToIso(renewFrom.startDate)!) {
      toast({ title: "Invalid renewal effective date", description: "The new cover must start after the selected policy's original start date.", variant: "destructive" });
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      toast({ title: "Invalid cover period", description: "End date must be on or after start date.", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const savedPurpose = renewFrom ? resolvedInsurancePurpose(renewFrom) : form.purpose;
      const savedCategory = renewFrom ? resolvedInsuranceCategory(renewFrom) : form.category;
      const premiumPaid = form.premiumPaid ? Number(form.premiumPaid) : null;
      const sumInsured = form.sumInsured ? Number(form.sumInsured) : null;
      const investmentValue = savedPurpose === "INVESTMENT" && form.investmentValue !== ""
        ? Number(form.investmentValue)
        : null;
      const policyPayload = {
        purpose: savedPurpose,
        category: savedPurpose === "PROTECTION" ? savedCategory : "OTHER",
        entityId: renewFrom ? renewFrom.entityId || null : form.entityId || null,
        policyNumber: form.policyNumber.trim(),
        policyName: form.policyName.trim(),
        insurer: form.insurer.trim() || null,
        description: form.description.trim() || null,
        startDate,
        endDate,
        // Keep legacy API columns populated while deployments migrate.
        premiumAmount: premiumPaid,
        premiumPaidYears: form.premiumPaidYears ? Number(form.premiumPaidYears) : null,
        premiumCurrency: form.premiumCurrency,
        sumAssured: sumInsured,
        sumInsuredCurrency: form.sumInsuredCurrency,
        currentValue: investmentValue,
        fundValue: investmentValue,
        maturityDate: endDate,
        notes: form.description.trim() || null,
      };
      let response: Response;
      if (policy) {
        response = await fetch(`/api/insurance-policies/${policy.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(policyPayload),
        });
      } else {
        const request = new FormData();
        request.append("policy", JSON.stringify(policyPayload));
        request.append("document", selectedDocument!);
        if (renewFrom) request.append("renewalConfirmed", "true");
        response = await fetch(
          renewFrom ? `/api/insurance-policies/${renewFrom.id}/renew` : "/api/insurance-policies",
          { method: "POST", body: request },
        );
      }
      if (!response.ok) throw new Error((await response.text()) || "Save failed");
      const saved = await response.json().catch(() => null);
      const policyId = policy?.id || saved?.id || saved?.policy?.id;
      if (policy && selectedDocument) {
        if (!policyId) throw new Error("Policy saved, but the server did not return an ID for the document upload");
        await uploadDocument(policyId, selectedDocument);
      }
      toast({ title: policy ? "Policy updated" : renewFrom ? "Policy renewed and previous version archived" : "Policy added" });
      onSave();
    } catch (error) {
      toast({ title: "Unable to save policy", description: error instanceof Error ? error.message : "Save failed", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {renewFrom && (
        <div className="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-4" data-testid="renewal-target">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="text-sm font-semibold">Renewing the selected policy</p>
              <p className="mt-0.5 text-sm">{renewFrom.policyName} <span className="font-mono text-muted-foreground">· {renewFrom.policyNumber}</span></p>
              <p className="mt-1 text-xs text-muted-foreground">Current cover: {formatAssetDate(renewFrom.startDate)} – {formatAssetDate(policyEndDate(renewFrom))}. The existing record and document are retained in Archives.</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Owner, purpose and category stay fixed to this selected record: {renewFrom.entityId ? entities.find((entity) => entity.id === renewFrom.entityId)?.name || "existing owner" : "Unassigned"} · {resolvedInsurancePurpose(renewFrom) === "PROTECTION" ? `Protection / ${CATEGORY_LABELS[resolvedInsuranceCategory(renewFrom)]}` : "Investment-linked"}.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-primary/10 pt-2">
            <span className="text-xs text-muted-foreground">Existing policy evidence</span>
            <InsurancePolicyViewer policyId={renewFrom.id} policyName={renewFrom.policyName} fileName={documentMetadata(renewFrom)?.fileName || documentMetadata(renewFrom)?.filename || "Current policy document"} />
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {!renewFrom && <div className="sm:col-span-2">
          <Label>Policy purpose *</Label>
          <Select value={form.purpose} onValueChange={(value: InsurancePurpose) => setForm((current) => ({
            ...current,
            purpose: value,
            investmentValue: value === "PROTECTION" ? "" : current.investmentValue,
          }))}>
            <SelectTrigger data-testid="select-policy-purpose"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="PROTECTION">Protection — cover only, excluded from net worth</SelectItem>
              <SelectItem value="INVESTMENT">Investment — current value included in net worth</SelectItem>
            </SelectContent>
          </Select>
        </div>}
        {!renewFrom && form.purpose === "PROTECTION" && (
          <div className="sm:col-span-2">
            <Label>Protection category *</Label>
            <Select value={form.category} onValueChange={(value: InsuranceCategory) => setForm((current) => ({ ...current, category: value }))}>
              <SelectTrigger data-testid="select-policy-category"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.entries(CATEGORY_LABELS) as [InsuranceCategory, string][]).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div>
          <Label>Policy name *</Label>
          <Input value={form.policyName} onChange={set("policyName")} required data-testid="input-policy-name" />
        </div>
        <div>
          <Label>Policy number *</Label>
          <Input value={form.policyNumber} onChange={set("policyNumber")} required data-testid="input-policy-number" />
        </div>
        {!renewFrom && <div>
          <Label>Owner</Label>
          <Select value={form.entityId || "__none__"} onValueChange={(value) => setForm((current) => ({ ...current, entityId: value === "__none__" ? "" : value }))}>
            <SelectTrigger data-testid="select-policy-entity"><SelectValue placeholder="Select owner" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">Unassigned</SelectItem>
              {entities.map((entity) => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>}
        <div>
          <Label>Insurer *</Label>
          <Input value={form.insurer} onChange={set("insurer")} required={!policy} data-testid="input-insurer" />
        </div>
        <div className="sm:col-span-2">
          <Label>Covered item description *</Label>
          <Input value={form.description} onChange={set("description")} placeholder="e.g. Family health cover or vehicle registration" required={!policy} data-testid="input-policy-description" />
        </div>
        <div>
          <Label>Annual premium paid *</Label>
          <select aria-label="Premium currency" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={form.premiumCurrency} onChange={event => setForm(current => ({ ...current, premiumCurrency: event.target.value }))}>
            <option value="INR">INR — Indian rupee (₹)</option>
            <option value="USD">USD — US dollar ($)</option>
          </select>
          <Input type="number" min="0" step="0.01" value={form.premiumPaid} onChange={set("premiumPaid")} required={!policy} data-testid="input-premium" />
        </div>
        <div>
          <Label htmlFor="premium-paid-years">Paid years {policy ? "" : "*"}</Label>
          <Input id="premium-paid-years" type="number" min="1" max="150" step="1"
            value={form.premiumPaidYears} onChange={set("premiumPaidYears")}
            required={!policy} data-testid="input-premium-paid-years" />
          <p className="mt-1 text-xs text-muted-foreground">
            Count only years whose annual premium was actually paid. For older policies, enter the confirmed count; policy dates alone do not prove payment.
          </p>
          {form.premiumPaidYears && form.premiumPaid && (
            <p className="mt-1 text-sm font-medium" data-private>
              Total paid: {fmtPolicyAmount(totalInsurancePremiumPaid(Number(form.premiumPaid), Number(form.premiumPaidYears)), form.premiumCurrency)}
            </p>
          )}
        </div>
        <div>
          <Label>Sum insured *</Label>
          <select aria-label="Sum insured currency" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={form.sumInsuredCurrency} onChange={event => setForm(current => ({ ...current, sumInsuredCurrency: event.target.value }))}>
            <option value="INR">INR — Indian rupee (₹)</option>
            <option value="USD">USD — US dollar ($)</option>
          </select>
          <Input type="number" min="0" step="0.01" value={form.sumInsured} onChange={set("sumInsured")} required={!policy} data-testid="input-sum-insured" />
        </div>
        {(renewFrom ? resolvedInsurancePurpose(renewFrom) : form.purpose) === "INVESTMENT" && (
          <div className="sm:col-span-2">
            <Label>Current fund / surrender value *</Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={form.investmentValue}
              onChange={set("investmentValue")}
              required
              data-testid="input-investment-value"
            />
            <p className="mt-1 text-xs text-muted-foreground">This is the only insurance amount included in net worth.</p>
          </div>
        )}
        <div>
          <Label>{renewFrom ? "Renewal effective date (cover starts) *" : "Start date *"}</Label>
          <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.startDate)} onChange={set("startDate")} required={!policy} data-testid="input-start-date" />
          {form.startDate && !assetDateToIso(form.startDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
        </div>
        <div>
          <Label>{renewFrom ? "Cover ends / next renewal due *" : "End / renewal date *"}</Label>
          <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.endDate)} onChange={set("endDate")} required={!policy} data-testid="input-end-date" />
          {form.endDate && !assetDateToIso(form.endDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
        </div>
      </div>
      <div className="space-y-2">
        <Label>Policy document (PDF or image) *</Label>
        <Input type="file" accept=".pdf,application/pdf,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" required={!policy && !selectedDocument}
          onChange={(event) => {
            const file = event.target.files?.[0] || null;
            if (file) chooseDocument(file);
            event.target.value = "";
          }} data-testid="input-policy-document" />
        <p className="mt-1 text-xs text-muted-foreground">
          {selectedDocument ? `${selectedDocument.name} selected` : policy && documentMetadata(policy) ? "Choose a file to replace the current document when saving." : policy ? "Optional for this legacy policy." : "Required for a new policy."}
        </p>
        {renewFrom && (
          <>
            <p className="text-xs text-muted-foreground">Reading is optional and does not save or attach anything. Review all suggestions against the original document before saving.</p>
            {selectedDocument && (
              <Button type="button" variant="outline" onClick={() => void readRenewalDocument()} disabled={readingDocument}>
                {readingDocument ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Reading document…</> : previewError ? "Retry document read" : "Read renewal document"}
              </Button>
            )}
            {previewError && <p role="alert" className="text-sm text-destructive">{previewError}</p>}
            {preview && (
              <div className="space-y-3 rounded-md border bg-muted/20 p-3" data-testid="renewal-preview">
                <div className="flex items-start gap-2">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">Document read for review</p>
                    <p className="text-xs text-muted-foreground">Detected type: {preview.documentKind.replaceAll("_", " ")}</p>
                  </div>
                </div>
                <div className="grid gap-1 text-xs sm:grid-cols-2">
                  <p><span className="text-muted-foreground">Previous policy number:</span> {preview.previousPolicyNumber || "Not identified"}</p>
                  <p><span className="text-muted-foreground">Insured name:</span> {preview.insuredName || "Not identified"}</p>
                </div>
                {Object.entries(preview.fields || {}).filter(([, value]) => value != null).length > 0 && (
                  <div className="rounded border bg-background/60 p-2">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Extracted suggestions</p>
                    <div className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                      {Object.entries(preview.fields || {}).filter(([, value]) => value != null).map(([key, value]) => (
                        <p key={key} className="break-words"><span className="text-muted-foreground">{key.replace(/[A-Z]/g, letter => ` ${letter.toLowerCase()}`)}:</span> {String(value)}</p>
                      ))}
                    </div>
                  </div>
                )}
                {preview.warnings?.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-amber-800 dark:text-amber-300">{preview.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul>}
                {(preview.documentKind === "renewal_notice" || preview.documentKind === "unknown") && (
                  <p className="rounded bg-amber-500/10 p-2 text-xs font-medium text-amber-900 dark:text-amber-200" role="status">
                    This is not identified as a renewal policy document. Do not treat it as proof of completed renewal; verify the actual replacement policy before saving.
                  </p>
                )}
                <p className="text-xs text-muted-foreground">Extracted values are suggestions only and have been placed into editable fields where present. Nothing is saved until you explicitly submit.</p>
              </div>
            )}
            <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" disabled={readingDocument || saving} checked={renewalConfirmed} onChange={(event) => setRenewalConfirmed(event.target.checked)} />
              <span>I reviewed the new policy details and selected document, and confirm they belong to <strong>{renewFrom.policyName}</strong> ({renewFrom.policyNumber}).</span>
            </label>
          </>
        )}
      </div>
      <Button type="submit" disabled={saving || readingDocument || (!!renewFrom && !renewalConfirmed)} className="w-full" data-testid="button-save-policy">
        {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {policy ? "Update policy" : renewFrom ? "Save renewal and archive old policy" : "Add policy"}
      </Button>
    </form>
  );
}