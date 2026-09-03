import assert from "node:assert/strict";
import test from "node:test";
import { discoverIndianListedSecurity, securityNameSimilarity } from "./security-identity-discovery";

test("security-name similarity tolerates legal suffixes and punctuation", () => {
  assert.equal(securityNameSimilarity("K P Energy Ltd.", "K.P. Energy Limited"), 1);
  assert.ok(securityNameSimilarity("KPI Green Energy", "KPI Green Energy Limited") >= 0.99);
});

test("automatic discovery accepts independent Screener and Yahoo agreement", async () => {
  const result = await discoverIndianListedSecurity("Example Energy Ltd", {
    screener: async () => [{ slug: "EXAMPLE", name: "Example Energy Limited" }],
    yahoo: async () => [
      {
        name: "Example Energy Limited", ticker: "EXAMPLE.NS",
        exchange: "NSI", market: "India", currency: "INR",
      },
      {
        name: "Example Energy Limited", ticker: "EXAMPLE-BL.NS",
        exchange: "NSI", market: "India", currency: "INR",
      },
    ],
  });
  assert.equal(result?.providerTicker, "EXAMPLE.NS");
  assert.equal(result?.exchange, "NSE");
});

test("automatic discovery retries an exact Screener slug when a spaced name yields no Yahoo result", async () => {
  const yahooQueries: string[] = [];
  const result = await discoverIndianListedSecurity("K P Energy Ltd.", {
    screener: async () => [{ slug: "KPEL", name: "K.P. Energy Ltd" }],
    yahoo: async (query) => {
      yahooQueries.push(query);
      return query === "KPEL" ? [{
        name: "K.P. Energy Limited", ticker: "KPEL.NS",
        exchange: "NSI", market: "India", currency: "INR",
      }] : [];
    },
  });
  assert.deepEqual(yahooQueries, ["K P Energy Ltd.", "KPEL"]);
  assert.equal(result?.providerTicker, "KPEL.NS");
});

test("automatic discovery accepts a name-validated BSE symbol", async () => {
  const result = await discoverIndianListedSecurity("Example Industries Ltd", {
    screener: async () => [{ slug: "522251", name: "Example Industries Limited" }],
    yahoo: async () => [{
      name: "Example Industries Limited", ticker: "EXAMPLE.BO",
      exchange: "BSE", market: "India", currency: "INR",
    }],
  });
  assert.equal(result?.providerTicker, "EXAMPLE.BO");
  assert.equal(result?.exchange, "BSE");
});

test("automatic discovery rejects source disagreement and close runners-up", async () => {
  const mismatch = await discoverIndianListedSecurity("Example Energy Ltd", {
    screener: async () => [{ slug: "EXAMPLE", name: "Example Energy Limited" }],
    yahoo: async () => [{
      name: "Different Holdings Limited", ticker: "EXAMPLE.NS",
      exchange: "NSI", market: "India", currency: "INR",
    }],
  });
  assert.equal(mismatch, null);

  const ambiguous = await discoverIndianListedSecurity("Alpha Energy Ltd", {
    screener: async () => [
      { slug: "ALPHA", name: "Alpha Energy Limited" },
      { slug: "ALPHAB", name: "Alpha Energy Limited" },
    ],
    yahoo: async () => [
      { name: "Alpha Energy Limited", ticker: "ALPHA.NS", exchange: "NSI", market: "India", currency: "INR" },
      { name: "Alpha Energy Limited", ticker: "ALPHAB.NS", exchange: "NSI", market: "India", currency: "INR" },
    ],
  });
  assert.equal(ambiguous, null);
});

test("automatic discovery rejects excessively long lookup input before calling providers", async () => {
  let calls = 0;
  const result = await discoverIndianListedSecurity("word ".repeat(20), {
    screener: async () => { calls++; return []; },
    yahoo: async () => { calls++; return []; },
  });
  assert.equal(result, null);
  assert.equal(calls, 0);
});