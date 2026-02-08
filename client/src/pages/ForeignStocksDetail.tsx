import { useQuery } from "@tanstack/react-query";
import { useParams, Link } from "wouter";
import { api } from "@/lib/api";
import Portfolio from "./Portfolio";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export default function ForeignStocksDetail() {
  const params = useParams<{ id: string }>();
  const portfolioId = params.id;

  const { data: portfolio, isLoading } = useQuery({
    queryKey: ["/api/portfolios", portfolioId],
    queryFn: () => api.getPortfolio(portfolioId),
    enabled: !!portfolioId,
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-[400px] w-full" />
      </div>
    );
  }

  if (!portfolio) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground">Portfolio not found.</p>
        <Link href="/foreign-stocks">
          <Button variant="link" className="mt-2">Back to Foreign Stocks</Button>
        </Link>
      </div>
    );
  }

  const displayName = portfolio.entityName
    ? `${portfolio.name} — ${portfolio.entityName}`
    : portfolio.name;

  return (
    <div className="space-y-4">
      <Link href="/foreign-stocks">
        <Button variant="ghost" size="sm" className="gap-1 text-muted-foreground" data-testid="button-back-to-foreign">
          <ArrowLeft className="size-3.5" /> Back to Foreign Stocks
        </Button>
      </Link>
      <Portfolio
        portfolioId={portfolioId}
        portfolioName={displayName}
        portfolioMeta={{
          manager: portfolio.manager || undefined,
          market: portfolio.market || undefined,
          currency: portfolio.currency || undefined,
          type: portfolio.type || "FOREIGN_STOCKS",
          entityName: portfolio.entityName || undefined,
        }}
      />
    </div>
  );
}
