import test from "node:test";
import assert from "node:assert/strict";
import { validateHoldingChanges, applyHoldingCorrectionOverlay, equityHoldingIdentityCollision } from "./holding-corrections";

const fields = ["sourceIsin", "sourceFolio"];
test("debt identity fields are normalized without changing values or purchase dates", () => {
  const changes = validateHoldingChanges(fields, { sourceIsin: " inf200k01sh3 ", sourceFolio: " 12345678/90 " });
  assert.deepEqual(changes, { sourceIsin: "INF200K01SH3", sourceFolio: "12345678/90" });
  const before = { purchaseDate: "2023-11-15", currentValue: 100000, sourceIsin: null };
  assert.deepEqual(applyHoldingCorrectionOverlay(before, [{ afterValues: changes }]), { ...before, ...changes });
  assert.equal(before.sourceIsin, null);
});
test("debt identity rejects scheme codes, invalid ISINs, blanks and overlong folios", () => {
  for (const sourceIsin of ["123456", "INE200K01SH3", "", null, "INF200K01SHX"]) {
    assert.throws(() => validateHoldingChanges(fields, { sourceIsin }), /mutual fund ISIN/);
  }
  for (const sourceFolio of ["", " ", null, "x".repeat(61)]) {
    assert.throws(() => validateHoldingChanges(fields, { sourceFolio }), /Folio number/);
  }
});
test("folio alone can be supplied without guessing an ISIN", () => {
  assert.deepEqual(validateHoldingChanges(fields, { sourceFolio: "00123/01" }), { sourceFolio: "00123/01" });
});
test("identity collision checks reject another debt fund or current snapshot holding", () => {
  const isin = "INF200K01SH3";
  assert.equal(equityHoldingIdentityCollision("debt-a", isin, "123", [{ isin, folio: "123" }], []), "DEBT_FUND");
  assert.equal(equityHoldingIdentityCollision("debt-a", isin, "123", [], [{ id: "mf-a", isin, accountId: "123" }]), "MF_HOLDING");
  assert.equal(equityHoldingIdentityCollision("debt-a", isin, "different-folio", [{ isin, folio: "123" }], []), null);
});