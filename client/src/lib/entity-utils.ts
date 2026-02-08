const SHORT_NAMES: Record<string, string> = {
  "Cellular Family Trust": "Cellular",
  "Cosmos Family Trust": "Cosmos",
  "Cabernet Trading and Advisors LLP": "Cabernet",
  "Astec Crop Care Pvt Ltd": "Astec Crop Care",
  "Ashok Hiremath": "AH",
  "Chitra Hiremath": "CH",
};

export function entityShortName(name?: string | null): string {
  if (!name) return "";
  return SHORT_NAMES[name] || name;
}
