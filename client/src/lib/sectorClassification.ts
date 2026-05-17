export type FinancialSectorType = "NBFC" | "BANK" | "OTHER";

const BANK_KEYWORDS = [
  "bank", "small finance bank", "banking",
];

const NBFC_KEYWORDS = [
  "finance", "financial services", "nbfc", "housing finance",
  "capital", "credit", "microfinance", "investment and finance",
  "lending", "fincorp", "finserv",
];

function normalize(s: string): string {
  return s.toLowerCase().trim();
}

export function classifyFinancialSector(
  companyName: string = "",
  ticker?: string,
  sector?: string,
  industry?: string,
): FinancialSectorType {
  const haystack = [companyName, sector ?? "", industry ?? ""]
    .map(normalize)
    .join(" ");

  if (BANK_KEYWORDS.some(kw => haystack.includes(kw))) return "BANK";
  if (NBFC_KEYWORDS.some(kw => haystack.includes(kw))) return "NBFC";
  return "OTHER";
}

export function sectorModelLabel(type: FinancialSectorType): string {
  if (type === "BANK") return "Sector model: BANK";
  if (type === "NBFC") return "Sector model: NBFC";
  return "Sector model: Generic EPS model";
}
