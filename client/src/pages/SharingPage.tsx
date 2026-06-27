import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { UserPlus, Trash2, Users, Shield } from "lucide-react";

interface WorkspaceMember {
  userId: string;
  username: string;
  role: string;
  status: string;
}

interface WorkspaceMembersResponse {
  tenantName: string;
  myRole: string;
  members: WorkspaceMember[];
}

const ROLE_OPTIONS = [
  { value: "viewer", label: "Viewer (read-only)" },
  { value: "analyst", label: "Editor (view & edit)" },
  { value: "admin", label: "Manager (edit & manage access)" },
];

function roleLabel(role: string) {
  if (role === "owner") return "Owner";
  return ROLE_OPTIONS.find((r) => r.value === role)?.label ?? role;
}

export default function SharingPage() {
  const { toast } = useToast();
  const [username, setUsername] = useState("");
  const [role, setRole] = useState("analyst");

  const { data: currentUser } = useQuery({
    queryKey: ["/api/user"],
    queryFn: async () => {
      const res = await fetch("/api/user", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: Infinity,
  });

  const { data, isLoading } = useQuery<WorkspaceMembersResponse>({
    queryKey: ["/api/workspace/members"],
  });

  const canManage = data?.myRole === "owner" || data?.myRole === "admin";

  const addMutation = useMutation({
    mutationFn: async (payload: { username: string; role: string }) => {
      const res = await apiRequest("POST", "/api/workspace/members", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/workspace/members"] });
      setUsername("");
      setRole("analyst");
      toast({ title: "Access granted" });
    },
    onError: (e: Error) => toast({ title: "Could not add", description: e.message, variant: "destructive" }),
  });

  const roleMutation = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: string }) => {
      await apiRequest("PATCH", `/api/workspace/members/${userId}`, { role });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/workspace/members"] });
      toast({ title: "Access level updated" });
    },
    onError: (e: Error) => toast({ title: "Could not update", description: e.message, variant: "destructive" }),
  });

  const removeMutation = useMutation({
    mutationFn: async (userId: string) => {
      await apiRequest("DELETE", `/api/workspace/members/${userId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/workspace/members"] });
      toast({ title: "Access removed" });
    },
    onError: (e: Error) => toast({ title: "Could not remove", description: e.message, variant: "destructive" }),
  });

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) return;
    addMutation.mutate({ username: username.trim(), role });
  };

  const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid="text-sharing-title">Sharing &amp; Access</h1>
        <p className="text-muted-foreground mt-1" data-testid="text-sharing-description">
          Control who can access {data?.tenantName ? `"${data.tenantName}"` : "your workspace"} — your portfolios and research.
          Add people by the username they use to log in to this app.
        </p>
      </div>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Give someone access</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAdd} className="flex flex-col sm:flex-row gap-2">
              <Input
                data-testid="input-add-username"
                placeholder="App username (e.g. ninad)"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={addMutation.isPending}
                className="flex-1"
              />
              <select
                data-testid="select-add-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                disabled={addMutation.isPending}
                className={selectClass}
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
              <Button type="submit" data-testid="button-add-access" disabled={addMutation.isPending || !username.trim()}>
                <UserPlus className="size-4 mr-1" />
                {addMutation.isPending ? "Adding..." : "Add"}
              </Button>
            </form>
            <p className="text-xs text-muted-foreground mt-2">
              The person must already have created an account in this app. Editor lets them view and change data; Viewer is read-only.
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Users className="size-4" /> People with access
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-10">
              <div className="animate-spin size-6 border-2 border-primary border-t-transparent rounded-full" />
            </div>
          ) : (data?.members.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center" data-testid="text-no-members">
              No one else has access yet.
            </p>
          ) : (
            <div className="space-y-2">
              {data!.members.map((m) => {
                const isOwner = m.role === "owner";
                const isSelf = m.userId === currentUser?.id;
                return (
                  <div
                    key={m.userId}
                    className="flex items-center justify-between py-2 px-3 rounded-md bg-muted/30"
                    data-testid={`row-access-${m.userId}`}
                  >
                    <div className="flex items-center gap-2">
                      <div className="size-7 rounded-full bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center text-white text-xs font-bold">
                        {m.username?.slice(0, 2).toUpperCase() || "U"}
                      </div>
                      <span className="text-sm font-medium" data-testid={`text-access-username-${m.userId}`}>{m.username}</span>
                      {isSelf && <Badge variant="outline" className="text-xs px-1.5 py-0">you</Badge>}
                    </div>
                    <div className="flex items-center gap-2">
                      {canManage && !isOwner && !isSelf ? (
                        <>
                          <select
                            data-testid={`select-role-${m.userId}`}
                            value={m.role}
                            onChange={(e) => roleMutation.mutate({ userId: m.userId, role: e.target.value })}
                            disabled={roleMutation.isPending}
                            className={selectClass}
                          >
                            {ROLE_OPTIONS.map((r) => (
                              <option key={r.value} value={r.value}>{r.label}</option>
                            ))}
                          </select>
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid={`button-remove-access-${m.userId}`}
                            onClick={() => removeMutation.mutate(m.userId)}
                            disabled={removeMutation.isPending}
                            className="text-destructive hover:text-destructive h-8 px-2"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </>
                      ) : (
                        <Badge variant={isOwner ? "default" : "secondary"} data-testid={`badge-role-${m.userId}`}>
                          {isOwner && <Shield className="size-3 mr-1" />}
                          {roleLabel(m.role)}
                        </Badge>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
