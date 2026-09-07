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
}: {
  portfolioId: string;
  holding: { id: string; stockCategory?: { id: string; name: string } | null };
  allowCreate?: boolean;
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