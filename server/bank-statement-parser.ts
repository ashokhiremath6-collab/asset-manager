import { openai } from "./replit_integrations/image/client";
import { OPENAI_DEFAULT_MODEL } from "./ai-models";
import { spawnSync } from "child_process";
import { readFileSync, readdirSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { runStatementReadWithDeadline, isStatementReadingTimeout, type StatementReadBudget } from "./statement-reading-deadline";
import { maskedBankIdentifierSuffix } from "@shared/bank-statement-review";
import { STATEMENT_RECOGNITION_GUIDANCE } from "@shared/statement-recognition-guidance";
import { bankStatementTextWindow, readClassicBankSummary } from "./bank-summary-evidence";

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

const PROMPT = `${STATEMENT_RECOGNITION_GUIDANCE}
Extract account-level data from this bank account statement only. If the document type is uncertain, use documentType "non_bank_statement" but retain independently readable bank-account fields for user review. Never turn investment values into bank balances. Never invent a value.
Return strict JSON:
{"bankName":string|null,"accountHolder":string|null,"accountNumber":string|null,"crn":string|null,"accountType":string|null,"currency":string|null,"statementStartDate":"YYYY-MM-DD"|null,"statementEndDate":"YYYY-MM-DD"|null,"balanceDate":"YYYY-MM-DD"|null,"latestBalance":number|null,"documentType":string|null}
latestBalance is the signed closing/current balance in ordinary currency units, not credits/debits or an available limit. Prefer the final statement summary and its statement-end date, never an intermediate transaction's running balance. Preserve a negative sign for an overdraft or negative closing balance. Dates must be ISO YYYY-MM-DD.`;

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
  if (extracted.documentType === "non_bank_statement")
    warnings.push("The document type is uncertain. Readable account fields are retained; confirm this is the selected bank account's statement before saving.");
  if (!extracted.balanceDate) warnings.push("Balance date was not found; review before confirming.");
  if ((!extracted.accountNumber || maskedBankIdentifierSuffix(extracted.accountNumber)) &&
      (!extracted.crn || maskedBankIdentifierSuffix(extracted.crn))) {
    warnings.push("No full account number or CRN was read. Verify the existing account before saving.");
  }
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

async function askText(text: string, budget: StatementReadBudget): Promise<any> {
  const result = await openai.chat.completions.create({
    model: OPENAI_DEFAULT_MODEL,
    messages: [{ role: "system", content: "Return strict JSON only." }, { role: "user", content: `${PROMPT}\n\nSTATEMENT TEXT:\n${bankStatementTextWindow(text)}` }],
    response_format: { type: "json_object" },
  }, budget.requestOptions());
  budget.check();
  return JSON.parse(result.choices[0]?.message?.content || "{}");
}

async function askVision(images: Buffer[], budget: StatementReadBudget, mimeType = "image/png"): Promise<any> {
  const content: any[] = [{ type: "text", text: PROMPT }];
  for (const image of images) content.push({ type: "image_url", image_url: { url: `data:${mimeType};base64,${image.toString("base64")}`, detail: "high" } });
  const result = await openai.chat.completions.create({ model: OPENAI_DEFAULT_MODEL, messages: [{ role: "user", content }], max_completion_tokens: 1024 }, budget.requestOptions());
  budget.check();
  const match = (result.choices[0]?.message?.content || "").match(/\{[\s\S]*\}/);
  return match ? JSON.parse(match[0]) : {};
}

export async function parseBankStatement(buffer: Buffer, mimeType: string, originalName = "", options?: { budgetMs?: number }): Promise<BankStatementParseResult> {
  return runStatementReadWithDeadline(budget => parseBankWithinDeadline(buffer, mimeType, originalName, budget), options?.budgetMs);
}

export function mergeBankStatementEvidence(first: BankStatementParseResult, next: BankStatementParseResult): BankStatementParseResult {
  const extracted = { ...first.extracted };
  const warnings = [...first.warnings, ...next.warnings];
  for (const key of Object.keys(extracted) as Array<keyof BankStatementExtracted>) {
    const oldValue = extracted[key], newValue = next.extracted[key];
    if (oldValue == null) (extracted as any)[key] = newValue;
    else if (newValue != null && key !== "documentType" && String(oldValue) !== String(newValue)) {
      warnings.push(`Text and visual readings differ for ${key}: ${oldValue} versus ${newValue}. Check the source and confirm the field below.`);
      if (key === "latestBalance" || key === "balanceDate") (extracted as any)[key] = null;
    }
  }
  const resolved = new Set<string>();
  if (extracted.balanceDate) resolved.add("Balance date was not found; review before confirming.");
  if (extracted.latestBalance != null) resolved.add("Closing balance could not be validated.");
  if (extracted.currency) resolved.add("Currency could not be validated; enter its three-letter code.");
  if ((extracted.accountNumber && !maskedBankIdentifierSuffix(extracted.accountNumber)) ||
      (extracted.crn && !maskedBankIdentifierSuffix(extracted.crn)))
    resolved.add("No full account number or CRN was read. Verify the existing account before saving.");
  return { extracted, warnings: [...new Set(warnings)].filter(warning => !resolved.has(warning)) };
}

async function parseBankWithinDeadline(buffer: Buffer, mimeType: string, originalName: string, budget: StatementReadBudget): Promise<BankStatementParseResult> {
  const isPdf = mimeType === "application/pdf" || /\.pdf$/i.test(originalName);
  const isImage = mimeType.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(originalName);
  if (!isPdf && !isImage) throw new Error("Unsupported file type. Upload a PDF or image.");
  let readable: BankStatementParseResult | null = null;
  try {
    if (isImage) return normalizeBankStatementExtraction(await askVision([buffer], budget, mimeType.startsWith("image/") ? mimeType : "image/png"));
    let text = "";
    try {
      const { PDFParse } = await import("pdf-parse");
      const parsed = await new PDFParse({ data: buffer }).getText();
      text = parsed?.text || "";
    } catch { /* fall through to vision */ }
    if (text.trim()) {
      const summary = readClassicBankSummary(text);
      if (summary) readable = normalizeBankStatementExtraction(summary);
      const parsed = await askText(text, budget);
      // Verified printed summary owns financial fields; AI supplies only
      // ancillary identity details, never a conflicting running balance/date.
      const normalized = normalizeBankStatementExtraction({ ...parsed, ...summary });
      readable = normalized;
      if (normalized.extracted.documentType !== "non_bank_statement" &&
          normalized.extracted.latestBalance != null && normalized.extracted.balanceDate) return normalized;
    }
    budget.check();
    const images = pdfPages(buffer);
    budget.check();
    if (!images.length) return { extracted: readable?.extracted ?? empty(),
      warnings: [...(readable?.warnings ?? []), "Visual reading could not complete. Readable fields are retained; confirm the missing details against the source."] };
    const visual = normalizeBankStatementExtraction(await askVision(images, budget));
    return readable ? mergeBankStatementEvidence(readable, visual) : visual;
  } catch (error) {
    if (isStatementReadingTimeout(error) || budget.signal.aborted) throw error;
    budget.check();
    // Never include extracted values in diagnostic output.
    return { extracted: readable?.extracted ?? empty(),
      warnings: [...(readable?.warnings ?? []), "Automatic reading could not complete. Readable fields are retained; check the source and confirm the missing details below."] };
  }
}