import path from "path";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { spawn } from "child_process";

export const CAS_STATEMENT_MAX_BYTES = 20 * 1024 * 1024;

export function isStrictIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

export function casStatementDateToIso(value: unknown): string | null {
  if (isStrictIsoDate(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!match) return null;
  const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
    .indexOf(match[2].toLowerCase()) + 1;
  if (!month) return null;
  const iso = `${match[3]}-${String(month).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  return isStrictIsoDate(iso) ? iso : null;
}

export function isSafePdf(buffer: Buffer): boolean {
  if (!buffer.length || buffer.length > CAS_STATEMENT_MAX_BYTES) return false;
  const header = buffer.subarray(0, Math.min(buffer.length, 1024)).toString("latin1");
  const firstNonWhitespace = header.search(/\S/);
  if (firstNonWhitespace < 0 || !header.startsWith("%PDF-", firstNonWhitespace)) return false;
  const tail = buffer.subarray(Math.max(0, buffer.length - 4096)).toString("latin1");
  return /%%EOF[\s\0]*$/.test(tail);
}

/** Bounded qpdf structural validation without rewriting the uploaded bytes. */
export async function isStructurallyValidPdf(buffer: Buffer): Promise<boolean> {
  if (!isSafePdf(buffer)) return false;
  const dir = await mkdtemp(path.join(tmpdir(), "cas-vault-check-"));
  const file = path.join(dir, "source.pdf");
  const qpdf = (args: string[]) => new Promise<number>((resolve) => {
    const child = spawn("qpdf", args, { stdio: "ignore" });
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(code);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(1);
    }, 15_000);
    child.on("error", () => finish(1));
    child.on("close", code => finish(code ?? 1));
  });
  try {
    await writeFile(file, buffer);
    const checkCode = await qpdf(["--check", file]);
    if (checkCode === 0 || checkCode === 3) return true; // valid with warnings
    // Password-protected PDFs are structurally valid source evidence and will
    // subsequently be unlocked for parsing; --check needs their password.
    return await qpdf(["--is-encrypted", file]) === 0;
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export function safeCasFileName(value: unknown): string {
  return path.basename(typeof value === "string" && value ? value : "mf-cas-statement.pdf")
    .replace(/[\r\n"]/g, "_")
    .slice(0, 255);
}