---
name: Live equity quote overlay
description: Strict forex work scope, simple native-to-INR conversion, and daily market-data constraints
---
**Scope rule — explicitly required by the user:** Whenever forex is mentioned in this project, limit work to the requested conversion: native value × the relevant day's FX rate. Do not investigate the whole app, invent hypothetical scenarios, broaden the task into aggregate/reporting redesigns, or start repeated app-wide review cycles. Wider work requires an explicit user request.

**Why:** A straightforward forex request was unnecessarily expanded into changes across multiple pages and repeated reviews. The user explicitly rejected that expansion and required narrowly scoped forex work.

**How to apply:** Inspect and change only the immediate conversion and its requested output; verify that calculation with focused checks. Other pages consuming the INR result are not permission to change their logic. The technical notes below constrain work already in scope; they never authorize expanding a forex request.

**Rule:** Portfolio-facing requests must never contact Yahoo, AMFI, Groww, or mfapi.in for prices, NAVs, FX, or performance. Use the most recent persisted daily data; if it is missing, use imported statement values or explicit unavailable fields. Explicit historical transaction-FX requests may fetch a bounded public dated series on demand; current-day rates still use the persisted daily source.

An LRS holding's public price chart can use its approved listing even when a reviewed or manual valuation protects the holding from live repricing.

**Why:** Opening a public chart is a separate research action, not a change to what the portfolio is worth.

**How to apply:** Link to the chart using only the approved provider symbol. Do not send ownership, position data, or statement details; do not request prices when the holding opens, guess a ticker for unverified holdings, or substitute public prices into portfolio values.

When the user approves only a chart link for a missing listing, keep the exact, verified ISIN match in the chart path. Do not add it to the shared quote resolver, where it could also enable repricing. Existing directory links and non-listed status take precedence.

**Rule — explicitly confirmed by the user:** LRS stock valuations must use completed market closes, retaining the preceding session's close while the relevant overseas market is open, rather than periodically sampled latest-trade prices.

**Why:** The user observed LRS totals rising during the open US session and chose completed closing prices only. Reading a saved cache is not itself proof that its contents are closing prices.

**How to apply:** Enforce completed-session evidence both when collecting prices and when consuming existing cached prices. Never relabel an old intraday sample as a close merely because its date is now in the past. Keep each exchange's own session boundary and actual price date. This choice concerns stock prices; do not silently change the currency-conversion policy.

**Rule:** The only automatic provider refresh is once per business day at or after 4:15 PM Asia/Kolkata. Claim the date durably under a cross-process lock before network calls, persist successful feeds before slower enrichment, and track attempt/quote/NAV success independently.

**Why:** Provider latency and outages made ordinary page navigation slow. A durable pre-network claim prevents replica/restart retry storms, while independent completion dates avoid labeling stale data as today's close.

**Rule:** Match a stock quote to the investment's authoritative native currency. An INR-reported imported holding may use a native USD/SGD quote only when retained native-currency evidence and a verified persisted daily FX rate establish the conversion.
**Why:** Imported DBS positions can store INR reporting values alongside native currency. Applying a USD quote directly misvalues them; converting an already-INR live value again also corrupts totals.
**How to apply:** Within the requested calculation only, INR-wrapped holdings receive native price × quantity × daily FX exactly once; ordinary native-currency holdings retain native values with a separate INR projection. Preserve acquisition basis, expose the actual FX rate/date/source, retain labelled statement fallback, and never substitute fixed rates or 1:1 for unavailable foreign FX. Do not treat these constraints as a mandate to inspect or change other pages.

**Rule:** Keep FX arithmetic limited to native value × the relevant dated rate. Portfolio currency is a display concern, not a second conversion path; round the INR result, not the native input first.
**Why:** Combining source selection, reporting wrappers and conversion creates unnecessary branches and repeat-conversion risks. Intermediate native rounding also changes INR results for fractional prices or units.

**Rule:** LRS data entry stores monetary values in the investment's native currency. INR amounts are separate calculated display fields and must never overwrite or relabel the native inputs.
**How to apply:** On LRS screens, show paired Native and INR columns for monetary values. INR columns use the existing verified FX projection; show unavailable rather than treating an INR-wrapped legacy amount as native.
