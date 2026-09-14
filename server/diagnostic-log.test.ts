import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { APIConnectionTimeoutError } from "openai";
import { diagnostic, diagnosticRequests, safeError, startDiagnostic, traceOperation } from "./diagnostic-log";

test("error summaries preserve SDK class, bounded causes and locations without private text", () => {
  const error = new APIConnectionTimeoutError({ message: "SECRET portfolio and credentials" });
  error.stack = "Error: SECRET\n at fn (/private/customer/file.ts:10:20)";
  const cyclic: any = { code: "57014" }; cyclic.cause = cyclic;
  (error as any).cause = cyclic;
  const safe = safeError(error);
  assert.equal(safe.kind, "APIConnectionTimeoutError");
  assert.deepEqual(safe.locations, ["file.ts:10:20"]);
  assert.equal((safe.cause as any).code, "57014");
  assert.doesNotMatch(JSON.stringify(safe), /SECRET|customer|private/);
});

test("concurrent API requests correlate operations and expose references without logging bodies or URL values", async () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (line: string) => { lines.push(line); };
  const app = express();
  app.use(diagnosticRequests);
  app.use(express.json());
  app.post("/api/fixture/:id", async (req, res) => {
    await traceOperation("test_lookup", async () => {
      await new Promise(resolve => setTimeout(resolve, req.params.id === "private-a" ? 15 : 1));
    });
    res.status(503).json({ message: "Unavailable", privateValue: req.body.secret });
  });
  const server = createServer(app);
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const responses = await Promise.all(["private-a", "private-b"].map(id => fetch(
      `http://127.0.0.1:${address.port}/api/fixture/${id}?secret=HIDDEN`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Request-ID": "UNTRUSTED" },
        body: JSON.stringify({ secret: "SECRET" }),
      })));
    const ids = responses.map(r => r.headers.get("x-request-id"));
    assert.notEqual(ids[0], ids[1]);
    for (let i = 0; i < responses.length; i++) assert.equal((await responses[i].json()).requestId, ids[i]);
    const rows = lines.map(line => JSON.parse(line));
    for (const id of ids) {
      const related = rows.filter(row => row.requestId === id);
      assert.deepEqual(related.map(row => row.event), [
        "request.started", "operation.started", "operation.finished", "request.finished",
      ]);
      assert.equal(related[3].route, "/api/fixture/:id");
      assert.equal(related[3].status, 503);
    }
    assert.doesNotMatch(lines.join("\n"), /SECRET|HIDDEN|private-a|private-b|UNTRUSTED/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    console.log = original;
  }
});

test("failed spans end once, preserve the exception and discard unapproved metadata", async () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (line: string) => { lines.push(line); };
  try {
    const error = new Error("SECRET");
    await assert.rejects(traceOperation("analysis", async () => { throw error; }), e => e === error);
    const finish = startDiagnostic("model");
    finish(error); finish();
    diagnostic("test.metadata", { question: "SECRET", status: 503 } as any);
    const rows = lines.map(line => JSON.parse(line));
    assert.equal(rows.filter(row => row.event === "operation.finished").length, 2);
    assert.ok(rows.filter(row => row.event === "operation.finished").every(row => row.failed));
    assert.doesNotMatch(lines.join("\n"), /SECRET|question/);
  } finally { console.log = original; }
});