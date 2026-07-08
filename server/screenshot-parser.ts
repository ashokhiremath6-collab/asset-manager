import { openai } from "./replit_integrations/image/client";

interface ParsedHolding {
  companyName: string;
  entityName: string;
  accountId: string;
  currency: string;
  quantity: number;
  lotSize: number | null;
  avgCost: number | null;
  allocationPct: number | null;
  purchaseValue: number | null;
  marketPrice: number | null;
  currentValue: number | null;
  gainValue: number | null;
  gainPct: number | null;
  needsReview: boolean;
  rawHoldingText: string;
  rawRowJson: Record<string, any>;
}

export interface ScreenshotParseResult {
  holdings: ParsedHolding[];
  asOfDate: string | null;
  errors: string[];
  sourceTotalValue: number | null;
  sourceTotalCount: number | null;
}

const EXTRACTION_PROMPT = `You are a financial data extraction expert. Analyze this screenshot of a stock portfolio / holdings statement and extract all holdings data into structured JSON.

Extract EVERY stock/company/fund holding visible in the image. For each holding, extract as many of these fields as you can find:

- companyName: The company/stock/fund scheme name (clean it up, remove codes/IDs)
- entityName: The account holder / entity name if visible (e.g. "CELLULAR FAMILY TRUST", "Ashok Hiremath")
- accountId: Account/folio number if visible
- currency: Currency code (INR, USD, SGD, EUR, GBP, etc.) - infer from symbols like ₹, $, S$, €, £ or column headers
- quantity: Number of shares/units (can be decimal for mutual fund units)
- avgCost: Average purchase cost per share/unit
- marketPrice: Current market price per share / current NAV for mutual funds
- purchaseValue: Total cost/investment value
- currentValue: Current market value (use the primary currency value, e.g. USD market value, not the reference currency like SGD)
- allocationPct: Portfolio allocation percentage
- gainValue: Unrealized gain/loss amount
- gainPct: Unrealized gain/loss percentage

Also extract:
- asOfDate: The date the portfolio data is as of (format: "DD-MMM-YYYY" or however shown)
- sourceTotalValue: The grand total / header total value shown in the screenshot (e.g. if the header shows "Value on 08-Feb-2026: 28,37,39,081.40", extract 283739081.40). This is the source-of-truth total for verification.
- sourceTotalCount: Total number of individual holding rows visible in the screenshot (count every data row)

CRITICAL RULES for MUTUAL FUND screenshots:
1. Each fund row often has a sub-line showing entity/holder name and folio number, e.g. "(Ashok Hiremath:1016967059:INR)" or "(Chitra Hiremath:9043735975:INR)" or "(Cellular Family Trust:432243186:INR)"
2. Extract the entity/holder name from this sub-line as entityName (e.g. "Ashok Hiremath", "Chitra Hiremath", "Cellular Family Trust")
3. Extract the folio/account number from this sub-line as accountId (e.g. "1016967059", "9043735975", "432243186")
4. The same fund scheme may appear MULTIPLE TIMES with DIFFERENT entity names — these are SEPARATE holdings, extract each one as a separate entry
5. For mutual fund names, keep the full scheme name including plan type like "(G)", "Direct Plan", "Regular Growth" etc.
6. The "quantity" for mutual funds represents units and CAN be decimal (e.g. 11557.78, 2444.29, 80827.68)
7. If the screenshot header shows a family/account name like "Ashok Hiremath Family" and individual rows don't have entity info, use the header name

CRITICAL RULES for STOCK/EQUITY screenshots:
1. For brokerage formats like "Participation Certificate, Issuer: ASML Holding NV, (..." → extract companyName as "ASML Holding NV"
2. For formats like "Ordinary Share, Issuer: Apple Inc; Custodian: Bank of..." → extract companyName as "Apple Inc". The custodian (e.g. Bank of America, Bank of New York) is NOT a separate holding.
3. For formats like "Ordinary Share, Issuer: Advanced Micro Devices Inc; C..." → extract as "Advanced Micro Devices Inc"
4. Strip prefixes like "Participation Certificate", "Ordinary Share", "Issuer:", "Custodian:" — only keep the actual company/issuer name
5. Do NOT create separate holdings for custodian banks mentioned in the description
6. "Cash and cash investment" entries should be extracted with companyName "Cash" if they have a value

Other rules:
1. Extract ALL rows, not just a sample — every single row must be captured
2. Numbers should be plain numbers without commas or currency symbols
3. Negative gains should be negative numbers
4. If a field is not visible, use null
5. For percentage fields, use the number (e.g. 5.2 not "5.2%")
6. Currency: detect from the column headers or currency symbols shown. Use "USD" for $ values, "SGD" for S$ or SGD values, "INR" for ₹, "EUR" for €, "GBP" for £
7. If both a trading currency (e.g. USD) and a reference/portfolio currency (e.g. SGD) are shown:
   - Use the TRADING currency (USD) for avgCost and marketPrice (per-share prices)
   - Use the REFERENCE/PORTFOLIO currency (e.g. SGD) for currentValue if a "Value (Ref Ccy)" or similar total value column in the portfolio currency exists
   - Set the currency field to the REFERENCE/PORTFOLIO currency (e.g. "SGD") when the portfolio totals are shown in that currency
8. For portfolios showing totals in SGD/EUR/GBP etc., currentValue should match those totals so the portfolio sum is correct

Respond with ONLY valid JSON in this exact format:
{
  "asOfDate": "string or null",
  "sourceTotalValue": number or null,
  "sourceTotalCount": number or null,
  "holdings": [
    {
      "companyName": "string",
      "entityName": "string or empty",
      "accountId": "string or empty", 
      "currency": "string",
      "quantity": number,
      "avgCost": number or null,
      "marketPrice": number or null,
      "purchaseValue": number or null,
      "currentValue": number or null,
      "allocationPct": number or null,
      "gainValue": number or null,
      "gainPct": number or null
    }
  ]
}`;

export async function parseScreenshot(imageBuffer: Buffer, mimeType: string): Promise<ScreenshotParseResult> {
  const errors: string[] = [];
  
  const base64Image = imageBuffer.toString("base64");
  const mediaType = mimeType.startsWith("image/") ? mimeType : "image/png";

  let responseText = "";
  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: EXTRACTION_PROMPT },
            {
              type: "image_url",
              image_url: {
                url: `data:${mediaType};base64,${base64Image}`,
                detail: "high",
              },
            },
          ],
        },
      ],
      max_tokens: 4096,
      temperature: 0,
    });

    responseText = response.choices[0]?.message?.content || "";
  } catch (err: any) {
    console.error("[screenshot-parser] OpenAI API error:", err.message);
    return {
      holdings: [],
      asOfDate: null,
      errors: [`AI processing failed: ${err.message}`],
      sourceTotalValue: null,
      sourceTotalCount: null,
    };
  }

  let parsed: any;
  try {
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return {
        holdings: [],
        asOfDate: null,
        errors: ["Could not extract structured data from the screenshot. Please try a clearer image."],
        sourceTotalValue: null,
        sourceTotalCount: null,
      };
    }
    parsed = JSON.parse(jsonMatch[0]);
  } catch (parseErr: any) {
    console.error("[screenshot-parser] JSON parse error:", parseErr.message);
    console.error("[screenshot-parser] Raw response:", responseText.slice(0, 500));
    return {
      holdings: [],
      asOfDate: null,
      errors: ["Failed to parse AI response. Please try again with a clearer screenshot."],
      sourceTotalValue: null,
      sourceTotalCount: null,
    };
  }

  const rawHoldings = parsed.holdings || [];
  if (!Array.isArray(rawHoldings) || rawHoldings.length === 0) {
    return {
      holdings: [],
      asOfDate: parsed.asOfDate || null,
      errors: ["No holdings found in the screenshot. Make sure the image shows a portfolio/holdings table."],
      sourceTotalValue: parsed.sourceTotalValue != null ? Number(parsed.sourceTotalValue) : null,
      sourceTotalCount: parsed.sourceTotalCount != null ? Number(parsed.sourceTotalCount) : null,
    };
  }

  const holdings: ParsedHolding[] = rawHoldings.map((h: any) => {
    const quantity = typeof h.quantity === "number" ? h.quantity : parseFloat(h.quantity) || 0;
    const needsReview = !h.companyName || quantity <= 0;

    let allocationPct = h.allocationPct != null ? Number(h.allocationPct) : null;
    if (allocationPct !== null && allocationPct > 0 && allocationPct < 1) {
      allocationPct = allocationPct * 100;
    }

    let gainPct = h.gainPct != null ? Number(h.gainPct) : null;
    const purchaseValue = h.purchaseValue != null ? Number(h.purchaseValue) : null;
    const currentValue = h.currentValue != null ? Number(h.currentValue) : null;
    let gainValue = h.gainValue != null ? Number(h.gainValue) : null;

    if (gainValue === null && purchaseValue !== null && currentValue !== null) {
      gainValue = currentValue - purchaseValue;
    }
    if (gainPct === null && gainValue !== null && purchaseValue !== null && purchaseValue > 0) {
      gainPct = (gainValue / purchaseValue) * 100;
    }

    return {
      companyName: String(h.companyName || "Unknown").trim(),
      entityName: String(h.entityName || "").trim(),
      accountId: String(h.accountId || "").trim(),
      currency: String(h.currency || "INR").trim(),
      quantity,
      lotSize: null,
      avgCost: h.avgCost != null ? Number(h.avgCost) : null,
      allocationPct,
      purchaseValue,
      marketPrice: h.marketPrice != null ? Number(h.marketPrice) : null,
      currentValue,
      gainValue,
      gainPct,
      needsReview,
      rawHoldingText: h.companyName || "",
      rawRowJson: h,
    };
  });

  const validHoldings = holdings.filter(h => h.quantity > 0);

  if (validHoldings.length < holdings.length) {
    errors.push(`${holdings.length - validHoldings.length} entries skipped (no valid quantity)`);
  }

  return {
    holdings: validHoldings,
    asOfDate: parsed.asOfDate || null,
    errors,
    sourceTotalValue: parsed.sourceTotalValue != null ? Number(parsed.sourceTotalValue) : null,
    sourceTotalCount: parsed.sourceTotalCount != null ? Number(parsed.sourceTotalCount) : null,
  };
}

export interface PmsStatementParseResult {
  fundName: string | null;
  asOfDate: string | null;
  invested: number | null;
  currentValue: number | null;
  irrPct: number | null;
  r1m: number | null;
  r3m: number | null;
  r1y: number | null;
  r3y: number | null;
  r5y: number | null;
  rSI: number | null;
  documentType: string | null;
  errors: string[];
}

const PMS_STATEMENT_PROMPT = `You are a financial data extraction expert. First, identify what kind of document this is, then extract the relevant figures.

STEP 1 — Classify the document. Set "documentType" to exactly one of:
- "pms_statement"   — A statement or report FROM a PMS fund manager (e.g. Girik, Marcellus, Alchemy, ASK, MOAMC) for a SINGLE discretionary managed mandate. Includes: account statements, performance reports, equity registers, portfolio valuations, or client reports issued by the PMS provider. Key signals: PMS fund/strategy name shown prominently, portfolio value, performance table vs benchmark, stock-level holdings FOR THAT PMS ONLY.
- "cas_statement"   — NSDL or CDSL Consolidated Account Statement listing ALL demat holdings across multiple funds/brokers for an investor. Key signals: "Consolidated Account Statement", NSDL/CDSL header, multiple issuers across asset classes.
- "broker_statement" — Broker or trading platform statement (Zerodha, IIFL, HDFC Securities, etc.) showing executed trades or holdings across the investor's full demat account.
- "mf_statement"    — Mutual fund account statement from CAMS, KFintech, or an AMC, showing MF folios and NAV-based valuations.
- "bank_statement"  — Bank account or credit card statement.
- "other"           — Any other document: email, invoice, insurance policy, salary slip, tax certificate, UNICEF donation receipt, or any non-financial document.

STEP 2 — Only if documentType is "pms_statement", extract these headline figures (set all to null for any other document type):
- fundName: The PMS scheme / strategy name (e.g. "Girik Multicap Growth PMS"). null if not clear.
- asOfDate: The valuation / "as on" date. Format "YYYY-MM-DD". null if not found.
- invested: Total amount invested = net capital contributed / cost / "amount invested" / "net contribution" / "cost value" / "capital in". Plain number, strip currency symbols and commas.
- currentValue: Current portfolio market value = "portfolio value" / "market value" / "current value" / "valuation" / "closing value". Plain number.
- irrPct: Annualised return since inception — labelled IRR / XIRR / "annualised return" / "CAGR" / "since inception return". Percentage number (e.g. 18.42 for 18.42%). null if none.

PERFORMANCE TABLE — Most PMS statements include a returns table comparing Portfolio vs Benchmark across periods. Extract the PORTFOLIO / STRATEGY column (NOT the Benchmark/Index column) for each period:
- r1m: 1-month portfolio return % — look for any of: "1M" / "1 Month" / "1 Months" / "Last 1 Month" / "Last Month" / "MTD" / "One Month". null if not shown.
- r3m: 3-month portfolio return % — look for: "3M" / "3 Month" / "3 Months" / "Last 3 Months" / "Quarter" / "QTD". null if not shown.
- r1y: 1-year portfolio return % — look for: "1Y" / "1 Year" / "12M" / "12 Months" / "Last 1 Year" / "Last Year" / "Annual" / "YTD" (only if the statement period is 1 year). null if not shown.
- r3y: 3-year CAGR % — look for: "3Y" / "3 Year" / "3 Years" / "Last 3 Years". null if not shown.
- r5y: 5-year CAGR % — look for: "5Y" / "5 Year" / "5 Years" / "Last 5 Years". null if not shown.
- rSI: Since inception portfolio CAGR / annualised return % — look for: "SI" / "Since Inception" / "Inception" / "Inception to Date" / "ITD" / "From Inception". Same as irrPct if only one inception figure is shown.

IMPORTANT: When a PDF table is flattened into text, rows may appear concatenated. Look for the pattern: [period label] [portfolio %] [benchmark %] [alpha %] — always take the first % value (portfolio), not the second (benchmark).

Rules:
- All return values are percentage numbers (e.g. 18.42 for 18.42%, NOT 0.1842).
- Amounts are absolute rupees; if stated in Lakhs/Crores, convert to absolute rupees.
- Return STRICT JSON: {"documentType":string,"fundName":string|null,"asOfDate":string|null,"invested":number|null,"currentValue":number|null,"irrPct":number|null,"r1m":number|null,"r3m":number|null,"r1y":number|null,"r3y":number|null,"r5y":number|null,"rSI":number|null}. No commentary.`;

function coerceNum(v: any): number | null {
  if (v == null) return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
  return isFinite(n) ? n : null;
}

export async function parsePmsStatement(
  buffer: Buffer,
  mimeType: string,
  originalName?: string,
): Promise<PmsStatementParseResult> {
  const empty = (errors: string[], documentType: string | null = null): PmsStatementParseResult => ({
    fundName: null, asOfDate: null, invested: null, currentValue: null, irrPct: null,
    r1m: null, r3m: null, r1y: null, r3y: null, r5y: null, rSI: null, documentType, errors,
  });

  const isPdf = mimeType === "application/pdf" || /\.pdf$/i.test(originalName || "");
  const isImage = mimeType.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(originalName || "");

  let parsed: any = null;
  try {
    if (isImage) {
      const base64Image = buffer.toString("base64");
      const mediaType = mimeType.startsWith("image/") ? mimeType : "image/png";
      const response = await openai.chat.completions.create({
        model: "gpt-4o",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: PMS_STATEMENT_PROMPT },
              { type: "image_url", image_url: { url: `data:${mediaType};base64,${base64Image}`, detail: "high" } },
            ],
          },
        ],
        max_tokens: 1024,
        temperature: 0,
      });
      const responseText = response.choices[0]?.message?.content || "";
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return empty(["Could not read the statement figures from the image. Try a clearer screenshot."]);
      parsed = JSON.parse(jsonMatch[0]);
    } else if (isPdf) {
      const { PDFParse } = await import("pdf-parse");
      let text = "";
      try {
        const p = new PDFParse({ data: buffer });
        const r = await p.getText();
        text = (r?.text || "").slice(0, 20000);
      } catch {
        text = "";
      }
      if (!text.trim()) return empty(["Could not read text from the PDF. It may be scanned/image-only — upload a screenshot instead."]);
      const response = await openai.chat.completions.create({
        model: "gpt-4o",
        messages: [
          { role: "system", content: "You extract PMS account-level figures from statements. Return strict JSON only." },
          { role: "user", content: `${PMS_STATEMENT_PROMPT}\n\nSTATEMENT TEXT:\n${text}` },
        ],
        response_format: { type: "json_object" },
        temperature: 0,
      });
      parsed = JSON.parse(response.choices[0]?.message?.content || "{}");
    } else {
      return empty(["Unsupported file type. Upload a PDF or an image (PNG/JPG)."]);
    }
  } catch (err: any) {
    console.error("[pms-statement-parser] error:", err.message);
    return empty([`AI processing failed: ${err.message}`]);
  }

  const invested = coerceNum(parsed?.invested);
  const currentValue = coerceNum(parsed?.currentValue);
  let irrPct = coerceNum(parsed?.irrPct);
  if (irrPct != null && Math.abs(irrPct) > 0 && Math.abs(irrPct) < 1) irrPct = irrPct * 100;

  const normPct = (v: any): number | null => {
    const n = coerceNum(v);
    if (n == null) return null;
    // If model returned a decimal fraction (e.g. 0.18 instead of 18), multiply up.
    return Math.abs(n) > 0 && Math.abs(n) < 1 ? n * 100 : n;
  };

  const documentType: string | null = parsed?.documentType ? String(parsed.documentType).trim() : null;

  // Hard-block documents that are clearly not a PMS mandate statement
  const hardBlockLabels: Record<string, string> = {
    cas_statement:    "an NSDL/CDSL Consolidated Account Statement",
    broker_statement: "a broker/trading platform statement",
    bank_statement:   "a bank or credit card statement",
    other:            "an unrecognised document (email, invoice, salary slip, donation receipt, etc.)",
  };
  if (documentType && hardBlockLabels[documentType]) {
    const label = hardBlockLabels[documentType];
    return empty(
      [`This looks like ${label}, not a PMS statement. Please upload the statement or equity register issued by your PMS fund manager.`],
      documentType,
    );
  }

  const errors: string[] = [];

  // Soft warning only for MF statements (adjacent but rarely correct for a PMS upload)
  if (documentType === "mf_statement") {
    errors.push("This looks like a mutual fund account statement — review the extracted figures carefully before saving.");
  }

  if (currentValue == null && invested == null) {
    errors.push("Could not find invested/current value in the statement — please enter the figures manually.");
  }

  const rSI = normPct(parsed?.rSI) ?? irrPct; // rSI and irrPct are the same field if only one inception figure

  return {
    fundName: parsed?.fundName ? String(parsed.fundName).trim() : null,
    asOfDate: parsed?.asOfDate ? String(parsed.asOfDate).trim() : null,
    invested,
    currentValue,
    irrPct,
    r1m: normPct(parsed?.r1m),
    r3m: normPct(parsed?.r3m),
    r1y: normPct(parsed?.r1y),
    r3y: normPct(parsed?.r3y),
    r5y: normPct(parsed?.r5y),
    rSI,
    documentType,
    errors,
  };
}

// ─── IIFL Account Statement Parser ──────────────────────────────────────────

export interface IiflHoldingRow {
  name: string;
  entityName?: string | null;
  quantity?: number | null;
  avgCost?: number | null;
  marketPrice?: number | null;
  purchaseValue?: number | null;
  currentValue?: number | null;
  irrPct?: number | null;
  asOfDate?: string | null;
}

export interface IiflStatementParseResult {
  holdings: IiflHoldingRow[];
  asOfDate: string | null;
  errors: string[];
}

const IIFL_STATEMENT_PROMPT = `You are a financial data extraction expert. This is an IIFL / 360 ONE account statement or portfolio holdings report.

Extract ALL individual equity/stock/security positions as a JSON array of objects. Each holding object must have:
- name: The company / security name (string, required)
- entityName: Beneficial owner / account holder name if shown, else null
- quantity: Number of shares/units (number or null)
- avgCost: Average cost per share / buy price per unit (number or null)
- marketPrice: Current market price per share (number or null)
- purchaseValue: Total invested amount / cost value for this holding (number or null)
- currentValue: Current market value for this holding (number or null)
- irrPct: IRR / XIRR / annualised return % for this holding if shown (number or null; e.g. 18.42 for 18.42%)
- asOfDate: Valuation date for this row if shown ("YYYY-MM-DD"), else null

Also extract a top-level asOfDate (the statement / "as on" date as "YYYY-MM-DD", or null).

Rules:
- Amounts are absolute rupees unless the statement clearly states figures are in Lakhs/Crores — if so, convert to absolute rupees.
- Strip ₹ symbols, commas, and other formatting from numbers.
- Include EVERY holding row; do not summarise or truncate.
- Return STRICT JSON of exactly this shape:
{"asOfDate":string|null,"holdings":[{"name":string,"entityName":string|null,"quantity":number|null,"avgCost":number|null,"marketPrice":number|null,"purchaseValue":number|null,"currentValue":number|null,"irrPct":number|null,"asOfDate":string|null}]}
No commentary outside the JSON.`;

export async function parseIiflStatement(
  buffer: Buffer,
  mimeType: string,
  originalName?: string,
): Promise<IiflStatementParseResult> {
  const empty = (errors: string[]): IiflStatementParseResult => ({ holdings: [], asOfDate: null, errors });

  const isPdf = mimeType === "application/pdf" || /\.pdf$/i.test(originalName || "");
  const isImage = mimeType.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(originalName || "");

  let parsed: any = null;
  try {
    if (isImage) {
      const base64Image = buffer.toString("base64");
      const mediaType = mimeType.startsWith("image/") ? mimeType : "image/png";
      const response = await openai.chat.completions.create({
        model: "gpt-4o",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: IIFL_STATEMENT_PROMPT },
              { type: "image_url", image_url: { url: `data:${mediaType};base64,${base64Image}`, detail: "high" } },
            ],
          },
        ],
        max_tokens: 4096,
        temperature: 0,
      });
      const responseText = response.choices[0]?.message?.content || "";
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return empty(["Could not read holdings from the image. Try a clearer screenshot."]);
      parsed = JSON.parse(jsonMatch[0]);
    } else if (isPdf) {
      const { PDFParse } = await import("pdf-parse");
      let text = "";
      try {
        const p = new PDFParse({ data: buffer });
        const r = await p.getText();
        text = (r?.text || "").slice(0, 24000);
      } catch {
        text = "";
      }
      if (!text.trim()) return empty(["Could not read text from the PDF. It may be scanned/image-only — upload a screenshot instead."]);
      const response = await openai.chat.completions.create({
        model: "gpt-4o",
        messages: [
          { role: "system", content: "You extract IIFL / 360 ONE equity holdings from account statements. Return strict JSON only." },
          { role: "user", content: `${IIFL_STATEMENT_PROMPT}\n\nSTATEMENT TEXT:\n${text}` },
        ],
        response_format: { type: "json_object" },
        max_tokens: 4096,
        temperature: 0,
      });
      parsed = JSON.parse(response.choices[0]?.message?.content || "{}");
    } else {
      return empty(["Unsupported file type. Upload a PDF or an image (PNG/JPG)."]);
    }
  } catch (err: any) {
    console.error("[iifl-statement-parser] error:", err.message);
    return empty([`AI processing failed: ${err.message}`]);
  }

  const rawHoldings: any[] = Array.isArray(parsed?.holdings) ? parsed.holdings : [];
  if (rawHoldings.length === 0) return empty(["No holdings found in the statement. Please check the file or add positions manually."]);

  const holdings: IiflHoldingRow[] = rawHoldings
    .map((h: any): IiflHoldingRow | null => {
      const name = typeof h?.name === "string" ? h.name.trim() : "";
      if (!name) return null;
      let irrPct = coerceNum(h?.irrPct);
      if (irrPct != null && Math.abs(irrPct) > 0 && Math.abs(irrPct) < 1) irrPct = irrPct * 100;
      return {
        name,
        entityName: h?.entityName ? String(h.entityName).trim() || null : null,
        quantity: coerceNum(h?.quantity),
        avgCost: coerceNum(h?.avgCost),
        marketPrice: coerceNum(h?.marketPrice),
        purchaseValue: coerceNum(h?.purchaseValue),
        currentValue: coerceNum(h?.currentValue),
        irrPct,
        asOfDate: h?.asOfDate ? String(h.asOfDate).trim() || null : null,
      };
    })
    .filter((h): h is IiflHoldingRow => h !== null);

  return {
    holdings,
    asOfDate: parsed?.asOfDate ? String(parsed.asOfDate).trim() || null : null,
    errors: [],
  };
}

export async function parseMultipleScreenshots(
  images: Array<{ buffer: Buffer; mimeType: string }>,
): Promise<ScreenshotParseResult> {
  const allHoldings: ParsedHolding[] = [];
  const allErrors: string[] = [];
  let asOfDate: string | null = null;
  let sourceTotalValue: number | null = null;
  let sourceTotalCount: number | null = null;

  for (const img of images) {
    const result = await parseScreenshot(img.buffer, img.mimeType);
    allHoldings.push(...result.holdings);
    allErrors.push(...result.errors);
    if (!asOfDate && result.asOfDate) {
      asOfDate = result.asOfDate;
    }
    if (result.sourceTotalValue != null) {
      sourceTotalValue = Math.max(sourceTotalValue || 0, result.sourceTotalValue);
    }
    if (result.sourceTotalCount != null) {
      sourceTotalCount = Math.max(sourceTotalCount || 0, result.sourceTotalCount);
    }
  }

  const seen = new Map<string, ParsedHolding>();
  for (const h of allHoldings) {
    const nameKey = h.companyName.toLowerCase().replace(/[^a-z0-9]/g, "");
    const entityKey = (h.entityName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const acctKey = (h.accountId || "").trim();
    const key = `${nameKey}|${entityKey}|${acctKey}|${h.quantity}|${h.currentValue ?? ""}`;
    if (!seen.has(key)) {
      seen.set(key, h);
    }
  }
  const deduplicated = Array.from(seen.values());

  return {
    holdings: deduplicated,
    asOfDate,
    errors: allErrors,
    sourceTotalValue,
    sourceTotalCount,
  };
}
