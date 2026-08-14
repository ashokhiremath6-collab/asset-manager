import { PDFParse } from "pdf-parse";
import { openai } from "./replit_integrations/image/client";

export interface ContractNoteTrade {
  name: string;          // company / security name
  symbol: string | null; // NSE/BSE symbol if visible
  action: "BUY" | "SELL";
  quantity: number;
  price: number;         // per-share trade price
  netAmount: number;     // net amount for this line incl. proportional charges
}

export interface ContractNoteParseResult {
  broker: string | null;
  noteNumber: string | null;
  tradeDate: string | null; // ISO YYYY-MM-DD
  clientName: string | null;
  trades: ContractNoteTrade[];
  warnings: string[];
}

const PROMPT = `You are a financial data extraction expert. You are given the raw text of an Indian broker CONTRACT NOTE (trade confirmation) PDF. Extract the trades into strict JSON.

Extract:
- broker: broker firm name (e.g. "Zerodha Broking Ltd") or null
- noteNumber: the contract note number / reference number (string) or null
- tradeDate: the trade date in ISO YYYY-MM-DD format or null
- clientName: the client/account holder name or null
- trades: one entry per DISTINCT security+side. If the note lists multiple fills of the same stock on the same side, AGGREGATE them into one entry (total quantity, weighted average price).
  For each trade:
  - name: full security/company name, proper casing
  - symbol: NSE/BSE trading symbol if shown, else null
  - action: "BUY" or "SELL"
  - quantity: total shares (positive number)
  - price: weighted average price per share
  - netAmount: the net obligation for this line INCLUDING the security's share of brokerage, STT, GST, stamp duty and other charges. If the note only gives total charges for the whole note, apportion them across trades proportionally to gross value. For BUY this is the total cost; for SELL the net proceeds.

RULES:
1. ONLY include equity (stock) trades. Skip derivatives (futures/options), currency, and commodity rows.
2. Numbers must be plain numbers, no commas or currency symbols.
3. quantity and price are always positive; action carries the direction.
4. Skip total/summary rows.
5. If something can't be determined, use null (or [] for trades).

Respond with ONLY valid JSON:
{"broker": string|null, "noteNumber": string|null, "tradeDate": "YYYY-MM-DD"|null, "clientName": string|null, "trades": [{"name": string, "symbol": string|null, "action": "BUY"|"SELL", "quantity": number, "price": number, "netAmount": number}]}`;

async function extractPdfText(pdfBuffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: pdfBuffer, verbosity: 0 } as any);
  try {
    const textResult = await parser.getText();
    return textResult.text || "";
  } finally {
    await parser.destroy();
  }
}

export async function parseContractNote(pdfBuffer: Buffer): Promise<ContractNoteParseResult> {
  const rawText = await extractPdfText(pdfBuffer);
  if (!rawText.trim()) {
    throw new Error("Could not extract any text from the PDF. Is this a scanned image contract note?");
  }

  const truncated = rawText.length > 60000 ? rawText.slice(0, 60000) : rawText;
  const response = await openai.chat.completions.create({
    model: "gpt-5",
    messages: [
      { role: "system", content: PROMPT },
      { role: "user", content: "Raw contract note text:\n\n" + truncated },
    ],
    max_completion_tokens: 8192,
  });

  const responseText = response.choices[0]?.message?.content || "";
  const jsonMatch = responseText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("Could not understand the contract note contents.");

  const parsed = JSON.parse(jsonMatch[0]);
  const warnings: string[] = [];
  const trades: ContractNoteTrade[] = [];

  for (const t of Array.isArray(parsed.trades) ? parsed.trades : []) {
    const name = String(t?.name || "").trim();
    const action = String(t?.action || "").toUpperCase();
    const quantity = Number(t?.quantity);
    const price = Number(t?.price);
    let netAmount = Number(t?.netAmount);
    if (!name || (action !== "BUY" && action !== "SELL")) continue;
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price <= 0) {
      warnings.push(`Skipped "${name || "unknown"}" — missing quantity or price.`);
      continue;
    }
    if (!Number.isFinite(netAmount) || netAmount <= 0) {
      netAmount = quantity * price;
      warnings.push(`No net amount for "${name}" — using quantity × price.`);
    }
    trades.push({
      name,
      symbol: typeof t?.symbol === "string" && t.symbol.trim() ? t.symbol.trim().toUpperCase() : null,
      action: action as "BUY" | "SELL",
      quantity,
      price,
      netAmount,
    });
  }

  const tradeDate = typeof parsed.tradeDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.tradeDate)
    ? parsed.tradeDate
    : null;

  return {
    broker: typeof parsed.broker === "string" && parsed.broker.trim() ? parsed.broker.trim() : null,
    noteNumber: typeof parsed.noteNumber === "string" && String(parsed.noteNumber).trim() ? String(parsed.noteNumber).trim() : null,
    tradeDate,
    clientName: typeof parsed.clientName === "string" && parsed.clientName.trim() ? parsed.clientName.trim() : null,
    trades,
    warnings,
  };
}
