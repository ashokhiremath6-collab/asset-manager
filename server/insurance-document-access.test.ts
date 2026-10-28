import assert from "node:assert/strict";
import { test } from "node:test";
import { insuranceDocumentPoliciesReady, ensureInsuranceDocumentAccess, InsuranceDocumentAccessError } from "./insurance-document-access";

const predicate = "((tenant_id)::text = current_app_tenant_id())";
const rules = () => [
  { command: "r", permissive: true, publicRole: true, using: predicate, check: null },
  { command: "a", permissive: true, publicRole: true, using: null, check: predicate },
  { command: "w", permissive: true, publicRole: true, using: predicate, check: predicate },
  { command: "d", permissive: true, publicRole: true, using: predicate, check: null },
];

test("recognises existing and approved console-repair predicates", () => {
  assert.equal(insuranceDocumentPoliciesReady(true, rules()), true);
  const repaired = rules().map(rule => ({
    ...rule,
    using: rule.using && "(tenant_id = NULLIF(current_setting('app.active_tenant_id'::text, true), ''::text))",
    check: rule.check && "(tenant_id = NULLIF(current_setting('app.active_tenant_id'::text, true), ''::text))",
  }));
  assert.equal(insuranceDocumentPoliciesReady(true, repaired), true);
});

test("missing, unrestricted or deny-all expressions cannot be mistaken for no attachment", () => {
  assert.equal(insuranceDocumentPoliciesReady(false, rules()), false);
  assert.equal(insuranceDocumentPoliciesReady(true, []), false);
  for (const value of [null, "true", "false", "tenant_id = 'another-workspace'"]) {
    const invalid = rules();
    invalid[0].using = value;
    assert.equal(insuranceDocumentPoliciesReady(true, invalid), false);
  }
  const invalidWrite = rules();
  invalidWrite[2].check = null;
  assert.equal(insuranceDocumentPoliciesReady(true, invalidWrite), false);
  assert.equal(insuranceDocumentPoliciesReady(true, rules().slice(1)), false);
});

test("unexpected restrictive or role-specific policies fail closed", () => {
  const restricted = rules();
  restricted[0].permissive = false;
  assert.equal(insuranceDocumentPoliciesReady(true, restricted), false);
  restricted[0].permissive = true;
  restricted[0].publicRole = false;
  assert.equal(insuranceDocumentPoliciesReady(true, restricted), false);
});

test("catalog check returns explicit access error and never executes financial writes", async () => {
  let calls = 0;
  const tx = {
    execute: async () => {
      calls++;
      return { rows: rules().map(rule => ({ ...rule, enabled: true })) };
    },
  };
  await ensureInsuranceDocumentAccess(tx as any);
  assert.equal(calls, 1);
  await assert.rejects(
    ensureInsuranceDocumentAccess({ execute: async () => ({ rows: [] }) } as any),
    (error: unknown) => error instanceof InsuranceDocumentAccessError &&
      error.status === 503 && error.code === "INSURANCE_DOCUMENT_ACCESS_UNAVAILABLE",
  );
});
