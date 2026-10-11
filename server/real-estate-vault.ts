import path from "node:path";
import { detectedInsuranceDocumentMime } from "./insurance-policy-validation";
import type { RealEstateDocument } from "@shared/schema";
import { normalizePropertyCloudUrl, PROPERTY_CLOUD_LINK_MIME, type PropertyVaultDocument } from "@shared/property-cloud-link";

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

export function propertyCloudLinkContent(url: unknown, title: string | null | undefined) {
  if (!title?.trim()) throw new Error("Enter a document name for the cloud link");
  const fileData = Buffer.from(normalizePropertyCloudUrl(url), "utf8");
  return {
    fileName: title.trim().replace(/[\r\n"]/g, "_").slice(0, 255),
    mimeType: PROPERTY_CLOUD_LINK_MIME,
    fileSize: fileData.length,
    fileData,
  };
}

export function propertyDocumentMetadata(document: RealEstateDocument): PropertyVaultDocument {
  const { fileData, ...metadata } = document;
  return {
    ...metadata,
    externalUrl: document.mimeType === PROPERTY_CLOUD_LINK_MIME
      ? normalizePropertyCloudUrl(fileData.toString("utf8")) : null,
  };
}