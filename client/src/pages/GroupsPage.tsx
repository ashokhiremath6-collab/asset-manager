import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Plus, ChevronDown, ChevronRight, UserPlus, Trash2, LogOut, Users, Shield } from "lucide-react";

interface GroupWithRole {
  id: string;
  name: string;
  createdBy: string;
  createdAt: string;
  memberCount: number;
  role: string;
}

interface Member {
  id: string;
  groupId: string;
  userId: string;
  username: string;
  role: string;
  joinedAt: string;
}

export default function GroupsPage() {
  const { toast } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const [addMemberInputs, setAddMemberInputs] = useState<Record<string, string>>({});

  const { data: currentUser } = useQuery({
    queryKey: ["/api/user"],
    queryFn: async () => {
      const res = await fetch("/api/user", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: Infinity,
  });

  const { data: groups = [], isLoading } = useQuery<GroupWithRole[]>({
    queryKey: ["/api/groups"],
  });

  const createGroupMutation = useMutation({
    mutationFn: async (name: string) => {
      const res = await apiRequest("POST", "/api/groups", { name });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      setCreateOpen(false);
      setGroupName("");
      toast({ title: "Group created" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const deleteGroupMutation = useMutation({
    mutationFn: async (groupId: string) => {
      await apiRequest("DELETE", `/api/groups/${groupId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      toast({ title: "Group deleted" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const addMemberMutation = useMutation({
    mutationFn: async ({ groupId, username }: { groupId: string; username: string }) => {
      const res = await apiRequest("POST", `/api/groups/${groupId}/members`, { username });
      return res.json();
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      queryClient.invalidateQueries({ queryKey: [`/api/groups/${variables.groupId}/members`] });
      setAddMemberInputs((prev) => ({ ...prev, [variables.groupId]: "" }));
      toast({ title: "Member added" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: async ({ groupId, userId }: { groupId: string; userId: string }) => {
      await apiRequest("DELETE", `/api/groups/${groupId}/members/${userId}`);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/groups"] });
      queryClient.invalidateQueries({ queryKey: [`/api/groups/${variables.groupId}/members`] });
      toast({ title: "Member removed" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) return;
    createGroupMutation.mutate(groupName.trim());
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-groups-title">Groups</h1>
          <p className="text-muted-foreground mt-1" data-testid="text-groups-description">
            Create groups to share portfolio data and insights with other users.
          </p>
        </div>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button data-testid="button-create-group">
              <Plus className="size-4 mr-2" />
              Create Group
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create Group</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreateGroup} className="space-y-4">
              <Input
                data-testid="input-group-name"
                placeholder="Group name"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                disabled={createGroupMutation.isPending}
              />
              <Button
                type="submit"
                data-testid="button-submit-create-group"
                className="w-full"
                disabled={createGroupMutation.isPending || !groupName.trim()}
              >
                {createGroupMutation.isPending ? "Creating..." : "Create Group"}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin size-6 border-2 border-primary border-t-transparent rounded-full" />
        </div>
      ) : groups.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Users className="size-12 text-muted-foreground/40 mb-4" />
            <h3 className="text-lg font-medium text-muted-foreground" data-testid="text-empty-groups">No groups yet</h3>
            <p className="text-sm text-muted-foreground/60 mt-1">Create a group to start collaborating with others.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {groups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              currentUserId={currentUser?.id}
              isExpanded={expandedGroup === group.id}
              onToggle={() => setExpandedGroup(expandedGroup === group.id ? null : group.id)}
              addMemberInput={addMemberInputs[group.id] || ""}
              onAddMemberInputChange={(val) => setAddMemberInputs((prev) => ({ ...prev, [group.id]: val }))}
              onAddMember={(username) => addMemberMutation.mutate({ groupId: group.id, username })}
              onRemoveMember={(userId) => removeMemberMutation.mutate({ groupId: group.id, userId })}
              onDeleteGroup={() => deleteGroupMutation.mutate(group.id)}
              isAddingMember={addMemberMutation.isPending}
              isDeleting={deleteGroupMutation.isPending}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function GroupCard({
  group,
  currentUserId,
  isExpanded,
  onToggle,
  addMemberInput,
  onAddMemberInputChange,
  onAddMember,
  onRemoveMember,
  onDeleteGroup,
  isAddingMember,
  isDeleting,
}: {
  group: GroupWithRole;
  currentUserId?: string;
  isExpanded: boolean;
  onToggle: () => void;
  addMemberInput: string;
  onAddMemberInputChange: (val: string) => void;
  onAddMember: (username: string) => void;
  onRemoveMember: (userId: string) => void;
  onDeleteGroup: () => void;
  isAddingMember: boolean;
  isDeleting: boolean;
}) {
  const isAdmin = group.role === "admin";

  const { data: members = [] } = useQuery<Member[]>({
    queryKey: [`/api/groups/${group.id}/members`],
    enabled: isExpanded,
  });

  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault();
    if (!addMemberInput.trim()) return;
    onAddMember(addMemberInput.trim());
  };

  return (
    <Card data-testid={`card-group-${group.id}`}>
      <CardHeader
        className="cursor-pointer select-none"
        onClick={onToggle}
        data-testid={`button-toggle-group-${group.id}`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {isExpanded ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
            <div>
              <CardTitle className="text-base" data-testid={`text-group-name-${group.id}`}>{group.name}</CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5" data-testid={`text-group-members-count-${group.id}`}>
                {group.memberCount} {group.memberCount === 1 ? "member" : "members"}
              </p>
            </div>
          </div>
          <Badge variant={isAdmin ? "default" : "secondary"} data-testid={`badge-role-${group.id}`}>
            {isAdmin && <Shield className="size-3 mr-1" />}
            {group.role}
          </Badge>
        </div>
      </CardHeader>

      {isExpanded && (
        <CardContent className="pt-0 space-y-4">
          <div className="border-t pt-4 space-y-2">
            <h4 className="text-sm font-medium text-muted-foreground">Members</h4>
            {members.map((member) => (
              <div
                key={member.id}
                className="flex items-center justify-between py-2 px-3 rounded-md bg-muted/30"
                data-testid={`row-member-${member.userId}`}
              >
                <div className="flex items-center gap-2">
                  <div className="size-7 rounded-full bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center text-white text-xs font-bold">
                    {member.username?.slice(0, 2).toUpperCase() || "U"}
                  </div>
                  <span className="text-sm font-medium" data-testid={`text-member-username-${member.userId}`}>{member.username}</span>
                  {member.role === "admin" && (
                    <Badge variant="outline" className="text-xs px-1.5 py-0">admin</Badge>
                  )}
                </div>
                {isAdmin && member.userId !== currentUserId && (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid={`button-remove-member-${member.userId}`}
                    onClick={() => onRemoveMember(member.userId)}
                    className="text-destructive hover:text-destructive h-7 px-2"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
                {!isAdmin && member.userId === currentUserId && (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid="button-leave-group"
                    onClick={() => onRemoveMember(member.userId)}
                    className="text-destructive hover:text-destructive h-7 px-2 text-xs"
                  >
                    <LogOut className="size-3.5 mr-1" />
                    Leave
                  </Button>
                )}
              </div>
            ))}
          </div>

          {isAdmin && (
            <div className="space-y-3">
              <form onSubmit={handleAddMember} className="flex gap-2">
                <Input
                  data-testid={`input-add-member-${group.id}`}
                  placeholder="Username to add"
                  value={addMemberInput}
                  onChange={(e) => onAddMemberInputChange(e.target.value)}
                  disabled={isAddingMember}
                  className="flex-1"
                />
                <Button
                  type="submit"
                  size="sm"
                  data-testid={`button-add-member-${group.id}`}
                  disabled={isAddingMember || !addMemberInput.trim()}
                >
                  <UserPlus className="size-4 mr-1" />
                  Add
                </Button>
              </form>

              <div className="border-t pt-3">
                <Button
                  variant="destructive"
                  size="sm"
                  data-testid={`button-delete-group-${group.id}`}
                  onClick={onDeleteGroup}
                  disabled={isDeleting}
                  className="w-full"
                >
                  <Trash2 className="size-4 mr-2" />
                  {isDeleting ? "Deleting..." : "Delete Group"}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
