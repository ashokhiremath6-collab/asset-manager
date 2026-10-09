import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { assetDateToIso } from "@shared/asset-date";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

export function PrivateEquityEntryDate({ id, name, date }: {
  id: string; name: string; date?: string | null;
}) {
  const savedDate = date ? assetDateToIso(date) || "" : "";
  const [value, setValue] = useState(savedDate);
  useEffect(() => setValue(savedDate), [savedDate]);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: async (latestEntryDate: string) => {
      const url = `/api/holding-corrections/private_equity/${encodeURIComponent(id)}`;
      const current = await (await apiRequest("GET", url)).json();
      await apiRequest("POST", url, {
        expectedVersion: current.version,
        reason: "User updated the latest entry date",
        changes: { latestEntryDate: latestEntryDate || null },
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["private-equity"] });
      toast({ title: "Latest entry date saved" });
    },
    onError: (error: Error) => {
      setValue(savedDate);
      toast({ title: "Date not saved", description: error.message, variant: "destructive" });
    },
  });
  return (
    <Input
      type="date"
      aria-label={`Latest entry date for ${name}`}
      data-testid={`input-pe-entry-date-${id}`}
      className="h-8 w-[140px] ml-auto text-xs"
      value={value}
      disabled={save.isPending}
      onClick={event => event.stopPropagation()}
      onChange={event => setValue(event.target.value)}
      onBlur={() => { if (value !== savedDate && !save.isPending) save.mutate(value); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}
