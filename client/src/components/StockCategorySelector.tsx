import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";

export function StockCategorySelector({
  portfolioId,
  holding,
  allowCreate = true,
  onSaved,
}: {
  portfolioId: string;
  holding: {
    id: string;
    quantity?: number | null;
    totalQuantity?: number | null;
    stockAllocationScope?: {
      quantity: number;
      positionCount: number;
      allocations: Array<{ id: string; name?: string; quantity: number }>;
    };
    stockCategory?: { id: string; name: string } | null;
    stockCategoryAllocations?: Array<{ id: string; name: string; quantity: number; legacy?: boolean }>;
  };
  allowCreate?: boolean;
  onSaved?: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [selectedId, setSelectedId] = useState(holding.stockCategory?.id || "__none__");
  const queryClient = useQueryClient();
  const { toast } = useToast();
  useEffect(() => {
    setSelectedId(holding.stockCategory?.id || "__none__");
  }, [holding.id, holding.stockCategory?.id]);
  const { data: categories } = useQuery<any[]>({
    queryKey: ["stock-categories", portfolioId],
    queryFn: () => api.getStockCategories(portfolioId),
  });
  const positionCount = holding.stockAllocationScope?.positionCount ?? 1;
  const ownedQuantity = Number(holding.stockAllocationScope?.quantity ?? holding.totalQuantity ?? holding.quantity) || 0;
  const initialAllocations = () => {
    const rows = holding.stockAllocationScope?.allocations ?? (holding.stockCategoryAllocations?.length
      ? holding.stockCategoryAllocations
      : holding.stockCategory
        ? [{ ...holding.stockCategory, quantity: ownedQuantity }]
        : []);
    return Object.fromEntries(rows.map((row) => [row.id, String(row.quantity)]));
  };
  const [allocationDraft, setAllocationDraft] = useState<Record<string, string>>(initialAllocations);
  useEffect(() => {
    setAllocationDraft(initialAllocations());
  }, [holding.id, holding.stockCategoryAllocations, holding.stockCategory?.id, holding.stockAllocationScope, ownedQuantity]);
  const allocationRows = Object.entries(allocationDraft)
    .map(([categoryId, value]) => ({ categoryId, quantity: Number(value) }))
    .filter((row) => Number.isFinite(row.quantity) && row.quantity > 0);
  const allocatedQuantity = allocationRows.reduce((sum, row) => sum + row.quantity, 0);
  const allocationError = allocatedQuantity > ownedQuantity + 1e-8
    ? `Allocated quantity exceeds owned shares by ${(allocatedQuantity - ownedQuantity).toLocaleString("en-IN", { maximumFractionDigits: 4 })}`
    : positionCount > 1 && allocationRows.length > 0 &&
      (allocationRows.length !== 1 || Math.abs(allocatedQuantity - ownedQuantity) > 1e-6)
      ? "Assign all shares to one strategy. A partial split needs position-specific history."
      : null;
  const saveAllocations = useMutation({
    mutationFn: () => api.allocateStockCategories(portfolioId, holding.id, allocationRows, ownedQuantity, positionCount),
    onSuccess: async (result) => {
      // Reflect the confirmed response immediately so reopening the holding
      // during the background refresh cannot expose the old allocation.
      const allocations = result.allocations.map((row: { categoryId: string; categoryName: string; quantity: number }) => ({
        id: row.categoryId, name: row.categoryName, quantity: row.quantity,
      }));
      if (positionCount === 1) queryClient.setQueriesData<any[]>({
        predicate: query => ["holdings", "stock-position-holdings", "direct-equity-consolidated-holdings"].includes(String(query.queryKey[0])),
      }, rows => Array.isArray(rows) ? rows.map(row => row.id === holding.id
        ? { ...row, stockCategory: null, stockCategoryAllocations: allocations }
        : row) : rows);
      trackEvent("subcategory_quantity_allocation_changed", { strategyCount: allocationRows.length });
      toast({ title: "Strategy allocation saved" });
      // Release the modal before refreshing data; a successful save must not
      // leave the surrounding page blocked while historical holdings reload.
      onSaved?.();
      await queryClient.invalidateQueries({
        predicate: query => ["holdings", "stock-position-holdings"].includes(String(query.queryKey[0])),
      });
      await queryClient.invalidateQueries({
        predicate: query => ["direct-equity-consolidated-holdings", "direct-equity-complete-history"].includes(String(query.queryKey[0])),
      });
    },
    onError: (error: any) => {
      toast({ title: "Could not save allocation", description: error.message, variant: "destructive" });
    },
  });
  const assign = useMutation({
    mutationFn: (categoryId: string | null) => api.assignStockCategory(portfolioId, holding.id, categoryId),
    onSuccess: (_result, categoryId) => {
      trackEvent("subcategory_assignment_changed", {
        assigned: categoryId !== null,
        source: allowCreate ? "inline_selector" : "stock_dialog",
      });
      queryClient.invalidateQueries();
    },
    onError: (error: any) => {
      setSelectedId(holding.stockCategory?.id || "__none__");
      toast({ title: "Could not assign category", description: error.message, variant: "destructive" });
    },
  });
  const create = useMutation({
    mutationFn: async () => {
      const category = await api.createStockCategory(portfolioId, name);
      await api.assignStockCategory(portfolioId, holding.id, category.id);
      return category;
    },
    onSuccess: (category) => {
      trackEvent("subcategory_created", { source: "inline_selector" });
      trackEvent("subcategory_assignment_changed", { assigned: true, source: "inline_selector" });
      setCreating(false);
      setName("");
      setSelectedId(category.id);
      queryClient.invalidateQueries();
    },
    onError: (error: any) => toast({ title: "Could not create category", description: error.message, variant: "destructive" }),
  });
  if (creating) {
    return (
      <div className="flex min-w-[180px] gap-1">
        <Input className="h-8" value={name} autoFocus onChange={(event) => setName(event.target.value)} placeholder="Subcategory name" />
        <Button className="h-8 px-2" disabled={!name.trim() || create.isPending} onClick={() => create.mutate()}>Save</Button>
        <Button className="h-8 px-2" variant="ghost" onClick={() => setCreating(false)}>×</Button>
      </div>
    );
  }
  if (!allowCreate) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">{positionCount > 1 ? "Total shares across this owner's positions" : "Shares owned"}</span>
          <span className="font-mono font-semibold">{ownedQuantity.toLocaleString("en-IN", { maximumFractionDigits: 4 })}</span>
        </div>
        {positionCount > 1 && <p className="text-xs text-muted-foreground">
          This stock has {positionCount} separate positions for this owner. This window assigns their combined shares to one strategy; quantities, costs and histories remain separate and unchanged.
          This row owns {Number(holding.totalQuantity ?? holding.quantity ?? 0).toLocaleString("en-IN")} shares.
        </p>}
        <div className="space-y-2">
          {(categories || []).map((category) => (
            <div key={category.id} className="grid grid-cols-[1fr_140px] items-center gap-3">
              <label htmlFor={`allocation-${holding.id}-${category.id}`} className="text-sm">{category.name}</label>
              <Input
                id={`allocation-${holding.id}-${category.id}`}
                type="number"
                min="0"
                max={ownedQuantity}
                step="any"
                value={allocationDraft[category.id] || ""}
                placeholder="0"
                className="h-8 text-right font-mono"
                onChange={(event) => setAllocationDraft((current) => ({
                  ...current,
                  [category.id]: event.target.value,
                }))}
                data-testid={`input-stock-category-allocation-${category.id}`}
              />
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between border-t pt-3 text-xs">
          <span className={allocationError ? "text-destructive" : "text-muted-foreground"}>
            {allocationError || `Unallocated: ${Math.max(0, ownedQuantity - allocatedQuantity).toLocaleString("en-IN", { maximumFractionDigits: 4 })}`}
          </span>
          <Button
            size="sm"
            disabled={!!allocationError || saveAllocations.isPending}
            onClick={() => saveAllocations.mutate()}
            data-testid="button-save-stock-category-allocations"
          >
            {saveAllocations.isPending ? "Saving…" : "Save allocation"}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <Select
      value={selectedId}
      disabled={assign.isPending}
      onValueChange={(value) => {
        if (value === "__new__") setCreating(true);
        else {
          setSelectedId(value);
          assign.mutate(value === "__none__" ? null : value);
        }
      }}
    >
      <SelectTrigger className="h-8 min-w-[145px]" data-testid={`select-stock-category-${holding.id}`}>
        <SelectValue placeholder="Uncategorized" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__none__">Uncategorized</SelectItem>
        {(categories || []).map((category) => <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>)}
        {allowCreate && <SelectItem value="__new__">+ New subcategory</SelectItem>}
      </SelectContent>
    </Select>
  );
}