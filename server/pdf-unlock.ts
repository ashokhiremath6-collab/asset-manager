/**
 * Central helper for password-protected statement PDFs.
 *
 * Statements from Indian brokers/RTAs are commonly encrypted with the
 * investor's PAN as the password. We store PANs on entities and, when an
 * encrypted PDF arrives on any upload route, try the explicitly provided
 * password first, then every tenant entity PAN (upper- and lower-case).
 *
 * On success the ORIGINAL buffer is replaced with a fully decrypted PDF
 * (via qpdf), so every downstream consumer — pdf-parse, pdfjs, pdftoppm
 * rasterization, and attachment storage — works with a plain PDF.
 */
import { spawn } from "child_process";
import { mkdtemp, rm, writeFile, readFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { storage } from "./storage";

function runQpdf(args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn("qpdf", args);
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("error", reject);
    proc.on("close", (code) => resolve({ code: code ?? 1, stderr }));
  });
}

export function isPdfUpload(originalname?: unknown, mimetype?: unknown): boolean {
  return (
    (typeof originalname === "string" && originalname.toLowerCase().endsWith(".pdf")) ||
    mimetype === "application/pdf"
  );
}

/**
 * Candidate passwords for a tenant, deduped:
 * - entity PANs (upper/lower case)
 * - entity dates of birth in the common statement-password formats
 *   (DDMMYYYY, DD-MM-YYYY, DD/MM/YYYY, YYYYMMDD, DDMMYY)
 * - PAN+DOB combos some issuers use (e.g. first 4 of PAN + DDMMYYYY)
 */
export async function getTenantPanPasswords(tenantId: string): Promise<string[]> {
  const entities = await storage.getEntities(undefined, tenantId);
  const out = new Set<string>();
  for (const e of entities) {
    const pan = (e.panNumber || "").trim();
    if (pan) {
      out.add(pan.toUpperCase());
      out.add(pan.toLowerCase());
      out.add(pan);
    }
    const dob = ((e as any).dateOfBirth || "").trim(); // stored as YYYY-MM-DD
    const m = dob.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      const [, yyyy, mm, dd] = m;
      const variants = [
        `${dd}${mm}${yyyy}`,
        `${dd}-${mm}-${yyyy}`,
        `${dd}/${mm}/${yyyy}`,
        `${yyyy}${mm}${dd}`,
        `${dd}${mm}${yyyy.slice(-2)}`,
      ];
      for (const v of variants) out.add(v);
      if (pan) {
        out.add(`${pan.toUpperCase().slice(0, 4)}${dd}${mm}${yyyy}`); // e.g. CAMS/KFintech style
        out.add(`${pan.toUpperCase()}${dd}${mm}${yyyy}`);
      }
    }
  }
  return Array.from(out);
}

/**
 * If the buffer is an encrypted PDF, return a decrypted copy; otherwise return
 * the buffer unchanged. Tries `explicitPassword` first, then tenant PANs.
 * Throws `{ code: "PASSWORD_REQUIRED", message }` when nothing unlocks it.
 */
export async function unlockPdfIfNeeded(
  buffer: Buffer,
  tenantId: string,
  explicitPassword?: string,
): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "pdf-unlock-"));
  const inPath = path.join(dir, "in.pdf");
  const outPath = path.join(dir, "out.pdf");
  try {
    await writeFile(inPath, buffer);

    // qpdf --is-encrypted: exit 0 = encrypted, 2 = not encrypted
    const enc = await runQpdf(["--is-encrypted", inPath]);
    if (enc.code !== 0) return buffer; // not encrypted (or unreadable — let parsers report that)

    const candidates: string[] = [];
    if (explicitPassword?.trim()) candidates.push(explicitPassword.trim());
    candidates.push(...(await getTenantPanPasswords(tenantId)));
    // Some PDFs are "encrypted" with an empty user password — openable without one.
    candidates.push("");

    for (const pw of candidates) {
      const res = await runQpdf([`--password=${pw}`, "--decrypt", inPath, outPath]);
      // 0 = success; 3 = success with warnings (still wrote output)
      if (res.code === 0 || res.code === 3) {
        const unlocked = await readFile(outPath);
        if (unlocked.length > 0) {
          console.log(`[pdf-unlock] decrypted PDF using ${pw === explicitPassword?.trim() ? "provided password" : pw === "" ? "empty password" : "a stored entity PAN"}`);
          return unlocked;
        }
      }
    }

    throw {
      code: "PASSWORD_REQUIRED",
      message:
        "This PDF is password-protected and none of the stored entity PANs opened it. Enter the password, or add the correct PAN under Settings → Entities.",
    };
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
