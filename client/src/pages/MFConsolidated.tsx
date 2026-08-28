import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, Camera, Search, Save, ChevronDown, ChevronRight } from "lucide-react";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";

export default function MFConsolidated() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState("");
  const [sortCol, setSortCol] = useState<string>("currentValue");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [showSnapshot, setShowSnapshot] = useState(false);
  const [snapshotName, setSnapshotName] = useState("");
  const [saving, setSaving] = useState(false);
  const [expandedEntities, setExpandedEntities] = useState<Set<string>>(new Set());

  const { data: consolidated, isLoading } = useQuery({
    queryKey: ["mf-consolidated"],
    queryFn: () => api.getMfConsolidated(),
  });

  const holdings = consolidated?.holdings || [];

  const filteredHoldings = useMemo(() => {
    let filtered = holdings.filter((h: any) =>
      !searchTerm || h.companyName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      h.entityName?.toLowerCase().includes(searchTerm.toLowerCase())
    );
    filtered.sort((a: any, b: any) => {
      const aVal = a[sortCol] ?? 0;
      const bVal = b[sortCol] ?? 0;
      return sortDir === "asc" ? aVal - bVal : bVal - aVal;
    });
    return filtered;
  }, [holdings, searchTerm, sortCol, sortDir]);

  const entityGroups = useMemo(() => {
    const groups: Record<string, any[]> = {};
    for (const h of filteredHoldings) {
      const key = h.entityName || "Unknown";
      if (!groups[key]) groups[key] = [];
      groups[key].push(h);
    }
    return groups;
  }, [filteredHoldings]);

  const toggleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir(prev => prev === "asc" ? "desc" : "asc");
    } else {
      setSortCol(col);
      setSortDir("desc");
    }
  };

  const toggleEntity = (name: string) => {
    setExpandedEntities(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleSaveSnapshot = async () => {
    if (!snapshotName.trim()) return;
    setSaving(true);
    try {
      const funds = holdings.map((h: any) => ({
        fundName: h.companyName,
        units: h.quantity,
        avgCost: h.avgCost,
        investedValue: h.purchaseValue,
        currentNav: h.marketPrice,
        currentValue: h.currentValue,
        entityName: h.entityName,
      }));

      await api.createMfSnapshot({
        name: snapshotName.trim(),
        snapshotDate: assetDateToIso(consolidated?.asOfDate) || new Date().toISOString().split("T")[0],
        notes: `Consolidated snapshot across ${consolidated?.portfolioCount} portfolios, ${consolidated?.totalSchemes} schemes`,
        funds,
      });

      queryClient.invalidateQueries({ queryKey: ["mf-snapshots"] });
      toast({ title: "Snapshot saved", description: `"${snapshotName}" saved with ${funds.length} funds. You can now use it in the Performance Tracker.` });
      setShowSnapshot(false);
      setSnapshotName("");
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const fmt = (val: number | null | undefined) => {
    if (val == null) return "--";
    if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
    if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
    return `₹${val.toLocaleString("en-IN")}`;
  };

  const fmtNum = (val: number | null | undefined) => {
    if (val == null) return "--";
    return val.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  };

  if (isLoading) {
    return <div className="flex items-center justify-center h-64"><div className="size-8 border-2 border-primary border-t-transparent rounded-full animate-spin" /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Link href="/mutual-funds">
          <Button variant="ghost" size="sm" data-testid="button-back-mf">
            <ArrowLeft className="size-4 mr-1" /> Back to Mutual Funds
          </Button>
        </Link>
      </div>

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-mf-consolidated-title">
            All Mutual Funds — Consolidated
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            {consolidated?.portfolioCount} portfolios · {consolidated?.totalSchemes} schemes · as of {formatAssetDate(consolidated?.asOfDate)}
          </p>
        </div>
        <Button onClick={() => { setSnapshotName(`MF Snapshot ${formatAssetDate(consolidated?.asOfDate, "")}`); setShowSnapshot(true); }} data-testid="button-save-mf-snapshot">
          <Save className="size-4 mr-2" /> Save as Snapshot
        </Button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Total Value</p>
            <p className="text-xl font-bold">{fmt(consolidated?.totalValue)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Schemes</p>
            <p className="text-xl font-bold">{consolidated?.totalSchemes || 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Portfolios</p>
            <p className="text-xl font-bold">{consolidated?.portfolioCount || 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Entities</p>
            <p className="text-xl font-bold">{Object.keys(consolidated?.entityBreakdown || {}).length}</p>
          </CardContent>
        </Card>
      </div>

      {consolidated?.entityBreakdown && Object.keys(consolidated.entityBreakdown).length > 1 && (
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground mb-2">Entity Breakdown</p>
            <div className="flex gap-4 flex-wrap">
              {Object.entries(consolidated.entityBreakdown as Record<string, number>)
                .sort(([, a], [, b]) => b - a)
                .map(([name, value]) => (
                  <div key={name} className="flex items-center gap-2">
                    <span className="text-sm font-medium">{name}</span>
                    <span className="text-sm text-muted-foreground">{fmt(value)}</span>
                    <span className="text-xs text-muted-foreground">
                      ({((value / (consolidated.totalValue || 1)) * 100).toFixed(2)}%)
                    </span>
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            placeholder="Search fund or entity..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9"
            data-testid="input-search-consolidated"
          />
        </div>
        <p className="text-sm text-muted-foreground">{filteredHoldings.length} holdings</p>
      </div>

      <div className="space-y-4">
        {Object.entries(entityGroups).map(([entityName, entityHoldings]) => {
          const isExpanded = expandedEntities.has(entityName) || Object.keys(entityGroups).length === 1;
          const entityTotal = entityHoldings.reduce((sum: number, h: any) => sum + (h.currentValue || 0), 0);
          const entityPurchase = entityHoldings.reduce((sum: number, h: any) => sum + (h.purchaseValue || 0), 0);
          const entityGain = entityTotal - entityPurchase;
          const entityGainPct = entityPurchase > 0 ? ((entityGain / entityPurchase) * 100) : 0;

          return (
            <Card key={entityName}>
              <div
                className="flex items-center justify-between p-4 cursor-pointer hover:bg-muted/30 transition-colors"
                onClick={() => toggleEntity(entityName)}
                data-testid={`toggle-entity-${entityName.replace(/\s+/g, '-')}`}
              >
                <div className="flex items-center gap-2">
                  {isExpanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                  <span className="font-semibold">{entityName}</span>
                  <span className="text-xs text-muted-foreground">{entityHoldings.length} schemes</span>
                </div>
                <div className="flex items-center gap-4 text-right">
                  <div>
                    <p className="text-sm font-semibold">{fmt(entityTotal)}</p>
                    <p className={`text-xs ${entityGain >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                      {entityGain >= 0 ? "+" : ""}{fmt(entityGain)} ({entityGainPct.toFixed(2)}%)
                    </p>
                  </div>
                </div>
              </div>

              {isExpanded && (
                <div className="border-t">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[280px]">Scheme</TableHead>
                        <TableHead className="text-right cursor-pointer" onClick={() => toggleSort("quantity")}>Qty</TableHead>
                        <TableHead className="text-right cursor-pointer" onClick={() => toggleSort("avgCost")}>Avg Cost</TableHead>
                        <TableHead className="text-right cursor-pointer" onClick={() => toggleSort("marketPrice")}>NAV</TableHead>
                        <TableHead className="text-right cursor-pointer" onClick={() => toggleSort("purchaseValue")}>Purchase</TableHead>
                        <TableHead className="text-right cursor-pointer" onClick={() => toggleSort("currentValue")}>Value</TableHead>
                        <TableHead className="text-right cursor-pointer" onClick={() => toggleSort("gainPct")}>Gain (%)</TableHead>
                          <TableHead className="text-right">Allocation</TableHead>
                          <TableHead className="text-right">Record</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {entityHoldings.map((h: any, i: number) => {
                        const alloc = consolidated?.totalValue ? ((h.currentValue || 0) / consolidated.totalValue * 100) : 0;
                        return (
                          <TableRow key={h.id || i} data-testid={`row-holding-${h.id || i}`}>
                            <TableCell className="font-medium text-sm max-w-[280px] truncate">{h.companyName}</TableCell>
                            <TableCell className="text-right text-sm">{fmtNum(h.quantity)}</TableCell>
                            <TableCell className="text-right text-sm">{fmt(h.avgCost)}</TableCell>
                            <TableCell className="text-right text-sm">{fmt(h.marketPrice)}</TableCell>
                            <TableCell className="text-right text-sm">{fmt(h.purchaseValue)}</TableCell>
                            <TableCell className="text-right text-sm font-medium">{fmt(h.currentValue)}</TableCell>
                            <TableCell className={`text-right text-sm font-medium ${(h.gainPct || 0) >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                              {h.gainPct != null ? `${h.gainPct >= 0 ? "+" : ""}${h.gainPct.toFixed(2)}%` : "--"}
                            </TableCell>
                            <TableCell className="text-right text-sm">{alloc.toFixed(2)}%</TableCell>
                            <TableCell className="text-right">
                              <span className="text-[11px] text-muted-foreground whitespace-nowrap" title="Consolidated rows are calculated from source portfolios">
                                Source portfolio required
                              </span>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      <Dialog open={showSnapshot} onOpenChange={setShowSnapshot}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save MF Portfolio Snapshot</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <p className="text-sm text-muted-foreground">
              This will save the current state of all {consolidated?.totalSchemes} mutual fund schemes across {consolidated?.portfolioCount} portfolios.
              You can use this snapshot as a baseline in the Performance Tracker.
            </p>
            <Input
              placeholder="Snapshot name"
              value={snapshotName}
              onChange={(e) => setSnapshotName(e.target.value)}
              data-testid="input-snapshot-name"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowSnapshot(false)}>Cancel</Button>
            <Button onClick={handleSaveSnapshot} disabled={saving || !snapshotName.trim()} data-testid="button-confirm-snapshot">
              {saving ? "Saving..." : "Save Snapshot"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
