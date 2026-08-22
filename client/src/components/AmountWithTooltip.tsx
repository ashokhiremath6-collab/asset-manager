import type { ReactNode } from "react";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  cn,
  formatCurrency,
  formatCurrencyExact,
  isAbbreviatedCurrency,
} from "@/lib/utils";

interface AmountWithTooltipProps {
  value: number | null | undefined;
  currency?: string;
  display?: ReactNode;
  className?: string;
  testId?: string;
}

export function AmountWithTooltip({
  value,
  currency = "INR",
  display,
  className,
  testId,
}: AmountWithTooltipProps) {
  const { privacyMode } = usePrivacy();
  const visible = display ?? formatCurrency(value, currency);
  const visiblyAbbreviated = display == null
    ? isAbbreviatedCurrency(value, currency)
    : typeof display === "string" && /(?:\bCr\b|\bL\b|[BMK])$/.test(display.trim());
  const base = (
    <span className={className} data-testid={testId} data-private>
      {visible}
    </span>
  );

  if (privacyMode || !visiblyAbbreviated) return base;

  const exact = formatCurrencyExact(value, currency);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn("inline-flex cursor-help rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1", className)}
          tabIndex={0}
          aria-label={`${String(visible)}; exact value ${exact}`}
          data-testid={testId}
          data-private
        >
          {visible}
        </span>
      </TooltipTrigger>
      <TooltipContent data-private>
        <span className="font-mono tabular-nums">{exact}</span>
      </TooltipContent>
    </Tooltip>
  );
}
