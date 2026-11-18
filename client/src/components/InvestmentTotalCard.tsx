import { Briefcase } from "lucide-react";
import { AmountWithTooltip } from "@/components/AmountWithTooltip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type InvestmentTotalCardProps = {
  title?: string;
  value: number | null;
  currency?: string;
  caption?: string;
  holdingsLabel?: string;
  onClick?: () => void;
  showBreakupHint?: boolean;
  testId?: string;
  valueTestId?: string;
  captionTestId?: string;
  holdingsTestId?: string;
};

/** Shared total-value presentation for the main dashboard and scoped investor view. */
export function InvestmentTotalCard({
  title = "Total Investments",
  value,
  currency,
  caption = "End-of-day prices · published NAVs · recorded values",
  holdingsLabel,
  onClick,
  showBreakupHint = false,
  testId = "card-total-value",
  valueTestId = "text-total-value",
  captionTestId,
  holdingsTestId,
}: InvestmentTotalCardProps) {
  return (
    <Card
      data-testid={testId}
      className={`border-primary/20 bg-primary/5${onClick ? " cursor-pointer hover:bg-primary/10 transition-colors" : ""}`}
      onClick={onClick}
    >
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        <Briefcase className="h-4 w-4 text-primary" />
      </CardHeader>
      <CardContent>
        {value == null
          ? <p className="text-2xl font-bold font-mono tracking-tight">Unavailable</p>
          : <AmountWithTooltip value={value} currency={currency} className="text-2xl font-bold font-mono tracking-tight" testId={valueTestId} />}
        <p className="text-[10px] text-muted-foreground mt-1" data-testid={captionTestId}>{caption}</p>
        {holdingsLabel && <p className="text-xs text-muted-foreground mt-1" data-testid={holdingsTestId}>{holdingsLabel}</p>}
        {showBreakupHint && <p className="text-[10px] text-primary mt-1" data-testid="text-click-breakup">Click for breakup</p>}
      </CardContent>
    </Card>
  );
}
