import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChevronHoldingsTable, type ChevronRow } from "@/components/ChevronHoldingsTable";
import { PropertyDocumentVault } from "@/components/PropertyDocumentVault";
import { Toaster } from "@/components/ui/toaster";
import type { RealEstateProperty } from "@shared/schema";
import "@/index.css";

const property = {
  id: "property-1",
  propertyName: "Test Residency",
  propertyType: "Residential",
  address: null,
  city: null,
  purchasePrice: 100,
  currentValue: 120,
  purchaseDate: "2020-01-01",
  area: null,
  ownership: null,
  rentalIncome: null,
  loanOutstanding: null,
  status: "Owned",
  notes: null,
  source: null,
} as RealEstateProperty;

function Fixture() {
  const [sectionVaultOpen, setSectionVaultOpen] = useState(false);
  const rows: ChevronRow[] = [{
    id: property.id,
    name: property.propertyName,
    groupId: "Residential",
    groupLabel: "Residential",
    purchaseValue: property.purchasePrice,
    currentValue: property.currentValue,
    currency: "INR",
    rowActions: [{ label: "Documents", onClick: () => setSectionVaultOpen(true) }],
  }];

  return (
    <main className="p-6 space-y-8">
      <section>
        <h1 className="mb-3 font-semibold">Detailed property</h1>
        <PropertyDocumentVault property={property} />
      </section>
      <section>
        <h2 className="mb-3 font-semibold">Sections property</h2>
        <ChevronHoldingsTable rows={rows} testIdPrefix="re" hideColumns={["quantity", "avgCost", "marketPrice"]} />
        {sectionVaultOpen && (
          <PropertyDocumentVault
            property={property}
            open
            hideTrigger
            onOpenChange={(open) => setSectionVaultOpen(open)}
          />
        )}
      </section>
    </main>
  );
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <Fixture />
    <Toaster />
  </QueryClientProvider>,
);