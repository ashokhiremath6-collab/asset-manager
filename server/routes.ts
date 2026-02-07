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
  app.post("/api/themes/generate", async (req: Request, res: Response) => {
    const { query, geography } = req.body;
    if (!query) { res.status(400).json({ message: "Query required" }); return; }

    const theme = await storage.createTheme({
      name: query,
      geography: geography || "India",
      keywordsJson: query.split(" "),
      industryBrief: `The ${query} sector is experiencing structural shifts driven by policy changes, technology adoption, and changing consumer behavior. Key tailwinds include government incentives, rising domestic demand, and export opportunities. Headwinds include regulatory uncertainty, global competition, and capital intensity. [Demo Data - connect API keys for real analysis]`,
      risksText: `Key risks: 1) Policy reversal or regulatory changes, 2) Global macro slowdown affecting demand, 3) Competitive disruption from new entrants, 4) Input cost inflation, 5) Currency volatility for export-oriented companies.`,
      indicatorsJson: [
        "Government budget allocations and policy announcements",
        "Industry order book growth rates",
        "Capacity utilization trends",
        "Export data and global demand indicators",
        "Raw material price trends",
      ],
    });

    const mockCompanies = [
      { companyName: "Hindustan Aeronautics Ltd", ticker: "HAL", relevanceScore: 95, rationale: "Monopoly position in domestic aircraft manufacturing with strong order book visibility", qualityScore: 9, growthScore: 8, valuationScore: 4, evidenceJson: ["https://example.com/hal-analysis"] },
      { companyName: "Bharat Electronics Ltd", ticker: "BEL", relevanceScore: 90, rationale: "Key avionics and radar systems supplier with diversified defence electronics portfolio", qualityScore: 9, growthScore: 7, valuationScore: 5, evidenceJson: ["https://example.com/bel-analysis"] },
      { companyName: "Data Patterns India Ltd", ticker: "DATAPATTNS", relevanceScore: 85, rationale: "Niche player in radar, electronic warfare, and defence communication systems", qualityScore: 8, growthScore: 9, valuationScore: 3, evidenceJson: ["https://example.com/datapattns-analysis"] },
      { companyName: "MTAR Technologies Ltd", ticker: "MTARTECH", relevanceScore: 80, rationale: "Precision engineering capabilities serving defence and space sectors", qualityScore: 7, growthScore: 8, valuationScore: 5, evidenceJson: ["https://example.com/mtar-analysis"] },
      { companyName: "Mazagon Dock Shipbuilders", ticker: "MAZDOCK", relevanceScore: 78, rationale: "Primary submarine and warship builder for Indian Navy", qualityScore: 7, growthScore: 7, valuationScore: 6, evidenceJson: ["https://example.com/mazdock-analysis"] },
    ];

    for (const c of mockCompanies) {
      await storage.createThemeCompany({ ...c, themeId: theme.id });
    }

    const mockSources = [
      { title: "Defence Budget Analysis FY2025", source: "PIB", url: "https://pib.gov.in/defence-budget", publishedAt: "2024-07-23", snippet: "Defence allocation increased by 13% to Rs 6.21 lakh crore..." },
      { title: "Make in India: Defence Manufacturing", source: "DPIIT", url: "https://makeinindia.com/defence", publishedAt: "2024-06-15", snippet: "68% indigenization target for defence procurement..." },
      { title: "Indian Defence Exports Cross $2.5B", source: "LiveMint", url: "https://livemint.com/defence-exports", publishedAt: "2024-08-01", snippet: "India's defence exports have grown 10x in 5 years..." },
    ];

    for (const s of mockSources) {
      await storage.createThemeSource({ ...s, themeId: theme.id });
    }

    const themeWithDetails = await storage.getTheme(theme.id);
    const themeCompanies = await storage.getThemeCompanies(theme.id);
    const sources = await storage.getThemeSources(theme.id);

    res.json({ ...themeWithDetails, companies: themeCompanies, sources });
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
