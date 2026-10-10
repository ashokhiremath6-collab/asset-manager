---
name: Full screenshot histories
description: Scope and completion requirements when the user supplies a full transaction history.
---

When the user asks to record a full transaction history from screenshots, include every legible transaction in the investment's history view and its calculation inputs. Merely linking the latest broker sales does not fulfill that request.

**Why:** The user supplied an entire history but an earlier repair only associated two existing sales. They explicitly pointed out that the rest of the supplied history had not been added.

**How to apply:** Check for existing transactions before adding anything, retain source evidence, deduplicate overlapping screenshots rather than assuming identical same-day receipts are duplicates, and reconcile the resulting units. Keep unmatched broker transactions visible for review; absence from screenshots is not authorization to delete or reassign them. Report staged evidence or calculation-only projections as such, never as a saved full history.

If the user explicitly rejects a specific broker transaction as incorrect and authorizes removal, retire that exact reviewed transaction from active history and calculations while retaining its raw audit evidence. A successfully retired transaction must not continue appearing as an unresolved conflict.

**Why:** The user requires approved rejections to remain effective, rather than repeatedly reopening the same reconciliation.

**How to apply:** Bind retirement to the reviewed owner, security, source and economics; preserve unrelated transactions and the approved baseline. Publishing is required for code-backed retirement to affect the live app.
