import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Dashboard from "@/pages/Dashboard";
import Portfolio from "@/pages/Portfolio";
import StockPosition from "@/pages/StockPosition";
import Alternatives, { Art } from "@/pages/Alternatives";
import PMS from "@/pages/PMS";
import PMSDetail from "@/pages/PMSDetail";
import ForeignStocks from "@/pages/ForeignStocks";
import ForeignStocksDetail from "@/pages/ForeignStocksDetail";
import MutualFunds, { EquityEtfs } from "@/pages/MutualFunds";
import MFConsolidated from "@/pages/MFConsolidated";
import MutualFundsDetail from "@/pages/MutualFundsDetail";
import PrivateInvestments from "@/pages/PrivateInvestments";
import PrivateEquity from "@/pages/PrivateEquity";
import PrivateEquityDetail from "@/pages/PrivateEquityDetail";
import Simulations from "@/pages/Simulations";
import SimulationDetail from "@/pages/SimulationDetail";
import Research from "@/pages/Research";
import Opportunities from "@/pages/Opportunities";
import Watchlist from "@/pages/Watchlist";
import Journal from "@/pages/Journal";
import Settings from "@/pages/Settings";
import MfDecisionEngine from "@/pages/MfDecisionEngine";
import PmsLeagueTable from "@/pages/PmsLeagueTable";
import PerformanceScorecard from "@/pages/PerformanceScorecard";
import PeLeagueTable from "@/pages/PeLeagueTable";
import PortfolioXRay from "@/pages/PortfolioXRay";
import PeriodPerformance from "@/pages/PeriodPerformance";
import PortfolioIntelligence from "@/pages/PortfolioIntelligence";
import SectorHeatmap from "@/pages/SectorHeatmap";
import EarningsCalendar from "@/pages/EarningsCalendar";
import TaxCenter from "@/pages/TaxCenter";
import Goals from "@/pages/Goals";
import AuditTrail from "@/pages/AuditTrail";
import Transactions from "@/pages/Transactions";
import Rebalancing from "@/pages/Rebalancing";
import CorrelationMatrix from "@/pages/CorrelationMatrix";
import StressTest from "@/pages/StressTest";
import ExitCalendar from "@/pages/ExitCalendar";
import InsiderActivity from "@/pages/InsiderActivity";
import Reports from "@/pages/Reports";
import AiInsights from "@/pages/AiInsights";
import DebtFunds from "@/pages/DebtFunds";
import FixedIncome from "@/pages/FixedIncome";
import InsurancePolicies from "@/pages/InsurancePolicies";
import RealEstate from "@/pages/RealEstate";
import CasImport from "@/pages/CasImport";
import StatementVault from "@/pages/StatementVault";
import GroupsPage from "@/pages/GroupsPage";
import SharingPage from "@/pages/SharingPage";
import InvestorPortal from "@/pages/InvestorPortal";
import ForecastTool from "@/pages/ForecastTool";
import ForensicAnalysis from "@/pages/ForensicAnalysis";
import BridgeAnalysis from "@/pages/BridgeAnalysis";
import MfResearch from "@/pages/MfResearch";
import EtfResearch from "@/pages/EtfResearch";
import OpportunityScreener from "@/pages/OpportunityScreener";
import SuperinvestorTracker from "@/pages/SuperinvestorTracker";
import DebtResearch from "@/pages/DebtResearch";
import FamilySummary from "@/pages/FamilySummary";
import SIFDirectory from "@/pages/SIFDirectory";
import SIFDetail from "@/pages/SIFDetail";
import ManualPortfolio from "@/pages/ManualPortfolio";
import { PromoterInvestments, IIFL, ShortTermFunds } from "@/pages/EquityHoldingsPage";
import BankCash from "@/pages/BankCash";
import KotakSecurities from "@/pages/KotakSecurities";
import { AssetEntryProvider } from "@/components/AssetEntryMenu";
import AuthPage from "@/pages/AuthPage";
import ResetPasswordPage from "@/pages/ResetPasswordPage";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { UpdateBanner } from "@/components/UpdateBanner";
import { WorkspaceSync } from "@/components/WorkspaceSync";
import { PrivacyProvider } from "@/contexts/PrivacyContext";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import { Loader2 } from "lucide-react";

function Router() {
  return (
    <SidebarLayout>
      <AssetEntryProvider><Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/portfolio/stock/:portfolioId/:snapshotId/:holdingId" component={StockPosition} />
        <Route path="/portfolio">{() => <Portfolio />}</Route>
        <Route path="/alternatives">{() => <Alternatives />}</Route>
        <Route path="/art" component={Art} />
        <Route path="/alternatives/:id" component={PMSDetail} />
        <Route path="/pms" component={PMS} />
        <Route path="/pms/:id" component={PMSDetail} />
        <Route path="/foreign-stocks" component={ForeignStocks} />
        <Route path="/foreign-stocks/:id" component={ForeignStocksDetail} />
        <Route path="/mutual-funds">{() => <MutualFunds />}</Route>
        <Route path="/equity-etfs" component={EquityEtfs} />
        <Route path="/mutual-funds/consolidated" component={MFConsolidated} />
        <Route path="/statement-vault" component={StatementVault} />
        <Route path="/mutual-funds/:id" component={MutualFundsDetail} />
        <Route path="/private-investments" component={PrivateInvestments} />
        <Route path="/private-equity" component={PrivateEquity} />
        <Route path="/private-equity/:id" component={PrivateEquityDetail} />
        <Route path="/promoter-investments" component={PromoterInvestments} />
        <Route path="/iifl" component={IIFL} />
        <Route path="/bank-cash" component={BankCash} />
        <Route path="/kotak-securities" component={KotakSecurities} />
        <Route path="/short-term-funds" component={ShortTermFunds} />
        <Route path="/simulations" component={Simulations} />
        <Route path="/simulations/:id" component={SimulationDetail} />
        <Route path="/research">{() => <Research key="research-india" market="India" />}</Route>
        <Route path="/research-lrs">{() => <Research key="research-lrs" market="LRS" />}</Route>
        <Route path="/opportunities" component={Opportunities} />
        <Route path="/watchlist" component={Watchlist} />
        <Route path="/journal" component={Journal} />
        <Route path="/mf-decision-engine" component={MfDecisionEngine} />
        <Route path="/mf-research" component={MfResearch} />
        <Route path="/etf-research" component={EtfResearch} />
        <Route path="/opportunity-screener" component={OpportunityScreener} />
        <Route path="/superinvestor-tracker" component={SuperinvestorTracker} />
        <Route path="/debt-research" component={DebtResearch} />
        <Route path="/sif" component={SIFDirectory} />
        <Route path="/sif/:id" component={SIFDetail} />
        <Route path="/performance-scorecard" component={PerformanceScorecard} />
        <Route path="/pms-league-table" component={PmsLeagueTable} />
        <Route path="/pe-league-table" component={PeLeagueTable} />
        <Route path="/forecast" component={ForecastTool} />
        <Route path="/forensic" component={ForensicAnalysis} />
        <Route path="/bridge" component={BridgeAnalysis} />
        <Route path="/portfolio-xray" component={PortfolioXRay} />
        <Route path="/period-performance" component={PeriodPerformance} />
        <Route path="/portfolio-intelligence" component={PortfolioIntelligence} />
        <Route path="/sector-heatmap" component={SectorHeatmap} />
        <Route path="/earnings-calendar" component={EarningsCalendar} />
        <Route path="/tax-center" component={TaxCenter} />
        <Route path="/goals" component={Goals} />
        <Route path="/rebalancing" component={Rebalancing} />
        <Route path="/correlation-matrix" component={CorrelationMatrix} />
        <Route path="/stress-test" component={StressTest} />
        <Route path="/exit-calendar" component={ExitCalendar} />
        <Route path="/insider-activity" component={InsiderActivity} />
        <Route path="/reports" component={Reports} />
        <Route path="/audit-trail" component={AuditTrail} />
        <Route path="/transactions" component={Transactions} />
        <Route path="/ai-insights" component={AiInsights} />
        <Route path="/debt-funds" component={DebtFunds} />
        <Route path="/fixed-income" component={FixedIncome} />
        <Route path="/insurance-policies" component={InsurancePolicies} />
        <Route path="/real-estate" component={RealEstate} />
        <Route path="/manual-portfolio" component={ManualPortfolio} />
        <Route path="/cas-import"><CasImport /></Route>
        <Route path="/family-summary" component={FamilySummary} />
        <Route path="/groups" component={GroupsPage} />
        <Route path="/sharing" component={SharingPage} />
        <Route path="/settings" component={Settings} />
        <Route component={NotFound} />
      </Switch></AssetEntryProvider>
    </SidebarLayout>
  );
}

function AppContent() {
  const { data: user, isLoading } = useQuery({
    queryKey: ["/api/user"],
    queryFn: async () => {
      const res = await fetch("/api/user", { credentials: "include" });
      if (res.status === 401) return null;
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: Infinity,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (window.location.pathname === "/reset-password") {
    return <ResetPasswordPage />;
  }

  if (!user) {
    return <AuthPage />;
  }

  if (user.investorOnly || window.location.pathname.startsWith("/investor/")) {
    return <InvestorPortal userId={user.id} />;
  }
  return <PrivacyProvider><EntityFilterProvider><Router /><UpdateBanner /></EntityFilterProvider></PrivacyProvider>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
            <Toaster />
            <AuthenticatedWorkspaceSync />
            <AppContent />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

function AuthenticatedWorkspaceSync() {
  // Observe AppContent's authentication result without starting a competing
  // request with the generic query function (which treats signed-out 401 as an error).
  const { data: user } = useQuery<{ id: string } | null>({
    queryKey: ["/api/user"], enabled: false, staleTime: Infinity,
  });
  return <WorkspaceSync userId={user?.id || null} />;
}

export default App;
