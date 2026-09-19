---
name: Historical calculation diagnostics
description: Keep non-actionable history diagnostics out of the default financial view without concealing calculation limits.
---

Historical reconciliation diagnostics should not appear as a long, attention-demanding list in the default transaction view. Group repeated reasons and make technical details opt-in.

**Why:** The user explicitly rejected repeated per-execution warnings that imply their reconciled current positions need action. Partial historical evidence and current-position reconciliation are different concerns.

**How to apply:** Preserve unavailable return states and underlying audit evidence. Do not claim that all diagnostics are harmless, synthesize missing purchases, or mark history reconciled merely to remove warnings. Keep actual failed saves and actionable validation errors visible.

Show broker executions as expandable transaction summaries, not hundreds of duplicate-looking action rows.

**Why:** The user wants one main transaction while retaining the underlying executions. This is a display preference, not permission to consolidate or rewrite ledger evidence.

**How to apply:** Keep import, date, identity, owner, book, currency and direction boundaries. Corrections target individual current records, never an aggregate. A search matching one execution must retain the whole group's totals rather than presenting a partial sum as the transaction amount.