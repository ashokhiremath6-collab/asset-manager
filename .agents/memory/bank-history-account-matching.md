---
name: Bank history account matching
description: Defines which identity evidence controls the destination of a reviewed bank-history import.
---

For a reviewed bank-history section, an exact full account-number and currency match to one saved account is the destination. A differing saved bank label must not reject that match.

**Why:** Saved account labels can be stale or manually entered, while the importer already verifies the source statement and matches the complete account number. Rechecking a hardcoded bank label after auto-selection caused valid imports to fail.

**How to apply:** Keep tenant, full account number, and currency checks mandatory. Continue blocking ambiguous, missing, cross-tenant, wrong-number, and wrong-currency selections. Do not weaken source-document parser validation.

An account with retained statements must be reassigned to the correct canonical entity rather than deleted and recreated. Entity creation must remain available at the point where an account or statement owner is selected.

**Why:** Deleting would discard the stable account identity and retained audit history; forcing a user to choose the wrong existing owner when the correct entity is absent corrupts ownership instead.

**How to apply:** Permit tenant-valid entity changes without moving statement history. Explain the deletion block in the editor, and allow a missing entity to be created and immediately selected during account edit and statement review.

For a balance-only review on an explicitly selected existing account, use the reviewed saved identity rather than writing OCR labels or masked numbers into the account. Let staff enter the closing balance and balance date when extraction is empty.

**Why:** A scanned statement could return either a masked number and a short bank name or no fields at all. The save failed when the form forwarded those suggestions instead of the existing identity the user had selected.

**How to apply:** Keep conflicting identifiers, owners and currencies blocked. Masked suffixes can be consistency checks, never automatic matches. Require verification from the complete statement before saving; a running balance on a partial page is not evidence of a period close.

For balance review, treat known institution-name variants with product suffixes as equivalent, but do not use an account number to override a different bank.

**Why:** The same full account number can exist under two saved banks. A known Kotak savings label blocked its own statement, while the different bank still needed to be rejected.

**How to apply:** Match only specific known aliases and preserve the selected account's saved identity. Require explicit selection when identifiers match more than one account. Do not rename, merge, or move saved accounts to resolve a label mismatch.