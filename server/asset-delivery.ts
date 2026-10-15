import type { Express, Request, Response, NextFunction } from "express";
import express from "express";
import path from "node:path";

export function noStore(res: Response) {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
}

export function isBuildAsset(req: Request) {
  return req.path.startsWith("/assets/") || /\.(?:css|m?js|map|woff2?|ttf|otf)$/i.test(req.path);
}

export function startupGate(ready: () => boolean, loadingHtml: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (ready()) return next();
    noStore(res);
    res.setHeader("Retry-After", "2");
    // A loading document is never a valid stylesheet or JavaScript module.
    if (isBuildAsset(req) || req.path.startsWith("/api/"))
      return res.status(503).type("text").send("Application is starting. Retry shortly.");
    return res.status(200).type("html").send(loadingHtml);
  };
}

export function serveProductionAssets(app: Express, distPath: string) {
  app.use(express.static(distPath, {
    maxAge: "1y", immutable: true, index: false,
    setHeaders(res, filename) {
      // Only fingerprinted Vite assets are immutable. Entry HTML must always
      // revalidate so a new publish cannot retain old asset references.
      if (!filename.startsWith(path.join(distPath, "assets") + path.sep)) noStore(res);
    },
  }));
  app.use((req, res, next) => {
    if (!isBuildAsset(req)) return next();
    noStore(res);
    return res.status(404).type("text").send("Build asset not found. Reload the page to load the latest version.");
  });
  app.use("/{*path}", (_req, res) => {
    noStore(res);
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
