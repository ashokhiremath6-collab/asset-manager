import type { RealEstateDocument } from "./schema";

/** A URI reference, not the cloud file itself, is stored in the existing vault. */
export const PROPERTY_CLOUD_LINK_MIME = "text/uri-list";
export type PropertyVaultDocument = Omit<RealEstateDocument, "fileData"> & {
  externalUrl: string | null;
};

export function normalizePropertyCloudUrl(value: unknown): string {
  if (typeof value !== "string" || value.trim().length > 8192 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error("Enter a valid HTTPS cloud document link");
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Enter a valid HTTPS cloud document link");
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" || url.username || url.password ||
    !host.includes(".") || host.includes(":") ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    /(^|\.)localhost$|\.local$|\.internal$/.test(host) ||
    (url.port && url.port !== "443")
  ) {
    throw new Error("Use an HTTPS cloud link without a password or local network address");
  }
  return url.href;
}
