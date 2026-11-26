import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntityFilterProvider } from "@/contexts/EntityFilterContext";
import { AssetEntryProvider } from "@/components/AssetEntryMenu";
import { Toaster } from "@/components/ui/toaster";
import Portfolio from "@/pages/Portfolio";
import MutualFunds, { EquityEtfs } from "@/pages/MutualFunds";
import { PromoterInvestments, IIFL, ShortTermFunds } from "@/pages/EquityHoldingsPage";
import DebtFunds from "@/pages/DebtFunds";
import FixedIncome from "@/pages/FixedIncome";
import Alternatives from "@/pages/Alternatives";
import PrivateEquity from "@/pages/PrivateEquity";
import PrivateEquityDetail from "@/pages/PrivateEquityDetail";
import PrivateInvestments from "@/pages/PrivateInvestments";
import ForeignStocks from "@/pages/ForeignStocks";
import InsurancePolicies from "@/pages/InsurancePolicies";
import RealEstate from "@/pages/RealEstate";
import BankCash from "@/pages/BankCash";
import PMS from "@/pages/PMS";
import PMSDetail from "@/pages/PMSDetail";
import { Router, Route, Switch } from "wouter";
import ManualPortfolio from "@/pages/ManualPortfolio";
import "@/index.css";

function PrivateEquityFixture() {
  const [location, setLocation] = useState("/private-equity");
  return <Router hook={() => [location, setLocation]}><Switch>
    <Route path="/private-equity/:id" component={PrivateEquityDetail} />
    <Route component={PrivateEquity} />
  </Switch></Router>;
}

const pages = {
  stocks: Portfolio, funds: MutualFunds, etfs: EquityEtfs, promoter: PromoterInvestments,
  iifl: IIFL, shortTerm: ShortTermFunds, debt: DebtFunds, fixed: FixedIncome,
  alternatives: Alternatives, privateEquity: PrivateEquityFixture, privateInvestments: PrivateInvestments,
  lrs: ForeignStocks, insurance: InsurancePolicies, property: RealEstate, bank: BankCash,
  pms: PMS, manual: ManualPortfolio,
  alternativeDetail: () => <Router hook={() => ["/alternatives/test-alt", () => {}]}><Route path="/alternatives/:id" component={PMSDetail} /></Router>,
  pmsDetail: () => <Router hook={() => ["/pms/test-pms", () => {}]}><Route path="/pms/:id" component={PMSDetail} /></Router>,
  privateEquityDetail: () => <Router hook={() => ["/private-equity/fund", () => {}]}><Route path="/private-equity/:id" component={PrivateEquityDetail} /></Router>,
};
const client = new QueryClient({ defaultOptions: { queries: {
  retry: false, queryFn: async ({ queryKey }) => (await fetch(queryKey.join("/"))).json(),
} } });
function Fixture() {
  const [asset, setAsset] = useState<keyof typeof pages>("debt");
  const Page = pages[asset];
  return <><label>Test asset <select data-testid="fixture-asset" value={asset} onChange={e => setAsset(e.target.value as keyof typeof pages)}>
    {Object.keys(pages).map(key => <option key={key} value={key}>{key}</option>)}
  </select></label><AssetEntryProvider><Page /></AssetEntryProvider></>;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><TooltipProvider><EntityFilterProvider>
    <Fixture /><Toaster />
  </EntityFilterProvider></TooltipProvider></QueryClientProvider>,
);