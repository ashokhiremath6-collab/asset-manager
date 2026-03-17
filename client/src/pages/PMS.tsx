import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Plus, Briefcase, ArrowRight, Trash2, TrendingUp, Building2, IndianRupee } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export default function PMS() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newPms, setNewPms] = useState({
    name: "",
    manager: "",
    description: "",
    market: "India",
    currency: "INR",
    entityId: "",
  });

  const { data: allPortfolios, isLoading } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const pmsPortfolios = (allPortfolios || []).filter((p: any) => p.type === "PMS");

  const isConsolidated = (name: string) => {
    const n = (name || "").trim().toUpperCase();
    return n.startsWith("ALL ") || n.includes("CONSOLIDATED") || n.includes("COMBINED") || n === "ALL";
  };
  const activePms = pmsPortfolios.filter((p: any) => !isConsolidated(p.name));

  const { data: pmsSummary } = useQuery({
    queryKey: ["pms-summary"],
    queryFn: api.getPmsSummary,
    staleTime: 60000,
    enabled: activePms.length > 0,
  });

  const fmtCr = (val: number) => {
    if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${val.toLocaleString("en-IN")}`;
  };

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, type: "PMS" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      setShowCreate(false);
      setNewPms({ name: "", manager: "", description: "", market: "India", currency: "INR", entityId: "" });
      toast({ title: "PMS portfolio created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      toast({ title: "PMS portfolio deleted" });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-pms-title">Portfolio Management Services</h1>
          <p className="text-muted-foreground text-sm mt-1">Track and analyze your PMS investments</p>
        </div>
        <Dialog open={showCreate} onOpenChange={setShowCreate}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-pms">
              <Plus className="size-4 mr-2" /> Add PMS
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add PMS Portfolio</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label>PMS Name *</Label>
                <Input
                  data-testid="input-pms-name"
                  placeholder="e.g., Marcellus CCP, Alchemy High Growth"
                  value={newPms.name}
                  onChange={(e) => setNewPms({ ...newPms, name: e.target.value })}
                />
              </div>
              <div>
                <Label>Investing Entity *</Label>
                <Select value={newPms.entityId} onValueChange={(v) => setNewPms({ ...newPms, entityId: v })}>
                  <SelectTrigger data-testid="select-pms-entity">
                    <SelectValue placeholder="Select entity..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(entities || []).map((e: any) => (
                      <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Manager / Provider</Label>
                <Input
                  data-testid="input-pms-manager"
                  placeholder="e.g., Marcellus Investment Managers"
                  value={newPms.manager}
                  onChange={(e) => setNewPms({ ...newPms, manager: e.target.value })}
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea
                  data-testid="input-pms-description"
                  placeholder="Brief description of the PMS strategy"
                  value={newPms.description}
                  onChange={(e) => setNewPms({ ...newPms, description: e.target.value })}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Market</Label>
                  <Select value={newPms.market} onValueChange={(v) => setNewPms({ ...newPms, market: v })}>
                    <SelectTrigger data-testid="select-pms-market">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="India">India</SelectItem>
                      <SelectItem value="US">US</SelectItem>
                      <SelectItem value="Global">Global</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Currency</Label>
                  <Select value={newPms.currency} onValueChange={(v) => setNewPms({ ...newPms, currency: v })}>
                    <SelectTrigger data-testid="select-pms-currency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="INR">INR</SelectItem>
                      <SelectItem value="USD">USD</SelectItem>
                      <SelectItem value="EUR">EUR</SelectItem>
                      <SelectItem value="GBP">GBP</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button
                data-testid="button-create-pms"
                className="w-full"
                disabled={!newPms.name.trim() || !newPms.entityId || createMutation.isPending}
                onClick={() => createMutation.mutate(newPms)}
              >
                {createMutation.isPending ? "Creating..." : "Create PMS Portfolio"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {pmsSummary && pmsSummary.totalValue > 0 && (
        <div className="grid grid-cols-3 gap-4" data-testid="pms-summary-banner">
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total PMS Value</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-pms-total-value">{fmtCr(pmsSummary.totalValue)}</p>
              <p className="text-xs text-muted-foreground mt-1">Across {pmsSummary.pmsCount} PMS portfolios</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total Stocks</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-pms-total-stocks">{pmsSummary.totalStocks}</p>
              <p className="text-xs text-muted-foreground mt-1">Holdings across all PMS</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">PMS Count</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-pms-count">{pmsSummary.portfolioCount}</p>
              <p className="text-xs text-muted-foreground mt-1">Active portfolios</p>
            </CardContent>
          </Card>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading portfolios...</div>
      ) : pmsPortfolios.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Briefcase className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No PMS portfolios yet</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Add your Portfolio Management Service holdings to track them alongside your direct equity portfolio. 
              You can import holdings from Excel just like your direct equity.
            </p>
            <Button data-testid="button-add-pms-empty" onClick={() => setShowCreate(true)}>
              <Plus className="size-4 mr-2" /> Add Your First PMS
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {pmsPortfolios.map((pms: any) => (
            <PMSCard key={pms.id} pms={pms} onDelete={() => setConfirmDeleteId(pms.id)} />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Are you sure you want to delete this portfolio?"
        description="This will permanently remove this PMS portfolio and all its snapshots and holdings. This action cannot be undone."
        confirmLabel="Delete Portfolio"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />
    </div>
  );
}

function PMSCard({ pms, onDelete }: { pms: any; onDelete: () => void }) {
  const { data: summary } = useQuery({
    queryKey: ["/api/portfolios", pms.id, "summary"],
    queryFn: () => api.getPortfolioSummary(pms.id),
    staleTime: 60000,
  });

  const formatCurrency = (val: number) => {
    if (val >= 1e7) return `${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `${(val / 1e5).toFixed(2)} L`;
    return val.toLocaleString("en-IN");
  };

  return (
    <Card className="group hover:border-primary/30 transition-colors" data-testid={`card-pms-${pms.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <div className="size-9 rounded-lg bg-primary/10 flex items-center justify-center">
              <Briefcase className="size-4 text-primary" />
            </div>
            <div>
              <CardTitle className="text-base">{pms.name}</CardTitle>
              {pms.entityName && <p className="text-xs text-muted-foreground">{pms.entityName}</p>}
              {pms.manager && <p className="text-[10px] text-muted-foreground/70">{pms.manager}</p>}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => { e.preventDefault(); onDelete(); }}
            data-testid={`button-delete-pms-${pms.id}`}
          >
            <Trash2 className="size-3.5 text-destructive" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {pms.description && (
          <p className="text-xs text-muted-foreground line-clamp-2">{pms.description}</p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Value</p>
            <p className="text-sm font-semibold" data-testid={`text-pms-value-${pms.id}`}>
              {summary?.totalValue ? `${pms.currency === "INR" ? "₹" : "$"}${formatCurrency(summary.totalValue)}` : "--"}
            </p>
          </div>
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Stocks</p>
            <p className="text-sm font-semibold" data-testid={`text-pms-stocks-${pms.id}`}>
              {summary?.uniqueCompanies || 0}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="bg-muted px-1.5 py-0.5 rounded">{pms.market || "India"}</span>
          <span className="bg-muted px-1.5 py-0.5 rounded">{pms.currency || "INR"}</span>
          {summary?.latestSnapshot && (
            <span className="ml-auto">as of {summary.latestSnapshot.asOfDate}</span>
          )}
        </div>

        <Link href={`/pms/${pms.id}`}>
          <Button variant="outline" size="sm" className="w-full mt-2" data-testid={`button-view-pms-${pms.id}`}>
            View Portfolio <ArrowRight className="size-3.5 ml-2" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}
