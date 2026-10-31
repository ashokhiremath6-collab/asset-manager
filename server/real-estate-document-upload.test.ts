import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { receiveRealEstateDocument, detectedRealEstateDocumentMime } from "./real-estate-vault";
import { PROPERTY_DOCUMENT_MAX_BYTES, PROPERTY_DOCUMENT_SIZE_ERROR } from "../shared/property-document-limits";

test("property upload accepts a PDF over the insurance limit and rejects files over 100 MB", async () => {
  const app = express();
  let accepted = 0;
  app.post("/document", receiveRealEstateDocument, (req, res) => {
    accepted++;
    res.json({ size: req.file?.size, mime: detectedRealEstateDocumentMime(req.file!.buffer, req.file!.originalname) });
  });
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/document`;
    const upload = async (size: number) => {
      const bytes = Buffer.alloc(size);
      bytes.write("%PDF-1.7\n");
      const form = new FormData();
      form.append("document", new Blob([bytes], { type: "application/pdf" }), "deed.pdf");
      return fetch(url, { method: "POST", body: form });
    };
    const response = await upload(20 * 1024 * 1024);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { size: 20 * 1024 * 1024, mime: "application/pdf" });
    assert.equal(PROPERTY_DOCUMENT_MAX_BYTES, 100 * 1024 * 1024);
    const oversized = await upload(PROPERTY_DOCUMENT_MAX_BYTES + 1);
    assert.equal(oversized.status, 413);
    assert.deepEqual(await oversized.json(), { message: PROPERTY_DOCUMENT_SIZE_ERROR });
    assert.equal(accepted, 1, "oversized uploads never reach document persistence");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
