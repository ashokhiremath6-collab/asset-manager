const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIsoDate(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return NaN;
  const match = ISO_DATE.exec(value);
  if (!match) return NaN;
  const [year, month, day] = match.slice(1).map(Number);
  const date = Date.UTC(year, month - 1, day);
  const parsed = new Date(date);
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day ? date : NaN;
}

const NONNEGATIVE_FIELDS = ["premiumAmount", "sumAssured", "currentValue", "units", "nav", "fundValue"] as const;
const PURPOSES = new Set(["PROTECTION", "INVESTMENT"]);
const CATEGORIES = new Set(["CARS", "HOME", "MEDICLAIM", "TRAVEL", "OTHER"]);

export function insurancePolicyValidationError(body: Record<string, unknown>): string | null {
  if (body.premiumPaidYears !== undefined && body.premiumPaidYears !== null &&
    (!Number.isInteger(body.premiumPaidYears) || Number(body.premiumPaidYears) < 1 || Number(body.premiumPaidYears) > 150)) {
    return "premiumPaidYears must be a whole number between 1 and 150";
  }
  for (const field of ["premiumCurrency", "sumInsuredCurrency"]) {
    if (body[field] !== undefined && body[field] !== "INR" && body[field] !== "USD") {
      return `${field} must be INR or USD`;
    }
  }
  const start = parseIsoDate(body.startDate);
  const endValue = body.endDate ?? body.maturityDate;
  const end = parseIsoDate(endValue);
  if (Number.isNaN(start)) return "Start date must be a valid YYYY-MM-DD date";
  if (Number.isNaN(end)) return "Policy end date must be a valid YYYY-MM-DD date";
  if (start != null && end != null && end < start) return "Policy end date must be on or after start date";
  for (const field of NONNEGATIVE_FIELDS) {
    const value = body[field];
    if (value != null && value !== "" && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
      return `${field} must be a nonnegative number`;
    }
  }
  if (body.purpose != null && (typeof body.purpose !== "string" || !PURPOSES.has(body.purpose))) {
    return "purpose must be PROTECTION or INVESTMENT";
  }
  if (
    body.purpose === "INVESTMENT" &&
    typeof body.fundValue !== "number" &&
    typeof body.currentValue !== "number"
  ) return "Current fund or surrender value is required for an investment policy";
  if (body.category != null && (typeof body.category !== "string" || !CATEGORIES.has(body.category))) {
    return "category must be CARS, HOME, MEDICLAIM, TRAVEL, or OTHER";
  }
  if (body.entityId != null && typeof body.entityId !== "string") return "entityId must be a string or null";
  return null;
}

export function insurancePolicyCreateValidationError(body: Record<string, unknown>): string | null {
  const baseError = insurancePolicyValidationError(body);
  if (baseError) return baseError;
  for (const [field, label] of [
    ["policyName", "Policy name"],
    ["policyNumber", "Policy number"],
    ["insurer", "Insurer"],
    ["description", "Covered item description"],
    ["startDate", "Start date"],
    ["endDate", "Policy end date"],
  ] as const) {
    if (typeof body[field] !== "string" || !body[field].trim()) return `${label} is required`;
  }
  if (typeof body.premiumAmount !== "number" || !Number.isFinite(body.premiumAmount)) return "Annual premium paid is required";
  if (typeof body.sumAssured !== "number" || !Number.isFinite(body.sumAssured)) return "Sum insured is required";
  if (!PURPOSES.has(String(body.purpose || ""))) return "Policy purpose is required";
  return null;
}

export function detectedInsuranceDocumentMime(data: Buffer): string | null {
  if (data.length >= 5 && data.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.length >= 12 && data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}