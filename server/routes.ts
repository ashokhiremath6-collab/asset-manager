import type { Express, Request, Response } from "express";
import { type Server } from "http";
import multer from "multer";
import { storage } from "./storage";
import { parseExcelBuffer } from "./excel-parser";
import { seedEntities, seedCompaniesFromHoldings } from "./seed-entities";
import { getStockMetrics, getStockNews, getCompanyNews, getMultipleStockMetrics, searchYahooFinance, getSectorPE, getScreenerData, getScreenerPeers } from "./financial-data";
import { getScreenerTickerMap } from "./seed-entities";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function param(req: Request, name: string): string {
  const val = req.params[name];
  return Array.isArray(val) ? val[0] : val;
}

async function resolveEntityId(entityName: string): Promise<{ entityId: string | null; needsReview: boolean }> {
  if (!entityName) return { entityId: null, needsReview: true };

  const allEntities = await storage.getEntities();
  const direct = allEntities.find(
    (e) => e.name.toLowerCase() === entityName.toLowerCase()
  );
  if (direct) return { entityId: direct.id, needsReview: false };

  const allAliases = await storage.getEntityAliases();
  const aliasMatch = allAliases.find(
    (a) => a.alias.toLowerCase() === entityName.toLowerCase()
  );
  if (aliasMatch) return { entityId: aliasMatch.entityId, needsReview: false };

  // Fuzzy: check if entity name is contained in canonical name (substring)
  const fuzzy = allEntities.find(
    (e) =>
      e.name.toLowerCase().includes(entityName.toLowerCase()) ||
      entityName.toLowerCase().includes(e.name.toLowerCase())
  );
  if (fuzzy) return { entityId: fuzzy.id, needsReview: false };

  // Word-overlap fuzzy: check if majority of words overlap
  const inputWords = entityName.toLowerCase().split(/\s+/);
  let bestMatch: { entity: typeof allEntities[0]; score: number } | null = null;
  for (const e of allEntities) {
    const entityWords = e.name.toLowerCase().split(/\s+/);
    const overlap = inputWords.filter((w) => entityWords.includes(w)).length;
    const score = overlap / Math.max(inputWords.length, entityWords.length);
    if (score >= 0.5 && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { entity: e, score };
    }
  }
  if (bestMatch) return { entityId: bestMatch.entity.id, needsReview: false };

  // No match found — auto-create the entity so data isn't lost
  const newEntity = await storage.createEntity({ name: entityName });
  return { entityId: newEntity.id, needsReview: false };
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  await seedEntities();
  await seedCompaniesFromHoldings();

  // ─── Entities ───────────────────────────────────────
  app.get("/api/entities", async (_req: Request, res: Response) => {
    const data = await storage.getEntities();
    res.json(data);
  });

  app.get("/api/entity-aliases", async (_req: Request, res: Response) => {
    const data = await storage.getEntityAliases();
    res.json(data);
  });

  app.post("/api/entity-aliases", async (req: Request, res: Response) => {
    const { entityId, alias } = req.body;
    if (!entityId || !alias) {
      res.status(400).json({ message: "entityId and alias required" });
      return;
    }
    const created = await storage.createEntityAlias({ entityId, alias });
    res.json(created);
  });

  app.delete("/api/entity-aliases/:id", async (req: Request, res: Response) => {
    await storage.deleteEntityAlias(param(req, "id"));
    res.json({ ok: true });
  });

  // ─── Snapshot Upload & Parse ────────────────────────
  app.post("/api/snapshots/upload", upload.single("file"), async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ message: "No file uploaded" });
        return;
      }

      const result = parseExcelBuffer(req.file.buffer);

      if (result.errors.length > 0 && result.holdings.length === 0) {
        res.status(400).json({ message: result.errors.join(", "), errors: result.errors });
        return;
      }

      // Return parsed preview (don't save yet)
      res.json({
        preview: result.holdings,
        asOfDate: result.asOfDate,
        errors: result.errors,
        totalHoldings: result.holdings.length,
      });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to parse file" });
    }
  });

  app.post("/api/snapshots/confirm", async (req: Request, res: Response) => {
    try {
      const { holdings, asOfDate, sourceName } = req.body;

      if (!holdings || !Array.isArray(holdings) || holdings.length === 0) {
        res.status(400).json({ message: "No holdings to save" });
        return;
      }

      // Calculate total value
      let totalValue = 0;
      for (const h of holdings) {
        if (h.currentValue) totalValue += h.currentValue;
      }

      const snapshot = await storage.createSnapshot({
        asOfDate: asOfDate || new Date().toISOString().split("T")[0],
        sourceName: sourceName || "Excel Upload",
        totalValue: totalValue || null,
      });

      // Resolve entity IDs and create holdings
      const holdingsToInsert = [];
      for (const h of holdings) {
        const { entityId, needsReview } = await resolveEntityId(h.entityName || "");
        holdingsToInsert.push({
          snapshotId: snapshot.id,
          entityId,
          companyName: h.companyName,
          ticker: h.ticker || null,
          exchange: h.exchange || null,
          market: h.market || null,
          currency: h.currency || null,
          accountId: h.accountId || null,
          quantity: h.quantity,
          lotSize: h.lotSize,
          avgCost: h.avgCost,
          allocationPct: h.allocationPct,
          purchaseValue: h.purchaseValue,
          marketPrice: h.marketPrice,
          currentValue: h.currentValue,
          gainValue: h.gainValue,
          gainPct: h.gainPct,
          needsReview: h.needsReview || needsReview,
          rawHoldingText: h.rawHoldingText,
          rawRowJson: h.rawRowJson || null,
        });
      }

      const createdHoldings = await storage.createHoldings(holdingsToInsert);

      res.json({ snapshot, holdingsCount: createdHoldings.length });
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Failed to save snapshot" });
    }
  });

  // ─── Snapshots ──────────────────────────────────────
  app.get("/api/snapshots", async (_req: Request, res: Response) => {
    const data = await storage.getSnapshots();
    res.json(data);
  });

  app.get("/api/snapshots/:id", async (req: Request, res: Response) => {
    const snap = await storage.getSnapshot(param(req, "id"));
    if (!snap) { res.status(404).json({ message: "Snapshot not found" }); return; }
    res.json(snap);
  });

  app.get("/api/snapshots/:id/holdings", async (req: Request, res: Response) => {
    const holdings = await storage.getHoldingsBySnapshot(param(req, "id"));
    res.json(holdings);
  });

  app.delete("/api/snapshots/:id", async (req: Request, res: Response) => {
    await storage.deleteSnapshot(param(req, "id"));
    res.json({ ok: true });
  });

  app.patch("/api/holdings/:id", async (req: Request, res: Response) => {
    const updated = await storage.updateHolding(param(req, "id"), req.body);
    res.json(updated);
  });

  // ─── Companies ──────────────────────────────────────
  app.get("/api/companies", async (req: Request, res: Response) => {
    const q = req.query.q as string;
    if (q) {
      const results = await storage.searchCompanies(q);
      res.json(results);
    } else {
      const data = await storage.getCompanies();
      res.json(data);
    }
  });

  app.get("/api/companies/bulk-metrics", async (_req: Request, res: Response) => {
    try {
      const allCompanies = await storage.getCompanies();
      const withTickers = allCompanies.filter((c: any) => c.ticker);
      const tickers = withTickers.map((c: any) => c.ticker!);
      if (tickers.length === 0) { res.json([]); return; }
      const screenerMap = getScreenerTickerMap();
      const metricsMap = await getMultipleStockMetrics(tickers, screenerMap);
      const result = withTickers.map((c: any) => ({
        ...c,
        metrics: metricsMap[c.ticker!] || null,
        sectorPE: getSectorPE(c.sector),
      }));
      res.json(result);
    } catch (err: any) {
      console.error("[bulk-metrics] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/companies/:id", async (req: Request, res: Response) => {
    const company = await storage.getCompany(param(req, "id"));
    if (!company) { res.status(404).json({ message: "Company not found" }); return; }
    res.json(company);
  });

  app.post("/api/companies", async (req: Request, res: Response) => {
    const created = await storage.createCompany(req.body);
    res.json(created);
  });

  app.patch("/api/companies/:id", async (req: Request, res: Response) => {
    const updated = await storage.updateCompany(param(req, "id"), req.body);
    res.json(updated);
  });

  // ─── Notes ──────────────────────────────────────────
  app.get("/api/companies/:id/notes", async (req: Request, res: Response) => {
    const note = await storage.getNotesByCompany(param(req, "id"));
    res.json(note || null);
  });

  app.post("/api/companies/:id/notes", async (req: Request, res: Response) => {
    const note = await storage.upsertNote({ ...req.body, companyId: param(req, "id") });
    res.json(note);
  });

  // ─── Catalysts ──────────────────────────────────────
  app.get("/api/companies/:id/catalysts", async (req: Request, res: Response) => {
    const data = await storage.getCatalystsByCompany(param(req, "id"));
    res.json(data);
  });

  app.post("/api/companies/:id/catalysts", async (req: Request, res: Response) => {
    const created = await storage.createCatalyst({ ...req.body, companyId: param(req, "id") });
    res.json(created);
  });

  app.patch("/api/catalysts/:id", async (req: Request, res: Response) => {
    const updated = await storage.updateCatalyst(param(req, "id"), req.body);
    res.json(updated);
  });

  app.delete("/api/catalysts/:id", async (req: Request, res: Response) => {
    await storage.deleteCatalyst(param(req, "id"));
    res.json({ ok: true });
  });

  // ─── Triggers ───────────────────────────────────────
  app.get("/api/companies/:id/triggers", async (req: Request, res: Response) => {
    const data = await storage.getTriggersByCompany(param(req, "id"));
    res.json(data);
  });

  app.post("/api/companies/:id/triggers", async (req: Request, res: Response) => {
    const created = await storage.createTrigger({ ...req.body, companyId: param(req, "id") });
    res.json(created);
  });

  app.patch("/api/triggers/:id", async (req: Request, res: Response) => {
    const updated = await storage.updateTrigger(param(req, "id"), req.body);
    res.json(updated);
  });

  app.delete("/api/triggers/:id", async (req: Request, res: Response) => {
    await storage.deleteTrigger(param(req, "id"));
    res.json({ ok: true });
  });

  // ─── Decisions ──────────────────────────────────────
  app.get("/api/decisions", async (_req: Request, res: Response) => {
    const data = await storage.getDecisions();
    res.json(data);
  });

  app.get("/api/companies/:id/decisions", async (req: Request, res: Response) => {
    const data = await storage.getDecisionsByCompany(param(req, "id"));
    res.json(data);
  });

  app.post("/api/decisions", async (req: Request, res: Response) => {
    const created = await storage.createDecision(req.body);
    res.json(created);
  });

  app.patch("/api/decisions/:id", async (req: Request, res: Response) => {
    const updated = await storage.updateDecision(param(req, "id"), req.body);
    res.json(updated);
  });

  // ─── Watchlist ──────────────────────────────────────
  app.get("/api/watchlist", async (_req: Request, res: Response) => {
    const data = await storage.getWatchlist();
    res.json(data);
  });

  app.post("/api/watchlist", async (req: Request, res: Response) => {
    const created = await storage.addToWatchlist(req.body);
    res.json(created);
  });

  app.patch("/api/watchlist/:id", async (req: Request, res: Response) => {
    const updated = await storage.updateWatchlistItem(param(req, "id"), req.body);
    res.json(updated);
  });

  app.delete("/api/watchlist/:id", async (req: Request, res: Response) => {
    await storage.removeFromWatchlist(param(req, "id"));
    res.json({ ok: true });
  });

  // ─── Themes ─────────────────────────────────────────
  app.get("/api/themes", async (_req: Request, res: Response) => {
    const data = await storage.getThemes();
    res.json(data);
  });

  app.get("/api/themes/:id", async (req: Request, res: Response) => {
    const theme = await storage.getTheme(param(req, "id"));
    if (!theme) { res.status(404).json({ message: "Theme not found" }); return; }
    const themeCompanies = await storage.getThemeCompanies(theme.id);
    const sources = await storage.getThemeSources(theme.id);
    res.json({ ...theme, companies: themeCompanies, sources });
  });

  app.post("/api/themes", async (req: Request, res: Response) => {
    const theme = await storage.createTheme(req.body);
    res.json(theme);
  });

  app.post("/api/themes/:id/companies", async (req: Request, res: Response) => {
    const created = await storage.createThemeCompany({ ...req.body, themeId: param(req, "id") });
    res.json(created);
  });

  app.post("/api/themes/:id/sources", async (req: Request, res: Response) => {
    const created = await storage.createThemeSource({ ...req.body, themeId: param(req, "id") });
    res.json(created);
  });

  // ─── Security Search (Yahoo Finance) ────────────────
  app.get("/api/search/securities", async (req: Request, res: Response) => {
    const q = (req.query.q as string || "");
    if (!q.trim()) { res.json([]); return; }
    try {
      const results = await searchYahooFinance(q);
      res.json(results);
    } catch (err: any) {
      console.error("[search] Error:", err.message);
      res.json([]);
    }
  });

  // ─── Financial Data ─────────────────────────────────
  app.get("/api/companies/:id/metrics", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company?.ticker) {
        res.json({ error: "No ticker configured for this company" });
        return;
      }
      const screenerMap = getScreenerTickerMap();
      const screenerTicker = screenerMap[company.ticker] || undefined;
      const metrics = await getStockMetrics(company.ticker, screenerTicker);
      res.json(metrics);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/companies/:id/news", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company) {
        res.json({ company: [], industry: [] });
        return;
      }
      const news = await getCompanyNews(company.name, company.ticker, company.sector);
      res.json(news);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/companies/:id/screener", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company?.ticker) {
        res.json({ pros: [], cons: [] });
        return;
      }
      const screenerMap = getScreenerTickerMap();
      const screenerTicker = screenerMap[company.ticker];
      if (!screenerTicker) {
        res.json({ pros: [], cons: [] });
        return;
      }
      const data = await getScreenerData(screenerTicker);
      res.json(data);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/companies/:id/screener-peers", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      if (!company?.ticker) {
        res.json([]);
        return;
      }
      const screenerMap = getScreenerTickerMap();
      const screenerTicker = screenerMap[company.ticker] || company.ticker;
      const peers = await getScreenerPeers(screenerTicker);
      const filtered = peers.filter(p => p.screenerTicker.toUpperCase() !== screenerTicker.toUpperCase());
      res.json(filtered);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Peers ──────────────────────────────────────────
  app.get("/api/companies/:id/peers", async (req: Request, res: Response) => {
    const peersList = await storage.getPeersByCompany(param(req, "id"));
    res.json(peersList);
  });

  app.post("/api/companies/:id/peers", async (req: Request, res: Response) => {
    const { peerName, peerTicker } = req.body;
    if (!peerName) { res.status(400).json({ message: "peerName required" }); return; }
    const created = await storage.createPeer({ companyId: param(req, "id"), peerName, peerTicker: peerTicker || null });
    res.json(created);
  });

  app.delete("/api/peers/:id", async (req: Request, res: Response) => {
    await storage.deletePeer(param(req, "id"));
    res.json({ ok: true });
  });

  // ─── Peer Comps Table (fetch metrics for all peers) ─
  app.get("/api/companies/:id/peer-comps", async (req: Request, res: Response) => {
    try {
      const company = await storage.getCompany(param(req, "id"));
      const peersList = await storage.getPeersByCompany(param(req, "id"));
      const tickers: string[] = [];
      if (company?.ticker) tickers.push(company.ticker);
      for (const p of peersList) {
        if (p.peerTicker) tickers.push(p.peerTicker);
      }
      if (tickers.length === 0) { res.json([]); return; }
      const screenerMap = getScreenerTickerMap();
      const metricsMap = await getMultipleStockMetrics(tickers, screenerMap);
      const result = tickers.map((t) => ({
        ticker: t,
        name: t === company?.ticker ? company.name : peersList.find(p => p.peerTicker === t)?.peerName || t,
        isSubject: t === company?.ticker,
        ...metricsMap[t],
      }));
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Mock Theme Generation ─────────────────────────
  const SECTOR_TEMPLATES: Record<string, { companies: any[]; sources: any[]; brief: string; risks: string; indicators: string[] }> = {
    defence: {
      brief: `India's defence sector is undergoing a paradigm shift with the government's push for self-reliance under Atmanirbhar Bharat. Defence capital expenditure has grown at ~15% CAGR over 5 years, with 68% indigenization target for procurement. Key structural drivers include modernization of armed forces, rising geopolitical tensions, growing export ambitions ($5B target by 2025), and private sector participation through defence corridors. The order pipeline exceeds Rs 4 lakh crore with visibility extending 5-7 years for key platforms.`,
      risks: `Key risks: 1) Policy reversal or budget reprioritization away from defence, 2) Execution delays in large programmes (historically 2-3 year slippages), 3) Single-client dependency on MoD for most companies, 4) Technology transfer risks and sanctions exposure, 5) Working capital intensity due to milestone-based payments, 6) Currency risk on imported sub-systems, 7) New entrant competition from Adani/Tata in private sector defence.`,
      indicators: ["Defence budget allocation and capital outlay growth", "Order inflow announcements and RFP pipeline", "Indigenization percentage trends in new contracts", "Defence export data (quarterly DGFT)", "FDI policy changes in defence manufacturing", "Payment cycle and receivable days for defence PSUs"],
      companies: [
        { companyName: "Hindustan Aeronautics Ltd", ticker: "HAL", relevanceScore: 95, rationale: "Monopoly in domestic aircraft manufacturing with Rs 94,000 Cr order book. Tejas Mk2, LCH, and IMRH provide multi-decade growth visibility", qualityScore: 9, growthScore: 8, valuationScore: 4 },
        { companyName: "Bharat Electronics Ltd", ticker: "BEL", relevanceScore: 92, rationale: "Diversified defence electronics portfolio across radar, EW, communication systems. Order book Rs 76,000 Cr with 4x book-to-bill", qualityScore: 9, growthScore: 7, valuationScore: 5 },
        { companyName: "Cochin Shipyard Ltd", ticker: "COCHINSHIP", relevanceScore: 88, rationale: "India's largest shipyard by capacity. Building aircraft carrier, ASW corvettes. Ship repair revenue provides earnings stability", qualityScore: 8, growthScore: 8, valuationScore: 6 },
        { companyName: "Data Patterns India Ltd", ticker: "DATAPATTNS", relevanceScore: 85, rationale: "Niche player in radar, EW and defence communication. High ROCE business with vertically integrated design-to-production model", qualityScore: 8, growthScore: 9, valuationScore: 3 },
        { companyName: "Bharat Dynamics Ltd", ticker: "BDL", relevanceScore: 84, rationale: "Sole manufacturer of guided missiles and torpedoes. Akash, QRSAM, Astra missile programmes drive order book to Rs 19,000 Cr", qualityScore: 7, growthScore: 8, valuationScore: 5 },
        { companyName: "Mazagon Dock Shipbuilders", ticker: "MAZDOCK", relevanceScore: 82, rationale: "Sole submarine builder for Indian Navy. Scorpene-class follow-on order and P75I programme provide 10-year revenue visibility", qualityScore: 7, growthScore: 7, valuationScore: 6 },
        { companyName: "MTAR Technologies Ltd", ticker: "MTARTECH", relevanceScore: 80, rationale: "Precision engineering for defence, space and nuclear. Key supplier for BrahMos, GSLV programme with clean room manufacturing", qualityScore: 7, growthScore: 8, valuationScore: 5 },
        { companyName: "Solar Industries India Ltd", ticker: "SOLARINDS", relevanceScore: 78, rationale: "Leading explosives manufacturer pivoting to defence ammunition and drones. Pinaka rockets, Nagastra-1 loitering munitions", qualityScore: 8, growthScore: 9, valuationScore: 3 },
        { companyName: "Garden Reach Shipbuilders", ticker: "GRSE", relevanceScore: 76, rationale: "Building ASW corvettes, LCU and survey vessels. Diversified order book across Navy and Coast Guard with export potential", qualityScore: 7, growthScore: 7, valuationScore: 6 },
        { companyName: "Paras Defence & Space Tech", ticker: "PARAS", relevanceScore: 74, rationale: "Optics and defence electronics specialist. EO/IR systems, space-grade optics. Niche positioning with high barriers to entry", qualityScore: 7, growthScore: 8, valuationScore: 4 },
        { companyName: "Zen Technologies Ltd", ticker: "ZENTEC", relevanceScore: 72, rationale: "Anti-drone systems and combat training simulators. Export orders growing, counter-drone demand accelerating globally", qualityScore: 6, growthScore: 8, valuationScore: 5 },
        { companyName: "Astra Microwave Products", ticker: "ASTRAMICRO", relevanceScore: 70, rationale: "RF and microwave components for radar and EW. Critical sub-system supplier to BEL, HAL, DRDO programmes", qualityScore: 7, growthScore: 7, valuationScore: 5 },
      ],
      sources: [
        { title: "Defence Budget Analysis FY2026", source: "PIB", url: "https://pib.gov.in", publishedAt: "2025-07-23", snippet: "Defence allocation increased by 13% to Rs 6.81 lakh crore with capital outlay at Rs 1.80 lakh crore" },
        { title: "Atmanirbhar in Defence: Progress Report", source: "DPIIT", url: "https://makeinindia.com", publishedAt: "2025-06-15", snippet: "68% indigenization target achieved in new contracts, 411 items on positive indigenization list" },
        { title: "Indian Defence Exports Cross $3B", source: "LiveMint", url: "https://livemint.com", publishedAt: "2025-08-01", snippet: "India's defence exports have grown 14x in 7 years, targeting $5B by 2028" },
        { title: "Private Sector Gets 25% Defence Orders", source: "Economic Times", url: "https://economictimes.com", publishedAt: "2025-09-12", snippet: "Private sector defence orders cross Rs 1 lakh crore mark, up from near-zero 5 years ago" },
        { title: "Defence Corridor Update: UP & Tamil Nadu", source: "Business Standard", url: "https://business-standard.com", publishedAt: "2025-07-30", snippet: "Combined investment commitments of Rs 45,000 crore across both defence industrial corridors" },
      ],
    },
    chemicals: {
      brief: `India's specialty chemicals sector is a $40B+ industry growing at 12-14% CAGR, driven by China+1 supply chain diversification. Indian companies are gaining global market share in agrochemicals, pharma intermediates, fluorochemicals, and performance chemicals. Key enablers include competitive manufacturing costs, strong process chemistry talent, environmental compliance advantages vs China, and PLI scheme support. The sector benefits from import substitution and growing domestic demand from end-user industries.`,
      risks: `Key risks: 1) China capacity restart and price dumping in commodity chemicals, 2) Crude oil/gas price volatility affecting feedstock costs, 3) Environmental regulation tightening increasing compliance costs, 4) Customer concentration risk with top 5 clients, 5) Forex exposure on export revenues, 6) Capex execution risk on new plants, 7) Technology obsolescence in fast-evolving segments.`,
      indicators: ["China factory utilization rates and export volumes", "Crude oil and naphtha price trends", "PLI scheme disbursement and new approvals", "Anti-dumping duty investigations", "Quarterly export growth data for chemicals", "PCPIR cluster capacity utilization"],
      companies: [
        { companyName: "SRF Ltd", ticker: "SRF", relevanceScore: 94, rationale: "Diversified chemicals leader in fluorochemicals, packaging films, technical textiles. R134a refrigerant gas leadership, HFC transition beneficiary", qualityScore: 9, growthScore: 8, valuationScore: 5 },
        { companyName: "Navin Fluorine International", ticker: "NAVINFLUOR", relevanceScore: 90, rationale: "Fluorospecialty chemicals CDMO with CRAMS business for global agrochemical and pharma majors. High-value CGMP facility", qualityScore: 8, growthScore: 9, valuationScore: 4 },
        { companyName: "PI Industries Ltd", ticker: "PIIND", relevanceScore: 88, rationale: "CSM/CDMO leader for global agrochemical innovators. $1.5B+ order book with 15+ active molecules in pipeline", qualityScore: 9, growthScore: 8, valuationScore: 4 },
        { companyName: "Clean Science & Technology", ticker: "CLEAN", relevanceScore: 86, rationale: "Performance chemicals with proprietary catalytic processes. MEHQ, guaiacol, anisole with 40%+ EBITDA margins", qualityScore: 9, growthScore: 7, valuationScore: 4 },
        { companyName: "Deepak Nitrite Ltd", ticker: "DEEPAKNTR", relevanceScore: 84, rationale: "Phenol-acetone self-sufficiency via Dahej plant. Basic and fine chemicals integration with downstream derivatives", qualityScore: 8, growthScore: 7, valuationScore: 5 },
        { companyName: "Aarti Industries Ltd", ticker: "AARTIIND", relevanceScore: 82, rationale: "Benzene-based specialty chemicals with backward integration. Multi-year contracts worth $2B with global agrochemical firms", qualityScore: 8, growthScore: 7, valuationScore: 6 },
        { companyName: "Gujarat Fluorochemicals", ticker: "FLUOROCHEM", relevanceScore: 80, rationale: "Fluoropolymers and refrigerant gases with pivot to new-energy chemicals. PTFE capacity expansion underway", qualityScore: 7, growthScore: 8, valuationScore: 5 },
        { companyName: "Vinati Organics Ltd", ticker: "VINATIORGA", relevanceScore: 78, rationale: "Global leader in IBB and ATBS with 65%+ market share. Butylphenol capacity addition for anti-oxidant market", qualityScore: 8, growthScore: 7, valuationScore: 4 },
        { companyName: "Anupam Rasayan India", ticker: "ANURAS", relevanceScore: 76, rationale: "Life sciences CDMO with 10+ active products for global agrochemical and pharma innovators. Multi-year contracts", qualityScore: 7, growthScore: 8, valuationScore: 5 },
        { companyName: "Alkyl Amines Chemicals", ticker: "ALKYLAMINE", relevanceScore: 74, rationale: "Leading aliphatic amines manufacturer with wide product range. Pharma and agrochemical intermediates", qualityScore: 7, growthScore: 6, valuationScore: 5 },
        { companyName: "Astec Lifesciences Ltd", ticker: "ASTEC", relevanceScore: 72, rationale: "Agrochemical active ingredients with enterprise synthesis capabilities. Triazole fungicides specialist", qualityScore: 6, growthScore: 7, valuationScore: 6 },
        { companyName: "Fine Organic Industries", ticker: "FINEORG", relevanceScore: 70, rationale: "Oleochemical-based additives for polymers, food, cosmetics. Global distribution with R&D-driven product portfolio", qualityScore: 8, growthScore: 6, valuationScore: 4 },
      ],
      sources: [
        { title: "India Specialty Chemicals: China+1 Acceleration", source: "McKinsey", url: "https://mckinsey.com", publishedAt: "2025-05-15", snippet: "India's share in global specialty chemicals has risen from 3% to 6% in 5 years" },
        { title: "PLI for Chemicals: Rs 5,000 Cr Scheme Progress", source: "DPIIT", url: "https://dpiit.gov.in", publishedAt: "2025-06-20", snippet: "42 companies approved under PLI for bulk drugs and chemical intermediates" },
        { title: "China Environmental Crackdown: Impact on Indian Chemical Exports", source: "ICIS", url: "https://icis.com", publishedAt: "2025-07-10", snippet: "Yangtze Delta restrictions benefit Indian manufacturers in dyes and pigments" },
      ],
    },
  };

  function getThemeTemplate(query: string) {
    const q = query.toLowerCase();
    if (q.includes("defence") || q.includes("defense") || q.includes("military") || q.includes("aerospace")) return SECTOR_TEMPLATES.defence;
    if (q.includes("chemical") || q.includes("specialty") || q.includes("agrochemical") || q.includes("pharma intermediate")) return SECTOR_TEMPLATES.chemicals;
    return null;
  }

  function generateGenericCompanies(query: string): any[] {
    return [
      { companyName: `${query} Leader Co Ltd`, ticker: null, relevanceScore: 90, rationale: `Market leader in ${query} segment with strong moat`, qualityScore: 8, growthScore: 8, valuationScore: 5 },
      { companyName: `${query} Tech Solutions`, ticker: null, relevanceScore: 85, rationale: `Technology-driven approach to ${query}`, qualityScore: 7, growthScore: 8, valuationScore: 5 },
      { companyName: `${query} Industries Ltd`, ticker: null, relevanceScore: 80, rationale: `Diversified ${query} operations`, qualityScore: 7, growthScore: 7, valuationScore: 6 },
      { companyName: `${query} Infra Corp`, ticker: null, relevanceScore: 75, rationale: `Infrastructure provider for ${query} sector`, qualityScore: 6, growthScore: 7, valuationScore: 6 },
      { companyName: `${query} Materials Ltd`, ticker: null, relevanceScore: 70, rationale: `Raw materials and inputs for ${query}`, qualityScore: 6, growthScore: 6, valuationScore: 7 },
    ];
  }

  app.post("/api/themes/generate", async (req: Request, res: Response) => {
    const { query, geography } = req.body;
    if (!query) { res.status(400).json({ message: "Query required" }); return; }

    const template = getThemeTemplate(query);

    const theme = await storage.createTheme({
      name: query,
      geography: geography || "India",
      keywordsJson: query.split(" "),
      industryBrief: template?.brief || `The ${query} sector is experiencing structural shifts driven by policy changes, technology adoption, and changing consumer behavior. Key tailwinds include government incentives, rising domestic demand, and export opportunities. Headwinds include regulatory uncertainty, global competition, and capital intensity.`,
      risksText: template?.risks || `Key risks: 1) Policy reversal or regulatory changes, 2) Global macro slowdown affecting demand, 3) Competitive disruption from new entrants, 4) Input cost inflation, 5) Currency volatility for export-oriented companies.`,
      indicatorsJson: template?.indicators || [
        "Government budget allocations and policy announcements",
        "Industry order book growth rates",
        "Capacity utilization trends",
        "Export data and global demand indicators",
        "Raw material price trends",
      ],
    });

    const companies = template?.companies || generateGenericCompanies(query);
    for (const c of companies) {
      await storage.createThemeCompany({ ...c, themeId: theme.id });
    }

    const sources = template?.sources || [
      { title: `${query} Sector Overview`, source: "Industry Report", url: "", publishedAt: "2025-01-15", snippet: `Comprehensive analysis of the ${query} sector in ${geography || "India"}` },
    ];
    for (const s of sources) {
      await storage.createThemeSource({ ...s, themeId: theme.id });
    }

    const themeWithDetails = await storage.getTheme(theme.id);
    const themeCompanies = await storage.getThemeCompanies(theme.id);
    const themeSources = await storage.getThemeSources(theme.id);

    res.json({ ...themeWithDetails, companies: themeCompanies, sources: themeSources });
  });

  app.get("/api/themes/:id/financials", async (req: Request, res: Response) => {
    try {
      const themeCompanies = await storage.getThemeCompanies(param(req, "id"));
      const tickers = themeCompanies.filter(c => c.ticker).map(c => c.ticker!);
      if (tickers.length === 0) { res.json([]); return; }
      const metricsMap = await getMultipleStockMetrics(tickers);
      const results = themeCompanies
        .filter(c => c.ticker && metricsMap[c.ticker])
        .map(c => ({
          companyName: c.companyName,
          ticker: c.ticker,
          ...metricsMap[c.ticker!],
        }));
      res.json(results);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ─── Dashboard Summary ─────────────────────────────
  app.get("/api/dashboard", async (_req: Request, res: Response) => {
    const allSnapshots = await storage.getSnapshots();
    const latestSnapshot = allSnapshots[0];
    
    let holdings: any[] = [];
    let totalValue = 0;
    let entityBreakdown: Record<string, number> = {};
    
    if (latestSnapshot) {
      holdings = await storage.getHoldingsBySnapshot(latestSnapshot.id);
      totalValue = latestSnapshot.totalValue || 0;
      
      const allEntities = await storage.getEntities();
      for (const h of holdings) {
        const entity = allEntities.find(e => e.id === h.entityId);
        const entityName = entity?.name || "Unassigned";
        entityBreakdown[entityName] = (entityBreakdown[entityName] || 0) + (h.currentValue || 0);
      }
    }

    const pendingDecisions = (await storage.getDecisions()).filter(d => d.reviewDate && new Date(d.reviewDate) <= new Date());
    const watchlistItems = await storage.getWatchlist();
    const themes = await storage.getThemes();

    const topPositions = [...holdings]
      .sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0))
      .slice(0, 5);

    const biggestMovers = [...holdings]
      .filter(h => h.gainPct !== null)
      .sort((a, b) => Math.abs(b.gainPct || 0) - Math.abs(a.gainPct || 0))
      .slice(0, 5);

    res.json({
      hasSnapshot: !!latestSnapshot,
      latestSnapshot: latestSnapshot || null,
      totalValue,
      holdingsCount: holdings.length,
      entityBreakdown,
      topPositions,
      biggestMovers,
      pendingReviews: pendingDecisions.length,
      watchlistCount: watchlistItems.length,
      themesCount: themes.length,
      needsReviewCount: holdings.filter(h => h.needsReview).length,
    });
  });

  return httpServer;
}
