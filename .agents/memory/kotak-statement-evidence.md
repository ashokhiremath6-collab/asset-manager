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