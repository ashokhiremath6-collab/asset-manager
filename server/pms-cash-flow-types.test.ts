import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normalizePmsCashFlowType, PMS_CASH_FLOW_TYPES, pmsCashFlowEditTypeSchema } from "../shared/pms-cash-flow-types";

test("legacy contribution and capital-return edits resolve to their canonical types", () => {
  for (const [legacy, canonical] of [
    ["CONTRIBUTION", "INVESTMENT"], ["CAPITAL_DISTRIBUTION", "WITHDRAWAL"],
  ]) {
    assert.equal(normalizePmsCashFlowType(legacy), canonical);
    assert.equal(pmsCashFlowEditTypeSchema.parse(legacy), canonical);
  }
  for (const type of PMS_CASH_FLOW_TYPES) assert.equal(pmsCashFlowEditTypeSchema.parse(type), type);
});

test("unknown or malformed transaction types remain invalid", () => {
  for (const type of ["", "SALE", "contribution", null, 1, {}, ["INVESTMENT"]])
    assert.equal(pmsCashFlowEditTypeSchema.safeParse(type).success, false);
});

test("edit UI and endpoint use canonical types without bypassing ownership or correction history", () => {
  const ui = readFileSync("client/src/pages/PMSDetail.tsx", "utf8");
  const choices = ui.split("const FLOW_TYPES = [")[1].split("];")[0];
  const values = [...choices.matchAll(/value: "([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(values, [...PMS_CASH_FLOW_TYPES].sort((a, b) =>
    values.indexOf(a) - values.indexOf(b)));
  for (const value of values) assert.equal(pmsCashFlowEditTypeSchema.parse(value), value);
  assert.match(ui, /type: normalizePmsCashFlowType\(flow\.type \|\| "INVESTMENT"\)/);
  const routes = readFileSync("server/routes.ts", "utf8");
  const edit = routes.split('app.patch("/api/cash-flows/:id"')[1].split('app.delete("/api/cash-flows/:id"')[0];
  assert.match(edit, /pmsCashFlowEditTypeSchema\.safeParse\(body\.type\)/);
  assert.match(edit, /body\.type = parsedType\.data/);
  assert.match(edit, /checkTenantRole\(req, res, tenantId, "analyst"\)/);
  assert.match(edit, /getPortfolioForTenant\(existing\.portfolioId, tenantId, tx\)/);
  assert.match(edit, /actorUserId: getUserId\(req\)/);
  assert.match(edit, /storage\.updatePmsCashFlow/);
});
