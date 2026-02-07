import { 
  Company, 
  Snapshot, 
  OpportunityTheme, 
  NewsItem, 
  Decision,
  CANONICAL_ENTITIES 
} from "./types";
import { addDays, subDays, format } from "date-fns";

// Mock Data Generators

const generateNews = (count: number, companyName: string): NewsItem[] => {
  return Array.from({ length: count }).map((_, i) => ({
    id: `news-${i}`,
    title: `${companyName} reports ${['strong', 'mixed', 'weak'][i % 3]} Q3 earnings with ${['15%', '20%', '5%'][i % 3]} growth`,
    source: ['Bloomberg', 'Reuters', 'LiveMint', 'Economic Times'][i % 4],
    publishedAt: subDays(new Date(), i * 2).toISOString(),
    url: '#'
  }));
};

const generateMockCompany = (id: string, name: string, ticker: string): Company => {
  return {
    id,
    name,
    ticker,
    exchange: 'NSE',
    market: 'India',
    sector: ['Defence', 'Technology', 'FMCG', 'Chemicals'][Math.floor(Math.random() * 4)],
    dossier: {
      metrics: {
        marketCap: Math.random() * 50000,
        peRatio: 15 + Math.random() * 40,
        roe: 10 + Math.random() * 20,
        roce: 12 + Math.random() * 25,
        profitMargins: 5 + Math.random() * 15,
        asOf: new Date().toISOString()
      },
      news: generateNews(3, name),
      thesis: {
        mainThesis: "Market leader with strong moats in a growing sector.",
        risks: ["Regulatory headwinds", "Raw material inflation"]
      },
      catalysts: [
        {
          id: 'cat-1',
          description: "New plant commissioning in Gujarat",
          impact: 'High',
          status: 'Pending',
          date: '2025-Q3'
        }
      ],
      triggers: [
        {
          id: 'trig-1',
          condition: "Stock price falls below 200 DMA",
          rationale: "Technical breakdown might indicate deeper issues",
          type: 'Review'
        }
      ],
      decisions: []
    }
  };
};

// Mock Provider Service
export const MockEquityProvider = {
  searchSecurities: async (query: string) => {
    // Simulate network delay
    await new Promise(resolve => setTimeout(resolve, 500));
    
    const mockDb = [
      { name: "Reliance Industries", ticker: "RELIANCE" },
      { name: "HDFC Bank", ticker: "HDFCBANK" },
      { name: "Infosys", ticker: "INFY" },
      { name: "Tata Motors", ticker: "TATAMOTORS" },
      { name: "Asian Paints", ticker: "ASIANPAINT" },
      { name: "Bajaj Finance", ticker: "BAJFINANCE" },
      { name: "Data Patterns", ticker: "DATAPATTNS" },
      { name: "MTAR Technologies", ticker: "MTARTECH" },
    ];
    
    return mockDb.filter(c => c.name.toLowerCase().includes(query.toLowerCase()) || c.ticker.includes(query.toUpperCase()));
  },

  getCompanyProfile: async (id: string) => {
    await new Promise(resolve => setTimeout(resolve, 300));
    return generateMockCompany(id, "Sample Company", "TICKER");
  },

  getDashboardData: async () => {
    await new Promise(resolve => setTimeout(resolve, 300));
    return {
      totalValue: 12500000,
      dailyChange: 154000,
      dailyChangePct: 1.25,
      topGainers: [
        { name: "Data Patterns", change: 5.4 },
        { name: "HAL", change: 3.2 },
        { name: "Mazagon Dock", change: 2.8 }
      ],
      recentNews: [
        { title: "Defence Ministry approves new acquisition proposals worth 8000cr", source: "PIB", time: "2h ago" },
        { title: "Chemical sector outlook revised to stable", source: "CRISIL", time: "4h ago" }
      ]
    };
  }
};

export const MockOpportunityProvider = {
  searchTheme: async (query: string): Promise<OpportunityTheme> => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    return {
      id: 'theme-defence',
      name: query,
      geography: 'India',
      description: "Indian defence sector is undergoing a structural shift driven by indigenization (Atmanirbhar Bharat) and export opportunities.",
      indicators: [
        "Defence budget allocation growth",
        "Order book to bill ratios",
        "Export authorization data"
      ],
      companies: [
        { id: 'c1', name: 'Hindustan Aeronautics', ticker: 'HAL', relevanceScore: 95, rationale: 'Monopoly in aircraft manufacturing', metrics: { quality: 9, growth: 8, valuation: 4 } },
        { id: 'c2', name: 'Bharat Electronics', ticker: 'BEL', relevanceScore: 90, rationale: 'Key avionics and radar supplier', metrics: { quality: 9, growth: 7, valuation: 5 } },
        { id: 'c3', name: 'Data Patterns', ticker: 'DATAPATTNS', relevanceScore: 85, rationale: 'Niche radar and electronic warfare player', metrics: { quality: 8, growth: 9, valuation: 3 } },
      ]
    };
  }
};
