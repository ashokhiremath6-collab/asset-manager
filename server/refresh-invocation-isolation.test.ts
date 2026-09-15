import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const routes = fs.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
const refreshSource = routes.slice(
  routes.indexOf("async function refreshClosingQuoteSnapshot("),
  routes.indexOf("type RefreshLeaseRecord ="),
);
const ownerSource = routes.slice(
  routes.indexOf("function refreshContextIsCurrent("),
  routes.indexOf("function refreshContextCaptureCurrentState("),
);

for (const stage of ["portfolio", "holdings"] as const) {
  test(`late ${stage} read cannot adopt a successor's refresh context`, async () => {
    let release!: (value: any) => void;
    let entered!: () => void;
    const suspended = new Promise(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const old = {
      ownerToken: "old", deadline: Date.now() + 60_000,
      expectedSymbols: ["OLD"], quotes: new Map(),
    };
    const successor = {
      ownerToken: "new", deadline: Date.now() + 120_000,
      expectedSymbols: ["NEW"], quotes: new Map(),
    };
    const portfolios = [{ type: "DIRECT_EQUITY", currency: "INR", market: "India" }];
    const sandbox: any = {
      activeRefreshContext: old,
      expectedQuoteSymbols: ["NEW"],
      activeRefreshDeadline: successor.deadline,
      storage: {
        getPortfolios: () => {
          if (stage === "portfolio") { entered(); return suspended; }
          return Promise.resolve(portfolios);
        },
        getEquityLineHoldings: async () => [],
      },
      loadSecurityQuoteResolver: async () => ({}),
      withRefreshBudget: (operation: Promise<unknown>) => operation,
      mapMarketReads: (rows: any[], worker: (row: any) => Promise<unknown>) =>
        Promise.all(rows.map(worker)),
      loadCurrentPortfolioHoldingsAcrossOwners: () => { entered(); return suspended; },
      isLiveQuoteEligibleHolding: () => true,
      resolveDatabaseFirstQuoteSymbol: () => "LATE.NS",
    };
    vm.createContext(sandbox);
    vm.runInContext(ts.transpileModule(`${ownerSource}\n${refreshSource}`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, sandbox);
    const pending = sandbox.refreshClosingQuoteSnapshot(old);
    await started;
    sandbox.activeRefreshContext = successor;
    old.deadline = Date.now() - 1;
    release(stage === "portfolio" ? portfolios : { holdings: [{ quantity: 1 }] });
    await assert.rejects(pending, /Refresh lease expired/);
    assert.deepEqual(sandbox.expectedQuoteSymbols, ["NEW"]);
    assert.deepEqual(successor.expectedSymbols, ["NEW"]);
    assert.equal(sandbox.activeRefreshDeadline, successor.deadline);
    assert.deepEqual(old.expectedSymbols, ["OLD"]);
  });
}

test("NAV starts independently of quote delays and uses fenced persistence", () => {
  const scheduler = routes.slice(routes.indexOf("startEndOfDayScheduler(async"));
  assert.ok(scheduler.indexOf("const navWork =") < scheduler.indexOf("let quoteResult:"));
  assert.match(scheduler, /persist: \(data\) => persistRefreshNavs\(data, refreshContext\)/);
  assert.doesNotMatch(scheduler, /navBudget < 60_000/);
  assert.doesNotMatch(routes, /context\?\.deadline \?\? activeRefreshDeadline/);
});