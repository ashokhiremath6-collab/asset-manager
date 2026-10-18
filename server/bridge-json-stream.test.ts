import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import express from "express";
import { startBridgeJsonStream } from "./bridge-json-stream";
import { fetchDashboardBridge } from "../client/src/lib/dashboard-bridge-stream";

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const listen = async (server: http.Server) => {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
};
const close = async (server: http.Server) => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
};

test("slow bridge survives a first-response timeout; final financial report is unchanged", async () => {
  const report = { startDate: "2026-04-01", endDate: "2026-10-18",
    inrSheet: { total: { startValue: 100, endValue: 110, change: 10 } } };
  const app = express();
  app.get("/stream", async (_req, res) => {
    const stream = startBridgeJsonStream(res, 10);
    await delay(200);
    stream.complete(report);
  });
  app.get("/silent", async (_req, res) => { await delay(200); res.json(report); });
  const upstream = http.createServer(app);
  const upstreamUrl = await listen(upstream);
  const proxy = http.createServer((req, res) => {
    // Reproduces a proxy rejecting a request that sends no response in time,
    // even though the origin would eventually finish successfully.
    const pending = http.get(`${upstreamUrl}${req.url}`, incoming => {
      clearTimeout(timeout);
      res.writeHead(incoming.statusCode || 200, incoming.headers);
      incoming.pipe(res);
    });
    const timeout = setTimeout(() => {
      pending.destroy();
      res.writeHead(504, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "First response timed out" }));
    }, 100);
    pending.on("error", () => {});
  });
  const proxyUrl = await listen(proxy);
  try {
    await assert.rejects(fetchDashboardBridge(`${proxyUrl}/silent`), /First response timed out/);
    assert.deepEqual(await fetchDashboardBridge(`${proxyUrl}/stream`), report);
  } finally {
    await close(proxy); await close(upstream);
  }
});

test("streamed errors and incomplete streams are errors, never partial bridge results", async () => {
  const app = express();
  app.get("/error", async (_req, res) => {
    const stream = startBridgeJsonStream(res, 10);
    await delay(40); stream.fail(500, "Calculation unavailable");
  });
  app.get("/invalid", (_req, res) => {
    const stream = startBridgeJsonStream(res, 10);
    stream.fail(400, "Invalid dates");
  });
  app.get("/incomplete", (_req, res) => {
    res.type("application/x-ndjson").end('{"type":"progress"}\n');
  });
  app.get("/legacy", (_req, res) => res.json({ complete: true }));
  app.get("/split", (_req, res) => {
    const bytes = Buffer.from('{"type":"progress"}\n{"type":"result","report":{"label":"₹ value","total":42}}\n');
    res.type("application/x-ndjson");
    for (const byte of bytes) res.write(Buffer.from([byte]));
    res.end();
  });
  const server = http.createServer(app);
  const url = await listen(server);
  try {
    await assert.rejects(fetchDashboardBridge(`${url}/error`), /Calculation unavailable/);
    await assert.rejects(fetchDashboardBridge(`${url}/invalid`), /Invalid dates/);
    await assert.rejects(fetchDashboardBridge(`${url}/incomplete`), /ended before calculation finished/);
    assert.deepEqual(await fetchDashboardBridge(`${url}/legacy`), { complete: true });
    assert.deepEqual(await fetchDashboardBridge(`${url}/split`), { label: "₹ value", total: 42 });
  } finally { await close(server); }
});
