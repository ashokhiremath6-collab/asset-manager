import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Users, Plus, Settings2, Minus, Crown, X, Check, ChevronRight, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { cn, formatCurrency } from "@/lib/utils";
import { ActionsMenu, DeleteActionMenu } from "@/components/ActionsMenu";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { PriceFreshnessNotice, ValuationSourceLabel, type PriceFreshness, type ValuationSource } from "@/components/PriceFreshness";
import { ValuationCoverageNotice, ValuationStatus, summarizeValuations, type ValuationLike } from "@/components/ValuationStatus";

// ── Formatting ────────────────────────────────────────────────────────────────

function fmtCr(val: number) {
  return formatCurrency(val);
}

// ── API ───────────────────────────────────────────────────────────────────────

async function apiFetch(path: string, opts?: RequestInit) {
  const res = await fetch(path, { credentials: "include", ...opts });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface AssetEntry { type: string; label: string; value: number }

interface PortfolioRow {
  id: string; name: string; type: string; typeLabel: string;
  currentValue: number; investedValue: number;
  snapshotDate: string | null; entityName: string | null;
  irr: number | null;
  valuationSource?: ValuationSource;
  priceDate?: string | null;
  valuationStale?: boolean;
  valuation?: ValuationLike | null;
}

interface GroupSummary {
  id: string; name: string; color: string; displayOrder: number; isConsolidated: boolean;
  totalInvested: number; totalCurrent: number; gain: number; gainPct: number;
  assets: AssetEntry[]; portfolios: PortfolioRow[];
}

interface UnassignedRow {
  id: string; name: string; type: string; typeLabel: string;
  currentValue: number; snapshotDate: string | null; entityName: string | null;
  note?: string;
  valuationSource?: ValuationSource;
  priceDate?: string | null;
  valuationStale?: boolean;
  valuation?: ValuationLike | null;
}

interface FamilySummaryData {
  groups: GroupSummary[];
  consolidated: GroupSummary | null;
  unassigned?: UnassignedRow[];
  priceFreshness?: PriceFreshness;
  bankCashCurrencyWarning?: string | null;
  valuationComplete?: boolean;
  knownValueInr?: number;
  valuationWarnings?: string[];
  valuationCoverage?: {
    current: number; stale: number; undated: number; unavailable: number;
    statement: number; manual: number; total: number; complete: boolean;
  };
  coverage?: FamilySummaryData["valuationCoverage"];
}

interface FamilyGroupMember { id: string; groupId: string; entityName: string }

interface FamilyGroupConfig {
  groups: Array<{ id: string; name: string; color: string; displayOrder: number; isConsolidated: boolean }>;
  members: FamilyGroupMember[];
}

// ── Asset colour map ──────────────────────────────────────────────────────────

const ASSET_COLORS: Record<string, string> = {
  DIRECT_EQUITY: "#10b981", MUTUAL_FUND: "#3b82f6", PMS: "#8b5cf6",
  FOREIGN_STOCKS: "#f59e0b", PRIVATE_INVESTMENT: "#ef4444",
  PRIVATE_EQUITY: "#ec4899", BANK_CASH: "#6b7280",
  DEBT_FUND: "#06b6d4", DEBT_FUND_DIRECT: "#06b6d4",
  FIXED_INCOME: "#84cc16", FIXED_INCOME_DIRECT: "#84cc16",
  INSURANCE: "#f97316", INSURANCE_DIRECT: "#f97316", INSURANCE_INVESTMENT: "#2563eb",
  REAL_ESTATE: "#a78bfa", SHORT_TERM_FUNDS: "#94a3b8",
  PROMOTER: "#dc2626", IIFL: "#7c3aed", MANUAL_PORTFOLIO: "#14b8a6",
  // Alternatives subcategories (server emits "ALTERNATIVES::<category>")
  "ALTERNATIVES::Commodity": "#d97706",
  "ALTERNATIVES::Debentures": "#0ea5e9",
  "ALTERNATIVES::Insurance/Pension": "#fb7185",
  "ALTERNATIVES::Invits": "#22c55e",
  "ALTERNATIVES::Jewellery": "#eab308",
  "ALTERNATIVES::Other": "#78716c",
  "ALTERNATIVES::Uncategorized": "#78716c",
  ALTERNATIVES: "#f43f5e",
};

function assetColor(type: string): string {
  return ASSET_COLORS[type] ?? (type.startsWith("ALTERNATIVES") ? ASSET_COLORS.ALTERNATIVES : "#6b7280");
}

// ── Primitive components ──────────────────────────────────────────────────────

function AssetBar({ assets, total }: { assets: AssetEntry[]; total: number }) {
  if (!total || !assets.length) return null;
  return (
    <div className="flex h-1.5 w-full rounded-full overflow-hidden gap-px">
      {assets.map((a) => (
        <div key={a.type} style={{ width: `${(a.value / total) * 100}%`, backgroundColor: assetColor(a.type) }} title={a.label} />
      ))}
    </div>
  );
}

function PrivateSpan({ children, privacyMode, className }: { children: React.ReactNode; privacyMode: boolean; className?: string }) {
  return <span className={cn(className, privacyMode && "blur-sm select-none")} data-private>{children}</span>;
}

function StatCard({ label, value, positive, privacyMode }: { label: string; value: number; positive?: boolean; privacyMode: boolean }) {
  return (
    <div className="bg-muted/30 rounded-lg p-4">
      <p className="text-xs text-muted-foreground mb-1">{label}</p>
      <PrivateSpan
        className={cn("text-xl font-bold font-mono block", positive === true ? "text-emerald-500" : positive === false ? "text-red-500" : "")}
        privacyMode={privacyMode}
      >
        <AmountWithTooltip value={value} />
      </PrivateSpan>
    </div>
  );
}

function AssetBreakdownList({ assets, total, privacyMode }: { assets: AssetEntry[]; total: number; privacyMode: boolean }) {
  return (
    <div className="space-y-2">
      {assets.map((a) => (
        <div key={a.type} className="flex items-center gap-3">
          <span className="size-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: assetColor(a.type) }} />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between mb-0.5">
              <span className="text-xs text-muted-foreground truncate">{a.label}</span>
              <PrivateSpan className="text-xs font-mono font-medium ml-2" privacyMode={privacyMode}><AmountWithTooltip value={a.value} /></PrivateSpan>
            </div>
            <div className="h-1 bg-muted rounded-full overflow-hidden">
              <div className="h-full rounded-full" style={{ width: total > 0 ? `${(a.value / total) * 100}%` : "0%", backgroundColor: assetColor(a.type) }} />
            </div>
          </div>
          <span className="text-xs text-muted-foreground w-12 text-right">{total > 0 ? `${((a.value / total) * 100).toFixed(1)}%` : "—"}</span>
        </div>
      ))}
    </div>
  );
}

function fmtXirr(xirr: number | null): string {
  const value = xirr ?? 0;
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function groupWeightedXirr(rows: PortfolioRow[]): number {
  const weighted = rows.filter((r) => r.irr != null && r.currentValue > 0);
  if (!weighted.length) return 0;
  const totalVal = weighted.reduce((s, r) => s + r.currentValue, 0);
  if (totalVal === 0) return 0;
  return weighted.reduce((s, r) => s + r.irr! * r.currentValue, 0) / totalVal;
}

function XirrCell({ xirr }: { xirr: number | null }) {
  const value = xirr ?? 0;
  return (
    <span className={cn("font-mono font-medium", value >= 0 ? "text-emerald-500" : "text-red-500")}>
      {fmtXirr(value)}
    </span>
  );
}

function PortfolioTable({ portfolios, privacyMode }: { portfolios: PortfolioRow[]; privacyMode: boolean }) {
  // Build ordered groups: preserve first-seen order per type
  const typeOrder: string[] = [];
  const byType = new Map<string, PortfolioRow[]>();
  for (const p of portfolios) {
    if (!byType.has(p.type)) { typeOrder.push(p.type); byType.set(p.type, []); }
    byType.get(p.type)!.push(p);
  }

  // Start with groups that have >1 portfolio collapsed; singletons collapsed too (user can expand)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggle = (type: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(type)) next.delete(type); else next.add(type);
    return next;
  });

  if (!portfolios.length) {
    return <p className="text-xs text-muted-foreground py-6 text-center">No portfolios or assets assigned to this group.</p>;
  }

  return (
    <div className="rounded-lg border border-border overflow-hidden">
      <table className="w-full text-xs">
        <thead className="sticky top-0 z-20 bg-card">
          <tr className="border-b border-border bg-muted/30">
            <th className="text-left px-4 py-2.5 font-medium text-muted-foreground w-[38%]">Portfolio / Asset</th>
            <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Current Value</th>
            <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">XIRR</th>
            <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">As Of</th>
          </tr>
        </thead>
        <tbody>
          {typeOrder.map((type) => {
            const rows = byType.get(type)!;
            const isOpen = expanded.has(type);
            const groupTotal = rows.reduce((s, r) => s + r.currentValue, 0);
            const groupXirr = groupWeightedXirr(rows);
            const label = rows[0].typeLabel;
            const color = ASSET_COLORS[type] ?? "#6b7280";
            const hasSubs = rows.length > 1;

            return (
              <>
                {/* ── Group header row ── */}
                <tr
                  key={`grp-${type}`}
                  onClick={() => hasSubs && toggle(type)}
                  className={cn(
                    "border-b border-border/60 bg-muted/10 transition-colors",
                    hasSubs ? "cursor-pointer hover:bg-muted/30" : "cursor-default"
                  )}
                >
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      {hasSubs ? (
                        <ChevronRight
                          className={cn("size-3.5 text-muted-foreground shrink-0 transition-transform duration-150", isOpen && "rotate-90")}
                        />
                      ) : (
                        <span className="size-3.5 shrink-0" />
                      )}
                      <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                      <span className="font-semibold text-foreground/90">{label}</span>
                      {hasSubs && (
                        <span className="text-[10px] text-muted-foreground ml-0.5">({rows.length})</span>
                      )}
                    </div>
                  </td>
                  <td className="text-right px-4 py-2.5">
                    <PrivateSpan className="font-mono font-semibold" privacyMode={privacyMode}><AmountWithTooltip value={groupTotal} /></PrivateSpan>
                  </td>
                  <td className="text-right px-4 py-2.5"><XirrCell xirr={groupXirr} /></td>
                  <td className="text-right px-4 py-2.5 text-muted-foreground">
                    {!hasSubs ? (
                      <div>
                        <div>{rows[0].snapshotDate ?? "—"}</div>
                           <ValuationStatus
                             valuation={rows[0].valuation}
                             source={rows[0].valuationSource}
                             asOfDate={rows[0].priceDate}
                             stale={rows[0].valuationStale}
                             compact
                           />
                           {!rows[0].valuation && <ValuationSourceLabel
                          source={rows[0].valuationSource}
                          priceDate={rows[0].priceDate}
                          stale={rows[0].valuationStale}
                          className="mt-0.5"
                           />}
                      </div>
                    ) : ""}
                  </td>
                </tr>

                {/* ── Sub-rows (only when expanded or single-item group always visible) ── */}
                {(isOpen || !hasSubs) && hasSubs && rows.map((p) => (
                  <tr key={p.id} className="border-b border-border/40 hover:bg-muted/10 transition-colors">
                    <td className="pl-10 pr-4 py-2">
                      <div className="font-medium text-foreground/80">{p.name}</div>
                      {p.entityName && <div className="text-muted-foreground text-[10px] mt-0.5">{p.entityName}</div>}
                    </td>
                    <td className="text-right px-4 py-2">
                      <PrivateSpan className="font-mono text-foreground/80" privacyMode={privacyMode}><AmountWithTooltip value={p.currentValue} /></PrivateSpan>
                    </td>
                    <td className="text-right px-4 py-2"><XirrCell xirr={p.irr} /></td>
                    <td className="text-right px-4 py-2 text-muted-foreground">
                      <div>{p.snapshotDate ?? "—"}</div>
                       <ValuationStatus valuation={p.valuation} source={p.valuationSource} asOfDate={p.priceDate} stale={p.valuationStale} compact />
                       {!p.valuation && <ValuationSourceLabel source={p.valuationSource} priceDate={p.priceDate} stale={p.valuationStale} className="mt-0.5" />}
                    </td>
                  </tr>
                ))}
              </>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Branch card used in consolidated tab ──────────────────────────────────────

function BranchCard({ group, totalFamily, privacyMode, valuationIncomplete = false }: { group: GroupSummary; totalFamily: number; privacyMode: boolean; valuationIncomplete?: boolean }) {
  const pct = totalFamily > 0 ? (group.totalCurrent / totalFamily) * 100 : 0;
  return (
    <div className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="size-2.5 rounded-full" style={{ backgroundColor: group.color }} />
          <h3 className="font-semibold text-sm">{group.name}</h3>
        </div>
        <span className="text-xs text-muted-foreground">{pct.toFixed(1)}% of family</span>
      </div>

      <div>
        <PrivateSpan className="text-2xl font-bold font-mono block" privacyMode={privacyMode}><AmountWithTooltip value={group.totalCurrent} /></PrivateSpan>
        <p className="text-xs text-muted-foreground mt-0.5">{valuationIncomplete ? "Known INR subtotal · " : ""}{group.portfolios.length} portfolio{group.portfolios.length !== 1 ? "s" : ""} / assets</p>
      </div>

      {/* Mini asset bar */}
      {group.assets.length > 0 && (
        <div className="space-y-2">
          <AssetBar assets={group.assets} total={group.totalCurrent} />
          <div className="space-y-1.5">
            {group.assets.slice(0, 4).map((a) => (
              <div key={a.type} className="flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full" style={{ backgroundColor: assetColor(a.type) }} />
                  <span className="text-muted-foreground">{a.label}</span>
                </div>
                <div className="flex items-center gap-2">
                  <PrivateSpan className="font-mono" privacyMode={privacyMode}><AmountWithTooltip value={a.value} /></PrivateSpan>
                  <span className="text-muted-foreground w-10 text-right">{group.totalCurrent > 0 ? `${((a.value / group.totalCurrent) * 100).toFixed(0)}%` : "—"}</span>
                </div>
              </div>
            ))}
            {group.assets.length > 4 && (
              <p className="text-[10px] text-muted-foreground">+{group.assets.length - 4} more asset classes</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Consolidated tab ──────────────────────────────────────────────────────────

function ConsolidatedTabContent({ consolidated, groups, privacyMode, valuationIncomplete = false }: { consolidated: GroupSummary; groups: GroupSummary[]; privacyMode: boolean; valuationIncomplete?: boolean }) {
  return (
    <div className="space-y-6">
      {/* Grand total header */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <StatCard label={valuationIncomplete ? "Known INR subtotal" : "Total Family Wealth"} value={consolidated.totalCurrent} privacyMode={privacyMode} />
        <div className="bg-muted/30 rounded-lg p-4">
          <p className="text-xs text-muted-foreground mb-2">Family Wealth Composition</p>
          <AssetBar assets={consolidated.assets} total={consolidated.totalCurrent} />
          <div className="mt-2 flex flex-wrap gap-3">
            {consolidated.assets.slice(0, 5).map((a) => (
              <div key={a.type} className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <span className="size-1.5 rounded-full" style={{ backgroundColor: assetColor(a.type) }} />
                {a.label}
                {consolidated.totalCurrent > 0 && ` ${((a.value / consolidated.totalCurrent) * 100).toFixed(0)}%`}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Per-branch cards with asset breakdown */}
      <div>
        <h3 className="text-sm font-semibold mb-3">Family Branch Breakdown</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {groups.map((g) => (
            <BranchCard key={g.id} group={g} totalFamily={consolidated.totalCurrent} privacyMode={privacyMode} valuationIncomplete={valuationIncomplete} />
          ))}
        </div>
      </div>

      {/* Summary comparison table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="px-5 py-3 border-b border-border">
          <h3 className="text-sm font-semibold">Branch Summary</h3>
        </div>
        <div className="overflow-x-auto md:overflow-x-visible">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-20 bg-card">
              <tr className="border-b border-border bg-muted/30">
                <th className="text-left px-5 py-2.5 font-medium text-muted-foreground">Branch</th>
                 <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">{valuationIncomplete ? "Known INR subtotal" : "Current Value"}</th>
                <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Portfolios</th>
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
                    <td className="text-right px-4 py-2.5">
                      <PrivateSpan className="font-mono font-medium" privacyMode={privacyMode}><AmountWithTooltip value={g.totalCurrent} /></PrivateSpan>
                    </td>
                    <td className="text-right px-4 py-2.5 text-muted-foreground">{g.portfolios.length}</td>
                    <td className="text-right px-5 py-2.5 text-muted-foreground">{pct.toFixed(2)}%</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border bg-muted/20 font-semibold">
                 <td className="px-5 py-2.5 flex items-center gap-1.5"><Crown className="size-3 text-amber-500" />{valuationIncomplete ? "Known subtotal" : "Total"}</td>
                <td className="text-right px-4 py-2.5">
                  <PrivateSpan className="font-mono" privacyMode={privacyMode}><AmountWithTooltip value={consolidated.totalCurrent} /></PrivateSpan>
                </td>
                <td className="text-right px-4 py-2.5 text-muted-foreground">{groups.reduce((s, g) => s + g.portfolios.length, 0)}</td>
                <td className="text-right px-5 py-2.5 text-muted-foreground">100.00%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Family-wide asset breakdown */}
      {consolidated.assets.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h3 className="text-sm font-semibold mb-4">Family Asset Class Detail</h3>
          <AssetBreakdownList assets={consolidated.assets} total={consolidated.totalCurrent} privacyMode={privacyMode} />
        </div>
      )}
    </div>
  );
}

// ── Individual group tab ──────────────────────────────────────────────────────

function GroupTabContent({ group, privacyMode, valuationIncomplete = false }: { group: GroupSummary; privacyMode: boolean; valuationIncomplete?: boolean }) {
  return (
    <div className="space-y-6">
      {/* Current value (cost basis not available from snapshots) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <StatCard label={valuationIncomplete ? "Known INR subtotal" : "Current Value"} value={group.totalCurrent} privacyMode={privacyMode} />
        <div className="bg-muted/30 rounded-lg p-4">
          <p className="text-xs text-muted-foreground mb-2">Asset Mix</p>
          {group.assets.length > 0 ? (
            <>
              <AssetBar assets={group.assets} total={group.totalCurrent} />
              <div className="mt-2 flex flex-wrap gap-3">
                {group.assets.map((a) => (
                  <div key={a.type} className="flex items-center gap-1 text-[10px] text-muted-foreground">
                    <span className="size-1.5 rounded-full" style={{ backgroundColor: assetColor(a.type) }} />
                    {a.label}
                    {group.totalCurrent > 0 && ` ${((a.value / group.totalCurrent) * 100).toFixed(0)}%`}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">No assets assigned</p>
          )}
        </div>
      </div>

      {/* Asset class breakdown detail */}
      {group.assets.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h3 className="text-sm font-semibold mb-4">Asset Class Breakdown</h3>
          <AssetBreakdownList assets={group.assets} total={group.totalCurrent} privacyMode={privacyMode} />
        </div>
      )}

      {/* Portfolio / asset table */}
      <div>
        <h3 className="text-sm font-semibold mb-3">Portfolios &amp; Assets</h3>
        <PortfolioTable portfolios={group.portfolios} privacyMode={privacyMode} />
      </div>
    </div>
  );
}

// ── Manage Groups sheet ───────────────────────────────────────────────────────

const PROTECTED_GROUP_NAMES = ["ashok hiremath family", "supriya hiremath", "varun hiremath", "hiremath family consolidated"];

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
    mutationFn: (name: string) => apiFetch("/api/family-groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }),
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
      apiFetch(`/api/family-groups/${groupId}/members`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entityName }) }),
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
          <Settings2 className="size-3.5 mr-1.5" />Manage Groups
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-96 max-w-full overflow-y-auto">
        <SheetHeader><SheetTitle>Manage Family Groups</SheetTitle></SheetHeader>
        <div className="mt-6 space-y-6">
          {groups.map((g, idx) => {
            const isProtected = g.isConsolidated || PROTECTED_GROUP_NAMES.includes(g.name.toLowerCase());
            const gMembers = members.filter((m) => m.groupId === g.id);
            return (
              <div key={g.id} className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full" style={{ backgroundColor: g.color }} />
                    <span className="font-medium text-sm">{g.name}</span>
                    {g.isConsolidated && <Badge variant="outline" className="text-[10px] py-0">consolidated</Badge>}
                  </div>
                  {!isProtected && (
                    <DeleteActionMenu
                      itemLabel="group"
                      onDelete={() => deleteGroup.mutate(g.id)}
                      triggerTestId={`delete-group-trigger-${g.id}`}
                      menuItemTestId={`delete-group-${g.id}`}
                      className="size-7"
                    />
                  )}
                </div>

                {!g.isConsolidated && (
                  <div className="ml-4 space-y-1.5">
                    {gMembers.map((m) => (
                      <div key={m.id} className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>{m.entityName}</span>
                        <ActionsMenu
                          triggerLabel={`${m.entityName} group actions`}
                          className="size-7 ml-2"
                          items={[{
                            label: `Remove ${m.entityName} from group`,
                            destructive: true,
                            icon: <Minus className="size-3.5" />,
                            onSelect: () => removeMember.mutate({ groupId: g.id, entityName: m.entityName }),
                          }]}
                        />
                      </div>
                    ))}
                    {newMemberGroup === g.id ? (
                      <div className="flex gap-2 mt-2">
                        <Input className="h-7 text-xs" placeholder="Entity name (exact)" value={newMemberName}
                          onChange={(e) => setNewMemberName(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter" && newMemberName.trim()) addMember.mutate({ groupId: g.id, entityName: newMemberName.trim() }); if (e.key === "Escape") setNewMemberGroup(""); }}
                          autoFocus />
                        <Button size="sm" className="h-7 px-2" onClick={() => newMemberName.trim() && addMember.mutate({ groupId: g.id, entityName: newMemberName.trim() })}><Check className="size-3" /></Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setNewMemberGroup("")}><X className="size-3" /></Button>
                      </div>
                    ) : (
                      <button onClick={() => { setNewMemberGroup(g.id); setNewMemberName(""); }} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors mt-1">
                        <Plus className="size-3" /> Add entity
                      </button>
                    )}
                  </div>
                )}
                {idx < groups.length - 1 && <div className="border-b border-border/50" />}
              </div>
            );
          })}

          <div className="border-t border-border pt-4">
            <p className="text-xs text-muted-foreground mb-2 font-medium">Add a new group</p>
            <div className="flex gap-2">
              <Input className="h-8 text-sm" placeholder="Group name" value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && newGroupName.trim()) addGroup.mutate(newGroupName.trim()); }}
                data-testid="input-new-group-name" />
              <Button size="sm" onClick={() => newGroupName.trim() && addGroup.mutate(newGroupName.trim())} data-testid="button-add-group"><Plus className="size-4" /></Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function FamilySummary() {
  const { privacyMode } = usePrivacy();

  const { data, isLoading, error, refetch } = useQuery<FamilySummaryData>({
    queryKey: ["/api/family-groups/summary"],
    queryFn: () => apiFetch("/api/family-groups/summary"),
    staleTime: 60000,
    refetchInterval: (query) => query.state.data?.priceFreshness?.refreshPending ? 3000 : false,
  });

  if (isLoading) {
    return <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">Loading family summary…</div>;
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
  const unassigned = data?.unassigned ?? [];
  const hasData = groups.length > 0 || consolidated;
  const valuationIncomplete = data?.valuationComplete === false;
  const familyVisibleRows = [
    ...groups.flatMap((group) => group.portfolios || []),
    ...unassigned,
  ];
  const familyValuationCoverage = data?.valuationCoverage
    || data?.coverage
    || (familyVisibleRows.length > 0 ? summarizeValuations(familyVisibleRows) : undefined);

  // Tab list: Consolidated first, then individual groups sorted by displayOrder
  const tabs = [
    ...(consolidated ? [{ id: "consolidated", label: consolidated.name, isConsolidated: true }] : []),
    ...groups.map((g) => ({ id: g.id, label: g.name, isConsolidated: false })),
  ];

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

      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        <PriceFreshnessNotice freshness={data?.priceFreshness} />
        <ValuationCoverageNotice coverage={familyValuationCoverage} />
        {valuationIncomplete && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-700 dark:text-amber-300" data-testid="family-valuation-incomplete">
            <p className="font-semibold">Complete INR valuation unavailable</p>
            <p className="mt-0.5 text-xs">Family totals and group breakdowns show known INR subtotals only{data?.knownValueInr == null ? "." : <>: <span className="font-mono font-semibold" data-private><AmountWithTooltip value={data.knownValueInr} /></span>.</>}</p>
            {(data?.valuationWarnings || []).length > 0 && <ul className="mt-2 space-y-1 text-xs">{data!.valuationWarnings!.map((warning, index) => <li key={`${warning}-${index}`}>• {warning}</li>)}</ul>}
          </div>
        )}
        {data?.bankCashCurrencyWarning && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{data.bankCashCurrencyWarning}</span>
          </div>
        )}

        {/* Unassigned portfolios — not included in Family Summary totals */}
        {unassigned.length > 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="size-4 text-amber-500 shrink-0" />
              <span className="text-sm font-semibold text-amber-500">
                {unassigned.length} portfolio{unassigned.length > 1 ? "s" : ""} not assigned to any family group
              </span>
              <span className="text-xs text-muted-foreground ml-auto">
                Gap total: <AmountWithTooltip value={unassigned.reduce((s, p) => s + p.currentValue, 0)} />
              </span>
            </div>
            <div className="overflow-x-auto md:overflow-x-visible">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-20 bg-card">
                  <tr className="text-muted-foreground border-b border-border/50">
                    <th className="text-left pb-1.5 font-medium">Portfolio</th>
                    <th className="text-left pb-1.5 font-medium">Type</th>
                    <th className="text-left pb-1.5 font-medium">Entity</th>
                    <th className="text-right pb-1.5 font-medium">Value</th>
                    <th className="text-right pb-1.5 font-medium">As of</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/30">
                  {unassigned.map((p) => (
                    <tr key={p.id} className="text-foreground">
                      <td className="py-1.5 pr-3 font-medium">{p.name}</td>
                      <td className="py-1.5 pr-3 text-muted-foreground">{p.typeLabel}</td>
                      <td className="py-1.5 pr-3 text-muted-foreground">
                        {p.entityName ?? <span className="italic text-muted-foreground/50">none</span>}
                        {p.note && <span className="block text-[10px] text-amber-400/80 mt-0.5">{p.note}</span>}
                      </td>
                      <td className="py-1.5 text-right font-mono"><AmountWithTooltip value={p.currentValue} /></td>
                      <td className="py-1.5 pl-3 text-right text-muted-foreground">
                        <div>{p.snapshotDate ?? "—"}</div>
                         <ValuationStatus valuation={p.valuation} source={p.valuationSource} asOfDate={p.priceDate} stale={p.valuationStale} compact />
                         {!p.valuation && <ValuationSourceLabel source={p.valuationSource} priceDate={p.priceDate} stale={p.valuationStale} className="mt-0.5" />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-muted-foreground/70 mt-3">
              These portfolios appear in the Dashboard total but are excluded from Family Summary. Assign each portfolio to a family group (or add its entity as a group member) to include it here.
            </p>
          </div>
        )}

        {!hasData ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4 text-center">
            <Users className="size-12 text-muted-foreground/30" />
            <div>
              <p className="text-sm font-medium text-muted-foreground">No family groups configured yet.</p>
              <p className="text-xs text-muted-foreground/70 mt-1">Click "Manage Groups" to add family groups and assign entities.</p>
            </div>
          </div>
        ) : (
          <Tabs defaultValue={tabs[0]?.id ?? "consolidated"} className="space-y-6">
            <TabsList className="flex-wrap h-auto gap-1">
              {tabs.map((t) => (
                <TabsTrigger key={t.id} value={t.id} className="text-xs" data-testid={`tab-${t.id}`}>
                  {t.isConsolidated && <Crown className="size-3 mr-1.5 text-amber-500" />}
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>

            {consolidated && (
              <TabsContent value="consolidated" className="mt-0">
                <ConsolidatedTabContent consolidated={consolidated} groups={groups} privacyMode={privacyMode} valuationIncomplete={valuationIncomplete} />
              </TabsContent>
            )}

            {groups.map((g) => (
              <TabsContent key={g.id} value={g.id} className="mt-0">
                <GroupTabContent group={g} privacyMode={privacyMode} valuationIncomplete={valuationIncomplete} />
              </TabsContent>
            ))}
          </Tabs>
        )}
      </div>
    </div>
  );
}
