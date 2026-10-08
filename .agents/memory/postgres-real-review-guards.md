---
name: PostgreSQL REAL review guards
description: Storage-precision comparisons when checking unchanged production financial evidence.
---

Compare reviewed PostgreSQL REAL fields at float32 storage precision, not against their exported decimal using strict binary64 equality. Preserve the original returned amount when projecting an approved association.

**Why:** Production JSON exports can use a short decimal representation while an explicit double-precision SQL cast exposes the exact stored float32 value. Both describe unchanged evidence; strict JavaScript equality can wrongly reject it.

**How to apply:** Use finite-number checks and storage-precision equality for pinned REAL facts. Do not apply float32 rounding to double-precision costs or values, or silently rewrite financial flows as part of an identity repair.
