import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryClient } from "@/lib/queryClient";
import { formatCurrency } from "@/lib/utils";
import type { Goal } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Target, Plus, Edit, Calendar, TrendingUp } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";

const CATEGORIES = ["Retirement", "Education", "House", "Emergency Fund", "Vacation", "Wedding", "Custom"];
const PRIORITIES = ["High", "Medium", "Low"];

const PRIORITY_COLORS: Record<string, string> = {
  High: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400",
  Medium: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400",
  Low: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-700",
};

function getProgressColor(pct: number) {
  if (pct >= 75) return "bg-emerald-500";
  if (pct >= 50) return "bg-amber-500";
  return "bg-red-500";
}

function getMonthsRemaining(targetDate: string | null | undefined) {
  if (!targetDate) return null;
  const target = new Date(targetDate);
  const now = new Date();
  const months = (target.getFullYear() - now.getFullYear()) * 12 + (target.getMonth() - now.getMonth());
  return months;
}

function getTrackingStatus(pct: number, targetDate: string | null | undefined) {
  const months = getMonthsRemaining(targetDate);
  if (months === null) return null;
  if (months <= 0) return pct >= 100 ? "Completed" : "Overdue";
  const expectedPct = Math.max(0, 100 - (months / 12) * 100);
  if (pct >= expectedPct * 0.9) return "On track";
  return "Behind schedule";
}

interface GoalFormData {
  name: string;
  targetAmount: string;
  currentAmount: string;
  targetDate: string;
  category: string;
  priority: string;
  notes: string;
  linkedPortfolioIds: string[];
}

const emptyForm: GoalFormData = {
  name: "",
  targetAmount: "",
  currentAmount: "0",
  targetDate: "",
  category: "",
  priority: "Medium",
  notes: "",
  linkedPortfolioIds: [],
};

export default function Goals() {
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [form, setForm] = useState<GoalFormData>(emptyForm);

  const { data: goals = [], isLoading } = useQuery<Goal[]>({
    queryKey: ["goals"],
    queryFn: api.getGoals,
  });

  const { data: portfolios = [] } = useQuery<any[]>({
    queryKey: ["portfolios"],
    queryFn: api.getPortfolios,
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createGoal(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["goals"] });
      setDialogOpen(false);
      setForm(emptyForm);
      toast({ title: "Goal created" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) => api.updateGoal(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["goals"] });
      setDialogOpen(false);
      setEditingGoal(null);
      setForm(emptyForm);
      toast({ title: "Goal updated" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteGoal(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["goals"] });
      toast({ title: "Goal deleted" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const computeCurrentAmount = (goal: Goal) => {
    if (goal.linkedPortfolioIds && goal.linkedPortfolioIds.length > 0) {
      const linked = portfolios.filter((p: any) => goal.linkedPortfolioIds!.includes(p.id));
      const portfolioTotal = linked.reduce((sum: number, p: any) => {
        const latestValue = p.totalValue || p.currentValue || 0;
        return sum + latestValue;
      }, 0);
      return portfolioTotal > 0 ? portfolioTotal : (goal.currentAmount || 0);
    }
    return goal.currentAmount || 0;
  };

  const goalsWithProgress = goals.map((g) => {
    const current = computeCurrentAmount(g);
    const pct = g.targetAmount > 0 ? Math.min(100, (current / g.targetAmount) * 100) : 0;
    return { ...g, computedCurrent: current, progressPct: pct };
  });

  const totalTarget = goalsWithProgress.reduce((s, g) => s + g.targetAmount, 0);
  const totalCurrent = goalsWithProgress.reduce((s, g) => s + g.computedCurrent, 0);
  const avgProgress = goalsWithProgress.length > 0
    ? goalsWithProgress.reduce((s, g) => s + g.progressPct, 0) / goalsWithProgress.length
    : 0;

  const openCreate = () => {
    setEditingGoal(null);
    setForm(emptyForm);
    setDialogOpen(true);
  };

  const openEdit = (goal: Goal) => {
    setEditingGoal(goal);
    setForm({
      name: goal.name,
      targetAmount: String(goal.targetAmount),
      currentAmount: String(goal.currentAmount || 0),
      targetDate: goal.targetDate || "",
      category: goal.category || "",
      priority: goal.priority || "Medium",
      notes: goal.notes || "",
      linkedPortfolioIds: goal.linkedPortfolioIds || [],
    });
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    if (!form.name || !form.targetAmount) return;
    const payload = {
      name: form.name,
      targetAmount: parseFloat(form.targetAmount),
      currentAmount: parseFloat(form.currentAmount) || 0,
      targetDate: form.targetDate || null,
      category: form.category || null,
      priority: form.priority || "Medium",
      notes: form.notes || null,
      linkedPortfolioIds: form.linkedPortfolioIds.length > 0 ? form.linkedPortfolioIds : null,
      currency: "INR",
    };
    if (editingGoal) {
      updateMutation.mutate({ id: editingGoal.id, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const togglePortfolio = (portfolioId: string) => {
    setForm((prev) => {
      const ids = prev.linkedPortfolioIds.includes(portfolioId)
        ? prev.linkedPortfolioIds.filter((id) => id !== portfolioId)
        : [...prev.linkedPortfolioIds, portfolioId];
      return { ...prev, linkedPortfolioIds: ids };
    });
  };

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-300">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-lg" />)}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-60 w-full rounded-lg" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-goals-title">Financial Goals</h2>
          <p className="text-muted-foreground">Track progress towards your financial targets</p>
        </div>
        <Button onClick={openCreate} data-testid="button-add-goal">
          <Plus className="mr-2 h-4 w-4" /> Add Goal
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card data-testid="card-summary-total-goals">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Goals</CardTitle>
            <Target className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-goals">{goalsWithProgress.length}</div>
            <p className="text-xs text-muted-foreground mt-1">Active financial goals</p>
          </CardContent>
        </Card>

        <Card data-testid="card-summary-total-target">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Target</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-total-target">{formatCurrency(totalTarget)}</div>
            <p className="text-xs text-muted-foreground mt-1">Combined target amount</p>
          </CardContent>
        </Card>

        <Card data-testid="card-summary-total-current">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Current</CardTitle>
            <TrendingUp className="h-4 w-4 text-emerald-700 font-semibold" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-total-current">{formatCurrency(totalCurrent)}</div>
            <p className="text-xs text-muted-foreground mt-1">Current accumulated value</p>
          </CardContent>
        </Card>

        <Card data-testid="card-summary-avg-progress">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Average Progress</CardTitle>
            <Target className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono" data-testid="text-avg-progress">{avgProgress.toFixed(2)}%</div>
            <Progress value={avgProgress} className="mt-2 h-2" />
          </CardContent>
        </Card>
      </div>

      {goalsWithProgress.length === 0 ? (
        <div className="flex flex-col items-center justify-center min-h-[40vh] text-center space-y-4">
          <div className="size-16 rounded-2xl bg-muted flex items-center justify-center">
            <Target className="size-8 text-muted-foreground" />
          </div>
          <div className="space-y-2">
            <h3 className="text-xl font-semibold">No goals yet</h3>
            <p className="text-muted-foreground max-w-md">
              Create your first financial goal to start tracking progress towards your targets.
            </p>
          </div>
          <Button onClick={openCreate} data-testid="button-add-first-goal">
            <Plus className="mr-2 h-4 w-4" /> Create First Goal
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {goalsWithProgress.map((goal) => {
            const months = getMonthsRemaining(goal.targetDate);
            const status = getTrackingStatus(goal.progressPct, goal.targetDate);
            const progressColorClass = getProgressColor(goal.progressPct);

            return (
              <Card key={goal.id} className="relative group" data-testid={`card-goal-${goal.id}`}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between">
                    <div className="flex-1 min-w-0">
                      <CardTitle className="text-lg truncate" data-testid={`text-goal-name-${goal.id}`}>
                        {goal.name}
                      </CardTitle>
                      <div className="flex items-center gap-2 mt-1 flex-wrap">
                        {goal.category && (
                          <Badge variant="outline" className="text-xs" data-testid={`badge-category-${goal.id}`}>
                            {goal.category}
                          </Badge>
                        )}
                        {goal.priority && (
                          <Badge className={`text-xs ${PRIORITY_COLORS[goal.priority] || ""}`} data-testid={`badge-priority-${goal.id}`}>
                            {goal.priority}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(goal)} data-testid={`button-edit-goal-${goal.id}`}>
                        <Edit className="h-4 w-4" />
                      </Button>
                      <DeleteActionMenu
                        itemLabel="goal"
                        onDelete={() => deleteMutation.mutate(goal.id)}
                        triggerLabel="Goal actions"
                        triggerTestId={`button-delete-goal-${goal.id}`}
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-xs text-muted-foreground">Target</p>
                      <p className="text-sm font-bold font-mono" data-testid={`text-target-${goal.id}`}>
                        {formatCurrency(goal.targetAmount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Current</p>
                      <p className="text-sm font-bold font-mono" data-testid={`text-current-${goal.id}`}>
                        {formatCurrency(goal.computedCurrent)}
                      </p>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-muted-foreground">Progress</span>
                      <span className="text-xs font-mono font-semibold" data-testid={`text-progress-${goal.id}`}>
                        {goal.progressPct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-muted overflow-hidden" data-testid={`progress-bar-${goal.id}`}>
                      <div
                        className={`h-full rounded-full transition-all ${progressColorClass}`}
                        style={{ width: `${Math.min(100, goal.progressPct)}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    {goal.targetDate && (
                      <div className="flex items-center gap-1 text-muted-foreground" data-testid={`text-target-date-${goal.id}`}>
                        <Calendar className="h-3 w-3" />
                        {months !== null && months > 0
                          ? `${months} months to go`
                          : months === 0
                          ? "This month"
                          : "Overdue"}
                      </div>
                    )}
                    {status && (
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${
                          status === "On track" || status === "Completed"
                            ? "border-emerald-500 text-emerald-700 font-semibold"
                            : "border-red-500 text-red-600"
                        }`}
                        data-testid={`badge-status-${goal.id}`}
                      >
                        {status}
                      </Badge>
                    )}
                  </div>

                  {goal.linkedPortfolioIds && goal.linkedPortfolioIds.length > 0 && (
                    <div className="border-t pt-2">
                      <p className="text-[10px] text-muted-foreground mb-1">Linked Portfolios</p>
                      <div className="flex flex-wrap gap-1">
                        {goal.linkedPortfolioIds.map((pid) => {
                          const p = portfolios.find((port: any) => port.id === pid);
                          return (
                            <Badge key={pid} variant="secondary" className="text-[10px]" data-testid={`badge-portfolio-${goal.id}-${pid}`}>
                              {p ? p.name : pid.slice(0, 8)}
                            </Badge>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) { setEditingGoal(null); setForm(emptyForm); } }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle data-testid="text-dialog-title">
              {editingGoal ? "Edit Goal" : "Create New Goal"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="goal-name">Name</Label>
              <Input
                id="goal-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g., Retirement Corpus"
                data-testid="input-goal-name"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="goal-target">Target Amount (₹)</Label>
                <Input
                  id="goal-target"
                  type="number"
                  value={form.targetAmount}
                  onChange={(e) => setForm({ ...form, targetAmount: e.target.value })}
                  placeholder="10000000"
                  data-testid="input-target-amount"
                />
              </div>
              <div>
                <Label htmlFor="goal-current">Current Amount (₹)</Label>
                <Input
                  id="goal-current"
                  type="number"
                  value={form.currentAmount}
                  onChange={(e) => setForm({ ...form, currentAmount: e.target.value })}
                  placeholder="0"
                  data-testid="input-current-amount"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="goal-category">Category</Label>
                <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                  <SelectTrigger data-testid="select-category">
                    <SelectValue placeholder="Select category" />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="goal-priority">Priority</Label>
                <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
                  <SelectTrigger data-testid="select-priority">
                    <SelectValue placeholder="Select priority" />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>{p}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label htmlFor="goal-date">Target Date</Label>
              <Input
                id="goal-date"
                type="date"
                value={form.targetDate}
                onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
                data-testid="input-target-date"
              />
            </div>

            <div>
              <Label htmlFor="goal-notes">Notes</Label>
              <Input
                id="goal-notes"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Optional notes"
                data-testid="input-notes"
              />
            </div>

            {portfolios.length > 0 && (
              <div>
                <Label>Link Portfolios</Label>
                <div className="mt-2 space-y-2 max-h-40 overflow-y-auto border rounded-md p-2">
                  {portfolios.map((p: any) => (
                    <label key={p.id} className="flex items-center gap-2 cursor-pointer text-sm hover:bg-muted/50 p-1 rounded">
                      <input
                        type="checkbox"
                        checked={form.linkedPortfolioIds.includes(p.id)}
                        onChange={() => togglePortfolio(p.id)}
                        className="rounded"
                        data-testid={`checkbox-portfolio-${p.id}`}
                      />
                      <span className="truncate">{p.name}</span>
                      <span className="text-xs text-muted-foreground ml-auto font-mono">{p.type}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <Button
                onClick={handleSubmit}
                disabled={!form.name || !form.targetAmount || createMutation.isPending || updateMutation.isPending}
                className="flex-1"
                data-testid="button-submit-goal"
              >
                {createMutation.isPending || updateMutation.isPending
                  ? "Saving..."
                  : editingGoal
                  ? "Update Goal"
                  : "Create Goal"}
              </Button>
              <Button variant="outline" onClick={() => setDialogOpen(false)} data-testid="button-cancel-goal">
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
