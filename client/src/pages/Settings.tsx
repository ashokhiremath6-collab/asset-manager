import { lazy, Suspense, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Users, Key, Database, ShieldCheck, RefreshCw } from "lucide-react";
import { ActionsMenu, DeleteActionMenu } from "@/components/ActionsMenu";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

const ImportOwnerDiagnostics = lazy(() =>
  import("@/components/ImportOwnerDiagnostics").then((module) => ({ default: module.ImportOwnerDiagnostics })),
);

const ADMIN_USER_ID = "c06e9493-9ccd-4578-aa88-276bed0fa12c";

export default function Settings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [newAlias, setNewAlias] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState("");
  const [resetDialog, setResetDialog] = useState<{ id: string; username: string } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [myEmail, setMyEmail] = useState("");
  const [emailInitialized, setEmailInitialized] = useState(false);

  const { data: currentUser } = useQuery<{ id: string; username: string; email?: string | null; isSystemAdmin?: boolean }>({
    queryKey: ["current-user"],
    queryFn: () => fetch("/api/user").then(r => r.json()),
  });
  const isAdmin = currentUser?.isSystemAdmin === true;

  if (currentUser && !emailInitialized) {
    setMyEmail(currentUser.email ?? "");
    setEmailInitialized(true);
  }

  const saveEmailMut = useMutation({
    mutationFn: (email: string) =>
      fetch("/api/user/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      }).then(async r => {
        const d = await r.json().catch(() => ({ message: "Failed" }));
        if (!r.ok) throw new Error(d.message || "Failed to save email");
        return d;
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["current-user"] });
      toast({ title: "Email saved", description: "You can now use it to reset your password." });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const { data: allUsers, refetch: refetchUsers } = useQuery<{ id: string; username: string; email?: string | null }[]>({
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

  const adminSetEmailMut = useMutation({
    mutationFn: ({ id, email }: { id: string; email: string }) =>
      fetch(`/api/admin/users/${id}/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      }).then(async r => {
        const d = await r.json().catch(() => ({ message: "Failed" }));
        if (!r.ok) throw new Error(d.message || "Failed to set email");
        return d;
      }),
    onSuccess: () => {
      toast({ title: "Email updated" });
      refetchUsers();
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const { data: entities } = useQuery({
    queryKey: ["entities"],
    queryFn: api.getEntities,
  });

  const [panEditId, setPanEditId] = useState<string | null>(null);
  const [panDraft, setPanDraft] = useState("");
  const saveDobMut = useMutation({
    mutationFn: ({ id, dateOfBirth }: { id: string; dateOfBirth: string }) => api.updateEntityDob(id, dateOfBirth),
    onSuccess: (_d, vars) => {
      queryClient.invalidateQueries({ queryKey: ["entities"] });
      toast({ title: vars.dateOfBirth ? "Date of birth saved" : "Date of birth removed" });
    },
    onError: (e: any) => toast({ title: "Error", description: e?.message || "Failed to save date of birth", variant: "destructive" }),
  });
  const savePanMut = useMutation({
    mutationFn: ({ id, panNumber }: { id: string; panNumber: string }) => api.updateEntityPan(id, panNumber),
    onSuccess: (_d, vars) => {
      queryClient.invalidateQueries({ queryKey: ["entities"] });
      setPanEditId(null);
      setPanDraft("");
      toast({
        title: vars.panNumber ? "PAN saved" : "PAN removed",
        description: vars.panNumber ? "Protected statement PDFs will now be unlocked automatically with this PAN." : undefined,
      });
    },
    onError: (e: any) => toast({ title: "Error", description: e?.message || "Failed to save PAN", variant: "destructive" }),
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

      {/* My Account — recovery email */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Key className="size-5 text-muted-foreground" />
            <CardTitle className="text-base">My Account</CardTitle>
          </div>
          <CardDescription>
            Add a recovery email so you can reset your own password if you ever get locked out.
            Signed in as <span className="font-medium">{currentUser?.username}</span>.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
            <div className="flex-1 space-y-1.5">
              <label className="text-sm font-medium">Recovery email</label>
              <Input
                type="email"
                placeholder="you@example.com"
                value={myEmail}
                onChange={(e) => setMyEmail(e.target.value)}
                data-testid="input-my-email"
              />
            </div>
            <Button
              onClick={() => saveEmailMut.mutate(myEmail.trim())}
              disabled={saveEmailMut.isPending || myEmail.trim() === (currentUser?.email ?? "")}
              data-testid="button-save-my-email"
            >
              Save email
            </Button>
          </div>
        </CardContent>
      </Card>

      <Suspense fallback={
        <Card aria-label="Loading import owner check">
          <CardHeader><div className="h-5 w-44 animate-pulse rounded bg-muted" /></CardHeader>
          <CardContent><div className="h-12 animate-pulse rounded bg-muted/70" /></CardContent>
        </Card>
      }>
        <ImportOwnerDiagnostics />
      </Suspense>

      {/* Canonical Entities */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Users className="size-5 text-muted-foreground" />
            <CardTitle className="text-base">Canonical Entities</CardTitle>
          </div>
          <CardDescription>
            Authoritative entity names used to map holdings from your register. Add each entity's PAN and date of birth —
            password-protected statement PDFs (CAS, PMS, broker statements) will be unlocked automatically using these
            (PAN, DOB formats like DDMMYYYY, and PAN+DOB combinations).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {(entities || []).map((e: any) => (
              <div key={e.id} className="flex flex-wrap items-center gap-3 border rounded-md px-3 py-2" data-testid={`row-entity-${e.id}`}>
                <span className="text-sm font-medium min-w-[180px]">{e.name}</span>
                {panEditId === e.id ? (
                  <div className="flex items-center gap-2">
                    <Input
                      value={panDraft}
                      onChange={(ev) => setPanDraft(ev.target.value.toUpperCase())}
                      placeholder="PAN e.g. AACTC5455D"
                      className="h-8 w-48 font-mono text-sm"
                      data-testid={`input-pan-${e.id}`}
                    />
                    <Button size="sm" className="h-8" disabled={savePanMut.isPending}
                      onClick={() => savePanMut.mutate({ id: e.id, panNumber: panDraft.trim() })}
                      data-testid={`button-save-pan-${e.id}`}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8" onClick={() => setPanEditId(null)}>Cancel</Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    {e.hasPan ? (
                      <Badge variant="outline" className="font-mono text-xs">{e.panMasked}</Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">No PAN saved</span>
                    )}
                    <Button size="sm" variant="ghost" className="h-8 text-xs"
                      onClick={() => { setPanEditId(e.id); setPanDraft(""); }}
                      data-testid={`button-edit-pan-${e.id}`}>
                      {e.hasPan ? "Change PAN" : "Add PAN"}
                    </Button>
                    {e.hasPan && (
                      <ActionsMenu
                        triggerLabel={`${e.name} secure-field actions`}
                        triggerTestId={`button-pan-actions-${e.id}`}
                        className="h-8 w-8"
                        items={[{
                          label: "Remove saved PAN",
                          destructive: true,
                          onSelect: () => savePanMut.mutate({ id: e.id, panNumber: "" }),
                          testId: `button-clear-pan-${e.id}`,
                        }]}
                      />
                    )}
                  </div>
                )}
                <div className="flex items-center gap-2 ml-auto">
                  <span className="text-xs text-muted-foreground">DOB</span>
                  <Input
                    type="date"
                    defaultValue={e.dateOfBirth || ""}
                    className="h-8 w-40 text-sm"
                    onBlur={(ev) => {
                      const v = ev.target.value;
                      if (v !== (e.dateOfBirth || "")) saveDobMut.mutate({ id: e.id, dateOfBirth: v });
                    }}
                    data-testid={`input-dob-${e.id}`}
                  />
                </div>
              </div>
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
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="text-xs">{entity?.name || "Unknown"}</Badge>
                          {a.source === "reviewed_contract_note" && (
                            <span className="text-xs text-muted-foreground">Confirmed contract note</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {!a.readOnly && (
                          <DeleteActionMenu
                            itemLabel="alias"
                            onDelete={() => deleteAliasMut.mutate(a.id)}
                            triggerLabel="Alias actions"
                            triggerTestId={`button-delete-alias-${a.id}`}
                            className="h-7 w-7"
                          />
                        )}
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
                  <TableHead>Email</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(allUsers ?? []).map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="font-medium">{u.username}</TableCell>
                    <TableCell className="text-sm text-muted-foreground" data-testid={`text-email-${u.id}`}>
                      {u.email || <span className="italic opacity-60">none</span>}
                    </TableCell>
                    <TableCell className="text-right space-x-2">
                      <Button
                        size="sm"
                        variant="outline"
                        data-testid={`button-set-email-${u.id}`}
                        onClick={() => {
                          const next = window.prompt(`Set recovery email for "${u.username}" (leave blank to clear):`, u.email ?? "");
                          if (next === null) return;
                          adminSetEmailMut.mutate({ id: u.id, email: next.trim() });
                        }}
                      >
                        Set Email
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { setResetDialog(u); setNewPassword(""); }}
                      >
                        <Key className="size-3 mr-1" /> Reset PW
                      </Button>
                      {u.id !== ADMIN_USER_ID && (
                        <DeleteActionMenu
                          itemLabel="user"
                          onDelete={() => {
                            if (confirm(`Delete user "${u.username}"? This cannot be undone.`)) {
                              deleteUserMut.mutate(u.id);
                            }
                          }}
                          triggerLabel="User actions"
                          className="inline-flex"
                        />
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
