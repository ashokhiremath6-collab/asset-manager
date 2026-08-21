import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { api } from "@/lib/api";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/hooks/use-toast";
import {
  Plus, FlaskConical, Pencil, TrendingUp, ArrowRight,
  BarChart3, Beaker, Target
} from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";

const THEMES = [
  "AI & Machine Learning", "Clean Energy", "EV & Mobility", "Fintech",
  "Healthcare & Pharma", "Infrastructure", "Make in India", "Consumption",
  "Digital India", "Defence", "Real Estate", "Chemicals",
  "Small Cap Value", "Large Cap Growth", "Contrarian", "Dividend Yield",
  "Custom"
];

const EMPTY_FORM = { name: "", theme: "", description: "", currency: "INR" };

function fmtCurrency(val: number | null | undefined, currency: string = "INR") {
  if (val == null) return "—";
  return formatCurrency(val, currency as CurrencyCode);
}

export default function Simulations() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState("");
  const [form, setForm] = useState({ ...EMPTY_FORM });

  const { data: simulations, isLoading } = useQuery({
    queryKey: ["simulations"],
    queryFn: api.getSimulations,
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createSimulation(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["simulations"] });
      setShowCreate(false);
      setForm({ ...EMPTY_FORM });
      toast({ title: "Simulation portfolio created" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => api.updateSimulation(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["simulations"] });
      setEditingId(null);
      setForm({ ...EMPTY_FORM });
      toast({ title: "Simulation portfolio updated" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteSimulation(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["simulations"] });
      toast({ title: "Simulation portfolio deleted" });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  function openEdit(sim: any) {
    setForm({ name: sim.name, theme: sim.theme || "", description: sim.description || "", currency: sim.currency || "INR" });
    setEditingId(sim.id);
  }

  function handleSubmit() {
    if (editingId) {
      updateMutation.mutate({ id: editingId, data: form });
    } else {
      createMutation.mutate(form);
    }
  }

  const themeIcon = (theme: string) => {
    if (theme?.includes("AI")) return <Target className="size-4" />;
    if (theme?.includes("Energy") || theme?.includes("EV")) return <TrendingUp className="size-4" />;
    return <Beaker className="size-4" />;
  };

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 data-testid="text-simulations-title" className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <FlaskConical className="size-6" /> Simulations
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Create virtual portfolios to test investment themes and track performance without real money
          </p>
        </div>
        <Button data-testid="button-create-simulation" onClick={() => { setForm({ ...EMPTY_FORM }); setShowCreate(true); }}>
          <Plus className="size-4 mr-2" /> New Simulation
        </Button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map(i => (
            <Card key={i}><CardContent className="p-6"><Skeleton className="h-32 w-full" /></CardContent></Card>
          ))}
        </div>
      ) : !simulations?.length ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <FlaskConical className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold">No Simulations Yet</h3>
            <p className="text-sm text-muted-foreground mt-1 max-w-md">
              Create your first simulation portfolio to test investment themes and track hypothetical returns
            </p>
            <Button className="mt-4" onClick={() => { setForm({ ...EMPTY_FORM }); setShowCreate(true); }}>
              <Plus className="size-4 mr-2" /> Create Simulation
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {simulations.map((sim: any) => (
            <Card
              key={sim.id}
              data-testid={`card-simulation-${sim.id}`}
              className="cursor-pointer hover:border-primary/40 transition-colors group"
              onClick={() => navigate(`/simulations/${sim.id}`)}
            >
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between">
                  <div className="flex-1 min-w-0">
                    <CardTitle className="text-base truncate">{sim.name}</CardTitle>
                    {sim.theme && (
                      <Badge variant="secondary" className="mt-1 text-xs">
                        {themeIcon(sim.theme)}
                        <span className="ml-1">{sim.theme}</span>
                      </Badge>
                    )}
                  </div>
                  <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity" onClick={e => e.stopPropagation()}>
                    <Button variant="ghost" size="icon" className="size-7" data-testid={`button-edit-simulation-${sim.id}`} onClick={() => openEdit(sim)}>
                      <Pencil className="size-3.5" />
                    </Button>
                    <DeleteActionMenu
                      itemLabel="simulation"
                      onDelete={() => { setConfirmDeleteId(sim.id); setConfirmDeleteName(sim.name); }}
                      triggerLabel="Simulation actions"
                      triggerTestId={`button-delete-simulation-${sim.id}`}
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {sim.description && (
                  <p className="text-xs text-muted-foreground mb-3 line-clamp-2">{sim.description}</p>
                )}
                <div className="flex items-center justify-between text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground">Invested</p>
                    <p data-testid={`text-sim-invested-${sim.id}`} className="font-semibold font-mono">
                      {fmtCurrency(sim.totalInvested, sim.currency || "INR")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">Stocks</p>
                    <p data-testid={`text-sim-count-${sim.id}`} className="font-semibold">{sim.holdingsCount}</p>
                  </div>
                  <ArrowRight className="size-4 text-muted-foreground group-hover:text-primary transition-colors" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={showCreate || !!editingId} onOpenChange={(open) => { if (!open) { setShowCreate(false); setEditingId(null); setForm({ ...EMPTY_FORM }); } }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit Simulation" : "New Simulation Portfolio"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Portfolio Name *</Label>
              <Input data-testid="input-sim-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g., AI Revolution 2026" />
            </div>
            <div>
              <Label>Theme</Label>
              <Select value={form.theme} onValueChange={v => setForm({ ...form, theme: v })}>
                <SelectTrigger data-testid="select-sim-theme"><SelectValue placeholder="Select theme" /></SelectTrigger>
                <SelectContent>
                  {THEMES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Description</Label>
              <Textarea data-testid="input-sim-description" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="Investment thesis and strategy..." rows={3} />
            </div>
            <div>
              <Label>Currency</Label>
              <Select value={form.currency} onValueChange={v => setForm({ ...form, currency: v })}>
                <SelectTrigger data-testid="select-sim-currency"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="INR">INR</SelectItem>
                  <SelectItem value="USD">USD</SelectItem>
                  <SelectItem value="EUR">EUR</SelectItem>
                  <SelectItem value="GBP">GBP</SelectItem>
                  <SelectItem value="SGD">SGD</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowCreate(false); setEditingId(null); setForm({ ...EMPTY_FORM }); }}>Cancel</Button>
            <Button data-testid="button-save-simulation" onClick={handleSubmit} disabled={!form.name || createMutation.isPending || updateMutation.isPending}>
              {editingId ? "Save Changes" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Delete Simulation?"
        description={`Are you sure you want to delete "${confirmDeleteName}"? All holdings in this simulation will also be deleted. This cannot be undone.`}
        onConfirm={() => { if (confirmDeleteId) deleteMutation.mutate(confirmDeleteId); setConfirmDeleteId(null); }}
      />
    </div>
  );
}
