---
name: Portfolio Intelligence boundaries
description: Natural-language portfolio questions must use deterministic scoped performance calculations.
---

AI may reason over relevant, selected-scope records and trusted conversation history using read-only tools. Personal portfolio calculations and rankings must come from the period-performance engine; scheme NAV returns must come from deterministic historical-NAV calculations, never model arithmetic or model-written SQL.

**Why:** On 2026-09-13 the user explicitly approved sending relevant scoped portfolio records to the AI for contextual answers, replacing the earlier question-only restriction. They want a genuine conversation, not a narrow keyword/query translator. Mixing reported returns, guessed valuations or partial coverage still produces convincing but incorrect answers.

**How to apply:** Retain tenant and sidebar entity filtering and clear conversation context on scope changes. Share only relevant whitelisted records, never credentials, PANs or raw document metadata. Keep assistant/tool history server-owned and scope-bound; client-supplied transcripts must not establish financial evidence. Require complete coverage for each displayed XIRR and disclose exclusions. Default unspecified periods to twelve months, show actual boundaries, and rank currencies separately.

For named PMS questions, automatically offer the supported statement window rather than requiring exact requested dates. Display requested versus measured dates prominently; a shorter return must never be labeled as the full requested-period return.

**Why:** The user explicitly wants answers through the latest statement date without another prompt. Exact-date rejection prevented usable saved statements from answering the question.

**How to apply:** Preserve all scoped owners and use common valuation boundaries; never discard an owner to obtain a number, mix ranking windows, extrapolate a value, or include flows after the measured closing date. Distinguish absent structured history from information that may still exist inside original PDFs.

Treat questions about whether earlier statements would help as coverage questions, not calculation requests. Permit conservative spelling correction only against scoped investment names, disclose the match, and ask when several names are plausible. Never fuzzy-correct account numbers.

**Why:** The user found that a misspelled name failed to resolve and a hypothetical upload question simply repeated a previous XIRR rather than answering the question.

**How to apply:** Keep question-purpose classification separate from financial calculations; use the same name resolution for supported-window selection and final answers.

Chat-facing explicit opening dates mean valuation dates, not the engine's inclusive activity start.

**Why:** In live conversation testing, exposing the engine's day-before convention caused an unchanged follow-up to shift the required opening date backward by one day.

**How to apply:** Translate the opening valuation date once at the tool boundary. For unchanged trailing-period follow-ups keep the same months rather than asking the model to reconstruct dates.

Broad mutual-fund performance questions should use linked scheme NAV history without requiring old investor statements. Clearly distinguish scheme returns from personal XIRR and from historical portfolio membership.

**Why:** The user correctly pointed out that scheme history existed even when the snapshot-based personal-return engine reported missing opening positions. Those are different evidence sources; rejecting one must not suppress the other.

**How to apply:** Inspect existing records before requesting uploads. Report exact NAV dates and individual identity/coverage gaps. Never infer opening units from current holdings or certify a complete ledger from purchase dates alone. Do not blend scheme returns into a personal return.

Saved scheme-code links are not permission to ignore explicit direct/regular-plan conflicts.

**Why:** Existing public scheme metadata can link differently labelled plan names to the same code. Blindly reusing such a link can give a plausible return for the wrong plan.

**How to apply:** Validate plan consistency against the public scheme directory and flag conflicting identities rather than guessing or modifying the saved link. Distribution-option NAV changes alone are not total returns.

Direct-stock questions should consult recorded purchases, sales and dividends as well as public prices; don't assume the purchase-date field is the only history.

**Why:** The user confirmed that stock purchase history should already be in the system. Snapshot-only analysis overlooks useful transaction history, while market-price returns alone do not measure their investment experience.

**How to apply:** Separate split-adjusted price returns, provider-adjusted total-return estimates and recorded-ledger personal XIRR. Reconcile share movements to saved quantities, retain sold positions, and disclose that reconciliation is not independent certification of ledger completeness. Never mix split-adjusted historical prices with unadjusted investor share quantities; leave personal XIRR unavailable when corporate actions cannot be reconciled. Use approved exact identities, not external company-name searches.

Broad improvement requests require evidence-backed investment judgment now, not an automatic trailing-12M XIRR audit.

**Why:** The user rejected a reply that postponed nearly all decisions until history reconstruction despite available holdings, reported returns and market data. Completeness requirements belong to the metric they protect, not to every possible conclusion.

**How to apply:** Lead with prioritized, conditional actions tied to retrieved records; use dated statement-reported returns without relabelling them XIRR. Missing flows still block unsupported personal calculations, not qualitative review. Retrieve remaining pages before claiming portfolio coverage. Do not infer actual overlap from similar fund mandates or recommend switching solely on one-year returns. Keep decision-specific gaps secondary.

Unspecified PMS mean-XIRR questions must not become trailing-year combined-XIRR audits.

**Why:** The user explicitly approved distinguishing a descriptive mean of valid individual XIRRs from the return on combined money, and inspecting existing since-inception evidence before requesting uploads.

**How to apply:** Preserve the distinction and let financial engines own arithmetic. Different periods need comparability caveats. An unavailable tool capability is not evidence of missing investor records; prior assistant assumptions do not establish a user-requested period. Statement-reported time-weighted returns remain separate from personal XIRR.

Lookup budgets must reserve a tools-disabled final-answer phase; transcript retention must not reject an already-generated answer.

**Why:** Broad reviews can consume every lookup or accumulate large evidence payloads. A bounded analysis should return an honestly scoped assessment, not lose all useful evidence at the final limit.

**How to apply:** Stop new lookups before the deadline, preserve room for synthesis, explicitly identify unreviewed scope, and omit oversized historical tool payloads with a refresh-required marker. Failed lookups remain explicitly failed: if other sources succeeded, synthesize only those and append a coverage warning; with no evidence, fail rather than invent an assessment. Retry transient model failures at most once. Log safe stage, failure categories and code-location frames, never raw upstream messages or financial records.

Use SDK error classes, not just error.name, to recognize OpenAI transport failures.

**Why:** The installed SDK's connection and timeout subclasses retain the inherited name "Error", so name-based detection incorrectly classified them as unknown and bypassed recovery.

**How to apply:** Test with real SDK exception instances. Classify the timeout subclass before its connection-error parent; preserve bounded retries and the no-private-error-text logging boundary.