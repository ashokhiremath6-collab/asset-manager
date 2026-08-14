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

/**
 * Deterministic post-parse normalization: validates raw LLM trade rows and
 * aggregates same-security+side fills into one row (total quantity, summed
 * net amount, weighted-average price). The prompt asks the model to do this,
 * but we must not trust instruction adherence — duplicate fills reaching the
 * importer would each create a ledger row and double-mutate the holding.
 */
export function normalizeParsedTrades(rawTrades: unknown): { trades: ContractNoteTrade[]; warnings: string[] } {
  const warnings: string[] = [];
  const validated: ContractNoteTrade[] = [];

  for (const t of Array.isArray(rawTrades) ? rawTrades : []) {
    const name = String((t as any)?.name || "").trim();
    const action = String((t as any)?.action || "").toUpperCase();
    const quantity = Number((t as any)?.quantity);
    const price = Number((t as any)?.price);
    let netAmount = Number((t as any)?.netAmount);
    if (!name || (action !== "BUY" && action !== "SELL")) continue;
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price <= 0) {
      warnings.push(`Skipped "${name || "unknown"}" — missing quantity or price.`);
      continue;
    }
    if (!Number.isFinite(netAmount) || netAmount <= 0) {
      netAmount = quantity * price;
      warnings.push(`No net amount for "${name}" — using quantity × price.`);
    }
    const symbol = typeof (t as any)?.symbol === "string" && (t as any).symbol.trim() ? (t as any).symbol.trim().toUpperCase() : null;
    validated.push({ name, symbol, action: action as "BUY" | "SELL", quantity, price, netAmount });
  }

  // Aggregate duplicate fills: the same security on the same side collapses
  // into one row. A fill joins an existing group when EITHER identifier
  // matches — its symbol or its normalized name — so a model response that
  // supplies the symbol on some rows but omits it on others still aggregates
  // (both identifiers are then registered on the group).
  const normName = (s: string) => s.toLowerCase().replace(/\b(ltd|limited|pvt|private)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
  type Group = ContractNoteTrade & { grossValue: number; fills: number };
  const groups: Group[] = [];
  const byKey = new Map<string, Group>();
  const keysOf = (t: ContractNoteTrade): string[] => {
    const keys = [`n:${normName(t.name)}::${t.action}`];
    if (t.symbol) keys.push(`s:${t.symbol}::${t.action}`);
    return keys;
  };
  for (const t of validated) {
    const keys = keysOf(t);
    // A fill may match several existing groups (e.g. one by name, another by
    // symbol) — merge them all into one connected component before adding it.
    const matched = Array.from(new Set(keys.map((k) => byKey.get(k)).filter(Boolean))) as Group[];
    let target: Group;
    if (matched.length === 0) {
      target = { ...t, grossValue: 0, fills: 0 };
      groups.push(target);
    } else {
      target = matched[0];
      for (const other of matched.slice(1)) {
        target.quantity += other.quantity;
        target.netAmount += other.netAmount;
        target.grossValue += other.grossValue;
        target.fills += other.fills;
        target.symbol = target.symbol || other.symbol;
        groups.splice(groups.indexOf(other), 1);
        // Repoint every key of the retired group at the surviving one.
        for (const [k, g] of Array.from(byKey.entries())) if (g === other) byKey.set(k, target);
      }
      target.quantity += t.quantity;
      target.netAmount += t.netAmount;
      target.symbol = target.symbol || t.symbol;
    }
    target.grossValue += t.quantity * t.price;
    target.fills += 1;
    for (const k of keys) byKey.set(k, target);
  }
  const trades: ContractNoteTrade[] = [];
  for (const agg of groups) {
    const { grossValue, fills, ...t } = agg;
    if (fills > 1) {
      t.price = grossValue / t.quantity; // weighted-average price across fills
      warnings.push(`Combined ${fills} fills of "${t.name}" (${t.action}) into one trade: ${t.quantity} @ avg ${t.price.toFixed(2)}.`);
    }
    trades.push(t);
  }
  return { trades, warnings };
}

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
  const { trades, warnings } = normalizeParsedTrades(parsed.trades);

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
