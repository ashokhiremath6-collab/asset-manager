---
name: fetchForensicData returns an error OBJECT, not null
description: Consumers of forensic data must check status, not just null, before trusting it.
---

`fetchForensicData(ticker)` (server/financial-data.ts) returns a structured
`ForensicReport` with `status: 'ok' | 'error'`. On internal failure it returns an
`empty(err)` object with `status: 'error'` — it does **not** throw and does **not**
return null.

**Why:** Callers commonly wrap it as `fetchForensicData(t).catch(() => null)`, which
only neutralizes *thrown* errors. A non-throwing error report is a truthy object, so a
`if (!fr)` guard passes it through. In the forecast quality overlay this produced a
false "No earnings-quality red flags detected" clean bill of health.

**How to apply:** Any consumer of a `ForensicReport` (or similarly-shaped fetchers in
this codebase that return `{status:'error'}` sentinels rather than throwing) must gate on
`fr && fr.status === 'ok'` before reading metrics — never just a null check.
