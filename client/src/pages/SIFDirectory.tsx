import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowRight, Search, Plus, Upload, FileUp, Info } from "lucide-react";
import { SifAdminDialog } from "@/components/SifAdminDialog";

interface SifMaster {
  id: string;
  amc: string;
  name: string;
  shortName: string | null;
  strategyType: string | null;
  structure: string | null;
  minInvestmentInr: number | null;
  expenseRatioPct: number | null;
  aumInrCr: number | null;
  launchDate: string | null;
  isActive: boolean;
}

interface User {
  id: string;
  username: string;
  isSystemAdmin?: boolean;
}

function formatInr(n: number | null | undefined, suffix = ""): string {
  if (n == null) return "—";
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr${suffix}`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(2)} L${suffix}`;
  return `₹${n.toLocaleString("en-IN")}${suffix}`;
}

export default function SIFDirectory() {
  const [search, setSearch] = useState("");
  const [strategyFilter, setStrategyFilter] = useState<string>("all");
  const [structureFilter, setStructureFilter] = useState<string>("all");
  const [amcFilter, setAmcFilter] = useState<string>("all");
  const [adminDialogOpen, setAdminDialogOpen] = useState(false);
  const [adminMode, setAdminMode] = useState<"create" | "ingest">("create");

  const { data: user } = useQuery<User>({
    queryKey: ["/api/user"],
    queryFn: async () => {
      const r = await fetch("/api/user", { credentials: "include" });
      return r.json();
    },
    staleTime: Infinity,
  });
  const isAdmin = user?.isSystemAdmin === true;

  const { data: sifs, isLoading } = useQuery<SifMaster[]>({
    queryKey: ["/api/sif"],
    queryFn: async () => {
      const r = await fetch("/api/sif", { credentials: "include" });
      if (!r.ok) throw new Error("Failed to load SIFs");
      return r.json();
    },
  });

  const { strategies, structures, amcs } = useMemo(() => {
    const s = new Set<string>();
    const st = new Set<string>();
    const a = new Set<string>();
    (sifs ?? []).forEach((x) => {
      if (x.strategyType) s.add(x.strategyType);
      if (x.structure) st.add(x.structure);
      if (x.amc) a.add(x.amc);
    });
    return {
      strategies: Array.from(s).sort(),
      structures: Array.from(st).sort(),
      amcs: Array.from(a).sort(),
    };
  }, [sifs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (sifs ?? []).filter((x) => {
      if (q && !x.name.toLowerCase().includes(q) && !x.amc.toLowerCase().includes(q)) return false;
      if (strategyFilter !== "all" && x.strategyType !== strategyFilter) return false;
      if (structureFilter !== "all" && x.structure !== structureFilter) return false;
      if (amcFilter !== "all" && x.amc !== amcFilter) return false;
      return true;
    });
  }, [sifs, search, strategyFilter, structureFilter, amcFilter]);

  return (
    <div className="p-6 space-y-6" data-testid="page-sif-directory">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" data-testid="text-page-title">SIF Research</h1>
          <p className="text-sm text-muted-foreground mt-1">
            SEBI Specialised Investment Funds — public reference data.
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            <span className="font-medium text-foreground/70">Source:</span> Fund details sourced from <span className="font-medium">SEBI regulatory disclosures</span> and AMFI. NAV data from <span className="font-medium">AMFI / mfapi.in</span>. Data is for reference only — verify with the fund manager or SEBI before investing.
          </p>
        </div>
        {isAdmin && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => { setAdminMode("ingest"); setAdminDialogOpen(true); }}
              data-testid="button-ingest-factsheet"
            >
              <FileUp className="size-4 mr-2" />Upload factsheet
            </Button>
            <Button
              size="sm"
              onClick={() => { setAdminMode("create"); setAdminDialogOpen(true); }}
              data-testid="button-add-sif"
            >
              <Plus className="size-4 mr-2" />Add SIF
            </Button>
          </div>
        )}
      </div>

      <Card className="border-blue-500/30 bg-blue-500/5" data-testid="note-sif-explainer">
        <CardContent className="pt-4 pb-4">
          <div className="flex gap-3">
            <Info className="size-4 text-blue-500 shrink-0 mt-0.5" />
            <div className="text-xs text-muted-foreground leading-relaxed space-y-1.5">
              <p>
                <span className="font-semibold text-foreground">What is an SIF?</span>{" "}
                A <span className="font-medium text-foreground">Specialised Investment Fund</span> is a new SEBI-regulated product category (operational from April 2025) that sits between mutual funds and PMS / AIFs.
              </p>
              <p>
                SIFs let asset managers run higher-conviction, more flexible strategies — including long-short equity, sector rotation, and derivative-based hedged positions — that traditional mutual funds cannot offer. They are launched by existing AMCs under a separate SEBI licence.
              </p>
              <p>
                <span className="font-medium text-foreground">Minimum investment:</span> ₹10 lakh per investor across all SIFs of an AMC.{" "}
                <span className="font-medium text-foreground">Structure:</span> open-ended, interval, or close-ended.{" "}
                <span className="font-medium text-foreground">Positioning:</span> more sophisticated than MFs, more accessible than PMS (₹50L) or Cat-III AIFs (₹1 Cr).
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filter</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or AMC..."
                className="pl-9"
                data-testid="input-search"
              />
            </div>
            <Select value={strategyFilter} onValueChange={setStrategyFilter}>
              <SelectTrigger data-testid="select-strategy"><SelectValue placeholder="Strategy" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All strategies</SelectItem>
                {strategies.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={structureFilter} onValueChange={setStructureFilter}>
              <SelectTrigger data-testid="select-structure"><SelectValue placeholder="Structure" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All structures</SelectItem>
                {structures.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={amcFilter} onValueChange={setAmcFilter}>
              <SelectTrigger data-testid="select-amc"><SelectValue placeholder="AMC" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All AMCs</SelectItem>
                {amcs.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {isLoading ? "Loading..." : `${filtered.length} SIF${filtered.length === 1 ? "" : "s"}`}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground" data-testid="text-empty">
              No SIFs to display.
              {isAdmin && " Use the buttons above to add the first one."}
            </div>
          ) : (
            <div className="overflow-x-auto md:overflow-x-visible">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-20 bg-muted text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="text-left px-4 py-2">Name</th>
                    <th className="text-left px-4 py-2">AMC</th>
                    <th className="text-left px-4 py-2">Strategy</th>
                    <th className="text-left px-4 py-2">Structure</th>
                    <th className="text-right px-4 py-2">Min ticket</th>
                    <th className="text-right px-4 py-2">TER</th>
                    <th className="text-right px-4 py-2">AUM</th>
                    <th className="text-right px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((s) => (
                    <tr
                      key={s.id}
                      className="border-t hover:bg-muted/30"
                      data-testid={`row-sif-${s.id}`}
                    >
                      <td className="px-4 py-3 font-medium">{s.shortName || s.name}</td>
                      <td className="px-4 py-3 text-muted-foreground">{s.amc}</td>
                      <td className="px-4 py-3">
                        {s.strategyType ? <Badge variant="outline" className="font-normal">{s.strategyType}</Badge> : "—"}
                      </td>
                      <td className="px-4 py-3">
                        {s.structure ? <Badge variant="secondary" className="font-normal">{s.structure}</Badge> : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatInr(s.minInvestmentInr)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {s.expenseRatioPct != null ? `${s.expenseRatioPct.toFixed(2)}%` : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {s.aumInrCr != null ? `₹${s.aumInrCr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr` : "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link href={`/sif/${s.id}`}>
                          <Button size="sm" variant="ghost" data-testid={`link-sif-detail-${s.id}`}>
                            View<ArrowRight className="size-3 ml-1" />
                          </Button>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {isAdmin && (
        <SifAdminDialog
          open={adminDialogOpen}
          onOpenChange={setAdminDialogOpen}
          mode={adminMode}
        />
      )}
    </div>
  );
}
