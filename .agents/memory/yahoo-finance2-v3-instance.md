---
name: yahoo-finance2 v3 instance requirement
description: Calling the default export directly fails only in the bundled production build
---
Rule: never call `(await import("yahoo-finance2")).default.quote(...)` etc. — v3's default export is a class. Always use a module-level instance (`new YahooFinance()` via the `.default || export` interop), e.g. `yahooFinanceRoutes` in server/routes.ts or the instance in financial-data.ts.

**Why:** bare default calls happen to work under tsx in dev but throw "Call `const yahooFinance = new YahooFinance()` first" in the esbuild-bundled prod build (dist/index.cjs) — so the bug only shows up in the published app, silently disabling live pricing (callers fall back to stored statement values).

**How to apply:** any new Yahoo call site must reuse an existing instance; verify prod deployment logs (not dev) when live-pricing symptoms appear only in the published app.
