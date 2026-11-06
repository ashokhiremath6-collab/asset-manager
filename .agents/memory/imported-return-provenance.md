---
name: Imported return provenance
description: Imported row dates and percentages are not verified statement XIRRs
---
An import snapshot date is not a source document's valuation date, and a stored percentage does not establish that the original file is in the vault.

When investigating a missing uploaded statement, distinguish a retained document, a parsed review, and an applied valuation. A negative lookup in the valuation attachment store does not establish that no document was uploaded.

**Why:** An Investec distribution PDF was retained in a separate AIF evidence store while the displayed investment still used its existing valuation. The initial statement-only search incorrectly implied the file was absent.

**How to apply:** Search the investment's document channels and pending reviews before requesting another upload. Do not treat a document upload as an applied valuation, or a distribution notice as NAV evidence. An original encrypted PDF can differ byte-for-byte from a retained decrypted copy, so a failed hash match alone is not proof of absence.

**Why:** A legacy MF Excel import preserved a row's return and valuation date but not the original file. Calling the snapshot date "Statement" wrongly implied a dated, accessible source document.

**How to apply:** Label imported returns as unverified, preserve original column terminology when quoting source evidence, and distinguish source-row valuation dates from import snapshot dates. Do not show comparative return variance until methodology and periods are established as comparable.

For mutual-fund and equity-ETF performance screens, show dated valuation and app-calculated investment XIRR only; do not display an imported/reported return comparison.

**Why:** The user explicitly clarified that MF performance should represent declared NAV and the app's calculation, not an imported return as if it were a fund-provided personal XIRR.

**How to apply:** Keep historical imported figures as source evidence, not a performance metric. Show dated valuation and cash-flow calculation basis; missing history must remain visible rather than being replaced by an imported percentage. This does not remove CAS documents or transaction evidence from the vault.

Portfolio reporting must calculate one XIRR from combined dated cash flows, including exited investments; owner subtotals follow the same method and scope. Never label value-weighted holding rates as portfolio XIRR.

**Why:** The user explicitly rejected the blended headline as an incorrect portfolio reporting method.

**How to apply:** Keep closing valuations aligned, disclose incompatible dates/currencies or unresolved history instead of reporting a partial average, and reuse the current-history/saved-purchase policy below.

Treat currently saved MF history as the working record, not a history-certification exercise.

**Why:** The user explicitly wants calculations to accept saved history as it stands and adapt when they add, edit or remove transactions.

**How to apply:** Use effective current ledger versions; with none, use saved dated purchase value and NAV. Explain the basis neutrally rather than repeatedly warning about hypothetical unrecorded flows. Still reject invalid dates, mixed currencies or contradictory units; never invent missing numeric inputs.

Private Equity statement imports must commit each NAV together with the exact extracted statement date as retained valuation evidence. An older statement may add history but must not replace a newer current NAV.

**Why:** The legacy PE importer displayed `asOfDate` during review but discarded it on confirmation, leaving current NAVs that could not be used by the dated bridge.

**How to apply:** Require a valid statement date whenever an imported PE row has NAV, save the dated mark atomically with the fund update, reject conflicting same-date values, and never infer dates from creation or edit timestamps.