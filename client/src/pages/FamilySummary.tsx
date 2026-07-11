import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Users, TrendingUp, TrendingDown, Plus, Pencil, Trash2,
  ChevronDown, ChevronRight, Minus, Crown, X, Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { cn } from "@/lib/utils";

// ── Formatting ────────────────────────────────────────────────────────────────

function fmtCr(val: number) {
  if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
  if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
  return `₹${Math.round(val).toLocaleString("en-IN")}`;
}

function fmtPct(val: number) {
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}

// ── API helpers ───────────────────────────────────────────────────────────────

async function apiFetch(path: string, opts?: RequestInit) {
  const res = await fetch(path, { credentials: "include", ...opts });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface AssetEntry {
  type: string;
  label: string;
  value: number;
}

interface GroupSummary {
  id: string;
  name: string;
  color: string;
  displayOrder: number;
  isConsolidated: boolean;
  totalInvested: number;
  totalCurrent: number;
  gain: number;
  gainPct: number;
  assets: AssetEntry[];
}

interface FamilySummaryData {
  groups: GroupSummary[];
  consolidated: GroupSummary | null;
}

interface FamilyGroupMember {
  id: string;
  groupId: string;
  entityName: string;
}

interface FamilyGroupConfig {
  groups: Array<{ id: string; name: string; color: string; displayOrder: number; isConsolidated: boolean }>;
  members: FamilyGroupMember[];
}

// ── Asset class colour palette ────────────────────────────────────────────────

const ASSET_COLORS: Record<string, string> = {
  DIRECT_EQUITY: "#10b981",
  MUTUAL_FUND: "#3b82f6",
  PMS: "#8b5cf6",
  FOREIGN_STOCKS: "#f59e0b",
  PRIVATE_INVESTMENT: "#ef4444",
  PRIVATE_EQUITY: "#ec4899",
  BANK_CASH: "#6b7280",
  DEBT_FUND: "#06b6d4",
  DEBT_FUND_DIRECT: "#06b6d4",
  FIXED_INCOME: "#84cc16",
  FIXED_INCOME_DIRECT: "#84cc16",
  INSURANCE: "#f97316",
  INSURANCE_DIRECT: "#f97316",
  REAL_ESTATE: "#a78bfa",
  SHORT_TERM_FUNDS: "#94a3b8",
  PROMOTER: "#dc2626",
  IIFL: "#7c3aed",
  MANUAL_PORTFOLIO: "#14b8a6",
};

// ── Sub-components ────────────────────────────────────────────────────────────

function AssetBar({ assets, total }: { assets: AssetEntry[]; total: number }) {
  if (!total || !assets.length) return null;
  return (
    <div className="flex h-1.5 w-full rounded-full overflow-hidden gap-px mt-3">
      {assets.map((a) => (
        <div
          key={a.type}
          style={{ width: `${(a.value / total) * 100}%`, backgroundColor: ASSET_COLORS[a.type] ?? "#6b7280" }}
          title={`${a.label}: ${fmtCr(a.value)}`}
        />
      ))}
    </div>
  );
}

function AssetList({ assets }: { assets: AssetEntry[] }) {
  return (
    <div className="space-y-1 mt-3">
      {assets.map((a) => (
        <div key={a.type} className="flex items-center gap-2 text-xs">
          <span
            className="size-2 rounded-full flex-shrink-0"
            style={{ backgroundColor: ASSET_COLORS[a.type] ?? "#6b7280" }}
          />
          <span className="flex-1 text-muted-foreground">{a.label}</span>
          <span className="font-mono font-medium">{fmtCr(a.value)}</span>
        </div>
      ))}
    </div>
  );
}

function GroupCard({
  group,
  isExpanded,
  onToggle,
  privacyMode,
}: {
  group: GroupSummary;
  isExpanded: boolean;
  onToggle: () => void;
  privacyMode: boolean;
}) {
  const isPositive = group.gain >= 0;
  const hidden = privacyMode;

  return (
    <div
      className="rounded-xl border border-border bg-card"
      style={{ borderLeftColor: group.color, borderLeftWidth: 3 }}
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-4 mb-3">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="size-2.5 rounded-full" style={{ backgroundColor: group.color }} />
              <h3 className="font-semibold text-sm text-foreground">{group.name}</h3>
            </div>
            <div
              className={cn(
                "text-2xl font-bold tracking-tight font-mono",
                hidden && "blur-sm select-none pointer-events-none"
              )}
              data-private
            >
              {fmtCr(group.totalCurrent)}
            </div>
          </div>
          <div className="text-right">
            <div
              className={cn(
                "flex items-center gap-1 text-sm font-medium",
                isPositive ? "text-emerald-500" : "text-red-500"
              )}
            >
              {isPositive ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
              <span data-private className={cn(hidden && "blur-sm select-none")}>
                {fmtPct(group.gainPct)}
              </span>
            </div>
            <div className="text-xs text-muted-foreground mt-0.5" data-private>
              <span className={cn(hidden && "blur-sm select-none")}>
                {isPositive ? "+" : ""}{fmtCr(Math.abs(group.gain))}
              </span>
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              Cost: <span data-private className={cn(hidden && "blur-sm select-none")}>{fmtCr(group.totalInvested)}</span>
            </div>
          </div>
        </div>

        <AssetBar assets={group.assets} total={group.totalCurrent} />

        <button
          onClick={onToggle}
          className="flex items-center gap-1 mt-3 text-xs text-muted-foreground hover:text-foreground transition-colors"
          data-testid={`toggle-assets-${group.id}`}
        >
          {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          {group.assets.length} asset class{group.assets.length !== 1 ? "es" : ""}
        </button>

        {isExpanded && <AssetList assets={group.assets} />}
      </div>
    </div>
  );
}

function ConsolidatedBanner({
  group,
  privacyMode,
}: {
  group: GroupSummary;
  privacyMode: boolean;
}) {
  const isPositive = group.gain >= 0;
  const hidden = privacyMode;

  return (
    <div className="rounded-xl border-2 border-amber-500/30 bg-gradient-to-r from-amber-500/5 to-amber-600/5 p-6">
      <div className="flex items-center gap-2 mb-2">
        <Crown className="size-4 text-amber-500" />
        <span className="text-xs font-medium text-amber-600 uppercase tracking-wider">Family Consolidated</span>
      </div>
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-muted-foreground mb-1">{group.name}</h2>
          <div
            className={cn(
              "text-4xl font-bold font-mono tracking-tight",
              hidden && "blur-sm select-none pointer-events-none"
            )}
            data-private
          >
            {fmtCr(group.totalCurrent)}
          </div>
        </div>
        <div className="text-right">
          <div
            className={cn(
              "flex items-center gap-1.5 text-lg font-semibold justify-end",
              isPositive ? "text-emerald-500" : "text-red-500"
            )}
          >
            {isPositive ? <TrendingUp className="size-4" /> : <TrendingDown className="size-4" />}
            <span data-private className={cn(hidden && "blur-sm select-none")}>{fmtPct(group.gainPct)}</span>
          </div>
          <div className="text-sm text-muted-foreground" data-private>
            <span className={cn(hidden && "blur-sm select-none")}>
              {isPositive ? "+" : ""}{fmtCr(Math.abs(group.gain))} overall gain
            </span>
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">
            Cost: <span data-private className={cn(hidden && "blur-sm select-none")}>{fmtCr(group.totalInvested)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Config panel (add/edit groups & members) ──────────────────────────────────

function ConfigPanel({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data: config } = useQuery<FamilyGroupConfig>({
    queryKey: ["/api/family-groups"],
    queryFn: () => apiFetch("/api/family-groups"),
    staleTime: 30000,
  });

  const [newGroupName, setNewGroupName] = useState("");
  const [newMemberGroup, setNewMemberGroup] = useState("");
  const [newMemberName, setNewMemberName] = useState("");

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["/api/family-groups"] });
    qc.invalidateQueries({ queryKey: ["/api/family-summary"] });
  };

  const addGroup = useMutation({
    mutationFn: (name: string) =>
      apiFetch("/api/family-groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      }),
    onSuccess: () => { invalidate(); setNewGroupName(""); toast({ title: "Group added" }); },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteGroup = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/family-groups/${id}`, { method: "DELETE" }),
    onSuccess: () => { invalidate(); toast({ title: "Group deleted" }); },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const addMember = useMutation({
    mutationFn: ({ groupId, entityName }: { groupId: string; entityName: string }) =>
      apiFetch(`/api/family-groups/${groupId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityName }),
      }),
    onSuccess: () => { invalidate(); setNewMemberName(""); toast({ title: "Entity added" }); },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const removeMember = useMutation({
    mutationFn: ({ groupId, entityName }: { groupId: string; entityName: string }) =>
      apiFetch(`/api/family-groups/${groupId}/members`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityName }),
      }),
    onSuccess: () => { invalidate(); toast({ title: "Entity removed" }); },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const groups = config?.groups ?? [];
  const members = config?.members ?? [];

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="bg-card border border-border rounded-xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-5 border-b border-border">
          <h2 className="font-semibold text-base">Configure Family Groups</h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 p-5 space-y-6">
          {/* Existing groups */}
          {groups.map((g) => {
            const gMembers = members.filter((m) => m.groupId === g.id);
            return (
              <div key={g.id} className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="size-2 rounded-full" style={{ backgroundColor: g.color }} />
                    <span className="font-medium text-sm">{g.name}</span>
                    {g.isConsolidated && <Badge variant="outline" className="text-[10px] py-0">consolidated</Badge>}
                  </div>
                  {!g.isConsolidated && (
                    <button
                      onClick={() => deleteGroup.mutate(g.id)}
                      className="text-muted-foreground hover:text-red-500 transition-colors"
                      data-testid={`delete-group-${g.id}`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
                {!g.isConsolidated && (
                  <>
                    <div className="ml-4 space-y-1">
                      {gMembers.map((m) => (
                        <div key={m.id} className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>{m.entityName}</span>
                          <button
                            onClick={() => removeMember.mutate({ groupId: g.id, entityName: m.entityName })}
                            className="hover:text-red-500 transition-colors"
                          >
                            <Minus className="size-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                    {newMemberGroup === g.id ? (
                      <div className="ml-4 flex gap-2">
                        <Input
                          className="h-7 text-xs"
                          placeholder="Entity name (exact)"
                          value={newMemberName}
                          onChange={(e) => setNewMemberName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && newMemberName.trim())
                              addMember.mutate({ groupId: g.id, entityName: newMemberName.trim() });
                          }}
                        />
                        <Button
                          size="sm"
                          className="h-7 text-xs px-2"
                          onClick={() => {
                            if (newMemberName.trim())
                              addMember.mutate({ groupId: g.id, entityName: newMemberName.trim() });
                          }}
                        >
                          <Check className="size-3" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs px-2"
                          onClick={() => setNewMemberGroup("")}
                        >
                          <X className="size-3" />
                        </Button>
                      </div>
                    ) : (
                      <button
                        onClick={() => { setNewMemberGroup(g.id); setNewMemberName(""); }}
                        className="ml-4 flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors"
                      >
                        <Plus className="size-3" /> Add entity
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {/* Add new group */}
          <div className="border-t border-border pt-4">
            <p className="text-xs text-muted-foreground mb-2">Add a new group</p>
            <div className="flex gap-2">
              <Input
                className="h-8 text-sm"
                placeholder="Group name"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newGroupName.trim()) addGroup.mutate(newGroupName.trim());
                }}
                data-testid="input-new-group-name"
              />
              <Button
                size="sm"
                onClick={() => { if (newGroupName.trim()) addGroup.mutate(newGroupName.trim()); }}
                data-testid="button-add-group"
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function FamilySummary() {
  const { toast } = useToast();
  const { privacyMode } = usePrivacy();
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [showConfig, setShowConfig] = useState(false);

  const { data, isLoading, error, refetch } = useQuery<FamilySummaryData>({
    queryKey: ["/api/family-summary"],
    queryFn: () => apiFetch("/api/family-summary"),
    staleTime: 60000,
  });

  const toggleGroup = (id: string) =>
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">
        Loading family summary…
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3">
        <p className="text-sm text-muted-foreground">Failed to load family summary.</p>
        <Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
      </div>
    );
  }

  const groups = data?.groups ?? [];
  const consolidated = data?.consolidated;

  const hasGroups = groups.length > 0 || consolidated;

  return (
    <div className="flex flex-col h-full bg-background">
      {/* Header */}
      <div className="border-b border-border px-6 py-4 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <Users className="size-5 text-primary" />
          <div>
            <h1 className="text-lg font-bold tracking-tight">Family Wealth Summary</h1>
            <p className="text-xs text-muted-foreground">Consolidated view across all family members</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowConfig(true)}
            data-testid="button-configure-groups"
          >
            <Pencil className="size-3.5 mr-1.5" />
            Configure
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {!hasGroups ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4 text-center">
            <Users className="size-12 text-muted-foreground/30" />
            <div>
              <p className="text-sm font-medium text-muted-foreground">No family groups configured yet.</p>
              <p className="text-xs text-muted-foreground/70 mt-1">Click "Configure" to add family groups and assign entities.</p>
            </div>
            <Button size="sm" onClick={() => setShowConfig(true)}>
              <Plus className="size-4 mr-1.5" />
              Add First Group
            </Button>
          </div>
        ) : (
          <>
            {/* Consolidated banner at top */}
            {consolidated && (
              <ConsolidatedBanner group={consolidated} privacyMode={privacyMode} />
            )}

            {/* Per-member group cards in a responsive grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {groups.map((g) => (
                <GroupCard
                  key={g.id}
                  group={g}
                  isExpanded={!!expandedGroups[g.id]}
                  onToggle={() => toggleGroup(g.id)}
                  privacyMode={privacyMode}
                />
              ))}
            </div>

            {/* Allocation table across groups */}
            {groups.length > 1 && (
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="px-5 py-3 border-b border-border">
                  <h3 className="text-sm font-semibold">Allocation Overview</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="text-left px-5 py-2.5 font-medium text-muted-foreground">Family Member</th>
                        <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Current Value</th>
                        <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Invested</th>
                        <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Gain/Loss</th>
                        <th className="text-right px-5 py-2.5 font-medium text-muted-foreground">Return</th>
                        {consolidated && (
                          <th className="text-right px-5 py-2.5 font-medium text-muted-foreground">% of Family</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {groups.map((g) => {
                        const pctOfFamily = consolidated && consolidated.totalCurrent > 0
                          ? (g.totalCurrent / consolidated.totalCurrent) * 100
                          : null;
                        return (
                          <tr key={g.id} className="border-b border-border/50 hover:bg-muted/20 transition-colors">
                            <td className="px-5 py-2.5">
                              <div className="flex items-center gap-2">
                                <span className="size-2 rounded-full" style={{ backgroundColor: g.color }} />
                                <span className="font-medium">{g.name}</span>
                              </div>
                            </td>
                            <td
                              className={cn("text-right px-4 py-2.5 font-mono font-medium", privacyMode && "blur-sm")}
                              data-private
                            >
                              {fmtCr(g.totalCurrent)}
                            </td>
                            <td
                              className={cn("text-right px-4 py-2.5 font-mono text-muted-foreground", privacyMode && "blur-sm")}
                              data-private
                            >
                              {fmtCr(g.totalInvested)}
                            </td>
                            <td
                              className={cn(
                                "text-right px-4 py-2.5 font-mono",
                                g.gain >= 0 ? "text-emerald-500" : "text-red-500",
                                privacyMode && "blur-sm"
                              )}
                              data-private
                            >
                              {g.gain >= 0 ? "+" : ""}{fmtCr(Math.abs(g.gain))}
                            </td>
                            <td
                              className={cn(
                                "text-right px-5 py-2.5 font-medium",
                                g.gainPct >= 0 ? "text-emerald-500" : "text-red-500",
                                privacyMode && "blur-sm"
                              )}
                              data-private
                            >
                              {fmtPct(g.gainPct)}
                            </td>
                            {consolidated && (
                              <td className="text-right px-5 py-2.5 text-muted-foreground">
                                {pctOfFamily !== null ? `${pctOfFamily.toFixed(2)}%` : "—"}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                    {consolidated && (
                      <tfoot>
                        <tr className="border-t-2 border-border bg-muted/20 font-semibold">
                          <td className="px-5 py-2.5 flex items-center gap-2">
                            <Crown className="size-3 text-amber-500" />
                            Total
                          </td>
                          <td
                            className={cn("text-right px-4 py-2.5 font-mono", privacyMode && "blur-sm")}
                            data-private
                          >
                            {fmtCr(consolidated.totalCurrent)}
                          </td>
                          <td
                            className={cn("text-right px-4 py-2.5 font-mono text-muted-foreground", privacyMode && "blur-sm")}
                            data-private
                          >
                            {fmtCr(consolidated.totalInvested)}
                          </td>
                          <td
                            className={cn(
                              "text-right px-4 py-2.5 font-mono",
                              consolidated.gain >= 0 ? "text-emerald-500" : "text-red-500",
                              privacyMode && "blur-sm"
                            )}
                            data-private
                          >
                            {consolidated.gain >= 0 ? "+" : ""}{fmtCr(Math.abs(consolidated.gain))}
                          </td>
                          <td
                            className={cn(
                              "text-right px-5 py-2.5",
                              consolidated.gainPct >= 0 ? "text-emerald-500" : "text-red-500",
                              privacyMode && "blur-sm"
                            )}
                            data-private
                          >
                            {fmtPct(consolidated.gainPct)}
                          </td>
                          <td className="text-right px-5 py-2.5 text-muted-foreground">100.00%</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {showConfig && <ConfigPanel onClose={() => setShowConfig(false)} />}
    </div>
  );
}
