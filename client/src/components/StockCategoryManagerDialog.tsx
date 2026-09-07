import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function StockCategoryManagerDialog({
  portfolioId,
  open,
  onOpenChange,
}: {
  portfolioId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: categories } = useQuery<any[]>({
    queryKey: ["stock-categories", portfolioId],
    queryFn: () => api.getStockCategories(portfolioId),
    enabled: open,
  });
  const create = useMutation({
    mutationFn: () => api.createStockCategory(portfolioId, name.trim()),
    onSuccess: (category) => {
      trackEvent("subcategory_created", { source: "direct_stocks_toolbar" });
      setName("");
      queryClient.invalidateQueries({ queryKey: ["stock-categories", portfolioId] });
      toast({ title: `Created “${category.name}”` });
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    onError: (error: any) => toast({
      title: "Could not create subcategory",
      description: error.message,
      variant: "destructive",
    }),
  });
  const submit = () => {
    if (name.trim() && !create.isPending) create.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="dialog-create-stock-subcategory">
        <DialogHeader>
          <DialogTitle>Create subcategory</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Create as many subcategories as needed. Stocks can be allocated after opening their row.
        </p>
        {(categories || []).length > 0 && (
          <div className="flex flex-wrap gap-2">
            {(categories || []).map((category) => (
              <Badge key={category.id} variant="secondary">{category.name}</Badge>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <Input
            ref={inputRef}
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
            placeholder="e.g. Core Compounders"
            maxLength={80}
            data-testid="input-stock-subcategory-name"
          />
          <Button disabled={!name.trim() || create.isPending} onClick={submit} data-testid="button-save-stock-subcategory">
            {create.isPending ? "Creating…" : "Create"}
          </Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}