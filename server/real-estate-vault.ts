import path from "node:path";
import { detectedInsuranceDocumentMime } from "./insurance-policy-validation";

export const REAL_ESTATE_DOCUMENT_CATEGORIES = ["PURCHASE_DEED", "TITLE_PAPERS", "SALE_DEED", "OTHER"] as const;
export type RealEstateDocumentCategory = typeof REAL_ESTATE_DOCUMENT_CATEGORIES[number];

const allowedExtensions: Record<string, Set<string>> = {
  "application/pdf": new Set([".pdf"]),
  "image/jpeg": new Set([".jpg", ".jpeg"]),
  "image/png": new Set([".png"]),
  "image/webp": new Set([".webp"]),
};

export function detectedRealEstateDocumentMime(buffer: Buffer, fileName: string): string | null {
  const mimeType = detectedInsuranceDocumentMime(buffer);
  if (!mimeType) return null;
  const extension = path.extname(fileName || "").toLowerCase();
  return allowedExtensions[mimeType]?.has(extension) ? mimeType : null;
}