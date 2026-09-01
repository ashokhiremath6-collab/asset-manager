import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type AssetDatePickerProps = {
  value: string;
  onValueChange: (value: string) => void;
  maxDate?: string;
  minDate?: string;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
  align?: "start" | "center" | "end";
};

function isoToLocalDate(value: string | null): Date | undefined {
  if (!value) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day, 12);
}

function localDateToIso(value: Date): string {
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0"),
  ].join("-");
}

export function AssetDatePicker({
  value,
  onValueChange,
  maxDate,
  minDate = "1950-01-01",
  className,
  "aria-label": ariaLabel = "Choose date",
  "data-testid": testId,
  align = "end",
}: AssetDatePickerProps) {
  const [open, setOpen] = useState(false);
  const selectedIso = assetDateToIso(value);
  const selected = isoToLocalDate(selectedIso);
  const earliest = isoToLocalDate(minDate);
  const latest = isoToLocalDate(maxDate || "");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={ariaLabel}
          data-testid={testId}
          className={cn(
            "justify-between gap-2 bg-background px-3 font-normal tabular-nums",
            className,
          )}
        >
          <span>{selectedIso ? formatAssetDate(selectedIso) : "Select date"}</span>
          <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align={align}>
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected || latest}
          startMonth={earliest}
          endMonth={latest}
          captionLayout="dropdown"
          disabled={{
            before: earliest,
            after: latest,
          }}
          onSelect={(date) => {
            if (!date) return;
            onValueChange(formatAssetDate(localDateToIso(date)));
            setOpen(false);
          }}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}