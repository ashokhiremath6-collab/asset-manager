---
name: Minor financial discrepancies
description: Warn and continue for demonstrably immaterial discrepancies without rewriting evidence
---

Financial outputs should proceed with a visible remark when a discrepancy is demonstrably insignificant, rather than forcing users to edit legitimate evidence to clear a blocker.

**Why:** The user explicitly requested warning-based output after a one-day PMS inception/contribution mismatch blocked combined XIRR.

**How to apply:** Measure materiality, retain recorded calculation inputs, and disclose conflicting evidence and the impact. Initial implementation is scoped to PMS opening-date discrepancies; this is not permission to ignore missing cash flows, invalid amounts, currency differences, or unverified valuations. Do not silently change ledger dates or declare other asset calculations tolerant without implementing and testing their own rules.