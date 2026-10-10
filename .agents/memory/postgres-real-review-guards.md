---
name: PostgreSQL REAL review guards
description: Storage-precision comparisons when checking unchanged production financial evidence.
---

Compare reviewed PostgreSQL REAL fields at float32 storage precision, not against their exported decimal using strict binary64 equality. Preserve the original returned amount when projecting an approved association.

**Why:** Production JSON exports can use a short decimal representation while an explicit double-precision SQL cast exposes the exact stored float32 value. Both describe unchanged evidence; strict JavaScript equality can wrongly reject it.

**How to apply:** Use finite-number checks and storage-precision equality for pinned REAL facts. Do not apply float32 rounding to double-precision costs or values, or silently rewrite financial flows as part of an identity repair.

For an explicitly approved settlement-source replacement, shortened REAL exports can also lose a cent when interpreted as currency decimals. Check the exact stored value and reconcile native-cent rounding against the independently retained contract-note aggregate.

**Why:** A stored half-cent value can export as the lower shortened decimal; summing those displayed decimals need not reproduce the reviewed note total.

**How to apply:** Only normalize cash with explicit settlement approval and supporting aggregate evidence. Preserve original database rows and per-fill provenance; never invent a fee or alter a fill merely to force a total.
