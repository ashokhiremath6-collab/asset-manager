import express, { type Request, Response, NextFunction } from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import passport from "passport";
import { registerRoutes } from "./routes";
import { createServer } from "http";
import { pool } from "./db";
import { setupAuth } from "./auth";
import { warmupBenchmarkCache, getCurrentBenchmarkData, type BenchmarkReturns } from "./mf-data";
import { storage } from "./storage";

const app = express();
const httpServer = createServer(app);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

let appReady = false;

const LOADING_HTML = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Equity Decision Desk</title><meta http-equiv="refresh" content="2"></head><body style="display:flex;align-items:center;justify-content:center;height:100vh;font-family:system-ui;background:#0f172a;color:#e2e8f0"><div style="text-align:center"><h2>Starting up...</h2><p>Please wait a moment</p></div></body></html>';

app.use((req, res, next) => {
  if (!appReady) {
    res.status(200).type("html").send(LOADING_HTML);
    return;
  }
  next();
});

app.use(
  express.json({
    limit: "50mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false, limit: "50mb" }));

const PgStore = connectPgSimple(session);

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse && path.startsWith("/api/bank-cash")) {
        logLine += " :: [bank response redacted]";
      } else if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      log(logLine);
    }
  });

  next();
});

const port = parseInt(process.env.PORT || "5000", 10);
httpServer.listen({ port, host: "0.0.0.0" }, () => {
  log(`listening on port ${port}, initializing...`);
});

(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "session" (
        "sid" varchar NOT NULL COLLATE "default",
        "sess" json NOT NULL,
        "expire" timestamp(6) NOT NULL,
        CONSTRAINT "session_pkey" PRIMARY KEY ("sid")
      ) WITH (OIDS=FALSE);
      CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS "insurance_policies" (
        "id" varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" varchar,
        "policy_number" text NOT NULL,
        "policy_name" text NOT NULL,
        "insurer" text,
        "policy_type" text,
        "plan_name" text,
        "premium_amount" real,
        "sum_assured" real,
        "current_value" real,
        "maturity_date" text,
        "start_date" text,
        "premium_frequency" text,
        "status" text DEFAULT 'Active',
        "nominee" text,
        "units" real,
        "nav" real,
        "fund_value" real,
        "notes" text,
        "source" text,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now()
      );
    `);

    // Required so express-session trusts the X-Forwarded-Proto header from
    // Replit's HTTPS proxy; without it, `secure: true` cookies are never set.
    app.set("trust proxy", 1);
    app.use(
      session({
        store: new PgStore({
          pool,
          tableName: "session",
        }),
        secret: (() => {
          if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
          if (process.env.NODE_ENV === "production") {
            throw new Error("SESSION_SECRET environment variable is required in production. Set it in your Replit Secrets.");
          }
          return "dev-only-local-secret-not-for-production";
        })(),
        resave: false,
        saveUninitialized: false,
        cookie: {
          maxAge: 30 * 24 * 60 * 60 * 1000,
          httpOnly: true,
          // The app is served over HTTPS on Replit (both the dev preview and
          // deployments) and is embedded in a cross-site iframe. Cookies must be
          // `secure` + `sameSite: "none"` to be stored/sent in that context;
          // `sameSite: "lax"` is dropped inside the iframe, forcing re-login.
          secure: true,
          sameSite: "none",
        },
      })
    );

    app.use(passport.initialize());
    app.use(passport.session());
    setupAuth();

    await registerRoutes(httpServer, app);

    (async () => {
      try {
        const { storage } = await import("./storage");
        const { db } = await import("./db");
        const { users, entities, portfolios } = await import("../shared/schema");
        const { isNull, eq, sql: dsql } = await import("drizzle-orm");
        const [orphanCheck] = await db.select().from(entities).where(isNull(entities.userId)).limit(1);
        if (orphanCheck) {
          const allUsers = await db.select().from(users);
          if (allUsers.length > 0) {
            let owner = allUsers[0];
            if (allUsers.length > 1) {
              let maxCount = 0;
              for (const u of allUsers) {
                const [{ count }] = await db.select({ count: dsql<number>`count(*)` }).from(portfolios).where(eq(portfolios.userId, u.id));
                if (Number(count) > maxCount) { maxCount = Number(count); owner = u; }
              }
            }
            await storage.migrateNullUserIds(owner.id);
            console.log(`[startup] Migrated legacy null-userId data to user: ${owner.username}`);
          }
        }
      } catch (err: any) {
        console.error("[startup] Legacy data migration error:", err.message);
      }
    })();

    app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
      const status = err.status || err.statusCode || 500;
      const message = err.message || "Internal Server Error";

      console.error("Internal Server Error:", err);

      if (res.headersSent) {
        return next(err);
      }

      return res.status(status).json({ message });
    });

    if (process.env.NODE_ENV !== "development") {
      const path = await import("path");
      const fs = await import("fs");
      const distPath = path.resolve(process.cwd(), "dist", "public");
      if (fs.existsSync(distPath)) {
        app.use(express.static(distPath, { maxAge: "1y", immutable: true, index: false }));
        app.use("/{*path}", (_req: Request, res: Response) => {
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          res.setHeader("Pragma", "no-cache");
          res.setHeader("Expires", "0");
          res.sendFile(path.resolve(distPath, "index.html"));
        });
        console.log("Static files configured from:", distPath);
      } else {
        console.error("WARNING: dist/public not found at", distPath);
      }
    } else {
      const { setupVite } = await import("./vite");
      await setupVite(httpServer, app);
    }

    appReady = true;
    log(`fully initialized and ready`);

    // Background: pre-load benchmark cache from DB, then retry until mfapi.in responds
    const getFromDb = () => storage.getAppSetting<BenchmarkReturns>("benchmark_nifty500_tri");
    const saveToDb = (data: BenchmarkReturns) => storage.setAppSetting("benchmark_nifty500_tri", data);

    async function tryBenchmarkWarmup(): Promise<void> {
      await warmupBenchmarkCache(getFromDb, saveToDb).catch(() => {});
      const bm = getCurrentBenchmarkData();
      const hasData = bm && (bm.return3y != null || bm.return5y != null);
      if (!hasData) {
        // mfapi.in is slow — retry in 5 minutes
        console.log("[mfapi] Benchmark data unavailable, will retry in 5 minutes...");
        setTimeout(() => tryBenchmarkWarmup().catch(() => {}), 5 * 60 * 1000);
      }
    }
    tryBenchmarkWarmup().catch(() => {});

    // Load the persisted end-of-day AMFI NAV snapshot. The scheduled market
    // refresh updates it once after market close; page loads never call AMFI.
    {
      const { setAmfiNavPersistence } = await import("./mf-data");
      setAmfiNavPersistence({
        load: () => storage.getAppSetting<Record<string, any>>("amfi_nav_all_cache"),
        save: (data) => storage.setAppSetting("amfi_nav_all_cache", data),
      });
      const {
        loadPersistedPublicInstrumentIdentityMaster,
        setPublicInstrumentIdentityPersistence,
      } = await import("./public-instrument-identities");
      setPublicInstrumentIdentityPersistence({
        load: () => storage.getAppSetting("public_instrument_identity_master"),
        save: (snapshot) => storage.setAppSetting("public_instrument_identity_master", snapshot),
      });
    }
    const loadPersistedAmfiNavs = async (): Promise<void> => {
      const { fetchAmfiCurrentNavs } = await import("./mf-data");
      const {
        loadPersistedPublicInstrumentIdentityMaster,
        refreshPublicInstrumentIdentityMaster,
      } = await import("./public-instrument-identities");
      const [navs, publicMasterCount] = await Promise.all([
        fetchAmfiCurrentNavs().catch(() => new Map()),
        loadPersistedPublicInstrumentIdentityMaster().catch((error: any) => {
          console.warn("[instrument-identities] Failed to load persisted public master:", error?.message || error);
          return 0;
        }),
      ]);
      if (publicMasterCount === 0 && navs.size > 0) {
        await refreshPublicInstrumentIdentityMaster(navs).catch((error: any) => {
          console.warn("[instrument-identities] Initial public-master bootstrap failed:", error?.message || error);
        });
      }
    };
    loadPersistedAmfiNavs().catch(() => {});
  } catch (err) {
    console.error("FATAL: Server startup failed:", err);
    process.exit(1);
  }
})();
