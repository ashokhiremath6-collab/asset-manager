import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { entityShortName } from "@/lib/entity-utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Upload, FileSpreadsheet, Trash2, Search, AlertTriangle, CheckCircle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

function formatINR(value: number | null | undefined) {
  if (value === null || value === undefined) return "---";
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

export default function Portfolio() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const [showUpload, setShowUpload] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState("all");
  const [showNeedsReview, setShowNeedsReview] = useState(false);

  const { data: snapshots, isLoading: loadingSnapshots } = useQuery({
    queryKey: ["snapshots"],
    queryFn: api.getSnapshots,
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const activeSnapshotId = selectedSnapshotId || (snapshots?.[0]?.id ?? null);

  const { data: holdings, isLoading: loadingHoldings } = useQuery({
    queryKey: ["holdings", activeSnapshotId],
    queryFn: () => api.getSnapshotHoldings(activeSnapshotId!),
    enabled: !!activeSnapshotId,
  });

  const deleteSnapshotMut = useMutation({
    mutationFn: api.deleteSnapshot,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["snapshots"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "Snapshot deleted" });
      setSelectedSnapshotId(null);
    },
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const result = await api.uploadSnapshot(file);
      setPreview(result);
      setShowUpload(true);
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message, variant: "destructive" });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    setUploading(true);
    try {
      await api.confirmSnapshot({
        holdings: preview.preview,
        asOfDate: preview.asOfDate,
        sourceName: "Excel Upload",
      });
      queryClient.invalidateQueries({ queryKey: ["snapshots"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "Snapshot imported successfully", description: `${preview.totalHoldings} holdings saved` });
      setShowUpload(false);
      setPreview(null);
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const filteredHoldings = (holdings || []).filter((h: any) => {
    if (searchQuery && !h.companyName.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    if (entityFilter !== "all" && h.entityId !== entityFilter) return false;
    if (showNeedsReview && !h.needsReview) return false;
    return true;
  });

  const activeSnapshot = snapshots?.find((s: any) => s.id === activeSnapshotId);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-portfolio-title">Portfolio Snapshots</h2>
          <p className="text-muted-foreground">Upload your equity register and browse holdings.</p>
        </div>
        <div className="flex gap-2">
          <input ref={fileInputRef} type="file" accept=".xlsx,.csv,.xls" className="hidden" onChange={handleFileUpload} data-testid="input-file-upload" />
          <Button onClick={() => fileInputRef.current?.click()} disabled={uploading} data-testid="button-upload-snapshot">
            <Upload className="mr-2 h-4 w-4" /> {uploading ? "Uploading..." : "Import Snapshot"}
          </Button>
        </div>
      </div>

      {/* Snapshot Selector */}
      {(snapshots || []).length > 0 && (
        <Card>
          <CardContent className="pt-4">
            <div className="flex flex-wrap items-center gap-4">
              <Select value={activeSnapshotId || ""} onValueChange={setSelectedSnapshotId}>
                <SelectTrigger className="w-[280px]" data-testid="select-snapshot">
                  <SelectValue placeholder="Select snapshot" />
                </SelectTrigger>
                <SelectContent>
                  {(snapshots || []).map((s: any) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.asOfDate} — {s.sourceName || "Upload"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {activeSnapshot && (
                <>
                  <Badge variant="outline" className="font-mono text-xs">
                    {formatINR(activeSnapshot.totalValue)} total
                  </Badge>
                  <Button variant="ghost" size="sm" className="text-destructive" onClick={() => deleteSnapshotMut.mutate(activeSnapshotId!)} data-testid="button-delete-snapshot">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filters */}
      {activeSnapshotId && (
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input placeholder="Search company..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-10 w-[250px]" data-testid="input-search-holdings" />
          </div>
          <Select value={entityFilter} onValueChange={setEntityFilter}>
            <SelectTrigger className="w-[200px]" data-testid="select-entity-filter">
              <SelectValue placeholder="All Entities" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Entities</SelectItem>
              {(entities || []).map((e: any) => (
                <SelectItem key={e.id} value={e.id}>{entityShortName(e.name)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant={showNeedsReview ? "default" : "outline"} size="sm" onClick={() => setShowNeedsReview(!showNeedsReview)} data-testid="button-needs-review-filter">
            <AlertTriangle className="mr-1 h-3.5 w-3.5" /> Needs Review
          </Button>
        </div>
      )}

      {/* Holdings Table */}
      {loadingHoldings ? (
        <Skeleton className="h-[400px] w-full rounded-lg" />
      ) : activeSnapshotId && filteredHoldings.length > 0 ? (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[200px]">Company</TableHead>
                    <TableHead>Entity</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Avg Cost</TableHead>
                    <TableHead className="text-right">Market Price</TableHead>
                    <TableHead className="text-right">Purchase Value</TableHead>
                    <TableHead className="text-right">Current Value</TableHead>
                    <TableHead className="text-right">Gain (₹)</TableHead>
                    <TableHead className="text-right">Gain (%)</TableHead>
                    <TableHead className="text-right">Allocation</TableHead>
                    <TableHead className="w-[60px]"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredHoldings.map((h: any) => {
                    const entity = (entities || []).find((e: any) => e.id === h.entityId);
                    return (
                      <TableRow key={h.id} data-testid={`row-holding-${h.id}`}>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            {h.companyName}
                            {h.needsReview && <AlertTriangle className="size-3.5 text-amber-500" />}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="text-xs text-muted-foreground">{entityShortName(entity?.name) || "—"}</span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">{h.quantity?.toLocaleString()}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatINR(h.avgCost)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatINR(h.marketPrice)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatINR(h.purchaseValue)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatINR(h.currentValue)}</TableCell>
                        <TableCell className={`text-right font-mono text-sm ${(h.gainValue || 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                          {formatINR(h.gainValue)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-sm ${(h.gainPct || 0) >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                          {h.gainPct !== null ? `${h.gainPct?.toFixed(1)}%` : "---"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {h.allocationPct !== null ? `${h.allocationPct?.toFixed(1)}%` : "---"}
                        </TableCell>
                        <TableCell />
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ) : activeSnapshotId ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            {showNeedsReview ? "No holdings need review." : searchQuery ? "No holdings match your search." : "No holdings in this snapshot."}
          </CardContent>
        </Card>
      ) : !loadingSnapshots ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <FileSpreadsheet className="mx-auto size-12 text-muted-foreground/50 mb-4" />
            <p>No snapshots yet. Upload your first Excel file to get started.</p>
          </CardContent>
        </Card>
      ) : null}

      {/* Upload Preview Dialog */}
      <Dialog open={showUpload} onOpenChange={setShowUpload}>
        <DialogContent className="max-w-4xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Import Preview</DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <Badge variant="outline">{preview.totalHoldings} holdings detected</Badge>
                {preview.asOfDate && <Badge>As of: {preview.asOfDate}</Badge>}
                {preview.errors?.length > 0 && (
                  <Badge variant="destructive">{preview.errors.length} warnings</Badge>
                )}
              </div>
              <div className="overflow-x-auto border rounded-lg max-h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Company</TableHead>
                      <TableHead>Entity</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Value</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(preview.preview || []).slice(0, 50).map((h: any, i: number) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium text-sm">{h.companyName}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{h.entityName || "—"}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{h.quantity}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatINR(h.currentValue)}</TableCell>
                        <TableCell>
                          {h.needsReview ? (
                            <Badge variant="outline" className="text-amber-600 border-amber-600/30 text-xs">
                              <AlertTriangle className="mr-1 h-3 w-3" /> Review
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-emerald-600 border-emerald-600/30 text-xs">
                              <CheckCircle className="mr-1 h-3 w-3" /> OK
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowUpload(false)}>Cancel</Button>
            <Button onClick={handleConfirmImport} disabled={uploading} data-testid="button-confirm-import">
              {uploading ? "Saving..." : "Confirm Import"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
