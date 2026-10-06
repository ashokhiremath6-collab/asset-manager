import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { retainPmsStatementSource, pmsStatementSource } from "./pms-statement-upload";
import { classifyPmsStatement, issuePmsStatementReceipt, verifyPmsStatementReceipt } from "./pms-statement-semantics";
import { readFileSync } from "node:fs";

const exec = promisify(execFile);
const evidence = classifyPmsStatement({ statementKind: "holdings", holdingsCost: 1000, unrealizedGain: 500 });

test("an encrypted PDF's original bytes bind review and save despite independently regenerated qpdf document IDs", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "pms-upload-test-"));
  try {
    const encrypted = path.join(dir, "encrypted.pdf");
    const reviewed = path.join(dir, "review.pdf"), saved = path.join(dir, "save.pdf");
    await exec("qpdf", ["--empty", "--encrypt", "", "synthetic-owner", "256", "--", encrypted]);
    const source = await readFile(encrypted);
    await exec("qpdf", ["--decrypt", encrypted, reviewed]);
    await exec("qpdf", ["--decrypt", encrypted, saved]);
    const parseFile = { buffer: Buffer.from(source) }, saveFile = { buffer: Buffer.from(source) };
    retainPmsStatementSource(parseFile);
    retainPmsStatementSource(saveFile);
    parseFile.buffer = await readFile(reviewed);
    saveFile.buffer = await readFile(saved);
    assert.equal(parseFile.buffer.equals(saveFile.buffer), false, "reproduces the previous decrypted-file fingerprint mismatch");
    const oldReceipt = issuePmsStatementReceipt(evidence, parseFile.buffer, "tenant-test", "actor-test");
    assert.throws(() => verifyPmsStatementReceipt(oldReceipt, saveFile.buffer, "tenant-test", "actor-test"), /different file/);
    const receipt = issuePmsStatementReceipt(evidence, pmsStatementSource(parseFile), "tenant-test", "actor-test");
    assert.deepEqual(verifyPmsStatementReceipt(receipt, pmsStatementSource(saveFile), "tenant-test", "actor-test"), evidence);
    assert.throws(() => verifyPmsStatementReceipt(receipt, Buffer.from("changed document"), "tenant-test", "actor-test"), /review/);
    assert.throws(() => verifyPmsStatementReceipt(receipt, pmsStatementSource(saveFile), "different-tenant", "actor-test"), /review/);
    assert.throws(() => verifyPmsStatementReceipt(receipt, pmsStatementSource(saveFile), "tenant-test", "different-actor"), /review/);
    retainPmsStatementSource(parseFile);
    assert.deepEqual(pmsStatementSource(parseFile), source, "a second unlock cannot replace the original source");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("unencrypted PDFs and image statements keep their unchanged original identity", () => {
  const file = { buffer: Buffer.from("synthetic unencrypted document") };
  assert.equal(pmsStatementSource(file), file.buffer);
  retainPmsStatementSource(file);
  assert.equal(pmsStatementSource(file), file.buffer);
});

test("both import paths sign, verify and approve continuity against the original upload rather than unlocked bytes", () => {
  const routes = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  assert.equal((routes.match(/issuePmsStatementReceipt\(result\.capitalEvidence, pmsStatementSource\(file\)/g) || []).length, 2);
  assert.equal((routes.match(/verifyPmsStatementReceipt\(req\.body\?\.statementReceipt, pmsStatementSource\(req\.file\)/g) || []).length, 2);
  assert.equal((routes.match(/pendingFlows:.*file: req\.file \? pmsStatementSource\(req\.file\)/g) || []).length, 2);
});
