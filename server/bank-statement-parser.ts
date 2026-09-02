import { openai } from "./replit_integrations/image/client";
import { spawnSync } from "child_process";
import { readFileSync, readdirSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

export type BankStatementExtracted = {
  bankName: string | null;
  accountHolder: string | null;
  accountNumber: string | null;
  crn: string | null;
  accountType: string | null;
  currency: string | null;
  statementStartDate: string | null;
  statementEndDate: string | null;
  balanceDate: string | null;
  latestBalance: number | null;
  documentType: string | null;
};

export type BankStatementParseResult = { extracted: BankStatementExtracted; warnings: string[] };

const empty = (): BankStatementExtracted => ({
  bankName: null, accountHolder: null, accountNumber: null, crn: null, accountType: null,
  currency: null, statementStartDate: null, statementEndDate: null, balanceDate: null,
  latestBalance: null, documentType: null,
});

const PROMPT = `Extract account-level data from this bank account statement only. If it is not a bank statement, set documentType to "non_bank_statement" and all other values null. Never invent a value.
Return strict JSON:
{"bankName":string|null,"accountHolder":string|null,"accountNumber":string|null,"crn":string|null,"accountType":string|null,"currency":string|null,"statementStartDate":"YYYY-MM-DD"|null,"statementEndDate":"YYYY-MM-DD"|null,"balanceDate":"YYYY-MM-DD"|null,"latestBalance":number|null,"documentType":string|null}
latestBalance is the signed closing/current balance in ordinary currency units, not credits/debits or an available limit. Preserve a negative sign for an overdraft or negative closing balance. Dates must be ISO YYYY-MM-DD.`;

function validDate(value: unknown): string | null {
  const s = typeof value === "string" ? value.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const parsed = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === s ? s : null;
}

function normalizeCurrency(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!raw) return null;
  const aliases: Record<string, string> = {
    "INDIAN RUPEE": "INR",
    "INDIAN RUPEES": "INR",
    "RUPEE": "INR",
    "RUPEES": "INR",
    "RS": "INR",
    "US DOLLAR": "USD",
    "US DOLLARS": "USD",
    "SINGAPORE DOLLAR": "SGD",
    "SINGAPORE DOLLARS": "SGD",
    "POUND STERLING": "GBP",
    "EURO": "EUR",
    "EUROS": "EUR",
  };
  return aliases[raw] || (/^[A-Z]{3}$/.test(raw) ? raw : null);
}

export function normalizeBankStatementExtraction(raw: any): BankStatementParseResult {
  const warnings: string[] = [];
  const value = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : null;
  const rawBalance = String(raw?.latestBalance ?? "").replace(/[^0-9.-]/g, "");
  const balance = typeof raw?.latestBalance === "number"
    ? raw.latestBalance
    : rawBalance && /\d/.test(rawBalance) ? Number(rawBalance) : Number.NaN;
  const extracted: BankStatementExtracted = {
    bankName: value(raw?.bankName),
    accountHolder: value(raw?.accountHolder),
    accountNumber: value(raw?.accountNumber),
    crn: value(raw?.crn),
    accountType: value(raw?.accountType),
    currency: normalizeCurrency(raw?.currency),
    statementStartDate: validDate(raw?.statementStartDate),
    statementEndDate: validDate(raw?.statementEndDate),
    balanceDate: validDate(raw?.balanceDate),
    latestBalance: Number.isFinite(balance) ? balance : null,
    documentType: value(raw?.documentType),
  };
  if (raw?.latestBalance != null && extracted.latestBalance == null) warnings.push("Closing balance could not be validated.");
  if (raw?.currency != null && extracted.currency == null) warnings.push("Currency could not be validated; enter its three-letter code.");
  if (!extracted.balanceDate) warnings.push("Balance date was not found; review before confirming.");
  if (!extracted.accountNumber && !extracted.crn) warnings.push("No exact account identifier was found; a new account may be required.");
  return { extracted, warnings };
}

function pdfPages(buffer: Buffer): Buffer[] {
  const id = `bank-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const input = join(tmpdir(), `${id}.pdf`);
  const output = join(tmpdir(), id);
  try {
    writeFileSync(input, buffer);
    const rendered = spawnSync("pdftoppm", ["-r", "150", "-f", "1", "-l", "2", "-png", input, output], { timeout: 30_000 });
    if (rendered.status !== 0) return [];
    return readdirSync(tmpdir())
      .filter((file) => file.startsWith(`${id}-`) && file.endsWith(".png"))
      .sort()
      .slice(0, 2)
      .map((file) => readFileSync(join(tmpdir(), file)));
  } finally {
    try {
      for (const file of readdirSync(tmpdir())) {
        if (file.startsWith(`${id}-`) && file.endsWith(".png")) {
          try { unlinkSync(join(tmpdir(), file)); } catch { /* best-effort cleanup */ }
        }
      }
    } catch { /* temporary directory could not be enumerated */ }
    try { unlinkSync(input); } catch { /* temporary file already removed */ }
  }
}

async function askText(text: string): Promise<any> {
  const result = await openai.chat.completions.create({
    model: "gpt-5",
    messages: [{ role: "system", content: "Return strict JSON only." }, { role: "user", content: `${PROMPT}\n\nSTATEMENT TEXT:\n${text.slice(0, 24000)}` }],
    response_format: { type: "json_object" },
  });
  return JSON.parse(result.choices[0]?.message?.content || "{}");
}

async function askVision(images: Buffer[], mimeType = "image/png"): Promise<any> {
  const content: any[] = [{ type: "text", text: PROMPT }];
  for (const image of images) content.push({ type: "image_url", image_url: { url: `data:${mimeType};base64,${image.toString("base64")}`, detail: "high" } });
  const result = await openai.chat.completions.create({ model: "gpt-5", messages: [{ role: "user", content }], max_completion_tokens: 1024 });
  const match = (result.choices[0]?.message?.content || "").match(/\{[\s\S]*\}/);
  return match ? JSON.parse(match[0]) : {};
}

export async function parseBankStatement(buffer: Buffer, mimeType: string, originalName = ""): Promise<BankStatementParseResult> {
  const isPdf = mimeType === "application/pdf" || /\.pdf$/i.test(originalName);
  const isImage = mimeType.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(originalName);
  if (!isPdf && !isImage) throw new Error("Unsupported file type. Upload a PDF or image.");
  try {
    if (isImage) return normalizeBankStatementExtraction(await askVision([buffer], mimeType.startsWith("image/") ? mimeType : "image/png"));
    let text = "";
    try {
      const { PDFParse } = await import("pdf-parse");
      const parsed = await new PDFParse({ data: buffer }).getText();
      text = parsed?.text || "";
    } catch { /* fall through to vision */ }
    if (text.trim()) {
      const parsed = await askText(text);
      const normalized = normalizeBankStatementExtraction(parsed);
      if (normalized.extracted.documentType !== "non_bank_statement" && normalized.extracted.latestBalance != null) return normalized;
    }
    const images = pdfPages(buffer);
    if (!images.length) return { extracted: empty(), warnings: ["Could not read the statement. Upload a text PDF or clearer image."] };
    return normalizeBankStatementExtraction(await askVision(images));
  } catch {
    // Never include extracted values in diagnostic output.
    return { extracted: empty(), warnings: ["Could not extract a bank statement. Please review the file and try again."] };
  }
}