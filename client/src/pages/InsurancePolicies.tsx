import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { DeleteAllButton } from "@/components/DeleteAllButton";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { Shield, Plus, Edit2, Loader2, List, LayoutGrid } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import type { InsurancePolicy } from "@shared/schema";
import { assetDateInputValue, assetDateToIso, formatAssetDate } from "@shared/asset-date";

function fmtINR(val: number | null | undefined) {
  if (val == null) return "—";
  return "₹" + val.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

export default function InsurancePolicies() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [editingPolicy, setEditingPolicy] = useState<InsurancePolicy | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [viewMode, setViewMode] = useState<"chevron" | "flat">("chevron");

  const { data: allPolicies = [], isLoading } = useQuery<InsurancePolicy[]>({
    queryKey: ["/api/insurance-policies"],
    queryFn: () => fetch("/api/insurance-policies").then(r => r.json()),
  });
  const globalEntityFilter = useEntityFilter();
  const policies = allPolicies.filter((p) => globalEntityFilter.matchesId((p as any).entityId));

  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: () => fetch("/api/entities", { credentials: "include" }).then(r => r.json()),
  });
  const entityMap = new Map(entities.map((e) => [e.id, e.name]));

  const deleteMutation = useMutation({
    mutationFn: (id: string) => fetch(`/api/insurance-policies/${id}`, { method: "DELETE" }).then(r => {
      if (!r.ok) throw new Error("Delete failed");
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });
      toast({ title: "Policy deleted" });
    },
  });

  const totalValue = policies.reduce((s, p) => s + (p.currentValue || 0), 0);
  const totalSumAssured = policies.reduce((s, p) => s + (p.sumAssured || 0), 0);
  const activePolicies = policies.filter(p => p.status === "Active");

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6" data-testid="page-insurance-policies">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Shield className="h-6 w-6" />
            Insurance Policies
          </h1>
          <p className="text-muted-foreground text-sm mt-1">Track your life, health, and ULIP insurance policies</p>
        </div>
        <div className="flex gap-2">
        <DeleteAllButton endpoint="/api/insurance-policies" queryKey="/api/insurance-policies" count={allPolicies.length} itemLabel="policy" />
        <Dialog open={showAdd} onOpenChange={setShowAdd}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-policy">
              <Plus className="h-4 w-4 mr-2" />
              Add Policy
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Add Insurance Policy</DialogTitle>
            </DialogHeader>
            <PolicyForm
              onSave={() => {
                setShowAdd(false);
                queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });
              }}
            />
          </DialogContent>
        </Dialog>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Policies</p>
            <p className="text-2xl font-bold tracking-tight mt-1.5" data-testid="text-total-policies">{policies.length}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{activePolicies.length} active</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Current Value (ULIP/Fund)</p>
            <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-total-value" data-private>{fmtINR(totalValue)}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="px-5 py-4">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">Total Sum Assured</p>
            <p className="text-2xl font-bold font-mono tracking-tight mt-1.5" data-testid="text-sum-assured" data-private>{fmtINR(totalSumAssured)}</p>
          </CardContent>
        </Card>
      </div>

      {policies.length > 0 && (
        <div className="flex items-center">
          <div className="ml-auto flex rounded-md border border-border overflow-hidden">
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "chevron" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("chevron")}
              data-testid="button-ins-view-chevron"
            >
              <List className="size-3.5" /> Sections
            </button>
            <button
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 ${viewMode === "flat" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              onClick={() => setViewMode("flat")}
              data-testid="button-ins-view-flat"
            >
              <LayoutGrid className="size-3.5" /> Detailed
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : policies.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Shield className="h-12 w-12 mx-auto text-muted-foreground/30 mb-3" />
            <p className="text-muted-foreground">No insurance policies yet.</p>
            <p className="text-sm text-muted-foreground mt-1">Add policies manually or import from CAS statement.</p>
          </CardContent>
        </Card>
      ) : viewMode === "chevron" ? (
        <Card>
          <CardContent className="p-0">
            <ChevronHoldingsTable
              testIdPrefix="ins"
              rows={policies.map((policy): ChevronRow => ({
                id: policy.id,
                name: policy.policyName,
                subLabel: (policy as any).entityId ? entityMap.get((policy as any).entityId) || null : null,
                groupId: policy.insurer || "Other",
                groupLabel: policy.insurer || "Other",
                irr: null,
                purchaseDate: policy.startDate || null,
                quantity: null,
                avgCost: null,
                marketPrice: null,
                priceDate: null,
                purchaseValue: null,
                currentValue: policy.currentValue ?? null,
                gainValue: null,
                gainPct: null,
                currency: "INR",
              }))}
              purchaseDateEndpoint={(id) => `/api/insurance-policies/${id}`}
              deleteEndpoint={(id) => `/api/insurance-policies/${id}`}
              editEndpoint={(id) => `/api/insurance-policies/${id}`}
              editFields={[{ key: "name", apiKey: "policyName", label: "Policy Name" }, { key: "currentValue", apiKey: "currentValue" }]}
            />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {policies.map((policy) => (
            <Card key={policy.id} data-testid={`card-policy-${policy.id}`}>
              <CardContent className="py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-semibold truncate" data-testid={`text-policy-name-${policy.id}`}>{policy.policyName}</h3>
                      <Badge variant={policy.status === "Active" ? "default" : "secondary"} className="text-xs">
                        {policy.status || "Active"}
                      </Badge>
                      {policy.policyType && (
                        <Badge variant="outline" className="text-xs">{policy.policyType}</Badge>
                      )}
                      {(policy as any).entityId && (
                        <Badge variant="outline" className="text-xs">{entityMap.get((policy as any).entityId) ?? "Entity"}</Badge>
                      )}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {policy.insurer && <span>{policy.insurer}</span>}
                      {policy.policyNumber && <span className="ml-2 font-mono text-xs">#{policy.policyNumber}</span>}
                    </div>
                    <div className="flex flex-wrap gap-x-6 gap-y-1 mt-2 text-xs text-muted-foreground" data-private>
                      {policy.premiumAmount != null && (
                        <span>Premium: {fmtINR(policy.premiumAmount)}{policy.premiumFrequency ? ` / ${policy.premiumFrequency}` : ""}</span>
                      )}
                      {policy.sumAssured != null && <span>Sum Assured: {fmtINR(policy.sumAssured)}</span>}
                      {policy.maturityDate && <span>Maturity: {formatAssetDate(policy.maturityDate)}</span>}
                      {policy.nominee && <span>Nominee: {policy.nominee}</span>}
                      {policy.source && <span className="italic">Source: {policy.source}</span>}
                    </div>
                  </div>
                  <div className="text-right shrink-0" data-private>
                    <div className="text-lg font-bold" data-testid={`text-policy-value-${policy.id}`}>
                      {fmtINR(policy.currentValue)}
                    </div>
                    {policy.units != null && policy.nav != null && (
                      <div className="text-xs text-muted-foreground">
                        {policy.units.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units @ ₹{policy.nav.toLocaleString("en-IN")}
                      </div>
                    )}
                    <div className="flex gap-1 mt-2 justify-end">
                      <Dialog>
                        <DialogTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingPolicy(policy)} data-testid={`button-edit-${policy.id}`}>
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-lg">
                          <DialogHeader>
                            <DialogTitle>Edit Policy</DialogTitle>
                          </DialogHeader>
                          <PolicyForm
                            policy={policy}
                            onSave={() => {
                              queryClient.invalidateQueries({ queryKey: ["/api/insurance-policies"] });
                            }}
                          />
                        </DialogContent>
                      </Dialog>
                      <DeleteActionMenu
                        itemLabel="policy"
                        triggerLabel={`${policy.policyName} actions`}
                        triggerTestId={`button-actions-${policy.id}`}
                        menuItemTestId={`button-delete-${policy.id}`}
                        onDelete={() => {
                          if (confirm(`Delete "${policy.policyName}"?`)) {
                            deleteMutation.mutate(policy.id);
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function PolicyForm({ policy, onSave }: { policy?: InsurancePolicy; onSave: () => void }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const { data: entities = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["entities"],
    queryFn: async () => { const r = await fetch("/api/entities", { credentials: "include" }); return r.json(); },
  });
  const [form, setForm] = useState({
    entityId: (policy as any)?.entityId || "",
    policyNumber: policy?.policyNumber || "",
    policyName: policy?.policyName || "",
    insurer: policy?.insurer || "",
    policyType: policy?.policyType || "",
    planName: policy?.planName || "",
    premiumAmount: policy?.premiumAmount?.toString() || "",
    sumAssured: policy?.sumAssured?.toString() || "",
    currentValue: policy?.currentValue?.toString() || "",
    maturityDate: policy?.maturityDate || "",
    startDate: policy?.startDate || "",
    premiumFrequency: policy?.premiumFrequency || "",
    status: policy?.status || "Active",
    nominee: policy?.nominee || "",
    notes: policy?.notes || "",
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const startDate = form.startDate ? assetDateToIso(form.startDate) : null;
    const maturityDate = form.maturityDate ? assetDateToIso(form.maturityDate) : null;
    if ((form.startDate && !startDate) || (form.maturityDate && !maturityDate)) {
      toast({ title: "Invalid date", description: "Use DD-MM-YY.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const body = {
        ...form,
        startDate,
        maturityDate,
        entityId: form.entityId || null,
        premiumAmount: form.premiumAmount ? parseFloat(form.premiumAmount) : null,
        sumAssured: form.sumAssured ? parseFloat(form.sumAssured) : null,
        currentValue: form.currentValue ? parseFloat(form.currentValue) : null,
      };
      const url = policy ? `/api/insurance-policies/${policy.id}` : "/api/insurance-policies";
      const method = policy ? "PUT" : "POST";
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error("Save failed");
      toast({ title: policy ? "Policy updated" : "Policy added" });
      onSave();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }));

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label>Policy Name *</Label>
          <Input value={form.policyName} onChange={set("policyName")} required data-testid="input-policy-name" />
        </div>
        <div>
          <Label>Policy Number *</Label>
          <Input value={form.policyNumber} onChange={set("policyNumber")} required data-testid="input-policy-number" />
        </div>
        <div>
          <Label>Entity / Owner</Label>
          <Select value={form.entityId || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, entityId: v === "__none__" ? "" : v }))}>
            <SelectTrigger data-testid="select-policy-entity"><SelectValue placeholder="Select entity..." /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">— Unassigned —</SelectItem>
              {entities.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Insurer</Label>
          <Input value={form.insurer} onChange={set("insurer")} data-testid="input-insurer" />
        </div>
        <div>
          <Label>Type</Label>
          <select className="w-full h-9 px-3 rounded-md border text-sm bg-background" value={form.policyType} onChange={set("policyType")} data-testid="select-policy-type">
            <option value="">Select...</option>
            <option value="Term">Term Life</option>
            <option value="ULIP">ULIP</option>
            <option value="Endowment">Endowment</option>
            <option value="Health">Health</option>
            <option value="Whole Life">Whole Life</option>
            <option value="Other">Other</option>
          </select>
        </div>
        <div>
          <Label>Premium Amount</Label>
          <Input type="number" step="0.01" value={form.premiumAmount} onChange={set("premiumAmount")} data-testid="input-premium" />
        </div>
        <div>
          <Label>Premium Frequency</Label>
          <select className="w-full h-9 px-3 rounded-md border text-sm bg-background" value={form.premiumFrequency} onChange={set("premiumFrequency")} data-testid="select-frequency">
            <option value="">Select...</option>
            <option value="Monthly">Monthly</option>
            <option value="Quarterly">Quarterly</option>
            <option value="Half-Yearly">Half-Yearly</option>
            <option value="Annual">Annual</option>
            <option value="Single">Single</option>
          </select>
        </div>
        <div>
          <Label>Sum Assured</Label>
          <Input type="number" step="0.01" value={form.sumAssured} onChange={set("sumAssured")} data-testid="input-sum-assured" />
        </div>
        <div>
          <Label>Current Value</Label>
          <Input type="number" step="0.01" value={form.currentValue} onChange={set("currentValue")} data-testid="input-current-value" />
        </div>
        <div>
          <Label>Start Date</Label>
          <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.startDate)} onChange={set("startDate")} data-testid="input-start-date" />
          {form.startDate && !assetDateToIso(form.startDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
        </div>
        <div>
          <Label>Maturity Date</Label>
          <Input type="text" placeholder="DD-MM-YY" value={assetDateInputValue(form.maturityDate)} onChange={set("maturityDate")} data-testid="input-maturity-date" />
          {form.maturityDate && !assetDateToIso(form.maturityDate) && <p className="mt-1 text-xs text-destructive">Enter a valid date as DD-MM-YY.</p>}
        </div>
        <div>
          <Label>Status</Label>
          <select className="w-full h-9 px-3 rounded-md border text-sm bg-background" value={form.status} onChange={set("status")} data-testid="select-status">
            <option value="Active">Active</option>
            <option value="Lapsed">Lapsed</option>
            <option value="Matured">Matured</option>
            <option value="Surrendered">Surrendered</option>
          </select>
        </div>
        <div>
          <Label>Nominee</Label>
          <Input value={form.nominee} onChange={set("nominee")} data-testid="input-nominee" />
        </div>
      </div>
      <div>
        <Label>Notes</Label>
        <Input value={form.notes} onChange={set("notes")} data-testid="input-notes" />
      </div>
      <Button type="submit" disabled={saving} className="w-full" data-testid="button-save-policy">
        {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {policy ? "Update Policy" : "Add Policy"}
      </Button>
    </form>
  );
}
