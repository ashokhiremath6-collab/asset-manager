---
name: Portfolio Intelligence boundaries
description: Natural-language portfolio questions must use deterministic scoped performance calculations.
---

Use AI only to interpret the question into a validated read-only query. Portfolio figures and rankings must come from the existing period-performance engine, never model-generated arithmetic or model-written SQL.

**Why:** The user wants period XIRR and best/worst portfolio questions answered reliably without disturbing existing displays or records. Mixing reported returns, guessed valuations or partial coverage produces convincing but incorrect answers.

**How to apply:** Retain tenant and sidebar entity filtering, clear answers when scope changes, require complete period coverage for each displayed XIRR, and disclose excluded rows. Default unspecified periods to trailing twelve months and show actual boundaries. Rank currencies separately; identify equity schemes from authoritative metadata rather than guesses. Do not send portfolio records to the language model merely to interpret the question.

For named PMS questions, automatically offer the supported statement window rather than requiring exact requested dates. Display requested versus measured dates prominently; a shorter return must never be labeled as the full requested-period return.

**Why:** The user explicitly wants answers through the latest statement date without another prompt. Exact-date rejection prevented usable saved statements from answering the question.

**How to apply:** Preserve all scoped owners and use common valuation boundaries; never discard an owner to obtain a number, mix ranking windows, extrapolate a value, or include flows after the measured closing date. Distinguish absent structured history from information that may still exist inside original PDFs.

Treat questions about whether earlier statements would help as coverage questions, not calculation requests. Permit conservative spelling correction only against scoped investment names, disclose the match, and ask when several names are plausible. Never fuzzy-correct account numbers.

**Why:** The user found that a misspelled name failed to resolve and a hypothetical upload question simply repeated a previous XIRR rather than answering the question.

**How to apply:** Keep question-purpose classification separate from financial calculations; use the same name resolution for supported-window selection and final answers.