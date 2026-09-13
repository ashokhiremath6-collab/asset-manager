---
name: Portfolio Intelligence boundaries
description: Natural-language portfolio questions must use deterministic scoped performance calculations.
---

AI may reason over relevant, selected-scope records and trusted conversation history using read-only tools. Portfolio calculations and rankings must still come from the existing period-performance engine, never model-generated arithmetic or model-written SQL.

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