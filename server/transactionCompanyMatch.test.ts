import { test } from "node:test";
import assert from "node:assert/strict";
import { transactionMatchesCompany } from "../shared/transaction-company-match";

test("transaction matcher includes broker name variants with a complete company-name prefix", () => {
  const company = { name: "Antelopus Selan", ticker: null };
  assert.equal(
    transactionMatchesCompany({ name: "Antelopus Selan Technology Ltd", ticker: null }, company),
    true,
  );
  assert.equal(
    transactionMatchesCompany({ name: "ANTELOPUS SELAN ENERGY LIMITED", ticker: null }, company),
    true,
  );
});

test("transaction matcher does not match one shared word or a partial token", () => {
  assert.equal(
    transactionMatchesCompany(
      { name: "Antelopus Industries Limited", ticker: null },
      { name: "Antelopus Selan", ticker: null },
    ),
    false,
  );
  assert.equal(
    transactionMatchesCompany(
      { name: "Selan Energy Limited", ticker: null },
      { name: "Antelopus Selan", ticker: null },
    ),
    false,
  );
});

test("when both tickers exist they remain authoritative", () => {
  assert.equal(
    transactionMatchesCompany(
      { name: "Antelopus Selan Technology Ltd", ticker: "OTHER.NS" },
      { name: "Antelopus Selan", ticker: "ANTELOPUS.NS" },
    ),
    false,
  );
});