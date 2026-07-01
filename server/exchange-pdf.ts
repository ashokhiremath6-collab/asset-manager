// SSRF-safe fetching of PDFs hosted on Indian exchange sites (BSE/NSE).
// Used by the concall PDF proxy (in-app viewer) and the Claude summary feature.
// BSE serves concall documents behind AnnPdfOpen.aspx which 302-redirects to the
// actual file; we follow redirects manually and revalidate every hop against the
// host allowlist so a crafted URL cannot redirect us to an internal/other host.

const ALLOWED_HOSTS = new Set([
  "www.bseindia.com", "bseindia.com",
  "www.nseindia.com", "nseindia.com",
]);

// Concall transcripts are typically <5MB; cap well above that to guard memory.
const MAX_PDF_BYTES = 40 * 1024 * 1024;

export function validateExchangeUrl(u: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) return null;
  return parsed;
}

export async function fetchExchangePdf(rawUrl: string): Promise<Buffer> {
  const first = validateExchangeUrl(rawUrl);
  if (!first) throw Object.assign(new Error("URL not allowed"), { code: "URL_NOT_ALLOWED" });
  let current: URL = first;

  let upstream: Response | null = null;
  for (let hop = 0; hop < 5; hop++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    let r: Response;
    try {
      r = await fetch(current.toString(), {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Accept: "application/pdf,*/*",
          Referer: `${current.protocol}//${current.hostname}/`,
        },
        redirect: "manual",
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get("location");
      const next: URL | null = loc ? validateExchangeUrl(new URL(loc, current).toString()) : null;
      if (!next) throw Object.assign(new Error("Redirect not allowed"), { code: "REDIRECT_NOT_ALLOWED" });
      current = next;
      continue;
    }
    upstream = r;
    break;
  }
  if (!upstream || !upstream.ok) throw Object.assign(new Error("Failed to fetch PDF"), { code: "FETCH_FAILED" });

  // Cap the download to guard against memory pressure from an oversized (or
  // maliciously large) allowlisted file. Reject early on Content-Length, and
  // also enforce the limit while streaming for chunked responses.
  const declared = Number(upstream.headers.get("content-length") || "0");
  if (declared > MAX_PDF_BYTES) throw Object.assign(new Error("PDF too large"), { code: "TOO_LARGE" });

  let buf: Buffer;
  if (upstream.body) {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of upstream.body as any) {
      const b = Buffer.from(chunk);
      total += b.length;
      if (total > MAX_PDF_BYTES) throw Object.assign(new Error("PDF too large"), { code: "TOO_LARGE" });
      chunks.push(b);
    }
    buf = Buffer.concat(chunks);
  } else {
    buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > MAX_PDF_BYTES) throw Object.assign(new Error("PDF too large"), { code: "TOO_LARGE" });
  }
  // Verify it's actually a PDF (content-type or %PDF magic bytes) so we never
  // serve/parse an HTML error/login page under an application/pdf content type.
  const ct = (upstream.headers.get("content-type") || "").toLowerCase();
  const isPdf = ct.includes("application/pdf") || buf.subarray(0, 5).toString("latin1") === "%PDF-";
  if (!isPdf) throw Object.assign(new Error("Upstream did not return a PDF"), { code: "NOT_PDF" });
  return buf;
}
