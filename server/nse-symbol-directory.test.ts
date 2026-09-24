import assert from "node:assert/strict";
import test from "node:test";
import { parseNseEquitySymbols } from "./nse-symbol-directory";

const header = "SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE";

test("reads official NSE symbols by exact ISIN, including quoted company names", () => {
  const directory = parseNseEquitySymbols([
    header,
    'HEGAM,"HEG Advanced Materials, Limited",EQ,10-MAY-1995,2,1,INE545A01024,2',
    "BANCOINDIA,Banco Products India Limited,EQ,01-JAN-1990,2,1,INE213C01025,2",
  ].join("\n"), 2);
  assert.equal(directory.get("INE545A01024"), "HEGAM.NS");
  assert.equal(directory.get("INE213C01025"), "BANCOINDIA.NS");
});

test("does not accept ambiguous, malformed or incomplete exchange data", () => {
  assert.throws(() => parseNseEquitySymbols(`${header}\nHEG,HEG,EQ,,,,INE545A01024,\nHEGAM,HEG,EQ,,,,INE545A01024,`), /Ambiguous/);
  assert.throws(() => parseNseEquitySymbols(`${header}\nBAD,Invalid,EQ,,,,NOT-AN-ISIN,`), /Invalid/);
  assert.throws(() => parseNseEquitySymbols(`${header}\nHEGAM,HEG,EQ,,,,INE545A01024,`, 2), /Incomplete/);
});