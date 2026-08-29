import type { ComponentProps } from "react";
import { assetDateToIso, formatAssetDate } from "@shared/asset-date";
import { Input } from "@/components/ui/input";

type AssetDateInputProps = Omit<ComponentProps<typeof Input>, "type" | "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
};

/**
 * Keeps the user's exact text while focused. Formatting a controlled value on
 * every keystroke makes a partial edit such as "2-08-26" snap back to
 * "02-08-26", moving the caret before the user can finish typing "27".
 */
export function AssetDateInput({
  value,
  onValueChange,
  onBlur,
  placeholder = "DD-MM-YY",
  ...props
}: AssetDateInputProps) {
  return (
    <Input
      {...props}
      type="text"
      placeholder={placeholder}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
      onBlur={(event) => {
        const iso = assetDateToIso(event.target.value);
        if (iso) onValueChange(formatAssetDate(iso));
        onBlur?.(event);
      }}
    />
  );
}