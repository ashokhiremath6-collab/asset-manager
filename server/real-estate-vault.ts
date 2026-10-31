import path from "node:path";
import multer from "multer";
import type { RequestHandler } from "express";
import { PROPERTY_DOCUMENT_MAX_BYTES, PROPERTY_DOCUMENT_SIZE_ERROR } from "@shared/property-document-limits";
import { detectedInsuranceDocumentMime } from "./insurance-policy-validation";
import type { RealEstateDocument } from "@shared/schema";
import { normalizePropertyCloudUrl, PROPERTY_CLOUD_LINK_MIME, type PropertyVaultDocument } from "@shared/property-cloud-link";

export const REAL_ESTATE_DOCUMENT_CATEGORIES = ["PURCHASE_DEED", "TITLE_PAPERS", "SALE_DEED", "OTHER"] as const;
export type RealEstateDocumentCategory = typeof REAL_ESTATE_DOCUMENT_CATEGORIES[number];

const propertyDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PROPERTY_DOCUMENT_MAX_BYTES, files: 1 },
});

export const receiveRealEstateDocument: RequestHandler = (req, res, next) => {
  propertyDocumentUpload.single("document")(req, res, (error: any) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ message: PROPERTY_DOCUMENT_SIZE_ERROR });
    }
    return res.status(400).json({ message: error.message || "Invalid document upload" });
  });
};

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