import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFParse } from "pdf-parse";
import { openai } from "./replit_integrations/image/client";
import { parseBankStatement } from "./bank-statement-parser";
import { parseContractNoteFile } from "./contract-note-parser";
import { convertPdfToExcelBuffer } from "./pdf-parser";
import { runStatementReadWithDeadline, StatementReadingTimeoutError } from "./statement-reading-deadline";
import { uploadBankStatementPreview } from "../client/src/lib/bank-statement-upload";

test("a hung operation ignoring cancellation times out once and cannot deliver a late result", async () => {
  let calls = 0;
  let signal: AbortSignal | undefined;
  let finish!: (value: string) => void;
  let accepted = false;
  const request = runStatementReadWithDeadline(async budget => {
    calls++;
    signal = budget.signal;
    return new Promise<string>(resolve => { finish = resolve; });
  }, 20).then(value => { accepted = true; return value; });
  await assert.rejects(request, (error: any) => error.code === "STATEMENT_PROCESSING_LIMIT");
  assert.equal(calls, 1);
  assert.equal(signal?.aborted, true);
  finish("late partial data");
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(accepted, false);
});

test("all fallback calls use the same signal and remaining budget, without SDK retries", async () => {
  await runStatementReadWithDeadline(async budget => {
    const first = budget.requestOptions();
    await new Promise(resolve => setTimeout(resolve, 10));
    const second = budget.requestOptions();
    assert.equal(first.signal, second.signal);
    assert.equal(first.maxRetries, 0);
    assert.equal(second.maxRetries, 0);
    assert.ok(second.timeout < first.timeout);
  }, 200);
});

test("validation failures are preserved and abort sibling calls; SDK timeouts are explicit", async () => {
  const validation = new Error("Printed total does not reconcile");
  let signal: AbortSignal | undefined;
  await assert.rejects(runStatementReadWithDeadline(async budget => {
    signal = budget.signal;
    throw validation;
  }), error => error === validation);
  assert.equal(signal?.aborted, true);
  await assert.rejects(runStatementReadWithDeadline(async () => {
    throw Object.assign(new Error("upstream timeout"), { name: "APIConnectionTimeoutError" });
  }), StatementReadingTimeoutError);
  assert.equal(await runStatementReadWithDeadline(async () => "complete"), "complete");
});

test("actual bank, generic PDF and contract readers bound stalled AI calls, preserving a same-file retry", async () => {
  const originalCreate = openai.chat.completions.create;
  const originalText = PDFParse.prototype.getText;
  const originalDestroy = PDFParse.prototype.destroy;
  const calls: any[] = [];
  (openai.chat.completions as any).create = async (_input: any, options: any) => {
    calls.push(options);
    return new Promise(() => {}); // Deliberately ignore the signal.
  };
  PDFParse.prototype.getText = async () => ({ text: "Unrecognised portfolio statement requiring extraction", total: 1 }) as any;
  PDFParse.prototype.destroy = async () => {};
  const image = Buffer.from("synthetic image");
  const pdf = Buffer.from("synthetic PDF");
  const csv = Buffer.from("Security,Quantity,Price\nUnknown,10,20");
  try {
    await assert.rejects(parseBankStatement(image, "image/png", "bank.png", { budgetMs: 30 }), StatementReadingTimeoutError);
    await assert.rejects(convertPdfToExcelBuffer(pdf, undefined, { budgetMs: 30 }), StatementReadingTimeoutError);
    await assert.rejects(parseContractNoteFile(csv, "note.csv", "text/csv", { budgetMs: 30 }), StatementReadingTimeoutError);
    assert.equal(calls.length, 3, "No automatic full-file retries or fallback after timeout");
    for (const options of calls) {
      assert.equal(options.maxRetries, 0);
      assert.ok(options.timeout <= 30 && options.timeout > 0);
      assert.equal(options.signal.aborted, true);
    }
    (openai.chat.completions as any).create = async () => ({
      choices: [{ message: { content: JSON.stringify({
        documentType: "bank_statement", bankName: "Test bank", accountNumber: "TEST-1",
        balanceDate: "2026-10-15", currency: "INR", latestBalance: 123,
      }) } }],
    });
    const retried = await parseBankStatement(image, "image/png", "bank.png", { budgetMs: 100 });
    assert.equal(retried.extracted.latestBalance, 123);
  } finally {
    (openai.chat.completions as any).create = originalCreate;
    PDFParse.prototype.getText = originalText;
    PDFParse.prototype.destroy = originalDestroy;
  }
});

test("SDK timeouts are not converted into empty bank previews or partial PDF spreadsheets", async () => {
  const originalCreate = openai.chat.completions.create;
  const originalText = PDFParse.prototype.getText;
  const originalDestroy = PDFParse.prototype.destroy;
  (openai.chat.completions as any).create = async () => {
    throw Object.assign(new Error("upstream timeout"), { name: "APIConnectionTimeoutError" });
  };
  PDFParse.prototype.getText = async () => ({ text: "Unrecognised portfolio statement", total: 1 }) as any;
  PDFParse.prototype.destroy = async () => {};
  try {
    await assert.rejects(parseBankStatement(Buffer.from("image"), "image/png"), StatementReadingTimeoutError);
    await assert.rejects(convertPdfToExcelBuffer(Buffer.from("pdf")), StatementReadingTimeoutError);
  } finally {
    (openai.chat.completions as any).create = originalCreate;
    PDFParse.prototype.getText = originalText;
    PDFParse.prototype.destroy = originalDestroy;
  }
});

test("timeout errors leave bank and contract routes before review-session creation", () => {
  const routes = readFileSync("server/routes.ts", "utf8");
  const bank = routes.slice(routes.indexOf('app.post("/api/bank-cash/statement/parse"'),
    routes.indexOf('app.post("/api/bank-cash/statement/confirm"'));
  const contract = routes.slice(routes.indexOf('app.post("/api/contract-notes/parse"'),
    routes.indexOf('app.post("/api/contract-notes/reconcile-preview"'));
  assert.ok(bank.indexOf("await parseBankStatement") < bank.indexOf("cacheBankParseSession("));
  assert.ok(contract.indexOf("await parseContractNoteFile") < contract.indexOf("cacheContractNoteParseSession("));
  assert.match(bank, /STATEMENT_PROCESSING_LIMIT/);
  assert.match(contract, /status\(504\)/);
});

test("bank preview deadline includes upload and response body; file remains available for retry", async () => {
  const body = new FormData();
  body.append("file", new Blob(["synthetic statement"]), "bank.pdf");
  let signal: AbortSignal | undefined;
  const hanging: typeof fetch = async (_url, init) => {
    signal = init?.signal as AbortSignal;
    return new Promise<Response>(() => {});
  };
  await assert.rejects(uploadBankStatementPreview("/api/bank-cash/statement/parse", body, 10, hanging),
    /timed out.*No bank balances have been saved/);
  assert.equal(signal?.aborted, true);
  assert.ok(body.get("file"));
  const stalledBody: typeof fetch = async () => ({
    ok: true, status: 200, json: () => new Promise(() => {}),
  }) as unknown as Response;
  await assert.rejects(uploadBankStatementPreview("/api/bank-cash/statement/parse", body, 10, stalledBody), /timed out/);
  const retry: typeof fetch = async (_url, init) => {
    assert.equal(init?.body, body);
    assert.equal(init?.credentials, "include");
    return Response.json({ sessionId: "synthetic-review", extracted: { latestBalance: 123 } });
  };
  assert.deepEqual(await uploadBankStatementPreview("/api/bank-cash/statement/parse", body, 100, retry),
    { sessionId: "synthetic-review", extracted: { latestBalance: 123 } });
});

test("bank preview preserves typed processing-limit and password errors", async () => {
  for (const code of ["STATEMENT_PROCESSING_LIMIT", "PASSWORD_REQUIRED"]) {
    const fetcher: typeof fetch = async () => Response.json({ code, message: "Explicit failure" }, { status: 400 });
    await assert.rejects(uploadBankStatementPreview("/api/bank-cash/statement/parse", new FormData(), 100, fetcher),
      (error: any) => error.code === code && error.message === "Explicit failure");
  }
});
