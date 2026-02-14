import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Dashboard from "@/pages/Dashboard";
import Portfolio from "@/pages/Portfolio";
import PMS from "@/pages/PMS";
import PMSDetail from "@/pages/PMSDetail";
import ForeignStocks from "@/pages/ForeignStocks";
import ForeignStocksDetail from "@/pages/ForeignStocksDetail";
import MutualFunds from "@/pages/MutualFunds";
import MutualFundsDetail from "@/pages/MutualFundsDetail";
import PrivateInvestments from "@/pages/PrivateInvestments";
import PrivateEquity from "@/pages/PrivateEquity";
import Simulations from "@/pages/Simulations";
import SimulationDetail from "@/pages/SimulationDetail";
import Research from "@/pages/Research";
import Opportunities from "@/pages/Opportunities";
import Watchlist from "@/pages/Watchlist";
import Journal from "@/pages/Journal";
import Settings from "@/pages/Settings";
import MfDecisionEngine from "@/pages/MfDecisionEngine";
import PmsLeagueTable from "@/pages/PmsLeagueTable";
import { SidebarLayout } from "@/components/layout/SidebarLayout";

function Router() {
  return (
    <SidebarLayout>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/portfolio">{() => <Portfolio />}</Route>
        <Route path="/pms" component={PMS} />
        <Route path="/pms/:id" component={PMSDetail} />
        <Route path="/foreign-stocks" component={ForeignStocks} />
        <Route path="/foreign-stocks/:id" component={ForeignStocksDetail} />
        <Route path="/mutual-funds" component={MutualFunds} />
        <Route path="/mutual-funds/:id" component={MutualFundsDetail} />
        <Route path="/private-investments" component={PrivateInvestments} />
        <Route path="/private-equity" component={PrivateEquity} />
        <Route path="/simulations" component={Simulations} />
        <Route path="/simulations/:id" component={SimulationDetail} />
        <Route path="/research" component={Research} />
        <Route path="/opportunities" component={Opportunities} />
        <Route path="/watchlist" component={Watchlist} />
        <Route path="/journal" component={Journal} />
        <Route path="/mf-decision-engine" component={MfDecisionEngine} />
        <Route path="/pms-league-table" component={PmsLeagueTable} />
        <Route path="/settings" component={Settings} />
        <Route component={NotFound} />
      </Switch>
    </SidebarLayout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Router />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
