---
name: XIRR terminology
description: Required user-facing terminology for money-weighted and annualized return fields
---

Rule: use “XIRR” instead of “IRR” everywhere users can see the term, including
table headings, cards, forms, buttons, explanations, research copy, and
performance reports.

**Why:** The user explicitly standardized the product terminology on XIRR.

**How to apply:** New UI must say XIRR. Existing internal database fields,
payload properties, parser aliases, and API contracts may retain `irr` names
for compatibility; do not rename those solely for display terminology.