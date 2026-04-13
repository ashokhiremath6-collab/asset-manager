import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Trash2, Users, Key, Database, ShieldCheck, RefreshCw } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

const ADMIN_USER_ID = "c06e9493-9ccd-4578-aa88-276bed0fa12c";

export default function Settings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [newAlias, setNewAlias] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState("");
  const [resetDialog, setResetDialog] = useState<{ id: string; username: string } | null>(null);
  const [newPassword, setNewPassword] = useState("");

  const { data: currentUser } = useQuery<{ id: string; username: string }>({
    queryKey: ["current-user"],
    queryFn: () => fetch("/api/user").then(r => r.json()),
  });
  const isAdmin = currentUser?.id === ADMIN_USER_ID;

  const { data: allUsers, refetch: refetchUsers } = useQuery<{ id: string; username: string }[]>({
    queryKey: ["admin-users"],
    queryFn: () => fetch("/api/admin/users").then(r => r.json()),
    enabled: isAdmin,
  });

  const resetPasswordMut = useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) =>
      fetch(`/api/admin/users/${id}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: password }),
      }).then(r => r.json()),
    onSuccess: (data) => {
      toast({ title: "Password reset", description: data.message });
      setResetDialog(null);
      setNewPassword("");
    },
    onError: () => toast({ title: "Error", description: "Failed to reset password", variant: "destructive" }),
  });

  const deleteUserMut = useMutation({
    mutationFn: (id: string) =>
      fetch(`/api/admin/users/${id}`, { method: "DELETE" }).then(r => r.json()),
    onSuccess: (data) => {
      toast({ title: "User deleted", description: data.message });
      refetchUsers();
    },
    onError: () => toast({ title: "Error", description: "Failed to delete user", variant: "destructive" }),
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const { data: aliases } = useQuery({
    queryKey: ["entity-aliases"],
    queryFn: api.getEntityAliases,
  });

  const addAliasMut = useMutation({
    mutationFn: (data: { entityId: string; alias: string }) => api.createEntityAlias(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["entity-aliases"] });
      setNewAlias("");
      toast({ title: "Alias added" });
    },
  });

  const deleteAliasMut = useMutation({
    mutationFn: (id: string) => api.deleteEntityAlias(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["entity-aliases"] });
      toast({ title: "Alias removed" });
    },
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div>
        <h2 className="text-3xl font-bold tracking-tight" data-testid="text-settings-title">Settings</h2>
        <p className="text-muted-foreground">Manage entities, aliases, and provider configuration.</p>
      </div>

      {/* Canonical Entities */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Users className="size-5 text-muted-foreground" />
            <CardTitle className="text-base">Canonical Entities</CardTitle>
          </div>
          <CardDescription>These are the authoritative entity names used to map holdings from your register.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {(entities || []).map((e: any) => (
              <Badge key={e.id} variant="secondary" className="text-sm py-1.5 px-3" data-testid={`badge-entity-${e.id}`}>
                {e.name}
              </Badge>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Entity Aliases */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Entity Aliases</CardTitle>
          <CardDescription>Map alternative names to canonical entities. When the import finds these aliases, it will automatically map them.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-3">
            <Select value={selectedEntityId} onValueChange={setSelectedEntityId}>
              <SelectTrigger className="w-[250px]" data-testid="select-entity-for-alias">
                <SelectValue placeholder="Select entity" />
              </SelectTrigger>
              <SelectContent>
                {(entities || []).map((e: any) => (
                  <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              placeholder="New alias name..."
              value={newAlias}
              onChange={(e) => setNewAlias(e.target.value)}
              className="flex-1"
              data-testid="input-new-alias"
            />
            <Button
              onClick={() => addAliasMut.mutate({ entityId: selectedEntityId, alias: newAlias })}
              disabled={!selectedEntityId || !newAlias.trim()}
              data-testid="button-add-alias"
            >
              <Plus className="mr-1 h-4 w-4" /> Add
            </Button>
          </div>

          {(aliases || []).length > 0 ? (
            <div className="overflow-auto max-h-[calc(100vh-280px)]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Alias</TableHead>
                  <TableHead>Maps To</TableHead>
                  <TableHead className="w-[60px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(aliases || []).map((a: any) => {
                  const entity = (entities || []).find((e: any) => e.id === a.entityId);
                  return (
                    <TableRow key={a.id} data-testid={`row-alias-${a.id}`}>
                      <TableCell className="font-medium">{a.alias}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">{entity?.name || "Unknown"}</Badge>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => deleteAliasMut.mutate(a.id)} data-testid={`button-delete-alias-${a.id}`}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-4">No custom aliases configured. Default aliases are built in.</p>
          )}
        </CardContent>
      </Card>

      {/* Provider Configuration */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Key className="size-5 text-muted-foreground" />
            <CardTitle className="text-base">Data Provider Configuration</CardTitle>
          </div>
          <CardDescription>Connect external APIs for live market data, news, and research.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg border border-border">
              <div>
                <p className="text-sm font-medium">Market Data Provider</p>
                <p className="text-xs text-muted-foreground">Live quotes, fundamentals, and financials</p>
              </div>
              <Badge variant="outline" className="text-xs">Not Connected</Badge>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg border border-border">
              <div>
                <p className="text-sm font-medium">News Provider</p>
                <p className="text-xs text-muted-foreground">Real-time news and alerts</p>
              </div>
              <Badge variant="outline" className="text-xs">Not Connected</Badge>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg border border-border">
              <div>
                <p className="text-sm font-medium">Web Search Provider</p>
                <p className="text-xs text-muted-foreground">Theme research and source discovery</p>
              </div>
              <Badge variant="outline" className="text-xs">Not Connected</Badge>
            </div>
          </div>
          <p className="text-xs text-muted-foreground mt-4">
            Set MARKET_DATA_PROVIDER_KEY, NEWS_PROVIDER_KEY, or WEB_SEARCH_PROVIDER_KEY environment variables to enable live data.
            The app works fully with mock/demo data without these keys.
          </p>
        </CardContent>
      </Card>

      {/* Database Info */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Database className="size-5 text-muted-foreground" />
            <CardTitle className="text-base">Database</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">PostgreSQL database is connected and operational. All data is persisted automatically.</p>
        </CardContent>
      </Card>

      {/* Admin: User Management */}
      {isAdmin && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-5 text-muted-foreground" />
              <CardTitle className="text-base">User Management</CardTitle>
            </div>
            <CardDescription>Admin only — reset passwords or delete accounts.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex justify-end mb-3">
              <Button size="sm" variant="outline" onClick={() => refetchUsers()}>
                <RefreshCw className="size-4 mr-1" /> Refresh
              </Button>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Username</TableHead>
                  <TableHead className="text-xs text-muted-foreground">ID</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(allUsers ?? []).map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="font-medium">{u.username}</TableCell>
                    <TableCell className="text-xs text-muted-foreground font-mono">{u.id.slice(0, 8)}…</TableCell>
                    <TableCell className="text-right space-x-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { setResetDialog(u); setNewPassword(""); }}
                      >
                        <Key className="size-3 mr-1" /> Reset PW
                      </Button>
                      {u.id !== ADMIN_USER_ID && (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            if (confirm(`Delete user "${u.username}"? This cannot be undone.`)) {
                              deleteUserMut.mutate(u.id);
                            }
                          }}
                        >
                          <Trash2 className="size-3 mr-1" /> Delete
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Reset Password Dialog */}
      <Dialog open={!!resetDialog} onOpenChange={(o) => { if (!o) { setResetDialog(null); setNewPassword(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password — {resetDialog?.username}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Input
              placeholder="New password (min 6 chars)"
              type="text"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setResetDialog(null); setNewPassword(""); }}>Cancel</Button>
            <Button
              disabled={newPassword.length < 6 || resetPasswordMut.isPending}
              onClick={() => resetDialog && resetPasswordMut.mutate({ id: resetDialog.id, password: newPassword })}
            >
              Reset Password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
