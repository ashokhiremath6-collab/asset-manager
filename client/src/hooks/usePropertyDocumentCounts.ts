import { useQuery } from "@tanstack/react-query";

export const propertyDocumentCountsKey = ["/api/real-estate/document-counts"];

export function propertyDocumentsLabel(count?: number) {
  return count == null ? "Documents (—)" : `Documents (${count})`;
}

export function usePropertyDocumentCounts() {
  return useQuery<Record<string, number>>({
    queryKey: propertyDocumentCountsKey,
    queryFn: async () => {
      const response = await fetch(propertyDocumentCountsKey[0], { credentials: "include" });
      if (!response.ok) throw new Error("Document counts unavailable");
      return response.json();
    },
    refetchInterval: 60_000,
  });
}
