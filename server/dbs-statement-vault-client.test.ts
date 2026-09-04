import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the DBS statement vault refetches after an initially empty response", () => {
  const source = readFileSync("client/src/components/DbsStatementVault.tsx", "utf8");

  assert.match(source, /queryKey\s*=\s*\["\/api\/lrs\/statements"\]/);
  assert.match(source, /staleTime:\s*0/);
  assert.match(source, /refetchOnMount:\s*"always"/);
  assert.match(source, /Statements could not be loaded/);
  assert.match(source, /isFetching\s*&&\s*data\.length\s*===\s*0/);
});

test("confirming an LRS import invalidates the statement vault", () => {
  const source = readFileSync("client/src/pages/ForeignStocks.tsx", "utf8");

  const confirmationStart = source.indexOf('fetch("/api/snapshots/confirm-wealth-register"');
  assert.notEqual(confirmationStart, -1);
  const confirmationSuccess = source.slice(confirmationStart, confirmationStart + 2_000);
  assert.match(
    confirmationSuccess,
    /invalidateQueries\(\{\s*queryKey:\s*\["\/api\/lrs\/statements"\]\s*\}\)/,
  );
});

test("confirming a DBS import uses the receipt from its immediate authoritative recheck", () => {
  const source = readFileSync("client/src/pages/ForeignStocks.tsx", "utf8");
  const handlerStart = source.indexOf("async function handleWealthConfirm()");
  const handlerEnd = source.indexOf("async function recheckWealthReconciliation()", handlerStart);
  assert.notEqual(handlerStart, -1);
  assert.notEqual(handlerEnd, -1);
  const handler = source.slice(handlerStart, handlerEnd);

  const recheckCall = handler.indexOf('fetch("/api/snapshots/recheck-wealth-register"');
  const confirmCall = handler.indexOf('fetch("/api/snapshots/confirm-wealth-register"');
  assert.ok(recheckCall >= 0 && confirmCall > recheckCall);
  assert.match(handler, /reconciliationReceipt\s*=\s*recheckData\.reconciliationReceipt/);
  assert.match(handler, /reconciliationFingerprint\s*=\s*recheckData\.reconciliationFingerprint/);
  assert.match(handler, /reconciliationReceipt,\s*reconciliationFingerprint,/);
});

test("the DBS vault hides delete inside the shared three-dot menu", () => {
  const source = readFileSync("client/src/components/DbsStatementVault.tsx", "utf8");

  assert.match(source, /import\s+\{\s*DeleteActionMenu\s*\}\s+from\s+"@\/components\/ActionsMenu"/);
  assert.match(source, /<DeleteActionMenu[\s\S]*?itemLabel="stored PDF"[\s\S]*?onDelete=\{\(\) => remove\(statement\)\}/);
  assert.doesNotMatch(source, /<Trash2/);
});