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
import { Plus, Globe, ArrowRight, Trash2, TrendingUp } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatCurrency, type CurrencyCode } from "@/lib/utils";

export default function ForeignStocks() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newPortfolio, setNewPortfolio] = useState({
    name: "",
    manager: "",
    description: "",
    market: "US",
    currency: "USD",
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

  const foreignPortfolios = (allPortfolios || []).filter((p: any) => p.type === "FOREIGN_STOCKS");

  const { data: foreignSummary } = useQuery({
    queryKey: ["foreign-summary"],
    queryFn: api.getForeignSummary,
    staleTime: 60000,
    enabled: foreignPortfolios.length > 0,
  });

  const fmtCr = (val: number) => {
    if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${val.toLocaleString("en-IN")}`;
  };

  const createMutation = useMutation({
    mutationFn: (data: any) => api.createPortfolio({ ...data, type: "FOREIGN_STOCKS" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setShowCreate(false);
      setNewPortfolio({ name: "", manager: "", description: "", market: "US", currency: "USD", entityId: "" });
      toast({ title: "Foreign stocks portfolio created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deletePortfolio(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portfolios"] });
      queryClient.invalidateQueries({ queryKey: ["foreign-summary"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "Foreign stocks portfolio deleted" });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-foreign-stocks-title">Foreign Stocks</h1>
          <p className="text-muted-foreground text-sm mt-1">Track and analyze your international equity investments</p>
        </div>
        <Dialog open={showCreate} onOpenChange={setShowCreate}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-foreign">
              <Plus className="size-4 mr-2" /> Add Portfolio
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Foreign Stocks Portfolio</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 mt-4">
              <div>
                <Label>Portfolio Name *</Label>
                <Input
                  data-testid="input-foreign-name"
                  placeholder="e.g., US Growth, Global Tech"
                  value={newPortfolio.name}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, name: e.target.value })}
                />
              </div>
              <div>
                <Label>Investing Entity</Label>
                <Select value={newPortfolio.entityId} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, entityId: v })}>
                  <SelectTrigger data-testid="select-foreign-entity">
                    <SelectValue placeholder="Select entity (optional)..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(entities || []).map((e: any) => (
                      <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Broker / Platform</Label>
                <Input
                  data-testid="input-foreign-manager"
                  placeholder="e.g., Interactive Brokers, Vested, INDmoney"
                  value={newPortfolio.manager}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, manager: e.target.value })}
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea
                  data-testid="input-foreign-description"
                  placeholder="Brief description of this portfolio"
                  value={newPortfolio.description}
                  onChange={(e) => setNewPortfolio({ ...newPortfolio, description: e.target.value })}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Market</Label>
                  <Select value={newPortfolio.market} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, market: v })}>
                    <SelectTrigger data-testid="select-foreign-market">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="US">US</SelectItem>
                      <SelectItem value="UK">UK</SelectItem>
                      <SelectItem value="Europe">Europe</SelectItem>
                      <SelectItem value="Global">Global</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Currency</Label>
                  <Select value={newPortfolio.currency} onValueChange={(v) => setNewPortfolio({ ...newPortfolio, currency: v })}>
                    <SelectTrigger data-testid="select-foreign-currency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="USD">USD</SelectItem>
                      <SelectItem value="SGD">SGD</SelectItem>
                      <SelectItem value="EUR">EUR</SelectItem>
                      <SelectItem value="GBP">GBP</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button
                data-testid="button-create-foreign"
                className="w-full"
                disabled={!newPortfolio.name.trim() || createMutation.isPending}
                onClick={() => createMutation.mutate(newPortfolio)}
              >
                {createMutation.isPending ? "Creating..." : "Create Foreign Stocks Portfolio"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {foreignSummary && foreignSummary.totalValueInr > 0 && (
        <div className="grid grid-cols-3 gap-4" data-testid="foreign-summary-banner">
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total Value (INR)</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-total-value">{fmtCr(foreignSummary.totalValueInr)}</p>
              <p className="text-xs text-muted-foreground mt-1">Across {foreignSummary.portfolioCount} portfolios</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Total Stocks</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-total-stocks">{foreignSummary.totalStocks}</p>
              <p className="text-xs text-muted-foreground mt-1">Holdings across all portfolios</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5 pb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider mb-1">Currencies</p>
              <p className="text-2xl font-bold tracking-tight" data-testid="text-foreign-currencies">{foreignSummary.currencies?.join(", ") || "—"}</p>
              <p className="text-xs text-muted-foreground mt-1">Active currencies</p>
            </CardContent>
          </Card>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading portfolios...</div>
      ) : foreignPortfolios.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Globe className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No foreign stock portfolios yet</h3>
            <p className="text-muted-foreground text-sm text-center max-w-md mb-4">
              Add your international equity holdings to track them alongside your Indian portfolio.
              You can import holdings from Excel just like your other portfolios.
            </p>
            <Button data-testid="button-add-foreign-empty" onClick={() => setShowCreate(true)}>
              <Plus className="size-4 mr-2" /> Add Your First Foreign Portfolio
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {foreignPortfolios.map((p: any) => (
            <ForeignCard key={p.id} portfolio={p} onDelete={() => setConfirmDeleteId(p.id)} />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => { if (!open) setConfirmDeleteId(null); }}
        title="Are you sure you want to delete this portfolio?"
        description="This will permanently remove this portfolio and all its snapshots and holdings. This action cannot be undone."
        confirmLabel="Delete Portfolio"
        onConfirm={() => confirmDeleteId && deleteMutation.mutate(confirmDeleteId)}
      />
    </div>
  );
}

function ForeignCard({ portfolio, onDelete }: { portfolio: any; onDelete: () => void }) {
  const { data: summary } = useQuery({
    queryKey: ["/api/portfolios", portfolio.id, "summary"],
    queryFn: () => api.getPortfolioSummary(portfolio.id),
    staleTime: 60000,
  });

  const currencySymbol = portfolio.currency === "GBP" ? "£" : portfolio.currency === "EUR" ? "€" : portfolio.currency === "SGD" ? "S$" : "$";

  const formatVal = (val: number) => {
    if (val >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
    if (val >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
    if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
    return val.toLocaleString("en-US");
  };

  return (
    <Card className="group hover:border-primary/30 transition-colors" data-testid={`card-foreign-${portfolio.id}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <div className="size-9 rounded-lg bg-blue-500/10 flex items-center justify-center">
              <Globe className="size-4 text-blue-500" />
            </div>
            <div>
              <CardTitle className="text-base">{portfolio.name}</CardTitle>
              {portfolio.entityName && <p className="text-xs text-muted-foreground">{portfolio.entityName}</p>}
              {portfolio.manager && <p className="text-[10px] text-muted-foreground/70">{portfolio.manager}</p>}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 opacity-0 group-hover:opacity-100 transition-opacity"
            onClick={(e) => { e.preventDefault(); onDelete(); }}
            data-testid={`button-delete-foreign-${portfolio.id}`}
          >
            <Trash2 className="size-3.5 text-destructive" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {portfolio.description && (
          <p className="text-xs text-muted-foreground line-clamp-2">{portfolio.description}</p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Value</p>
            <p className="text-sm font-semibold" data-testid={`text-foreign-value-${portfolio.id}`}>
              {summary?.totalValue ? `${currencySymbol}${formatVal(summary.totalValue)}` : "--"}
            </p>
          </div>
          <div className="bg-muted/50 rounded-md p-2">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Stocks</p>
            <p className="text-sm font-semibold" data-testid={`text-foreign-stocks-${portfolio.id}`}>
              {summary?.uniqueCompanies || 0}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="bg-muted px-1.5 py-0.5 rounded">{portfolio.market || "US"}</span>
          <span className="bg-muted px-1.5 py-0.5 rounded">{portfolio.currency || "USD"}</span>
          {summary?.latestSnapshot && (
            <span className="ml-auto">as of {summary.latestSnapshot.asOfDate}</span>
          )}
        </div>

        <Link href={`/foreign-stocks/${portfolio.id}`}>
          <Button variant="outline" size="sm" className="w-full mt-2" data-testid={`button-view-foreign-${portfolio.id}`}>
            View Portfolio <ArrowRight className="size-3.5 ml-2" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}
