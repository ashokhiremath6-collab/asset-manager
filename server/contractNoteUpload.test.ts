import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadContractNotePreview } from "../client/src/lib/contract-note-upload";

test("a hanging contract-note upload stops, aborts, and retains the body for a successful retry", async () => {
  const body = new FormData();
  body.append("file", new Blob(["synthetic html"], { type: "text/html" }), "test.html");
  let signal: AbortSignal | undefined;
  const hanging: typeof fetch = async (_url, init) => {
    signal = init!.signal as AbortSignal;
    return new Promise<Response>(() => {});
  };
  await assert.rejects(uploadContractNotePreview(body, 10, hanging), /timed out.*no trades have been imported/);
  assert.equal(signal?.aborted, true);
  assert.ok(body.get("file"));
  const retry: typeof fetch = async (url, init) => {
    assert.equal(url, "/api/contract-notes/parse");
    assert.equal(init!.body, body);
    assert.equal(init!.credentials, "include");
    return Response.json({ trades: [{ action: "BUY" }] });
  };
  assert.deepEqual(await uploadContractNotePreview(body, 500, retry), { trades: [{ action: "BUY" }] });
});

test("reading the response body is included in the contract-note deadline", async () => {
  const stalled: typeof fetch = async () => ({
    ok: true, status: 200, json: () => new Promise(() => {}),
  }) as unknown as Response;
  await assert.rejects(uploadContractNotePreview(new FormData(), 10, stalled), /timed out/);
});

test("contract-note server errors, non-JSON responses and incomplete previews fail visibly", async () => {
  const body = new FormData();
  await assert.rejects(uploadContractNotePreview(body, 500, async () =>
    Response.json({ message: "Unsupported HTML layout" }, { status: 422 })), /Unsupported HTML layout/);
  await assert.rejects(uploadContractNotePreview(body, 500, async () =>
    new Response("<html>proxy error</html>", { status: 502 })), /unreadable response.*502/);
  await assert.rejects(uploadContractNotePreview(body, 500, async () =>
    Response.json({ message: "not a preview" })), /incomplete contract-note preview/);
  await assert.rejects(uploadContractNotePreview(body, 500, async () => {
    throw new Error("Network unavailable");
  }), /Network unavailable/);
});