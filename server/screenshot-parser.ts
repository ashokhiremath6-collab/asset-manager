import { openai } from "./replit_integrations/image/client";
import { OPENAI_DEFAULT_MODEL } from "./ai-models";
import { spawnSync } from "child_process";
import { writeFileSync, readFileSync, unlinkSync, readdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { extractRohaFirstPage, scopeRohaSummary } from "./roha-first-page";
import { extractMastertrustSnapshot, readPmsPdfLayout } from "./mastertrust-snapshot";
import { runPmsReadWithDeadline } from "./pms-reading-deadline";
import { STATEMENT_RECOGNITION_GUIDANCE } from "@shared/statement-recognition-guidance";
import { assetDateToIso } from "@shared/asset-date";
import { ALTERNATIVE_VALUATION_PROMPT, alternativeValuationResult, mergeAlternativeValuation } from "./alternative-valuation-extraction";

/**
 * Renders the first `maxPages` pages of a PDF buffer to PNG images using the
 * system `pdftoppm` binary (pre-installed in the Replit environment).
 * Returns an array of PNG Buffers (one per page rendered).
 */
async function pdfPagesToPng(pdfBuffer: Buffer, maxPages = 2): Promise<Buffer[]> {
  const id = `pms-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const tmpPdf = join(tmpdir(), `${id}.pdf`);
  const tmpOut = join(tmpdir(), id);
  const images: Buffer[] = [];
  try {
    writeFileSync(tmpPdf, pdfBuffer);
    const result = spawnSync(
      "pdftoppm",
      ["-r", "150", "-f", "1", "-l", String(maxPages), "-png", tmpPdf, tmpOut],
      { timeout: 30_000 },
    );
    if (result.error || result.status !== 0) {
      console.warn(
        "[pms-parser] pdftoppm failed:",
        result.error ? `${result.error.name}: ${result.error.message}` : result.stderr?.toString(),
      );
      return [];
    }
    // pdftoppm names output files like <prefix>-1.png, <prefix>-01.png, etc.
    const dir = tmpdir();
    const base = `${id}-`;
    const files = readdirSync(dir)
      .filter(f => f.startsWith(base) && f.endsWith(".png"))
      .sort();
    for (const f of files.slice(0, maxPages)) {
      const p = join(dir, f);
      images.push(readFileSync(p));
      try { unlinkSync(p); } catch { /* ignore */ }
    }
  } finally {
    try { unlinkSync(tmpPdf); } catch { /* ignore */ }
  }
  return images;
}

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

const EXTRACTION_PROMPT = `${STATEMENT_RECOGNITION_GUIDANCE}
You are a financial data extraction expert. Analyze this screenshot of a stock portfolio / holdings statement and extract all holdings data into structured JSON.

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
      model: OPENAI_DEFAULT_MODEL,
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
      max_completion_tokens: 4096,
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

export interface PmsStatementCapitalFlow {
  date: string;
  type: string;
  amount: number;
  description: string | null;
}

export interface PmsStatementParseResult {
  capitalEvidence?: import("./pms-statement-semantics").PmsCapitalEvidence;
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
  capitalFlows: PmsStatementCapitalFlow[];
  documentType: string | null;
  errors: string[];
}

const PMS_STATEMENT_PROMPT = `${STATEMENT_RECOGNITION_GUIDANCE}
You are a financial data extraction expert. Extract headline figures from this PMS (Portfolio Management Service) statement or equity register.

ROHA PERFORMANCE APPRAISAL: use its first-page account summary only. Ignore all internal securities trades. Return portfolioInceptionDate, netCapital (Net Capital In (+) / Out (-)), and incomeReceived separately; net capital is NOT initial investment. Returns are time-weighted: put the portfolio's since-inception percentage in rSI and return irrPct:null. Income Received and reinvested dividends are NOT investor payouts. Extract only explicitly dated dividends paid out to the client as DISTRIBUTION, with investorPayout:true; otherwise capitalFlows:[].

Extract the following fields. If this does NOT appear to be a PMS / portfolio statement (e.g. it is a bank statement, email, invoice, salary slip, CAS statement, or any non-portfolio document), set "isPmsDocument" to false and all other fields to null.

- isPmsDocument: true if this is a PMS account statement, performance report, equity register, or an investment portfolio valuation (including AIF / InvIT holdings such as Neo Wealth Portfolio Position Analysis). false for non-investment documents.
- fundName: The PMS scheme / strategy name (e.g. "Girik Multicap Growth PMS"). null if not clear.
- asOfDate: The valuation / "as on" date. Format "YYYY-MM-DD". null if not found.
- For alternative-fund statements with a separate NAV summary (including Investec Emerging India Credit Opportunities Fund), currentValue must be the TOTAL NAV / Net Asset Value in the lower-left NAV box, NOT the closing capital balance in the right-hand transaction column and NOT NAV Per Unit. Use the explicitly printed NAV date for asOfDate when it differs from the statement heading; never silently relabel an older NAV as a newer valuation. Follow these labelled fields rather than assuming every document shares this layout.
- statementKind: "holdings", "account_performance", "capital_statement", "mixed", or "unknown". A Holding Statement listing stocks, average cost, Total Cost and Current Market Value is "holdings", NOT a capital contribution statement.
- initialInvestment: ONLY an explicitly labelled Initial Investment / Initial Capital / Initial Contribution / Initial Corpus. Copy its exact amount. Never use current securities cost, net contributions, cumulative additions, market value or opening market balance. A holdings-only statement must return null.
- initialInvestmentLabel: exact printed label supporting initialInvestment, or null.
- holdingsCost: complete portfolio's securities/cash total COST, from the Total Strategy Value row under Total Cost, or the portfolio Total Cost in a Portfolio Position Analysis. Not initial contributed capital. null if not shown.
- unrealizedGain: complete total unrealised gain/loss from the SAME Total Strategy Value row. Keep its sign. null if not shown.
- currentValueLabel: exact heading for the extracted market value (e.g. Current Market Value or Current Strategy Value).
- currentValue: Current portfolio market value = "portfolio value" / "market value" / "current value" / "valuation" / "closing value". Plain number. null if not found.
- irrPct: ONLY explicitly labelled XIRR / IRR for this account. CAGR, weighted strategy returns and unspecified annualised returns belong in rSI, NOT irrPct. Percentage number (18.42 for 18.42%, 0.65 for 0.65%). null if none.

PERFORMANCE TABLE — Most PMS statements include a returns table comparing Portfolio vs Benchmark. Extract the PORTFOLIO / STRATEGY column (NOT the Benchmark/Index column) for each period:
- r1m: 1-month portfolio return % — labels: "1M" / "1 Month" / "1 Months" / "Last 1 Month" / "Last Month" / "MTD". null if not shown.
- r3m: 3-month portfolio return % — labels: "3M" / "3 Month" / "3 Months" / "Last 3 Months" / "QTD". null if not shown.
- r1y: 1-year portfolio return % — labels: "1Y" / "1 Year" / "12M" / "12 Months" / "Last 1 Year" / "Last Year". null if not shown.
- r3y: 3-year CAGR % — labels: "3Y" / "3 Year" / "3 Years" / "Last 3 Years". null if not shown.
- r5y: 5-year CAGR % — labels: "5Y" / "5 Year" / "5 Years" / "Last 5 Years". null if not shown.
- rSI: Reported inception/annualized return % — labels: "SI" / "Since Inception" / "Inception" / "Inception to Date" / "ITD" / "From Inception" / "Annualized Yield %" / "Annualised Yield". For a Portfolio Position Analysis, copy the portfolio total's Annualized Yield here, even if there is no separate performance table. Do not substitute Absolute Yield. Same as irrPct if only one inception figure.

IMPORTANT: When a PDF table is flattened into text, rows appear concatenated. Pattern: [period label] [portfolio %] [benchmark %] [alpha %] — always take the FIRST % value (portfolio), not the second (benchmark).

CAPITAL FLOWS — Many PMS statements include a capital account / capital movement / contribution history section listing DATED money movements in and out of the account (labels: "Capital Contribution", "Capital Inflow", "Funds Introduced", "Additional Investment", "Capital Withdrawal", "Redemption", "Payout", "Distribution", "Dividend Paid Out"). Extract EVERY dated row from that section:
- capitalFlows: array of {"date":"YYYY-MM-DD","type":"INVESTMENT"|"WITHDRAWAL"|"DISTRIBUTION","amount":number,"description":string|null}
  - type INVESTMENT = money the client put IN (contribution / inflow / funds introduced / initial corpus with a date)
  - type WITHDRAWAL = money the client took OUT (withdrawal / redemption / capital returned)
  - type DISTRIBUTION = income paid out to the client (dividend payout / income distribution)
  - amount is the absolute rupee amount (positive number, convert Lakhs/Crores to absolute rupees)
  - description: the row's label/narration from the statement, or null
  - Do NOT include fees, taxes, brokerage, or intra-portfolio trades — only money moving between the client and the PMS account.
  - Extract the ENTIRE dated cash-flow history across ALL supplied pages, including the original investment and every later contribution, withdrawal and payout, not just the latest month. Do not summarize or net multiple dated rows.
  - Use [] only if the statement has no cash-flow table. For an existing row with an unreadable date or amount, include the row with that field null so the importer can flag incomplete extraction. Never invent a date from account activation or assign a period-end date to a summary total.

Rules:
- All return values are percentage numbers (e.g. 18.42, NOT 0.1842).
- Amounts are absolute rupees; if stated in Lakhs/Crores, convert to absolute rupees.
- Commas alone are digit-grouping separators, not a scale. Preserve every digit: 19,999,000 = 19999000 (Indian grouping 1,99,99,000); 21,101,718 = 21101718. Never divide such amounts by ten or treat average holding days as a purchase date. "Annualized Yield %" is a reported return (rSI), not XIRR (irrPct).
- Read column HEADINGS and keep their alignment across pages. Never infer column order from numeric size. Holdings COST + unrealised GAIN = MARKET VALUE. Include cash and cash-equivalent liabilities in the final total. Do not treat an equity subtotal or a partial screenshot as the whole account.
- Do not invent a dated opening contribution from an activation date plus initial investment; extract a cash-flow date only from explicit contribution evidence.
- Return STRICT JSON with every field listed above, including statementKind, initialInvestment, initialInvestmentLabel, holdingsCost, unrealizedGain, currentValueLabel, the period returns and capitalFlows. No commentary.`;

function coerceNum(v: any): number | null {
  if (v == null) return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
  return isFinite(n) ? n : null;
}

/** Returns true if the two fund names share at least one meaningful token. */
function fundNamesMatch(expected: string, extracted: string): boolean {
  const stop = new Set([
    "pms", "fund", "portfolio", "scheme", "equity", "multicap", "growth",
    "capital", "management", "services", "india", "the", "and", "of",
    "select", "large", "mid", "small", "cap", "value", "focused", "flexi",
    "consistent", "compounders", "opportunities", "special", "situations",
  ]);
  const tok = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
      .filter(t => t.length > 2 && !stop.has(t));
  const expSet = new Set(tok(expected));
  return tok(extracted).some(t => expSet.has(t));
}

export async function parsePmsStatement(
  buffer: Buffer,
  mimeType: string,
  originalName?: string,
  expectedFundName?: string,
  documentKind: "PMS" | "ALTERNATIVES" = "PMS",
): Promise<PmsStatementParseResult> {
  return runPmsReadWithDeadline(signal =>
    parsePmsStatementWithinDeadline(buffer, mimeType, originalName, expectedFundName, signal, documentKind));
}

async function parsePmsStatementWithinDeadline(
  buffer: Buffer,
  mimeType: string,
  originalName: string | undefined,
  expectedFundName: string | undefined,
  deadlineSignal: AbortSignal,
  documentKind: "PMS" | "ALTERNATIVES",
): Promise<PmsStatementParseResult> {
  const alternative = documentKind === "ALTERNATIVES";
  const statementPrompt = alternative ? ALTERNATIVE_VALUATION_PROMPT : PMS_STATEMENT_PROMPT;
  const requestOptions = (signal?: AbortSignal) => ({
    signal: signal ? AbortSignal.any([deadlineSignal, signal]) : deadlineSignal,
    maxRetries: 0,
  });
  const empty = (errors: string[], documentType: string | null = null): PmsStatementParseResult => ({
    fundName: null, asOfDate: null, invested: null, currentValue: null, irrPct: null,
    r1m: null, r3m: null, r1y: null, r3y: null, r5y: null, rSI: null,
    capitalFlows: [], documentType, errors,
  });

  const isPdf = mimeType === "application/pdf" || /\.pdf$/i.test(originalName || "");
  const isImage = mimeType.startsWith("image/") || /\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(originalName || "");

  let parsed: any = null;
  let historyReview: import("./pms-history-extraction").PmsHistoryExtraction | null = null;
  let verifiedWallfortTotal: ReturnType<typeof import("./pms-wallfort-grand-total").extractWallfortGrandTotal> = null;
  let verifiedUnifiAppraisal: { accruedIncome: number; pagesReviewed: number[] } | null = null;
  let recognizedUnifiAppraisal = false;
  let verifiedReportWarnings: string[] = [];
  const { extractPmsHistoryPages, PMS_HISTORY_PROMPT, readPmsExtractionJson } = await import("./pms-history-extraction");
  const readHistory = (images: Buffer[], mediaType = "image/png") => extractPmsHistoryPages(images.length, async (pages, signal) => {
    const content: any[] = [{ type: "text", text: `${PMS_HISTORY_PROMPT}\nRequested physical pages: ${pages.join(", ")}` }];
    const references = pages[0] > 1 ? Array.from(new Set([1, pages[0] - 1])) : [];
    for (const page of [...references, ...pages]) {
      content.push({ type: "text", text: `${references.includes(page) ? "REFERENCE ONLY" : "REQUESTED"} physical page ${page}` });
      content.push({ type: "image_url", image_url: { url: `data:${mediaType};base64,${images[page - 1].toString("base64")}`, detail: "high" } });
    }
    return readPmsExtractionJson(await openai.chat.completions.create({
      model: OPENAI_DEFAULT_MODEL, messages: [{ role: "user", content }],
      max_completion_tokens: 16000, reasoning_effort: "low", response_format: { type: "json_object" },
    }, requestOptions(signal)));
  });
  try {
    if (isImage) {
      const base64Image = buffer.toString("base64");
      const mediaType = mimeType.startsWith("image/") ? mimeType : "image/png";
      const response = await openai.chat.completions.create({
        model: OPENAI_DEFAULT_MODEL,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: statementPrompt },
              { type: "image_url", image_url: { url: `data:${mediaType};base64,${base64Image}`, detail: "high" } },
            ],
          },
        ],
        max_completion_tokens: 8192,
        reasoning_effort: "low",
        response_format: { type: "json_object" },
      }, requestOptions());
      const responseText = response.choices[0]?.message?.content || "";
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return empty([response.choices[0]?.finish_reason === "length"
        ? "Statement extraction exceeded its response budget. No figures were accepted; retry with the complete original statement."
        : "Could not read the statement figures from the image. Try a clearer screenshot."]);
      parsed = scopeRohaSummary(readPmsExtractionJson(response));
      if (!alternative && parsed?.isPmsDocument && !parsed.rohaSummary) historyReview = await readHistory([buffer], mediaType);
    } else if (isPdf) {
      let pdfPageCount = 0;
      let alternativeNeedsVisualCheck = false;
      let renderedPages: Buffer[] | null = null;
      const completeImages = async () => {
        if (!pdfPageCount) throw new Error("Could not verify the complete PDF page count.");
        if (!renderedPages) renderedPages = await pdfPagesToPng(buffer, pdfPageCount);
        if (renderedPages.length !== pdfPageCount) throw new Error("Not every statement page could be rendered.");
        return renderedPages;
      };
      // ── Step 1: extract text layer ──────────────────────────────────────
      const { PDFParse } = await import("pdf-parse");
      let text = "";
      try {
        const p = new PDFParse({ data: buffer });
        try {
          const first = await p.getText({ partial: [1] });
          parsed = alternative ? null : extractRohaFirstPage(first.text || "");
          if (parsed) {
            pdfPageCount = Number(first.total) || 0;
            text = first.text || "";
          } else {
            const r = await p.getText();
            pdfPageCount = Number(r.total) || 0;
            text = r?.text || "";
            if (text.length > 150000) {
              return empty(["This statement contains too much text for complete extraction. Upload an account-level statement containing the required figures and full cash-flow history; no partial history has been accepted."]);
            }
            const { extractWallfortGrandTotal } = await import("./pms-wallfort-grand-total");
            verifiedWallfortTotal = extractWallfortGrandTotal(text, pdfPageCount);
          }
        } finally {
          await p.destroy();
        }
      } catch {
        text = "";
      }
      if (alternative && text.trim()) {
        try {
          // PDF drawing order can put NAV per unit before total NAV even when
          // the labels read left-to-right. Preserve actual column positions.
          const layout = await readPmsPdfLayout(buffer, deadlineSignal);
          if (!layout.trim()) alternativeNeedsVisualCheck = true;
          else if (layout.length <= 150000) text = layout;
          else alternativeNeedsVisualCheck = true;
        } catch {
          alternativeNeedsVisualCheck = true;
        }
      }

      if (!alternative && /PORTFOLIO APPRAISAL/.test(text) && /BLENDED-\s*RANGOLI/.test(text)) {
        recognizedUnifiAppraisal = true;
        const { readUnifiAppraisalForReview } = await import("./unifi-appraisal");
        parsed = readUnifiAppraisalForReview(await readPmsPdfLayout(buffer, deadlineSignal), pdfPageCount);
        verifiedUnifiAppraisal = parsed?.unifiAppraisal || null;
        verifiedReportWarnings = parsed?.reportWarnings || [
          "The UNIFI detail-row layout was not automatically verified. Review the extracted statement date and closing value against the original report before confirming.",
        ];
        historyReview = {
          flows: [], droppedRows: 0, pageCount: pdfPageCount, pagesReviewed: [1],
          status: "no_rows_extracted",
          issues: ["This appraisal records holdings and accrued income, not dated investor cash flows. Existing transaction history is preserved."],
        };
      }
      // Known selectable Mastertrust summaries need no AI passes. Read all
      // physical pages in their actual column layout; unsupported layouts fail
      // explicitly rather than retrying or inventing dated cash movements.
      if (!alternative && /Master Portfolio Services Ltd\./i.test(text) && /Portfolio Snapshot/.test(text)) {
        parsed = extractMastertrustSnapshot(await readPmsPdfLayout(buffer, deadlineSignal), pdfPageCount);
        historyReview = {
          flows: [], droppedRows: 0, pageCount: pdfPageCount,
          pagesReviewed: parsed.mastertrustSummary.pagesReviewed,
          status: "no_rows_extracted",
          issues: [
            "This summary reports period capital totals, not dated investor transactions. Existing cash-flow history is preserved; this snapshot alone cannot establish calculated XIRR.",
            `The reported client return is TWRR (${parsed.mastertrustSummary.reportedSinceInceptionTwrr}%), not XIRR. ${
              parsed.mastertrustSummary.investmentApproachXirr
                ? "The investment-approach XIRR figures are manager-level statistics, not this account's calculated XIRR."
                : "The investment-approach XIRR table is blank."
            }`,
          ],
        };
      }

      // ── Step 2: text-based pass (if text layer exists) ──────────────────
      let textParsed: any = parsed?.rohaSummary || parsed?.mastertrustSummary || (recognizedUnifiAppraisal && parsed) ? parsed : null;
      if (text.trim() && !textParsed) {
        const resp = await openai.chat.completions.create({
          model: OPENAI_DEFAULT_MODEL,
          messages: [
            { role: "system", content: alternative ? "Extract alternative fund valuation evidence for user review. Return strict JSON only." : "You extract PMS account-level figures from statements. Return strict JSON only." },
            { role: "user", content: `${statementPrompt}\n\nSTATEMENT TEXT:\n${text}` },
          ],
          response_format: { type: "json_object" },
          max_completion_tokens: 24000,
          reasoning_effort: "low",
        }, requestOptions());
        textParsed = readPmsExtractionJson(resp);
      }

      // ── Step 3: vision fallback ──────────────────────────────────────────
      // Image-based returns or cash-flow tables need every page, not a
      // first-page approximation of the account's since-inception history.
      const allReturnsMissing = (p: any) =>
        p?.isPmsDocument === true &&
        p?.statementKind !== "holdings" &&
        p?.r1m == null && p?.r3m == null && p?.r1y == null &&
        p?.r3y == null && p?.r5y == null && p?.rSI == null;

      const needsVision = !verifiedUnifiAppraisal && !textParsed?.rohaSummary && !textParsed?.mastertrustSummary &&
        (!text.trim() || alternativeNeedsVisualCheck || (alternative
          ? alternativeValuationResult(textParsed).currentValue == null || alternativeValuationResult(textParsed).asOfDate == null
          : allReturnsMissing(textParsed)));

      if (needsVision) {
        try {
          if (!pdfPageCount) return empty(["Could not verify the complete PDF page count. Upload the original readable PDF; a partial history will not be accepted."]);
          const pngPages = await completeImages();
          if (pngPages.length > 0) {
            const visionContent: any[] = [{ type: "text", text: statementPrompt }];
            for (const png of pngPages) {
              visionContent.push({
                type: "image_url",
                image_url: { url: `data:image/png;base64,${png.toString("base64")}`, detail: "high" },
              });
            }
            const vResp = await openai.chat.completions.create({
              model: OPENAI_DEFAULT_MODEL,
              messages: [{ role: "user", content: visionContent }],
              max_completion_tokens: 24000,
              reasoning_effort: "low",
              response_format: { type: "json_object" },
            }, requestOptions());
            const vText = vResp.choices[0]?.message?.content || "";
            const vMatch = vText.match(/\{[\s\S]*\}/);
            const visionParsed = vMatch ? readPmsExtractionJson(vResp) : null;
            if (visionParsed) {
              if (alternative) {
                parsed = mergeAlternativeValuation(textParsed, visionParsed);
              } else if (!textParsed || !textParsed.isPmsDocument) {
                // No usable text pass at all — use vision result entirely
                parsed = visionParsed;
              } else {
                // Merge: text pass is authoritative for amounts; vision fills
                // the period returns that text missed.
                parsed = {
                  ...textParsed,
                  r1m:  textParsed.r1m  ?? visionParsed.r1m,
                  r3m:  textParsed.r3m  ?? visionParsed.r3m,
                  r1y:  textParsed.r1y  ?? visionParsed.r1y,
                  r3y:  textParsed.r3y  ?? visionParsed.r3y,
                  r5y:  textParsed.r5y  ?? visionParsed.r5y,
                  rSI:  textParsed.rSI  ?? visionParsed.rSI,
                  irrPct: textParsed.irrPct ?? visionParsed.irrPct,
                  capitalFlows: [], // The complete-page history pass below owns these.
                };
              }
            } else {
              parsed = textParsed;
            }
          } else {
            parsed = textParsed;
          }
        } catch (vErr: any) {
          console.warn("[pms-parser] vision fallback failed:", vErr.message);
          parsed = textParsed;
        }
      } else {
        parsed = textParsed;
      }
      if (!alternative && parsed?.isPmsDocument && !recognizedUnifiAppraisal && !parsed.rohaSummary && !parsed.mastertrustSummary) {
        try {
          historyReview = await readHistory(await completeImages());
        } catch (error: any) {
          historyReview = { flows: [], droppedRows: 1, pagesReviewed: [], pageCount: pdfPageCount,
            status: "review_required", issues: [`Complete cash-flow page review failed: ${error.message}. Existing saved history is retained.`] };
        }
      }

      if (!parsed) return empty(["Could not read text from the PDF. It may be scanned/image-only — upload a screenshot instead."]);
    } else {
      return empty(["Unsupported file type. Upload a PDF or an image (PNG/JPG)."]);
    }
  } catch (err: any) {
    console.error("[pms-statement-parser] error:", err.message);
    if (deadlineSignal.aborted || err?.name === "AbortError" || err?.name === "TimeoutError") {
      return empty([alternative
        ? "Statement reading reached its time limit. The uploaded source remains saved; retry reading this draft without uploading again."
        : "Statement reading timed out. Nothing was saved. Please retry the same file once; if it times out again, use an account-level statement containing the required figures and full cash-flow history."]);
    }
    return empty([`Statement processing failed: ${err.message}`]);
  }

  if (alternative) {
    const result = alternativeValuationResult(parsed);
    if (expectedFundName && result.fundName && !fundNamesMatch(expectedFundName, result.fundName))
      result.errors.push(`The source names ${result.fundName}; the selected investment is ${expectedFundName}. Confirm the destination before saving.`);
    return result;
  }
  const { classifyPmsStatement, validatePmsValuation } = await import("./pms-statement-semantics");
  if (verifiedWallfortTotal && parsed?.isPmsDocument === true) {
    parsed = { ...parsed, statementKind: "holdings", ...verifiedWallfortTotal };
  }
  const capitalEvidence = classifyPmsStatement(parsed || {});
  if (verifiedUnifiAppraisal) capitalEvidence.unifiAppraisal = verifiedUnifiAppraisal;
  if (verifiedReportWarnings.length) capitalEvidence.reportWarnings = verifiedReportWarnings;
  if (parsed?.rohaSummary) capitalEvidence.rohaSummary = parsed.rohaSummary;
  if (parsed?.mastertrustSummary) capitalEvidence.mastertrustSummary = parsed.mastertrustSummary;
  if (verifiedWallfortTotal) capitalEvidence.warnings.push(
    "Wallfort's complete Grand Total omits the gain cell. Unrealised gain was calculated from reconciled section totals and the printed Grand Total cost and market value; it is not contributed capital.",
  );
  let invested = capitalEvidence.initialInvestment;
  const currentValue = coerceNum(parsed?.currentValue);
  const irrPct = coerceNum(parsed?.irrPct);

  const normPct = (v: any): number | null => {
    const n = coerceNum(v);
    if (n == null) return null;
    // Contract is percentage points. Small valid percentages are not fractions.
    return n;
  };

  const isPmsDocument: boolean = parsed?.isPmsDocument === true;

  // Classification uncertainty must not erase independently readable account
  // evidence. The signed report warning requires explicit native review.
  const needsClassificationReview = !isPmsDocument && (currentValue != null ||
    capitalEvidence.holdingsCost != null || !!assetDateToIso(parsed?.asOfDate));
  if (!isPmsDocument && !needsClassificationReview) {
    return empty(
      ["This does not appear to be a PMS statement. Please upload the statement or equity register issued by your PMS fund manager (e.g. Girik, Marcellus, ASK, MOAMC)."],
      "non_pms",
    );
  }

  const errors: string[] = [];
  if (needsClassificationReview) {
    const warning = "The document type could not be confirmed as PMS. Readable valuation fields are retained. Confirm the source belongs to this PMS investment before saving; no contributions or transaction history will be imported from this uncertain classification.";
    errors.push(warning);
    capitalEvidence.reportWarnings = [...(capitalEvidence.reportWarnings ?? []), warning];
    // A document-type confirmation must not approve a new capital baseline or
    // transactions inferred from an unfamiliar report.
    invested = null;
    capitalEvidence.initialInvestment = null;
    capitalEvidence.initialInvestmentLabel = null;
  }
  errors.push(...capitalEvidence.warnings);
  errors.push(...verifiedReportWarnings);
  const valuationError = validatePmsValuation(capitalEvidence, currentValue);
  if (valuationError) errors.push(valuationError);

  const extractedFundName = parsed?.fundName ? String(parsed.fundName).trim() : null;

  // Warn if the extracted fund name clearly belongs to a different fund house
  if (expectedFundName && extractedFundName && !fundNamesMatch(expectedFundName, extractedFundName)) {
    const warning = `This looks like a ${extractedFundName} statement, not ${expectedFundName}. Please check you uploaded the correct document.`;
    errors.push(warning);
    capitalEvidence.reportWarnings = [...(capitalEvidence.reportWarnings ?? []), warning];
  }

  if (currentValue == null && invested == null) {
    errors.push("Could not find invested/current value in the statement — please enter the figures manually.");
  }

  const rSI = normPct(parsed?.rSI) ?? irrPct;

  // Normalize + validate any extracted capital-flow rows (drops unusable ones).
  const { normalizeExtractedCapitalFlows } = await import("./pms-capital-flows");
  const normalizedFlows = normalizeExtractedCapitalFlows(needsClassificationReview ? [] : parsed?.capitalFlows);
  const capitalFlows = historyReview?.flows ?? normalizedFlows.flows;
  capitalEvidence.cashFlowEvidence = historyReview ?? { flows: capitalFlows, droppedRows: normalizedFlows.dropped };
  if (parsed?.rohaSummary) capitalEvidence.cashFlowEvidence = {
    flows: capitalFlows, droppedRows: normalizedFlows.dropped, status: "summary_only",
    pagesReviewed: [1], issues: ["Only the Roha account summary was reviewed; existing investor history is preserved."],
  };
  if (historyReview) errors.push(...historyReview.issues);
  else if (normalizedFlows.dropped) errors.push(`${normalizedFlows.dropped} capital-flow rows could not be read. Cash-flow history is incomplete and must be reconciled.`);

  return {
    fundName: extractedFundName,
    asOfDate: parsed?.asOfDate ? String(parsed.asOfDate).trim() : null,
    invested,
    capitalEvidence,
    currentValue,
    irrPct,
    r1m: normPct(parsed?.r1m),
    r3m: normPct(parsed?.r3m),
    r1y: normPct(parsed?.r1y),
    r3y: normPct(parsed?.r3y),
    r5y: normPct(parsed?.r5y),
    rSI,
    capitalFlows,
    documentType: needsClassificationReview ? "pms_review_required" : "pms_statement",
    errors,
  };
}

// ─── IIFL Account Statement Parser ──────────────────────────────────────────

export interface IiflHoldingRow {
  name: string;
  sourceOwnerName?: string | null;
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

const IIFL_STATEMENT_PROMPT = `${STATEMENT_RECOGNITION_GUIDANCE}
You are a financial data extraction expert. This is an IIFL / 360 ONE account statement or portfolio holdings report.

Extract ALL individual equity/stock/security positions as a JSON array of objects. Each holding object must have:
- name: The company / security name (string, required)
- entityName: Beneficial owner / account holder name if shown, else null
- quantity: Number of shares/units (number or null)
- avgCost: Average cost per share / buy price per unit (number or null)
- marketPrice: Current market price per share (number or null)
- purchaseValue: Total invested amount / cost value for this holding (number or null)
- currentValue: Current market value for this holding (number or null)
- For alternative-fund statements with a separate NAV summary (including Investec), use the TOTAL NAV / Net Asset Value in the lower-left NAV box, never the right-hand closing capital balance or NAV Per Unit. Preserve the explicit NAV date as the holding's asOfDate, even when the statement heading has a later date; use labels, not a universal left/right assumption.
- irrPct: IRR / XIRR / annualised return % for this holding if shown (number or null; e.g. 18.42 for 18.42%)
- asOfDate: Valuation date for this row if shown ("YYYY-MM-DD"), else null

Also extract a top-level asOfDate (the statement / "as on" date as "YYYY-MM-DD", or null).

Rules:
- Amounts are absolute rupees unless the statement clearly states figures are in Lakhs/Crores — if so, convert to absolute rupees.
- Strip ₹ symbols, commas, and other formatting from numbers.
- Determine each row's entityName from the beneficial owner shown on that individual row or the nearest account/entity section that contains it. Never use a family report title, advisor, relationship manager, or report-wide heading as the owner. If the row's owner cannot be established from its own row or nearest account/entity section, use null; do not guess.
- Include EVERY individual security, cash, and cash-equivalent account-balance row; do not summarise, combine, deduplicate, or truncate rows. The same security or cash label under different owners must remain separate rows.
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
        model: OPENAI_DEFAULT_MODEL,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: IIFL_STATEMENT_PROMPT },
              { type: "image_url", image_url: { url: `data:${mediaType};base64,${base64Image}`, detail: "high" } },
            ],
          },
        ],
        max_completion_tokens: 4096,
      });
      const responseText = response.choices[0]?.message?.content || "";
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return empty(["Could not read holdings from the image. Try a clearer screenshot."]);
      parsed = JSON.parse(jsonMatch[0]);
    } else if (isPdf) {
      const { PDFParse } = await import("pdf-parse");
      let text = "";
      let reader: InstanceType<typeof PDFParse> | undefined;
      try {
        reader = new PDFParse({ data: buffer });
        const r = await reader.getText();
        text = r?.text || "";
      } catch {
        text = "";
      } finally {
        await reader?.destroy().catch(() => undefined);
      }
      if (!text.trim()) return empty(["Could not read text from the PDF. It may be scanned/image-only — upload a screenshot instead."]);
      const { parseKnownIiflCurrentReport } = await import("./iifl-current-report-parser");
      const knownReport = await parseKnownIiflCurrentReport(buffer, text);
      if (knownReport) return knownReport;
      text = text.slice(0, 24000);
      const response = await openai.chat.completions.create({
        model: OPENAI_DEFAULT_MODEL,
        messages: [
          { role: "system", content: "You extract IIFL / 360 ONE equity holdings from account statements. Return strict JSON only." },
          { role: "user", content: `${IIFL_STATEMENT_PROMPT}\n\nSTATEMENT TEXT:\n${text}` },
        ],
        response_format: { type: "json_object" },
        max_completion_tokens: 4096,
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
