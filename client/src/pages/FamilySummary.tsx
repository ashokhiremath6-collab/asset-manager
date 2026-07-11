import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Users, TrendingUp, TrendingDown, Plus, Settings2, Trash2,
  ChevronDown, ChevronRight, Minus, Crown, X, Check, LayoutDashboard,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { cn } from "@/lib/utils";

// ── Formatting ────────────────────────────────────────────────────────────────

function fmtCr(val: number) {
  if (val >= 1e7) return `₹${(val / 1e7).toFixed(2)} Cr`;
  if (val >= 1e5) return `₹${(val / 1e5).toFixed(2)} L`;
  return `₹${Math.round(val).toLocaleString("en-IN")}`;
}

function fmtPct(val: number, showPlus = true) {
  return `${showPlus && val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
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

interface PortfolioRow {
  id: string;
  name: string;
  type: string;
  typeLabel: string;
  currentValue: number;
  investedValue: number;
  gain: number;
  gainPct: number;
  snapshotDate: string | null;
  entityName: string | null;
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
  portfolios: PortfolioRow[];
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
    <div className="flex h-1.5 w-full rounded-full overflow-hidden gap-px">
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

function StatCard({
  label, value, sub, positive, privacyMode,
}: {
  label: string; value: string; sub?: string; positive?: boolean; privacyMode: boolean;
}) {
  return (
    <div className="bg-muted/30 rounded-lg p-4">
      <p className="text-xs text-muted-foreground mb-1">{label}</p>
      <p
        className={cn(
          "text-xl font-bold font-mono",
          positive === true ? "text-emerald-500" : positive === false ? "text-red-500" : "",
          privacyMode && "blur-sm select-none"
        )}
        data-private
      >
        {value}
      </p>
      {sub && (
        <p className={cn("text-xs text-muted-foreground mt-0.5", privacyMode && "blur-sm")} data-private>
          {sub}
        </p>
      )}
    </div>
  );
}

function AssetBreakdownList({ assets, total, privacyMode }: { assets: AssetEntry[]; total: number; privacyMode: boolean }) {
  return (
    <div className="space-y-2">
      {assets.map((a) => (
        <div key={a.type} className="flex items-center gap-3">
          <span
            className="size-2.5 rounded-full flex-shrink-0"
            style={{ backgroundColor: ASSET_COLORS[a.type] ?? "#6b7280" }}
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between mb-0.5">
              <span className="text-xs text-muted-foreground truncate">{a.label}</span>
              <span
                className={cn("text-xs font-mono font-medium ml-2", privacyMode && "blur-sm")}
                data-private
              >
                {fmtCr(a.value)}
              </span>
            </div>
            <div className="h-1 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: total > 0 ? `${(a.value / total) * 100}%` : "0%",
                  backgroundColor: ASSET_COLORS[a.type] ?? "#6b7280",
                }}
              />
            </div>
          </div>
          <span className="text-xs text-muted-foreground w-14 text-right">
            {total > 0 ? `${((a.value / total) * 100).toFixed(1)}%` : "—"}
          </span>
        </div>
      ))}
    </div>
  );
}

function PortfolioTable({ portfolios, privacyMode }: { portfolios: PortfolioRow[]; privacyMode: boolean }) {
  if (!portfolios.length) {
    return <p className="text-xs text-muted-foreground py-4 text-center">No portfolios assigned to this group.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border bg-muted/30">
            <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Portfolio / Asset</th>
            <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Type</th>
            <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Current Value</th>
            <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Invested</th>
            <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Gain / Loss</th>
            <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Return</th>
          </tr>
        </thead>
        <tbody>
          {portfolios.map((p) => (
            <tr key={p.id} className="border-b border-border/50 hover:bg-muted/20 transition-colors">
              <td className="px-4 py-2.5">
                <div className="font-medium">{p.name}</div>
                {p.entityName && <div className="text-muted-foreground text-[10px]">{p.entityName}</div>}
              </td>
              <td className="px-4 py-2.5">
                <div className="flex items-center gap-1.5">
                  <span
                    className="size-1.5 rounded-full"
                    style={{ backgroundColor: ASSET_COLORS[p.type] ?? "#6b7280" }}
                  />
                  <span className="text-muted-foreground">{p.typeLabel}</span>
                </div>
              </td>
              <td className={cn("text-right px-4 py-2.5 font-mono font-medium", privacyMode && "blur-sm")} data-private>
                {fmtCr(p.currentValue)}
              </td>
              <td className={cn("text-right px-4 py-2.5 font-mono text-muted-foreground", privacyMode && "blur-sm")} data-private>
                {p.investedValue > 0 ? fmtCr(p.investedValue) : "—"}
              </td>
              <td
                className={cn(
                  "text-right px-4 py-2.5 font-mono",
                  p.gain >= 0 ? "text-emerald-500" : "text-red-500",
                  privacyMode && "blur-sm"
                )}
                data-private
              >
                {p.investedValue > 0 ? `${p.gain >= 0 ? "+" : ""}${fmtCr(Math.abs(p.gain))}` : "—"}
              </td>
              <td
                className={cn(
                  "text-right px-4 py-2.5 font-medium",
                  p.gainPct >= 0 ? "text-emerald-500" : "text-red-500",
                  privacyMode && "blur-sm"
                )}
                data-private
              >
                {p.investedValue > 0 ? fmtPct(p.gainPct) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Individual group tab content ──────────────────────────────────────────────

function GroupTabContent({ group, privacyMode }: { group: GroupSummary; privacyMode: boolean }) {
  const isPositive = group.gain >= 0;
  return (
    <div className="space-y-6">
      {/* Summary stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label="Current Value" value={fmtCr(group.totalCurrent)} privacyMode={privacyMode} />
        <StatCard label="Invested" value={fmtCr(group.totalInvested)} privacyMode={privacyMode} />
        <StatCard
          label="Overall Gain / Loss"
          value={`${isPositive ? "+" : ""}${fmtCr(Math.abs(group.gain))}`}
          positive={isPositive}
          privacyMode={privacyMode}
        />
        <StatCard
          label="Return"
          value={fmtPct(group.gainPct)}
          positive={isPositive}
          privacyMode={privacyMode}
        />
      </div>

      {/* Asset-class breakdown */}
      {group.assets.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h3 className="text-sm font-semibold mb-4">Asset Class Breakdown</h3>
          <AssetBar assets={group.assets} total={group.totalCurrent} />
          <div className="mt-4">
            <AssetBreakdownList assets={group.assets} total={group.totalCurrent} privacyMode={privacyMode} />
          </div>
        </div>
      )}

      {/* Portfolio table */}
      <div>
        <h3 className="text-sm font-semibold mb-3">Portfolios & Assets</h3>
        <PortfolioTable portfolios={group.portfolios} privacyMode={privacyMode} />
      </div>
    </div>
  );
}

// ── Consolidated tab content ──────────────────────────────────────────────────

function ConsolidatedTabContent({
  consolidated, groups, privacyMode,
}: {
  consolidated: GroupSummary;
  groups: GroupSummary[];
  privacyMode: boolean;
}) {
  const isPositive = consolidated.gain >= 0;
  return (
    <div className="space-y-6">
      {/* Grand total cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label="Total Family Wealth" value={fmtCr(consolidated.totalCurrent)} privacyMode={privacyMode} />
        <StatCard label="Total Invested" value={fmtCr(consolidated.totalInvested)} privacyMode={privacyMode} />
        <StatCard
          label="Total Gain / Loss"
          value={`${isPositive ? "+" : ""}${fmtCr(Math.abs(consolidated.gain))}`}
          positive={isPositive}
          privacyMode={privacyMode}
        />
        <StatCard
          label="Overall Return"
          value={fmtPct(consolidated.gainPct)}
          positive={isPositive}
          privacyMode={privacyMode}
        />
      </div>

      {/* Branch comparison table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="px-5 py-3 border-b border-border">
          <h3 className="text-sm font-semibold">Family Branch Overview</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="text-left px-5 py-2.5 font-medium text-muted-foreground">Branch</th>
                <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Current Value</th>
                <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Invested</th>
                <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Gain / Loss</th>
                <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Return</th>
                <th className="text-right px-5 py-2.5 font-medium text-muted-foreground">% of Family</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const pct = consolidated.totalCurrent > 0 ? (g.totalCurrent / consolidated.totalCurrent) * 100 : 0;
                return (
                  <tr key={g.id} className="border-b border-border/50 hover:bg-muted/20 transition-colors">
                    <td className="px-5 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="size-2 rounded-full flex-shrink-0" style={{ backgroundColor: g.color }} />
                        <span className="font-medium">{g.name}</span>
                      </div>
                    </td>
                    <td className={cn("text-right px-4 py-2.5 font-mono font-medium", privacyMode && "blur-sm")} data-private>
                      {fmtCr(g.totalCurrent)}
                    </td>
                    <td className={cn("text-right px-4 py-2.5 font-mono text-muted-foreground", privacyMode && "blur-sm")} data-private>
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
                        "text-right px-4 py-2.5 font-medium",
                        g.gainPct >= 0 ? "text-emerald-500" : "text-red-500",
                        privacyMode && "blur-sm"
                      )}
                      data-private
                    >
                      {fmtPct(g.gainPct)}
                    </td>
                    <td className="text-right px-5 py-2.5 text-muted-foreground">
                      {pct.toFixed(2)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border bg-muted/20 font-semibold">
                <td className="px-5 py-2.5 flex items-center gap-2">
                  <Crown className="size-3 text-amber-500" />Total
                </td>
                <td className={cn("text-right px-4 py-2.5 font-mono", privacyMode && "blur-sm")} data-private>
                  {fmtCr(consolidated.totalCurrent)}
                </td>
                <td className={cn("text-right px-4 py-2.5 font-mono text-muted-foreground", privacyMode && "blur-sm")} data-private>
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
                    "text-right px-4 py-2.5",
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
          </table>
        </div>
      </div>

      {/* Asset-class breakdown across all */}
      {consolidated.assets.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h3 className="text-sm font-semibold mb-4">Family Asset Class Breakdown</h3>
          <AssetBar assets={consolidated.assets} total={consolidated.totalCurrent} />
          <div className="mt-4">
            <AssetBreakdownList assets={consolidated.assets} total={consolidated.totalCurrent} privacyMode={privacyMode} />
          </div>
        </div>
      )}
    </div>
  );
}

// ── Manage Groups sheet ───────────────────────────────────────────────────────

function ManageGroupsSheet() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data: config } = useQuery<FamilyGroupConfig>({
    queryKey: ["/api/family-groups"],
    queryFn: () => apiFetch("/api/family-groups"),
    staleTime: 30000,
  });

  const [newMemberGroup, setNewMemberGroup] = useState("");
  const [newMemberName, setNewMemberName] = useState("");
  const [newGroupName, setNewGroupName] = useState("");

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["/api/family-groups"] });
    qc.invalidateQueries({ queryKey: ["/api/family-groups/summary"] });
  };

  const addGroup = useMutation({
    mutationFn: (name: string) =>
      apiFetch("/api/family-groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }),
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
    onSuccess: () => { invalidate(); setNewMemberName(""); setNewMemberGroup(""); toast({ title: "Entity added" }); },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const removeMember = useMutation({
    mutationFn: ({ groupId, entityName }: { groupId: string; entityName: string }) =>
      apiFetch(`/api/family-groups/${groupId}/members/${encodeURIComponent(entityName)}`, { method: "DELETE" }),
    onSuccess: () => { invalidate(); toast({ title: "Entity removed" }); },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const groups = config?.groups ?? [];
  const members = config?.members ?? [];

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button size="sm" variant="outline" data-testid="button-manage-groups">
          <Settings2 className="size-3.5 mr-1.5" />
          Manage Groups
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-96 max-w-full overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Manage Family Groups</SheetTitle>
        </SheetHeader>

        <div className="mt-6 space-y-6">
          {groups.map((g) => {
            const gMembers = members.filter((m) => m.groupId === g.id);
            return (
              <div key={g.id} className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full" style={{ backgroundColor: g.color }} />
                    <span className="font-medium text-sm">{g.name}</span>
                    {g.isConsolidated && <Badge variant="outline" className="text-[10px] py-0">consolidated</Badge>}
                  </div>
                  {!g.isConsolidated && (
                    <button
                      onClick={() => deleteGroup.mutate(g.id)}
                      className="text-muted-foreground hover:text-red-500 transition-colors p-1"
                      data-testid={`delete-group-${g.id}`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>

                {!g.isConsolidated && (
                  <div className="ml-4 space-y-1.5">
                    {gMembers.map((m) => (
                      <div key={m.id} className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>{m.entityName}</span>
                        <button
                          onClick={() => removeMember.mutate({ groupId: g.id, entityName: m.entityName })}
                          className="hover:text-red-500 transition-colors ml-2"
                        >
                          <Minus className="size-3" />
                        </button>
                      </div>
                    ))}
                    {newMemberGroup === g.id ? (
                      <div className="flex gap-2 mt-2">
                        <Input
                          className="h-7 text-xs"
                          placeholder="Entity name (exact)"
                          value={newMemberName}
                          onChange={(e) => setNewMemberName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && newMemberName.trim())
                              addMember.mutate({ groupId: g.id, entityName: newMemberName.trim() });
                            if (e.key === "Escape") setNewMemberGroup("");
                          }}
                          autoFocus
                        />
                        <Button size="sm" className="h-7 px-2" onClick={() => newMemberName.trim() && addMember.mutate({ groupId: g.id, entityName: newMemberName.trim() })}>
                          <Check className="size-3" />
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setNewMemberGroup("")}>
                          <X className="size-3" />
                        </Button>
                      </div>
                    ) : (
                      <button
                        onClick={() => { setNewMemberGroup(g.id); setNewMemberName(""); }}
                        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors mt-1"
                      >
                        <Plus className="size-3" /> Add entity
                      </button>
                    )}
                  </div>
                )}
                {g !== groups[groups.length - 1] && <div className="border-b border-border/50" />}
              </div>
            );
          })}

          {/* Add new group */}
          <div className="border-t border-border pt-4">
            <p className="text-xs text-muted-foreground mb-2 font-medium">Add a new group</p>
            <div className="flex gap-2">
              <Input
                className="h-8 text-sm"
                placeholder="Group name"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && newGroupName.trim()) addGroup.mutate(newGroupName.trim()); }}
                data-testid="input-new-group-name"
              />
              <Button size="sm" onClick={() => newGroupName.trim() && addGroup.mutate(newGroupName.trim())} data-testid="button-add-group">
                <Plus className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function FamilySummary() {
  const { privacyMode } = usePrivacy();

  const { data, isLoading, error, refetch } = useQuery<FamilySummaryData>({
    queryKey: ["/api/family-groups/summary"],
    queryFn: () => apiFetch("/api/family-groups/summary"),
    staleTime: 60000,
  });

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

  // Build tab list: Consolidated first, then individual groups in display order
  const tabs = [
    ...(consolidated ? [{ id: "consolidated", label: consolidated.name, isConsolidated: true }] : []),
    ...groups.map((g) => ({ id: g.id, label: g.name, isConsolidated: false })),
  ];

  const defaultTab = tabs[0]?.id ?? "consolidated";

  const hasAnyData = groups.length > 0 || consolidated;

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
        <ManageGroupsSheet />
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {!hasAnyData ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4 text-center">
            <Users className="size-12 text-muted-foreground/30" />
            <div>
              <p className="text-sm font-medium text-muted-foreground">No family groups configured yet.</p>
              <p className="text-xs text-muted-foreground/70 mt-1">
                Click "Manage Groups" to add family groups and assign entities.
              </p>
            </div>
          </div>
        ) : (
          <Tabs defaultValue={defaultTab} className="space-y-6">
            <TabsList className="flex-wrap h-auto gap-1">
              {tabs.map((t) => (
                <TabsTrigger
                  key={t.id}
                  value={t.id}
                  className="text-xs"
                  data-testid={`tab-${t.id}`}
                >
                  {t.isConsolidated && <Crown className="size-3 mr-1.5 text-amber-500" />}
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>

            {/* Consolidated tab */}
            {consolidated && (
              <TabsContent value="consolidated" className="mt-0">
                <ConsolidatedTabContent consolidated={consolidated} groups={groups} privacyMode={privacyMode} />
              </TabsContent>
            )}

            {/* Individual group tabs */}
            {groups.map((g) => (
              <TabsContent key={g.id} value={g.id} className="mt-0">
                <GroupTabContent group={g} privacyMode={privacyMode} />
              </TabsContent>
            ))}
          </Tabs>
        )}
      </div>
    </div>
  );
}
