---
name: Statement reader deadlines
description: Processing budgets and safe retry boundaries for generic PDF, bank and contract-note AI extraction.
---

Give each complete reader one shared processing budget, including local extraction and every text, vision, fallback or split call. Disable SDK automatic retries; validation-driven chunk splitting may proceed only within the remaining budget.

**Why:** Repeated or stalled AI calls previously caused long uploads. Per-call timeouts alone allow multi-pass extraction to keep extending the total wait.

**How to apply:** Race the complete parse against the deadline, propagate cancellation, reject late results and preserve the explicit processing-limit error through fallback catches. An upstream SDK timeout must not become an empty bank preview or a partially extracted spreadsheet.

Keep reader deadlines before the persistence boundary. Browser preview deadlines should also include response-body reading and retain the selected file for a deliberate retry.

**Why:** A cancelled preview is safe to retry, but a timed-out financial confirmation may still finish; replaying that write could duplicate records.

**How to apply:** Await a successful parse before creating a review session or performing financial writes. Do not add automatic write retries or make preview-timeout guarantees about separate confirmation requests. PMS and DBS retain their established dedicated budget handling.
