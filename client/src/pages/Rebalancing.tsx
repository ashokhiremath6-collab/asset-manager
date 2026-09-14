import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryClient } from "@/lib/queryClient";
import type { RebalanceTarget } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import { Scale, Plus, Edit, AlertTriangle, Check } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";

const DIMENSIONS = ["Asset Class", "Sector", "Market Cap", "Geography"];

interface TargetFormData {
  name: string;
  dimension: string;
  targetPct: string;
  thresholdPct: string;
}

const emptyForm: TargetFormData = {
  name: "",
  dimension: "",
  targetPct: "",
  thresholdPct: "5",
};

function getDriftStatus(drift: number, threshold: number): { label: string; color: string; badgeClass: string } {
  const absDrift = Math.abs(drift);
  if (absDrift <= threshold * 0.5) {
    return { label: "On Target", color: "text-emerald-700 dark:text-emerald-700 font-semibold", badgeClass: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-700 font-semibold" };
  }
  if (absDrift <= threshold) {
    return { label: drift > 0 ? "Over" : "Under", color: "text-amber-600 dark:text-amber-400", badgeClass: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400" };
  }
  return { label: drift > 0 ? "Over" : "Under", color: "text-red-600 dark:text-red-400", badgeClass: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400" };
}

function getDriftBarColor(drift: number, threshold: number): string {
  const absDrift = Math.abs(drift);
  if (absDrift <= threshold * 0.5) return "bg-emerald-500";
  if (absDrift <= threshold) return "bg-amber-500";
  return "bg-red-500";
}

export default function Rebalancing() {
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTarget, setEditingTarget] = useState<RebalanceTarget | null>(null);
  const [form, setForm] = useState<TargetFormData>(emptyForm);

  const { data: targets = [], isLoading: targetsLoading } = useQuery<RebalanceTarget[]>({
    queryKey: ["rebalance-targets"],
    queryFn: api.getRebalanceTargets,
  });

  const { data: dashboardClass } = useQuery({
    queryKey: ["dashboard-classification"],
    queryFn: () => api.getDashboardClassification(),
    staleTime: 5 * 60 * 1000,
  });

  const { data: dashboard } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.getDashboard(),
    staleTime: 5 * 60 * 1000,
  });

  const computeActualPct = (dimension: string, name: string): number => {
    const nameLower = name.toLowerCase();

    if (dimension === "Asset Class") {
      const typeBreakdown = dashboard?.typeBreakdown as Record<string, number> | undefined;
      const total = dashboard?.totalValue as number | undefined;
      if (!typeBreakdown || !total || total === 0) return 0;
      // Sum exact matches plus split sub-lines (e.g. "Alternatives — Commodity",
      // "Alternatives (uncategorized)" should count toward "Alternatives").
      let sum = 0;
      for (const [key, val] of Object.entries(typeBreakdown)) {
        const keyLower = key.toLowerCase();
        if (keyLower === nameLower || keyLower.startsWith(`${nameLower} — `) || keyLower.startsWith(`${nameLower} (`)) {
          sum += val;
        }
      }
      return (sum / total) * 100;
    }

    if (dimension === "Sector") {
      const sectorBreakdown = dashboardClass?.sectorBreakdown as Record<string, number> | undefined;
      if (!sectorBreakdown) return 0;
      const total = Object.values(sectorBreakdown).reduce((s, v) => s + v, 0);
      if (total === 0) return 0;
      for (const [key, val] of Object.entries(sectorBreakdown)) {
        if (key.toLowerCase() === nameLower) {
          return (val / total) * 100;
        }
      }
      return 0;
    }

    if (dimension === "Market Cap") {
      const mcapBreakdown = dashboardClass?.mcapBreakdown as Record<string, number> | undefined;
      if (!mcapBreakdown) return 0;
      const total = Object.values(mcapBreakdown).reduce((s, v) => s + v, 0);
      if (total === 0) return 0;
      for (const [key, val] of Object.entries(mcapBreakdown)) {
        if (key.toLowerCase() === nameLower) {
          return (val / total) * 100;
        }
      }
      return 0;
    }

    if (dimension === "Geography") {
      const geoBreakdown = dashboardClass?.geographyBreakdown as Record<string, number> | undefined;
      if (!geoBreakdown) return 0;
      const total = Object.values(geoBreakdown).reduce((s, v) => s + v, 0);
      if (total === 0) return 0;
      for (const [key, val] of Object.entries(geoBreakdown)) {
        if (key.toLowerCase() === nameLower) {
          return (val / total) * 100;
        }
      }
      return 0;
    }

    return 0;
  };

  const enrichedTargets = targets.map((t) => {
    const actualPct = computeActualPct(t.dimension, t.name);
    const drift = actualPct - t.targetPct;
    const threshold = t.thresholdPct ?? 5;
    const status = getDriftStatus(drift, threshold);
    return { ...t, actualPct, drift, status, threshold };
  });

  const onTrack = enrichedTargets.filter((t) => t.status.label === "On Target").length;
  const overAllocated = enrichedTargets.filter((t) => t.status.label === "Over").length;
  const underAllocated = enrichedTargets.filter((t) => t.status.label === "Under").length;

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createRebalanceTarget(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rebalance-targets"] });
      toast({ title: "Target created" });
      closeDialog();
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => api.updateRebalanceTarget(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rebalance-targets"] });
      toast({ title: "Target updated" });
      closeDialog();
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteRebalanceTarget(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rebalance-targets"] });
      toast({ title: "Target deleted" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  function closeDialog() {
    setDialogOpen(false);
    setEditingTarget(null);
    setForm(emptyForm);
  }

  function openAdd() {
    setEditingTarget(null);
    setForm(emptyForm);
    setDialogOpen(true);
  }

  function openEdit(target: RebalanceTarget) {
    setEditingTarget(target);
    setForm({
      name: target.name,
      dimension: target.dimension,
      targetPct: String(target.targetPct),
      thresholdPct: String(target.thresholdPct ?? 5),
    });
    setDialogOpen(true);
  }

  function handleSubmit() {
    if (!form.name || !form.dimension || !form.targetPct) {
      toast({ title: "Please fill all required fields", variant: "destructive" });
      return;
    }
    const payload = {
      name: form.name,
      dimension: form.dimension,
      targetPct: parseFloat(form.targetPct),
      thresholdPct: parseFloat(form.thresholdPct) || 5,
    };
    if (editingTarget) {
      updateMutation.mutate({ id: editingTarget.id, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  }

  if (targetsLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24 w-full rounded-lg" />)}
        </div>
        <Skeleton className="h-[400px] w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight flex items-center gap-2" data-testid="text-rebalancing-title">
            <Scale className="size-8 text-primary" />
            Rebalancing Alerts
          </h2>
          <p className="text-muted-foreground">Set target allocations and monitor drift from your desired portfolio composition</p>
        </div>
        <Button onClick={openAdd} data-testid="button-add-target">
          <Plus className="mr-2 h-4 w-4" /> Add Target
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card data-testid="card-total-targets">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Targets</CardTitle>
            <Scale className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-targets">{enrichedTargets.length}</div>
          </CardContent>
        </Card>
        <Card data-testid="card-on-track">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">On Track</CardTitle>
            <Check className="h-4 w-4 text-emerald-700 font-semibold" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-700 font-semibold" data-testid="text-on-track">{onTrack}</div>
          </CardContent>
        </Card>
        <Card data-testid="card-over-allocated">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Over-Allocated</CardTitle>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-600" data-testid="text-over-allocated">{overAllocated}</div>
          </CardContent>
        </Card>
        <Card data-testid="card-under-allocated">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Under-Allocated</CardTitle>
            <AlertTriangle className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600" data-testid="text-under-allocated">{underAllocated}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5" data-testid="card-set-targets">
          <CardHeader>
            <CardTitle>Set Targets</CardTitle>
          </CardHeader>
          <CardContent>
            {enrichedTargets.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Scale className="size-12 text-muted-foreground/40 mb-4" />
                <p className="text-muted-foreground">No targets set yet</p>
                <p className="text-sm text-muted-foreground/60 mt-1">Click "Add Target" to get started</p>
              </div>
            ) : (
              <div className="space-y-3">
                {enrichedTargets.map((t) => (
                  <div key={t.id} className="border rounded-lg p-3 space-y-2" data-testid={`target-card-${t.id}`}>
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium">{t.name}</p>
                        <Badge variant="outline" className="text-xs mt-0.5">{t.dimension}</Badge>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(t)} data-testid={`button-edit-${t.id}`}>
                          <Edit className="h-3.5 w-3.5" />
                        </Button>
                        <DeleteActionMenu
                          itemLabel="target"
                          onDelete={() => deleteMutation.mutate(t.id)}
                          triggerLabel="Target actions"
                          triggerTestId={`button-delete-${t.id}`}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-xs">
                      <span>Target: <strong>{t.targetPct.toFixed(2)}%</strong></span>
                      <span>Actual: <strong>{t.actualPct.toFixed(2)}%</strong></span>
                      <span className={t.status.color}>Drift: <strong>{t.drift >= 0 ? "+" : ""}{t.drift.toFixed(2)}%</strong></span>
                    </div>
                    <div className="relative h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className="absolute h-full bg-muted-foreground/20 rounded-full"
                        style={{ width: `${Math.min(t.targetPct, 100)}%` }}
                      />
                      <div
                        className={`absolute h-full rounded-full ${getDriftBarColor(t.drift, t.threshold)}`}
                        style={{ width: `${Math.min(t.actualPct, 100)}%` }}
                      />
                    </div>
                    <div className="flex justify-between items-center">
                      <Badge className={t.status.badgeClass} data-testid={`status-${t.id}`}>{t.status.label}</Badge>
                      <span className="text-[10px] text-muted-foreground">Threshold: ±{t.threshold}%</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-7" data-testid="card-allocation-table">
          <CardHeader>
            <CardTitle>Current Allocation vs Targets</CardTitle>
          </CardHeader>
          <CardContent>
            {enrichedTargets.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <AlertTriangle className="size-12 text-muted-foreground/40 mb-4" />
                <p className="text-muted-foreground">No targets to compare</p>
              </div>
            ) : (
              <div className="overflow-auto max-h-[calc(100vh-280px)]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Dimension</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead className="text-right">Target %</TableHead>
                      <TableHead className="text-right">Actual %</TableHead>
                      <TableHead className="text-right">Drift %</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-center">Drift Bar</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {enrichedTargets.map((t) => (
                      <TableRow key={t.id} data-testid={`row-target-${t.id}`}>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">{t.dimension}</Badge>
                        </TableCell>
                        <TableCell className="font-medium">{t.name}</TableCell>
                        <TableCell className="text-right font-mono">{t.targetPct.toFixed(2)}%</TableCell>
                        <TableCell className="text-right font-mono">{t.actualPct.toFixed(2)}%</TableCell>
                        <TableCell className={`text-right font-mono font-semibold ${t.status.color}`}>
                          {t.drift >= 0 ? "+" : ""}{t.drift.toFixed(2)}%
                        </TableCell>
                        <TableCell>
                          <Badge className={t.status.badgeClass}>{t.status.label}</Badge>
                        </TableCell>
                        <TableCell>
                          <div className="w-24 mx-auto">
                            <div className="relative h-2 bg-muted rounded-full overflow-hidden">
                              <div
                                className="absolute h-full bg-muted-foreground/20 rounded-full"
                                style={{ width: `${Math.min(t.targetPct, 100)}%` }}
                              />
                              <div
                                className={`absolute h-full rounded-full ${getDriftBarColor(t.drift, t.threshold)}`}
                                style={{ width: `${Math.min(t.actualPct, 100)}%` }}
                              />
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(t)} data-testid={`button-table-edit-${t.id}`}>
                              <Edit className="h-3.5 w-3.5" />
                            </Button>
                            <DeleteActionMenu
                              itemLabel="target"
                              onDelete={() => deleteMutation.mutate(t.id)}
                              triggerLabel="Target actions"
                              triggerTestId={`button-table-delete-${t.id}`}
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) closeDialog(); else setDialogOpen(true); }}>
        <DialogContent data-testid="dialog-target">
          <DialogHeader>
            <DialogTitle>{editingTarget ? "Edit Target" : "Add Target"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Dimension</Label>
              <Select value={form.dimension} onValueChange={(v) => setForm({ ...form, dimension: v })}>
                <SelectTrigger data-testid="select-dimension">
                  <SelectValue placeholder="Select dimension" />
                </SelectTrigger>
                <SelectContent>
                  {DIMENSIONS.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Name</Label>
              <Input
                data-testid="input-name"
                placeholder="e.g., Large Cap, Banking, Direct Equity"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Target %</Label>
                <Input
                  data-testid="input-target-pct"
                  type="number"
                  min="0"
                  max="100"
                  placeholder="0-100"
                  value={form.targetPct}
                  onChange={(e) => setForm({ ...form, targetPct: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Threshold %</Label>
                <Input
                  data-testid="input-threshold-pct"
                  type="number"
                  min="0"
                  max="100"
                  placeholder="Default 5%"
                  value={form.thresholdPct}
                  onChange={(e) => setForm({ ...form, thresholdPct: e.target.value })}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={closeDialog} data-testid="button-cancel">Cancel</Button>
              <Button
                onClick={handleSubmit}
                disabled={createMutation.isPending || updateMutation.isPending}
                data-testid="button-save-target"
              >
                {editingTarget ? "Update" : "Create"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
