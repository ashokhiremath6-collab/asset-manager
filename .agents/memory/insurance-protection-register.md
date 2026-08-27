---
name: Insurance protection and investment register
description: Valuation and security rules for insurance policy records and their private documents.
---

Classify insurance explicitly as Protection or Investment. Exclude all Protection values, sum insured, premiums, and policy counts from net worth. For Investment policies, include only current fund/surrender value.

**Why:** Insured amounts are contingent cover and premiums are expenses, while the redeemable value of an investment-linked policy is owned wealth. Legacy positive fund/current values must remain recognized.

**How to apply:** Infer unclassified legacy rows as Investment only when fund/current value is positive; otherwise Protection. New policies require complete details and one private PDF/image atomically. Attribute investment value to the policy entity. Keep documents tenant-isolated and verify file bytes.