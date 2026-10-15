import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { startupGate, serveProductionAssets } from "./asset-delivery";

test("startup never returns an HTML success for stylesheet/module/API requests", async () => {
  const app = express();
  let ready = false;
  app.use(startupGate(() => ready, "<html>Starting</html>"));
  app.get("/assets/current.css", (_req, res) => res.type("css").send("body{color:red}"));
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    for (const route of ["/assets/current.css", "/assets/current.js", "/api/user"]) {
      const response = await fetch(url + route);
      assert.equal(response.status, 503);
      assert.match(response.headers.get("cache-control")!, /no-store/);
      assert.doesNotMatch(response.headers.get("content-type")!, /html/);
    }
    const doc = await fetch(url + "/");
    assert.equal(doc.status, 200);
    assert.match(doc.headers.get("cache-control")!, /no-store/);
    ready = true;
    assert.match((await fetch(url + "/assets/current.css")).headers.get("content-type")!, /text\/css/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("production caches only existing fingerprinted assets; missing assets never get SPA HTML", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "asset-delivery-"));
  await mkdir(path.join(root, "assets"));
  await writeFile(path.join(root, "index.html"), "<html>Current app</html>");
  await writeFile(path.join(root, "assets", "index-hash.css"), "body{color:red}");
  const app = express();
  serveProductionAssets(app, root);
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const css = await fetch(url + "/assets/index-hash.css");
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type")!, /text\/css/);
    assert.match(css.headers.get("cache-control")!, /immutable/);
    for (const route of ["/assets/old.css", "/assets/old.js"]) {
      const response = await fetch(url + route);
      assert.equal(response.status, 404);
      assert.match(response.headers.get("cache-control")!, /no-store/);
      assert.doesNotMatch(await response.text(), /<html>/);
    }
    for (const route of ["/", "/index.html", "/dashboard"]) {
      const response = await fetch(url + route);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control")!, /no-store/);
      assert.match(await response.text(), /Current app/);
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
