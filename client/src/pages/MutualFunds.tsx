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
import { Plus, Building2, ArrowRight, Trash2 } from "lucide-react";

export default function MutualFunds() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [newFund, setNewFund] = useState({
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

  const mfPortfolios = (allPortfolios || []).filter((p: any) => p.type === "MUTUAL_FUND");

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, type: "MUTUAL_FUND" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      setShowCreate(false);
      setNewFund({ name: "", manager: "", description: "", market: "India", currency: "INR", entityId: "" });
      toast({ title: "Mutual fund portfolio created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      toast({ title: "Mutual fund portfolio deleted" });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-mf-title">Mutual Funds</h1>
          <p className="text-muted-foreground text-sm mt-1">Track and analyze your mutual fund investments</p>
        </div>
        <Dialog open={showCreate} onOpenChange={setShowCreate}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-mf">
              <Plus className="size-4 mr-2" /> Add Fund
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Mutual Fund Portfolio</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label>Portfolio Name *</Label>
                <Input
                  data-testid="input-mf-name"
                  placeholder="e.g., PPFAS Flexi Cap, Axis Small Cap"
                  value={newFund.name}
                  onChange={(e) => setNewFund({ ...newFund, name: e.target.value })}
                />
              </div>
              <div>
                <Label>Investing Entity *</Label>
                <Select value={newFund.entityId} onValueChange={(v) => setNewFund({ ...newFund, entityId: v })}>
                  <SelectTrigger data-testid="select-mf-entity">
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
                <Label>AMC / Fund House</Label>
                <Input
                  data-testid="input-mf-manager"
                  placeholder="e.g., PPFAS Asset Management, Axis AMC"
                  value={newFund.manager}
                  onChange={(e) => setNewFund({ ...newFund, manager: e.target.value })}
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea
                  data-testid="input-mf-description"
                  placeholder="Brief description of the fund strategy"
                  value={newFund.description}
                  onChange={(e) => setNewFund({ ...newFund, description: e.target.value })}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Market</Label>
                  <Select value={newFund.market} onValueChange={(v) => setNewFund({ ...newFund, market: v })}>
                    <SelectTrigger data-testid="select-mf-market">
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
                  <Select value={newFund.currency} onValueChange={(v) => setNewFund({ ...newFund, currency: v })}>
                    <SelectTrigger data-testid="select-mf-currency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="INR">INR</SelectItem>
                      <SelectItem value="USD">USD</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button
                data-testid="button-create-mf"
                className="w-full"
                disabled={!newFund.name.trim() || !newFund.entityId || createMutation.isPending}
                onClick={() => createMutation.mutate(newFund)}
              >
                {createMutation.isPending ? "Creating..." : "Create Mutual Fund Portfolio"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading portfolios...</div>
      ) : mfPortfolios.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Building2 className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No mutual fund portfolios yet</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Add your mutual fund holdings to track them alongside your other investments.
              You can import holdings from CAMS/KFintech statements or add them manually.
            </p>
            <Button data-testid="button-add-mf-empty" onClick={() => setShowCreate(true)}>
              <Plus className="size-4 mr-2" /> Add Your First Mutual Fund
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {mfPortfolios.map((mf: any) => (
            <MFCard key={mf.id} fund={mf} onDelete={() => deleteMutation.mutate(mf.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function MFCard({ fund, onDelete }: { fund: any; onDelete: () => void }) {
  const { data: summary } = useQuery({
    queryKey: ["/api/portfolios", fund.id, "summary"],
    queryFn: () => api.getPortfolioSummary(fund.id),
    staleTime: 60000,
  });

  const formatCurrency = (val: number) => {
    if (val >= 1e7) return `${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `${(val / 1e5).toFixed(2)} L`;
    return val.toLocaleString("en-IN");
  };

  return (
    <Card className="group hover:border-primary/30 transition-colors" data-testid={`card-mf-${fund.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <div className="size-9 rounded-lg bg-amber-500/10 flex items-center justify-center">
              <Building2 className="size-4 text-amber-500" />
            </div>
            <div>
              <CardTitle className="text-base">{fund.name}</CardTitle>
              {fund.entityName && <p className="text-xs text-muted-foreground">{fund.entityName}</p>}
              {fund.manager && <p className="text-[10px] text-muted-foreground/70">{fund.manager}</p>}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => { e.preventDefault(); onDelete(); }}
            data-testid={`button-delete-mf-${fund.id}`}
          >
            <Trash2 className="size-3.5 text-destructive" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {fund.description && (
          <p className="text-xs text-muted-foreground line-clamp-2">{fund.description}</p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Value</p>
            <p className="text-sm font-semibold" data-testid={`text-mf-value-${fund.id}`}>
              {summary?.totalValue ? `₹${formatCurrency(summary.totalValue)}` : "--"}
            </p>
          </div>
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Schemes</p>
            <p className="text-sm font-semibold" data-testid={`text-mf-schemes-${fund.id}`}>
              {summary?.uniqueCompanies || 0}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="bg-muted px-1.5 py-0.5 rounded">{fund.market || "India"}</span>
          <span className="bg-muted px-1.5 py-0.5 rounded">{fund.currency || "INR"}</span>
          {summary?.latestSnapshot && (
            <span className="ml-auto">as of {summary.latestSnapshot.asOfDate}</span>
          )}
        </div>

        <Link href={`/mutual-funds/${fund.id}`}>
          <Button variant="outline" size="sm" className="w-full mt-2" data-testid={`button-view-mf-${fund.id}`}>
            View Portfolio <ArrowRight className="size-3.5 ml-2" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}
