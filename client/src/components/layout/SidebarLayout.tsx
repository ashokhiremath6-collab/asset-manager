import { Link, useLocation } from "wouter";
import { MarketDataFreshness } from "@/components/MarketDataFreshness";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEntityFilter } from "@/contexts/EntityFilterContext";
import { 
  LayoutDashboard, 
  PieChart, 
  Search, 
  Telescope, 
  List, 
  BookOpen, 
  Settings,
  Menu,
  ChevronDown,
  ChevronRight,
  Briefcase,
  TrendingUp,
  Building2,
  Landmark,
  Globe,
  FlaskConical,
  Brain,
  Sparkles,
  Trophy,
  BarChart3,
  Calendar,
  Calculator,
  Scale,
  Grid3X3,
  AlertTriangle,
  CalendarClock,
  CalendarRange,
  UserCheck,
  FileText,
  Crosshair,
  Target,
  History,
  Banknote,
  Upload,
  LogOut,
  Users,
  Shield,
  Zap,
  Microscope,
  GitCompare,
  RefreshCw,
  BookMarked,
  EyeOff,
  Share2,
  Home,
  Gauge,
  Layers,
  Palette,
} from "lucide-react";
import { useState, useRef, useEffect, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { api } from "@/lib/api";
import { usePrivacy } from "@/contexts/PrivacyContext";

interface SidebarLayoutProps {
  children: React.ReactNode;
}

const PORTFOLIO_TYPES = [
  { type: "ALTERNATIVES", label: "Alternatives", icon: Layers, href: "/alternatives" },
  { type: "ART", label: "Art", icon: Palette, href: "/art" },
  { type: "BANK_CASH", label: "Bank Cash", icon: Banknote, href: "/bank-cash" },
  { type: "KOTAK_SECURITIES", label: "Kotak Securities", icon: Banknote, href: "/kotak-securities" },
  { type: "DEBT_FUND", label: "Debt Funds", icon: Banknote, href: "/debt-funds" },
  { type: "DIRECT_EQUITY", label: "Direct Stocks", icon: TrendingUp, href: "/portfolio" },
  { type: "MUTUAL_FUND", label: "Equity Mutual Funds", icon: Building2, href: "/mutual-funds" },
  { type: "EQUITY_ETF", label: "Equity ETFs", icon: TrendingUp, href: "/equity-etfs" },
  { type: "FIXED_INCOME", label: "Fixed Income", icon: Scale, href: "/fixed-income" },
  { type: "FOREIGN_STOCKS", label: "LRS", icon: Globe, href: "/foreign-stocks" },
  { type: "IIFL", label: "IIFL", icon: Building2, href: "/iifl" },
  { type: "INSURANCE", label: "Insurance Policies", icon: Shield, href: "/insurance-policies" },
  { type: "MANUAL_PORTFOLIO", label: "My Portfolio", icon: BookOpen, href: "/manual-portfolio" },
  { type: "PMS", label: "PMS", icon: Briefcase, href: "/pms" },
  { type: "PRIVATE_EQUITY", label: "Private Equity", icon: Globe, href: "/private-equity" },
  { type: "PRIVATE_INVESTMENT", label: "Private Investments", icon: Landmark, href: "/private-investments" },
  { type: "PROMOTER", label: "Promoter Investments", icon: Briefcase, href: "/promoter-investments" },
  { type: "REAL_ESTATE", label: "Real Estate", icon: Home, href: "/real-estate" },
  { type: "SHORT_TERM_FUNDS", label: "Short Term Funds", icon: Banknote, href: "/short-term-funds" },
];

// Sidebar grouping. The "Equity" accordion groups all equity-style holdings
// (in the requested order); everything else stays at the top level of Portfolios.
const EQUITY_TYPE_ORDER = [
  "MUTUAL_FUND", "EQUITY_ETF", "DIRECT_EQUITY", "PRIVATE_INVESTMENT", "PMS", "PRIVATE_EQUITY", "PROMOTER", "IIFL",
];
const EQUITY_ITEMS = EQUITY_TYPE_ORDER
  .map((t) => PORTFOLIO_TYPES.find((pt) => pt.type === t))
  .filter(Boolean) as typeof PORTFOLIO_TYPES;
const NON_EQUITY_ITEMS = PORTFOLIO_TYPES.filter((pt) => !EQUITY_TYPE_ORDER.includes(pt.type));

const OTHER_NAV_ITEMS = [
  { label: "AI Insights", icon: Sparkles, href: "/ai-insights" },
  { label: "Audit Trail", icon: History, href: "/audit-trail" },
  { label: "CAS Import", icon: Upload, href: "/cas-import" },
  { label: "Correlation Matrix", icon: Grid3X3, href: "/correlation-matrix" },
  { label: "Debt Research", icon: Banknote, href: "/debt-research" },
  { label: "Decision Journal", icon: BookOpen, href: "/journal" },
  { label: "Earnings Calendar", icon: Calendar, href: "/earnings-calendar" },
  { label: "ETF Research", icon: Globe, href: "/etf-research" },
  { label: "Exit Calendar", icon: CalendarClock, href: "/exit-calendar" },
  { label: "Forensic Analysis", icon: Microscope, href: "/forensic" },
  { label: "Goals", icon: Target, href: "/goals" },
  { label: "Groups", icon: Users, href: "/groups" },
  { label: "Insider Activity", icon: UserCheck, href: "/insider-activity" },
  { label: "MF Decision Engine", icon: Brain, href: "/mf-decision-engine" },
  { label: "MF Research", icon: BookMarked, href: "/mf-research" },
  { label: "Opportunity Explorer", icon: Telescope, href: "/opportunities" },
  { label: "Opportunity Screener", icon: TrendingUp, href: "/opportunity-screener" },
  { label: "PDF Reports", icon: FileText, href: "/reports" },
  { label: "PE League Table", icon: Trophy, href: "/pe-league-table" },
  { label: "Performance Scorecard", icon: Gauge, href: "/performance-scorecard" },
  { label: "Period Performance", icon: CalendarRange, href: "/period-performance" },
  { label: "PMS League Table", icon: Trophy, href: "/pms-league-table" },
  { label: "Portfolio Bridge", icon: GitCompare, href: "/bridge" },
  { label: "Portfolio Intelligence", icon: Brain, href: "/portfolio-intelligence" },
  { label: "Portfolio X-Ray", icon: Crosshair, href: "/portfolio-xray" },
  { label: "Rebalancing", icon: Scale, href: "/rebalancing" },
  { label: "Equity Research India", icon: Search, href: "/research" },
  { label: "Equity Research LRS", icon: Globe, href: "/research-lrs" },
  { label: "Sector Heatmap", icon: BarChart3, href: "/sector-heatmap" },
  { label: "Settings", icon: Settings, href: "/settings" },
  { label: "Sharing & Access", icon: Share2, href: "/sharing" },
  { label: "SIF Research", icon: Microscope, href: "/sif" },
  { label: "Simulations", icon: FlaskConical, href: "/simulations" },
  { label: "Smart Investor Tracker", icon: Users, href: "/superinvestor-tracker" },
  { label: "Stock Forecasting", icon: Zap, href: "/forecast" },
  { label: "Stress Testing", icon: AlertTriangle, href: "/stress-test" },
  { label: "Tax Center", icon: Calculator, href: "/tax-center" },
  { label: "Transactions & Gains", icon: History, href: "/transactions" },
  { label: "Watchlist", icon: List, href: "/watchlist" },
];

export function SidebarLayout({ children }: SidebarLayoutProps) {
  const [location] = useLocation();
  const entityFilter = useEntityFilter();
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [portfolioExpanded, setPortfolioExpanded] = useState(true);
  const [pmsExpanded, setPmsExpanded] = useState(false);
  const queryClient = useQueryClient();
  const { privacyMode, togglePrivacy } = usePrivacy();

  const { data: userData } = useQuery({
    queryKey: ["/api/user"],
    queryFn: async () => {
      const res = await fetch("/api/user", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: Infinity,
  });

  const handleLogout = async () => {
    try {
      await fetch("/api/logout", { method: "POST", credentials: "include" });
    } catch (e) {}
    queryClient.clear();
    queryClient.setQueryData(["/api/user"], null);
    window.location.href = "/";
  };

  const { data: allPortfolios } = useQuery({
    queryKey: ["/api/portfolios"],
    queryFn: api.getPortfolios,
    staleTime: 30000,
  });

  const pmsPortfolios = (allPortfolios || []).filter((p: any) => p.type === "PMS");
  const foreignPortfolios = (allPortfolios || []).filter((p: any) => p.type === "FOREIGN_STOCKS");
  const mfPortfolios = (allPortfolios || []).filter((p: any) => p.type === "MUTUAL_FUND");
  const [foreignExpanded, setForeignExpanded] = useState(false);
  const [mfExpanded, setMfExpanded] = useState(false);
  const [equityExpanded, setEquityExpanded] = useState(true);
  const navScrollRef = useRef<HTMLElement>(null);
  const savedScrollRef = useRef(0);

  useEffect(() => {
    const nav = navScrollRef.current;
    if (nav && savedScrollRef.current > 0) {
      nav.scrollTop = savedScrollRef.current;
    }
  }, [location]);

  const handleNavScroll = useCallback(() => {
    if (navScrollRef.current) {
      savedScrollRef.current = navScrollRef.current.scrollTop;
    }
  }, []);

  const renderPortfolioItem = (pt: typeof PORTFOLIO_TYPES[number]) => {
    if (pt.type === "PMS") {
      const isPmsActive = location.startsWith("/pms") || location.includes("tab=pms");
      return (
        <div key={pt.type}>
          <div className="flex items-center">
            <Link href="/pms" className="flex-1">
              <div
                data-testid="nav-pms"
                className={cn(
                  "flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer group",
                  isPmsActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <pt.icon className={cn("size-3.5", isPmsActive ? "text-primary" : "text-sidebar-foreground/40 group-hover:text-sidebar-foreground")} />
                {pt.label}
              </div>
            </Link>
            {pmsPortfolios.length > 0 && (
              <button onClick={() => setPmsExpanded(!pmsExpanded)} className="p-1 text-sidebar-foreground/40 hover:text-sidebar-foreground">
                {pmsExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              </button>
            )}
          </div>
          {pmsExpanded && pmsPortfolios.length > 0 && (
            <div className="ml-5 mt-0.5 space-y-0.5">
              {pmsPortfolios.map((pms: any) => {
                const pmsHref = `/pms/${pms.id}`;
                const isSubActive = location === pmsHref;
                return (
                  <Link key={pms.id} href={pmsHref}>
                    <div
                      data-testid={`nav-pms-${pms.id}`}
                      className={cn(
                        "flex items-center gap-2 px-2 py-1 rounded text-xs transition-colors cursor-pointer",
                        isSubActive
                          ? "bg-sidebar-accent/70 text-sidebar-accent-foreground"
                          : "text-sidebar-foreground/50 hover:bg-sidebar-accent/30 hover:text-sidebar-foreground"
                      )}
                    >
                      <span className="size-1.5 rounded-full bg-current opacity-60" />
                      <span className="truncate">{pms.name}{pms.entityName ? ` · ${pms.entityName}` : ""}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (pt.type === "FOREIGN_STOCKS") {
      const isForeignActive = location.startsWith("/foreign-stocks");
      return (
        <div key={pt.type}>
          <div className="flex items-center">
            <Link href="/foreign-stocks" className="flex-1">
              <div
                data-testid="nav-foreign-stocks"
                className={cn(
                  "flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer group",
                  isForeignActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <pt.icon className={cn("size-3.5", isForeignActive ? "text-primary" : "text-sidebar-foreground/40 group-hover:text-sidebar-foreground")} />
                {pt.label}
              </div>
            </Link>
            {foreignPortfolios.length > 0 && (
              <button onClick={() => setForeignExpanded(!foreignExpanded)} className="p-1 text-sidebar-foreground/40 hover:text-sidebar-foreground">
                {foreignExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              </button>
            )}
          </div>
          {foreignExpanded && foreignPortfolios.length > 0 && (
            <div className="ml-5 mt-0.5 space-y-0.5">
              {foreignPortfolios.map((fp: any) => {
                const fpHref = `/foreign-stocks/${fp.id}`;
                const isSubActive = location === fpHref;
                return (
                  <Link key={fp.id} href={fpHref}>
                    <div
                      data-testid={`nav-foreign-${fp.id}`}
                      className={cn(
                        "flex items-center gap-2 px-2 py-1 rounded text-xs transition-colors cursor-pointer",
                        isSubActive
                          ? "bg-sidebar-accent/70 text-sidebar-accent-foreground"
                          : "text-sidebar-foreground/50 hover:bg-sidebar-accent/30 hover:text-sidebar-foreground"
                      )}
                    >
                      <span className="size-1.5 rounded-full bg-current opacity-60" />
                      <span className="truncate">{fp.name}{fp.entityName ? ` · ${fp.entityName}` : ""}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (pt.type === "MUTUAL_FUND") {
      const isMfActive = location.startsWith("/mutual-funds");
      return (
        <div key={pt.type}>
          <div className="flex items-center">
            <Link href="/mutual-funds" className="flex-1">
              <div
                data-testid="nav-mutual-funds"
                className={cn(
                  "flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer group",
                  isMfActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                )}
              >
                <pt.icon className={cn("size-3.5", isMfActive ? "text-primary" : "text-sidebar-foreground/40 group-hover:text-sidebar-foreground")} />
                {pt.label}
              </div>
            </Link>
            {mfPortfolios.length > 0 && (
              <button onClick={() => setMfExpanded(!mfExpanded)} className="p-1 text-sidebar-foreground/40 hover:text-sidebar-foreground">
                {mfExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
              </button>
            )}
          </div>
          {mfExpanded && mfPortfolios.length > 0 && (
            <div className="ml-5 mt-0.5 space-y-0.5">
              {mfPortfolios.map((mf: any) => {
                const mfHref = `/mutual-funds/${mf.id}`;
                const isSubActive = location === mfHref;
                return (
                  <Link key={mf.id} href={mfHref}>
                    <div
                      data-testid={`nav-mf-${mf.id}`}
                      className={cn(
                        "flex items-center gap-2 px-2 py-1 rounded text-xs transition-colors cursor-pointer",
                        isSubActive
                          ? "bg-sidebar-accent/70 text-sidebar-accent-foreground"
                          : "text-sidebar-foreground/50 hover:bg-sidebar-accent/30 hover:text-sidebar-foreground"
                      )}
                    >
                      <span className="size-1.5 rounded-full bg-current opacity-60" />
                      <span className="truncate">{mf.name}{mf.entityName ? ` · ${mf.entityName}` : ""}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if ((pt as any).disabled) {
      return (
        <div
          key={pt.type}
          data-testid={`nav-${pt.type.toLowerCase()}`}
          className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium opacity-40 cursor-not-allowed text-sidebar-foreground/60"
        >
          <pt.icon className="size-3.5 text-sidebar-foreground/40" />
          {pt.label}
          <span className="text-[10px] opacity-60 ml-auto">Soon</span>
        </div>
      );
    }

    const isActive = location === pt.href || (pt.href !== "/" && location.startsWith(pt.href));
    return (
      <Link key={pt.type} href={pt.href}>
        <div
          data-testid={`nav-${pt.type.toLowerCase()}`}
          className={cn(
            "flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer group",
            isActive
              ? "bg-sidebar-accent text-sidebar-accent-foreground"
              : "text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
          )}
        >
          <pt.icon className={cn("size-3.5", isActive ? "text-primary" : "text-sidebar-foreground/40 group-hover:text-sidebar-foreground")} />
          {pt.label}
        </div>
      </Link>
    );
  };

  const navContent = (
    <div className="flex flex-col h-full bg-sidebar border-r border-sidebar-border">
      <div className="p-6 border-b border-sidebar-border">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center shadow-md shadow-emerald-900/30 relative overflow-hidden">
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M4 16L8 10L12 13L18 5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M15 5H18V8" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <line x1="4" y1="18" x2="18" y2="18" stroke="white" strokeWidth="1.5" strokeLinecap="round" opacity="0.5" />
            </svg>
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-sidebar-foreground">Equity Decision Desk</h1>
            <p className="text-xs text-sidebar-foreground/60">Research & Workflow</p>
          </div>
        </div>
      </div>

      <div className="px-4 pt-3">
        <Select value={entityFilter.selection} onValueChange={entityFilter.setSelection}>
          <SelectTrigger data-testid="select-master-entity" className="h-8 text-xs bg-sidebar-accent/40 border-sidebar-border text-sidebar-foreground data-[placeholder]:text-sidebar-foreground/60">
            <SelectValue placeholder="All entities" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All entities</SelectItem>
            {entityFilter.groups.length > 0 && (
              <SelectGroup>
                <SelectLabel className="text-[10px] uppercase tracking-wide">Family groups</SelectLabel>
                {entityFilter.groups.map((g) => (
                  <SelectItem key={g.id} value={`group:${g.id}`}>{g.name}</SelectItem>
                ))}
              </SelectGroup>
            )}
            {entityFilter.entities.length > 0 && (
              <SelectGroup>
                <SelectLabel className="text-[10px] uppercase tracking-wide">Entities</SelectLabel>
                {entityFilter.entities.map((e) => (
                  <SelectItem key={e.id} value={`entity:${e.id}`}>{e.name}</SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>
      </div>

      <nav ref={navScrollRef} onScroll={handleNavScroll} className="flex-1 p-4 space-y-1 overflow-y-auto">
        <Link href="/">
          <div
            data-testid="nav-dashboard"
            className={cn(
              "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer group",
              location === "/"
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
            )}
          >
            <LayoutDashboard className={cn("size-4", location === "/" ? "text-primary" : "text-sidebar-foreground/50 group-hover:text-sidebar-foreground")} />
            Dashboard
          </div>
        </Link>

        <Link href="/family-summary">
          <div
            data-testid="nav-family-summary"
            className={cn(
              "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer group",
              location === "/family-summary"
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
            )}
          >
            <Users className={cn("size-4", location === "/family-summary" ? "text-primary" : "text-sidebar-foreground/50 group-hover:text-sidebar-foreground")} />
            Family Summary
          </div>
        </Link>

        <div>
          <button
            data-testid="nav-portfolios-toggle"
            onClick={() => setPortfolioExpanded(!portfolioExpanded)}
            className="flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer group w-full text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
          >
            <PieChart className="size-4 text-sidebar-foreground/50 group-hover:text-sidebar-foreground" />
            <span className="flex-1 text-left">Portfolios</span>
            {portfolioExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          </button>

          {portfolioExpanded && (
            <div className="ml-4 mt-1 space-y-0.5 border-l border-sidebar-border/50 pl-2">
              <div>
                <button
                  data-testid="nav-equity-toggle"
                  onClick={() => setEquityExpanded(!equityExpanded)}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer group w-full text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                >
                  <Briefcase className="size-3.5 text-sidebar-foreground/40 group-hover:text-sidebar-foreground" />
                  <span className="flex-1 text-left">Equity</span>
                  {equityExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                </button>
                {equityExpanded && (
                  <div className="ml-4 mt-1 space-y-0.5 border-l border-sidebar-border/50 pl-2">
                    {EQUITY_ITEMS.map((pt) => renderPortfolioItem(pt))}
                  </div>
                )}
              </div>
              {NON_EQUITY_ITEMS.map((pt) => renderPortfolioItem(pt))}
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-sidebar-border/30 mt-2">
          {OTHER_NAV_ITEMS.map((item) => {
            const isActive = location === item.href || location.startsWith(`${item.href}/`);
            return (
              <Link key={item.href} href={item.href}>
                <div
                  data-testid={`nav-${item.label.toLowerCase().replace(/\s+/g, '-')}`}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer group",
                    isActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                  )}
                >
                  <item.icon className={cn("size-4", isActive ? "text-primary" : "text-sidebar-foreground/50 group-hover:text-sidebar-foreground")} />
                  {item.label}
                </div>
              </Link>
            );
          })}
        </div>
      </nav>

      <div className="p-4 border-t border-sidebar-border">
        <div className="flex items-center gap-3 p-2 rounded-md bg-sidebar-accent/30">
          <div className="size-8 rounded-full bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center text-white text-xs font-bold">
            {userData?.username?.slice(0, 2).toUpperCase() || "U"}
          </div>
          <div className="overflow-hidden flex-1">
            <p className="text-sm font-medium text-sidebar-foreground truncate">{userData?.username || "User"}</p>
          </div>
          <button
            data-testid="button-privacy-toggle"
            onClick={togglePrivacy}
            className={cn(
              "p-1.5 rounded transition-colors",
              privacyMode
                ? "text-amber-400 bg-amber-400/10 hover:bg-amber-400/20"
                : "text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent/50"
            )}
            title={privacyMode ? "Privacy mode ON — click to reveal" : "Privacy mode — hide portfolio values"}
          >
            <EyeOff className="size-4" />
          </button>
          <button
            data-testid="button-reload-page"
            onClick={() => window.location.reload()}
            className="p-1.5 rounded text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent/50 transition-colors"
            title="Reload app"
          >
            <RefreshCw className="size-4" />
          </button>
          <button
            data-testid="button-logout"
            onClick={handleLogout}
            className="p-1.5 rounded text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent/50 transition-colors"
            title="Logout"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-full bg-background overflow-hidden">
      <aside className="hidden md:block w-56 h-full shrink-0">
        {navContent}
      </aside>

      <div className="md:hidden fixed top-4 left-4 z-50">
        <Sheet open={isMobileOpen} onOpenChange={setIsMobileOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" size="icon" className="md:hidden">
              <Menu className="size-4" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="p-0 w-56 border-r-sidebar-border bg-sidebar text-sidebar-foreground">
            {navContent}
          </SheetContent>
        </Sheet>
      </div>

      <main className="flex-1 h-full overflow-y-auto overflow-x-hidden w-full min-w-0">
        <div className="min-h-full p-4 pt-16 md:p-6 md:pt-6 max-w-none mx-auto space-y-6">
          <MarketDataFreshness />
          {children}
        </div>
      </main>
    </div>
  );
}
