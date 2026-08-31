import assert from "node:assert/strict";
import test from "node:test";
import { findExactLrsPublicSecurity, findLrsFundResearch } from "./lrs-public-catalog";

test("current obvious public holdings resolve to exact supported identities", () => {
  const expected: Record<string, string> = {
    "Advanced Micro Devices Inc.": "AMD",
    "Alphabet Inc Class A": "GOOGL",
    "Amazon.com Inc.": "AMZN",
    "Apple Inc.": "AAPL",
    "Applied Materials Inc.": "AMAT",
    "ASML Holding N.V.": "ASML",
    "Crowdstrike Holdings Inc-Ordinary Shares-Class A": "CRWD",
    "IFAST Corp Ltd": "AIY.SI",
    "Invesco NASDAQ 100 ETF": "QQQ",
    "Invesco QQQ Trust Series 1 ETF": "QQQ",
    "Iren Limited": "IREN",
    "Meta Platforms Inc": "META",
    "NVIDIA Corporation": "NVDA",
    "Taiwan Semiconductor Manufacturing Company Ltd.": "TSM",
    "Vanguard FTSE All-World UCITS ETF": "VWRA.L",
  };
  for (const [name, ticker] of Object.entries(expected)) {
    assert.equal(findExactLrsPublicSecurity(name)?.symbol, ticker, name);
  }
});

test("ambiguous or unsupported lookalikes are never exact catalogue matches", () => {
  for (const name of [
    "Azure Power Global Limited",
    "Selan Exploration Technology Ltd.",
  ]) assert.equal(findExactLrsPublicSecurity(name), null, name);
});

test("fund research distinguishes one exact public class from genuine ambiguity", () => {
  assert.equal(findLrsFundResearch("Jupiter Gold & Silver Fund L USD Acc")?.exact?.symbol, "0P00017J97");
  assert.equal(findLrsFundResearch("Amova Singapore Dividend Equity Fund")?.exact?.isin, "SG9999003826");
  assert.equal(findLrsFundResearch("Amova Singapore Dividend Equity Fund")?.exact?.symbol, "0P00006O9U.SI");
  assert.match(findLrsFundResearch("Amova Singapore Dividend Equity Fund")?.evidenceDetails || "", /Monthly cash payout/);
  assert.equal(findLrsFundResearch("Polar Capital Artificial Intelligence Fund")?.exact?.symbol, "0P0001UCFV");
  assert.equal(findLrsFundResearch("Polar Capital Artificial Intelligence Fund")?.exact?.isin, "IE0003BWGFN3");
  assert.equal(findLrsFundResearch("Ninety One GSF Global Gold Fund")?.exact?.symbol, "LU0345780281:USD");
  assert.equal(findLrsFundResearch("Ninety One GSF Global Gold Fund")?.exact?.provider, "FT_FUNDS");
  assert.equal(findLrsFundResearch("Pictet CH Precious Metals Fund - Physical Gold")?.suggestedQuery, "CH0104850497");
  assert.equal(findLrsFundResearch("Pictet CH Precious Metals Fund - Physical Gold")?.exact, undefined);
  assert.equal(findLrsFundResearch("Pictet CH Precious Metals Fund - Physical Gold")?.statementOnly, true);
  assert.equal(findLrsFundResearch("BGF World Technology Fund- A2")?.exact?.symbol, "LU0056508442:USD");
  assert.equal(findLrsFundResearch("BGF World Technology Fund- A2")?.exact?.isin, "LU0056508442");
});