import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Eye, Tag } from "lucide-react";
import { DeleteActionMenu } from "@/components/ActionsMenu";
import { useToast } from "@/hooks/use-toast";

export default function Watchlist() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState("");
  const [newTicker, setNewTicker] = useState("");
  const [newCondition, setNewCondition] = useState("");
  const [newTags, setNewTags] = useState("");

  const { data: watchlist, isLoading } = useQuery({
    queryKey: ["watchlist"],
    queryFn: api.getWatchlist,
  });

  const addMut = useMutation({
    mutationFn: (data: any) => api.addToWatchlist(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["watchlist"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setShowAdd(false);
      setNewName(""); setNewTicker(""); setNewCondition(""); setNewTags("");
      toast({ title: "Added to watchlist" });
    },
  });

  const removeMut = useMutation({
    mutationFn: (id: string) => api.removeFromWatchlist(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["watchlist"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast({ title: "Removed from watchlist" });
    },
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-3xl font-bold tracking-tight" data-testid="text-watchlist-title">Watchlist</h2>
          <p className="text-muted-foreground">Track companies of interest and set entry conditions.</p>
        </div>
        <Button onClick={() => setShowAdd(true)} data-testid="button-add-watchlist">
          <Plus className="mr-2 h-4 w-4" /> Add Company
        </Button>
      </div>

      {(watchlist || []).length > 0 ? (
        <Card>
          <CardContent className="p-0 overflow-auto max-h-[calc(100vh-280px)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Company</TableHead>
                  <TableHead>Ticker</TableHead>
                  <TableHead>Tags</TableHead>
                  <TableHead>Entry Condition</TableHead>
                  <TableHead>Added</TableHead>
                  <TableHead className="w-[60px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(watchlist || []).map((item: any) => (
                  <TableRow key={item.id} data-testid={`row-watchlist-${item.id}`}>
                    <TableCell className="font-medium">{item.companyName}</TableCell>
                    <TableCell className="font-mono text-sm">{item.ticker || "—"}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {(item.tags || []).map((tag: string, i: number) => (
                          <Badge key={i} variant="outline" className="text-xs">{tag}</Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground max-w-[200px] truncate">{item.entryCondition || "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleDateString()}</TableCell>
                    <TableCell>
                      <DeleteActionMenu
                        itemLabel="watchlist item"
                        onDelete={() => removeMut.mutate(item.id)}
                        triggerLabel="Watchlist item actions"
                        triggerTestId={`button-remove-${item.id}`}
                        className="h-7 w-7"
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <Eye className="mx-auto size-12 text-muted-foreground/50 mb-4" />
            <p>Your watchlist is empty. Add companies to track them.</p>
          </CardContent>
        </Card>
      )}

      <Dialog open={showAdd} onOpenChange={setShowAdd}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add to Watchlist</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Input placeholder="Company name" value={newName} onChange={(e) => setNewName(e.target.value)} data-testid="input-watchlist-name" />
            <Input placeholder="Ticker (optional)" value={newTicker} onChange={(e) => setNewTicker(e.target.value)} data-testid="input-watchlist-ticker" />
            <Input placeholder="Tags (comma separated)" value={newTags} onChange={(e) => setNewTags(e.target.value)} data-testid="input-watchlist-tags" />
            <Textarea placeholder="Entry condition (e.g. 'Buy if PE drops below 20')" value={newCondition} onChange={(e) => setNewCondition(e.target.value)} rows={2} data-testid="textarea-watchlist-condition" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAdd(false)}>Cancel</Button>
            <Button onClick={() => addMut.mutate({
              companyName: newName,
              ticker: newTicker || null,
              tags: newTags ? newTags.split(",").map(t => t.trim()) : [],
              entryCondition: newCondition || null,
            })} disabled={!newName.trim()} data-testid="button-save-watchlist">
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
