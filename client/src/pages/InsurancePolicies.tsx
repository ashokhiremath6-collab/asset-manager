import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import {
  Download,
  Edit2,
  Eye,
  FileText,
  Loader2,
  Paperclip,
  Plus,
  Shield,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Upload,
} from "lucide-react";
import type { InsurancePolicy } from "@shared/schema";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { insuranceInvestmentValue, resolvedInsurancePurpose, type InsurancePurpose } from "@shared/insurance-policy";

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
};

function fmtINR(value: number | null | undefined) {
  if (value == null) return "—";
  return "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

function policyEndDate(policy: RegisterPolicy) {
  return policy.endDate || policy.maturityDate || null;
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

function policyState(policy: RegisterPolicy): "Active" | "Expired" | "Expiring soon" {
  const end = assetDateToIso(policyEndDate(policy));
  if (!end) return "Active";
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (end < todayIso) return "Expired";
  const warningDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30);
  const warningIso = `${warningDate.getFullYear()}-${String(warningDate.getMonth() + 1).padStart(2, "0")}-${String(warningDate.getDate()).padStart(2, "0")}`;
  return end <= warningIso ? "Expiring soon" : "Active";
}

function stateBadge(state: ReturnType<typeof policyState>) {
  if (state === "Expired") return "bg-destructive/10 text-destructive border-destructive/20";
  if (state === "Expiring soon") return "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30";
  return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30";
}

function formatBytes(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return null;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

async function uploadDocument(policyId: string, file: File) {
  const data = new FormData();
  data.append("document", file);
  let response = await fetch(`/api/insurance-policies/${policyId}/document`, { method: "PUT", body: data });
  if (response.status === 404 || response.status === 405) {
    response = await fetch(`/api/insurance-policies/${policyId}/document`, { method: "POST", body: data });
  }
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || "Document upload failed");
  }
}

export default function InsurancePolicies() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<RegisterPolicy | null>(null);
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

  const protectionPolicies = policies.filter((policy) => resolvedInsurancePurpose(policy) === "PROTECTION");
  const investmentPolicies = policies.filter((policy) => resolvedInsurancePurpose(policy) === "INVESTMENT");
  const totalPremium = policies.reduce((sum, policy) => sum + (policyPremium(policy) || 0), 0);
  const totalCover = protectionPolicies.reduce((sum, policy) => sum + (policyCover(policy) || 0), 0);
  const totalInvestmentValue = investmentPolicies.reduce((sum, policy) => sum + insuranceInvestmentValue(policy), 0);
  const activeCount = policies.filter((policy) => policyState(policy) === "Active").length;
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
        <div className="flex flex-wrap gap-2">
          <DeleteAllButton endpoint="/api/insurance-policies" queryKey="/api/insurance-policies" count={allPolicies.length} itemLabel="policy" />
          <Dialog open={showAdd} onOpenChange={setShowAdd}>
            <DialogTrigger asChild>
              <Button data-testid="button-add-policy"><Plus className="mr-2 h-4 w-4" />Add Policy</Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
              <DialogHeader><DialogTitle>Add insurance policy</DialogTitle></DialogHeader>
              <PolicyForm onSave={() => { setShowAdd(false); refresh(); }} />
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard label="Policies" value={String(policies.length)} detail={`${activeCount} active`} testId="text-total-policies" />
        <SummaryCard label="Annual premium paid" value={fmtINR(totalPremium)} privateValue testId="text-total-premium" />
        <SummaryCard label="Protection cover" value={fmtINR(totalCover)} detail="Excluded from net worth" privateValue testId="text-total-cover" />
        <SummaryCard label="Investment value" value={fmtINR(totalInvestmentValue)} detail="Included in net worth" privateValue testId="text-investment-value" />
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
      ) : policies.length === 0 ? (
        <Card>
          <CardContent className="py-14 text-center">
            <Shield className="mx-auto mb-3 h-12 w-12 text-muted-foreground/30" />
             <p className="font-medium">No insurance policies in this owner view.</p>
             <p className="mt-1 text-sm text-muted-foreground">Add a protection or investment-linked policy to begin.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <PolicySection
            title="Protection policies"
            description="Health, motor, home and pure term cover. Cover and premiums do not count toward net worth."
            icon={<ShieldCheck className="h-5 w-5 text-emerald-600" />}
            policies={protectionPolicies}
            emptyMessage="No protection policies in this owner view."
            entityMap={entityMap}
            showInvestmentValue={false}
            onEdit={setEditingPolicy}
            onDelete={(id) => deleteMutation.mutate(id)}
            onRemoveDocument={(id) => removeDocumentMutation.mutate(id)}
            onDocumentChanged={refresh}
          />
          <PolicySection
            title="Investment policies"
            description="ULIPs, endowment and similar policies. Only current fund or surrender value counts toward net worth."
            icon={<TrendingUp className="h-5 w-5 text-blue-600" />}
            policies={investmentPolicies}
            emptyMessage="No investment-linked policies in this owner view."
            entityMap={entityMap}
            showInvestmentValue
            onEdit={setEditingPolicy}
            onDelete={(id) => deleteMutation.mutate(id)}
            onRemoveDocument={(id) => removeDocumentMutation.mutate(id)}
            onDocumentChanged={refresh}
          />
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
  policy: RegisterPolicy;
  ownerName?: string;
  onEdit: () => void;
  onDelete: () => void;
  onRemoveDocument: () => void;
  onDocumentChanged: () => void;
  showInvestmentValue: boolean;
};

function PolicySection({
  title,
  description,
  icon,
  policies,
  emptyMessage,
  entityMap,
  showInvestmentValue,
  onEdit,
  onDelete,
  onRemoveDocument,
  onDocumentChanged,
}: {
  title: string;
  description: string;
  icon: React.ReactNode;
  policies: RegisterPolicy[];
  emptyMessage: string;
  entityMap: Map<string, string>;
  showInvestmentValue: boolean;
  onEdit: (policy: RegisterPolicy) => void;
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
                  <th className="px-4 py-3 text-right font-medium">Premium paid</th>
                  <th className="px-4 py-3 text-right font-medium">Sum insured</th>
                  {showInvestmentValue && <th className="px-4 py-3 text-right font-medium">Current value</th>}
                  <th className="px-4 py-3 font-medium">Document</th>
                  <th className="w-20 px-4 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {policies.map((policy) => (
                  <PolicyTableRow
                    key={policy.id}
                    policy={policy}
                    ownerName={policy.entityId ? entityMap.get(policy.entityId) : undefined}
                    showInvestmentValue={showInvestmentValue}
                    onEdit={() => onEdit(policy)}
                    onDelete={() => onDelete(policy.id)}
                    onRemoveDocument={() => onRemoveDocument(policy.id)}
                    onDocumentChanged={onDocumentChanged}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <div className="divide-y lg:hidden">
            {policies.map((policy) => (
              <PolicyCard
                key={policy.id}
                policy={policy}
                ownerName={policy.entityId ? entityMap.get(policy.entityId) : undefined}
                showInvestmentValue={showInvestmentValue}
                onEdit={() => onEdit(policy)}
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
  const { policy, ownerName, onEdit, onDelete, onRemoveDocument, onDocumentChanged, showInvestmentValue } = props;
  const state = policyState(policy);
  return (
    <tr className="align-top hover:bg-muted/20" data-testid={`row-policy-${policy.id}`}>
      <td className="px-4 py-4">
        <div className="flex items-center gap-2">
          <span className="font-semibold" data-testid={`text-policy-name-${policy.id}`}>{policy.policyName}</span>
          <Badge variant="outline" className={stateBadge(state)}>{state}</Badge>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{policy.insurer || "Insurer not specified"}</p>
        <p className="mt-0.5 font-mono text-xs text-muted-foreground">{policy.policyNumber}</p>
        {ownerName && <Badge variant="secondary" className="mt-2 text-[10px]">{ownerName}</Badge>}
      </td>
      <td className="max-w-[250px] px-4 py-4 text-muted-foreground">{policyDescription(policy) || "—"}</td>
      <td className="whitespace-nowrap px-4 py-4 text-xs">
        <div>{formatAssetDate(policy.startDate)}</div>
        <div className="my-0.5 text-muted-foreground">to</div>
        <div>{formatAssetDate(policyEndDate(policy))}</div>
      </td>
      <td className="whitespace-nowrap px-4 py-4 text-right font-medium" data-private>{fmtINR(policyPremium(policy))}</td>
      <td className="whitespace-nowrap px-4 py-4 text-right font-semibold" data-private>{fmtINR(policyCover(policy))}</td>
      {showInvestmentValue && <td className="whitespace-nowrap px-4 py-4 text-right font-semibold text-blue-700 dark:text-blue-300" data-private>{fmtINR(insuranceInvestmentValue(policy))}</td>}
      <td className="px-4 py-4"><PolicyDocument {...{ policy, onRemoveDocument, onDocumentChanged }} /></td>
      <td className="px-4 py-4">
        <div className="flex justify-end gap-1">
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
        </div>
      </td>
    </tr>
  );
}

function PolicyCard(props: PolicyDisplayProps) {
  const { policy, ownerName, onEdit, onDelete, onRemoveDocument, onDocumentChanged, showInvestmentValue } = props;
  const state = policyState(policy);
  return (
    <div className="space-y-4 p-4" data-testid={`card-policy-${policy.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold" data-testid={`text-policy-name-${policy.id}`}>{policy.policyName}</h3>
            <Badge variant="outline" className={stateBadge(state)}>{state}</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{policy.insurer || "Insurer not specified"} · <span className="font-mono">{policy.policyNumber}</span></p>
          {ownerName && <Badge variant="secondary" className="mt-2 text-[10px]">{ownerName}</Badge>}
        </div>
        <div className="flex shrink-0">
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onEdit} aria-label={`Edit ${policy.policyName}`}><Edit2 className="h-4 w-4" /></Button>
          <DeleteActionMenu
            itemLabel="policy"
            triggerLabel={`${policy.policyName} actions`}
            triggerTestId={`button-actions-${policy.id}`}
            menuItemTestId={`button-delete-${policy.id}`}
            onDelete={() => { if (confirm(`Delete "${policy.policyName}"?`)) onDelete(); }}
          />
        </div>
      </div>
      {policyDescription(policy) && <p className="text-sm text-muted-foreground">{policyDescription(policy)}</p>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div><p className="text-xs text-muted-foreground">Cover period</p><p>{formatAssetDate(policy.startDate)} – {formatAssetDate(policyEndDate(policy))}</p></div>
        <div className="text-right" data-private><p className="text-xs text-muted-foreground">Premium paid</p><p className="font-medium">{fmtINR(policyPremium(policy))}</p></div>
        <div data-private><p className="text-xs text-muted-foreground">Sum insured</p><p className="font-semibold">{fmtINR(policyCover(policy))}</p></div>
        {showInvestmentValue && <div className="text-right" data-private><p className="text-xs text-muted-foreground">Current fund / surrender value</p><p className="font-semibold text-blue-700 dark:text-blue-300">{fmtINR(insuranceInvestmentValue(policy))}</p></div>}
      </div>
      <PolicyDocument {...{ policy, onRemoveDocument, onDocumentChanged }} />
    </div>
  );
}

function PolicyDocument({ policy, onRemoveDocument, onDocumentChanged }: {
  policy: RegisterPolicy;
  onRemoveDocument: () => void;
  onDocumentChanged: () => void;
}) {
  const { toast } = useToast();
  const [uploading, setUploading] = useState(false);
  const metadata = documentMetadata(policy);
  const fileName = metadata?.fileName || metadata?.filename || metadata?.originalName || metadata?.name || "Policy document";
  const size = formatBytes(metadata?.fileSize ?? metadata?.size);
  const uploadedAt = metadata?.uploadedAt || metadata?.createdAt;

  const replace = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    try {
      await uploadDocument(policy.id, file);
      toast({ title: metadata ? "Policy document replaced" : "Policy document uploaded" });
      onDocumentChanged();
    } catch (error) {
      toast({ title: "Unable to upload document", description: error instanceof Error ? error.message : "Upload failed", variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  if (!metadata) {
    return (
      <Label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium hover:bg-muted">
        {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        Upload
        <Input type="file" accept=".pdf,image/*" className="hidden" disabled={uploading} onChange={(event) => replace(event.target.files?.[0])} />
      </Label>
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
      <div className="mt-2 flex flex-wrap gap-1">
        <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
          <a href={`/api/insurance-policies/${policy.id}/document`} target="_blank" rel="noreferrer"><Eye className="mr-1 h-3.5 w-3.5" />View</a>
        </Button>
        <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
          <a href={`/api/insurance-policies/${policy.id}/document?download=true`} download><Download className="mr-1 h-3.5 w-3.5" />Download</a>
        </Button>
        <Label className="inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-xs font-medium hover:bg-muted">
          {uploading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Paperclip className="mr-1 h-3.5 w-3.5" />}Replace
          <Input type="file" accept=".pdf,image/*" className="hidden" disabled={uploading} onChange={(event) => replace(event.target.files?.[0])} />
        </Label>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-destructive hover:text-destructive" onClick={() => {
          if (confirm("Remove this policy document?")) onRemoveDocument();
        }}><Trash2 className="mr-1 h-3.5 w-3.5" />Remove</Button>
      </div>
    </div>
  );
}

function PolicyForm({ policy, onSave }: { policy?: RegisterPolicy; onSave: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<File | null>(null);
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => {
      const response = await fetch("/api/entities", { credentials: "include" });
      if (!response.ok) throw new Error("Unable to load owners");
      return response.json();
    },
  });
  const [form, setForm] = useState({
    purpose: (policy ? resolvedInsurancePurpose(policy) : "PROTECTION") as InsurancePurpose,
    entityId: policy?.entityId || "",
    policyNumber: policy?.policyNumber || "",
    policyName: policy?.policyName || "",
    insurer: policy?.insurer || "",
    description: policy ? policyDescription(policy) : "",
    premiumPaid: policy ? policyPremium(policy)?.toString() || "" : "",
    sumInsured: policy ? policyCover(policy)?.toString() || "" : "",
    investmentValue: policy && resolvedInsurancePurpose(policy) === "INVESTMENT"
      ? insuranceInvestmentValue(policy).toString()
      : "",
    startDate: policy?.startDate || "",
    endDate: policy ? policyEndDate(policy) || "" : "",
  });

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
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
    if (startDate && endDate && endDate < startDate) {
      toast({ title: "Invalid cover period", description: "End date must be on or after start date.", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const premiumPaid = form.premiumPaid ? Number(form.premiumPaid) : null;
      const sumInsured = form.sumInsured ? Number(form.sumInsured) : null;
      const investmentValue = form.purpose === "INVESTMENT" && form.investmentValue !== ""
        ? Number(form.investmentValue)
        : null;
      const policyPayload = {
        purpose: form.purpose,
        entityId: form.entityId || null,
        policyNumber: form.policyNumber.trim(),
        policyName: form.policyName.trim(),
        insurer: form.insurer.trim() || null,
        description: form.description.trim() || null,
        startDate,
        endDate,
        // Keep legacy API columns populated while deployments migrate.
        premiumAmount: premiumPaid,
        sumAssured: sumInsured,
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
        response = await fetch("/api/insurance-policies", { method: "POST", body: request });
      }
      if (!response.ok) throw new Error((await response.text()) || "Save failed");
      const saved = await response.json().catch(() => null);
      const policyId = policy?.id || saved?.id || saved?.policy?.id;
      if (policy && selectedDocument) {
        if (!policyId) throw new Error("Policy saved, but the server did not return an ID for the document upload");
        await uploadDocument(policyId, selectedDocument);
      }
      toast({ title: policy ? "Policy updated" : "Policy added" });
      onSave();
    } catch (error) {
      toast({ title: "Unable to save policy", description: error instanceof Error ? error.message : "Save failed", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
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
        </div>
        <div>
          <Label>Policy name *</Label>
          <Input value={form.policyName} onChange={set("policyName")} required data-testid="input-policy-name" />
        </div>
        <div>
          <Label>Policy number *</Label>
          <Input value={form.policyNumber} onChange={set("policyNumber")} required data-testid="input-policy-number" />
        </div>
        <div>
          <Label>Owner</Label>
          <Select value={form.entityId || "__none__"} onValueChange={(value) => setForm((current) => ({ ...current, entityId: value === "__none__" ? "" : value }))}>
            <SelectTrigger data-testid="select-policy-entity"><SelectValue placeholder="Select owner" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">Unassigned</SelectItem>
              {entities.map((entity) => <SelectItem key={entity.id} value={entity.id}>{entity.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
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
          <Input type="number" min="0" step="0.01" value={form.premiumPaid} onChange={set("premiumPaid")} required={!policy} data-testid="input-premium" />
        </div>
        <div>
          <Label>Sum insured *</Label>
          <Input type="number" min="0" step="0.01" value={form.sumInsured} onChange={set("sumInsured")} required={!policy} data-testid="input-sum-insured" />
        </div>
        {form.purpose === "INVESTMENT" && (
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
          <Label>Start date *</Label>
          <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.startDate)} onChange={set("startDate")} required={!policy} data-testid="input-start-date" />
          {form.startDate && !assetDateToIso(form.startDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
        </div>
        <div>
          <Label>End / renewal date *</Label>
          <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.endDate)} onChange={set("endDate")} required={!policy} data-testid="input-end-date" />
          {form.endDate && !assetDateToIso(form.endDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
        </div>
      </div>
      <div>
        <Label>Policy document (PDF or image) *</Label>
        <Input type="file" accept=".pdf,image/*" required={!policy} onChange={(event) => setSelectedDocument(event.target.files?.[0] || null)} data-testid="input-policy-document" />
        <p className="mt-1 text-xs text-muted-foreground">
          {selectedDocument ? `${selectedDocument.name} selected` : policy && documentMetadata(policy) ? "Choose a file to replace the current document when saving." : policy ? "Optional for this legacy policy." : "Required for a new policy."}
        </p>
      </div>
      <Button type="submit" disabled={saving} className="w-full" data-testid="button-save-policy">
        {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {policy ? "Update policy" : "Add policy"}
      </Button>
    </form>
  );
}