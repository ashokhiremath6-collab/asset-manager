---
name: Kotak statement evidence
description: Same-day ordering differences and unstated account types across Kotak PDF formats
---

Different Kotak export layouts can reorder identical same-day transactions and therefore show different intermediate running balances. This alone is not a financial conflict.

**Why:** reconciled exports have shown reordered salary payments and bank charges while exact references, narrations, amounts, transaction counts and daily closing balances all agree.

**How to apply:** compare economic transaction multisets and every overlapping daily close, preserving multiplicity. Select one original source's entire day for displayed order and running balances; retain both extracted histories. Original PDFs may be removed only under the explicitly approved [full-coverage retention policy](bank-pdf-retention.md). Never relax actual reference, amount or daily-close disagreements to make an import succeed.

Classic multi-account exports may omit account type even when they provide full account numbers and CRNs. Do not classify these automatically as savings accounts.

**Why:** a schema's default is not statement evidence, and negative balances do not prove a particular product type.

**How to apply:** preserve any existing known type; mark new accounts as unknown until explicitly reviewed.

Long statement previews must include the final summary, not just the first text window or opening pages. Prefer a uniquely account-bound closing summary whose opening plus deposits minus withdrawals reconciles exactly; its balance date is the statement-end date.

**Why:** Truncating a long statement before its summary allowed an intermediate transaction balance and date to be presented as the closing balance.

**How to apply:** Keep beginning and ending evidence within extraction budgets. Validate any deterministic summary against one account, one period and exact cash arithmetic; never replace saved balances or transaction history merely by parsing a preview.

A parser fix does not repair a statement already accepted under the same file hash. Verify duplicate-confirmation behavior before telling users that re-uploading will update a balance.

**Why:** A corrected preview was treated as an unchanged duplicate, leaving an older dated balance as the account's current value.

**How to apply:** Require an explicit before/after review bound to the saved balance revision; append the approved later-date correction with actor provenance, retain the original import, and make repeat confirmation idempotent. Balance-only correction must not replace imported transaction history.