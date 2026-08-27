---
name: Insurance protection and investment register
description: Valuation and security rules for insurance policy records and their private documents.
---

Classify insurance explicitly as Protection or Investment. Exclude all Protection values, sum insured, premiums, and policy counts from net worth. For Investment policies, include only current fund/surrender value.

**Why:** Insured amounts are contingent cover and premiums are expenses, while the redeemable value of an investment-linked policy is owned wealth. Legacy positive fund/current values must remain recognized.

**How to apply:** Infer unclassified legacy rows as Investment only when fund/current value is positive; otherwise Protection. New policies require complete details and one private PDF/image atomically. Attribute investment value to the policy entity. Keep documents tenant-isolated and verify file bytes.

Renewals are explicit replacements, not inferred matches. Creating the replacement and its required document must atomically archive the old policy. Archived policies/documents are immutable and excluded from every wealth or AI aggregation; deletion guards belong at the storage boundary so alternate cleanup paths cannot erase history.

**Why:** Policy numbers can change at renewal, concurrent renewals must not create multiple current records, and retained prior-year documents are the evidence for historical cover.

**How to apply:** Show only current policies in category sections and keep archives collapsed/read-only. Alert on current policies expiring within 30 days and on expired current policies with no replacement.