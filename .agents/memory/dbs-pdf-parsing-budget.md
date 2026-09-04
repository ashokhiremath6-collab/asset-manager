---
name: DBS PDF parsing budget
description: Reliability and privacy rules for AI-assisted DBS statement extraction.
---

DBS holdings and transaction extraction must share one bounded processing deadline. Do not retry an identical long-running AI request after it consumes the full timeout.

**Why:** Two identical 120-second attempts caused repeat user-visible failures at roughly 241 seconds, even though the PDF format was supported.

**How to apply:** Run independent extraction calls in parallel, allow only validation-driven fallback within the remaining shared budget, and preserve all statement-total and cash-balance checks.

A processing-limit retry may retain the selected `File` only in browser memory.

**Why:** The user should not need to choose the same PDF again, but a failed parse must not create a server parse session or add the PDF to Statement Vault.

**How to apply:** Return a typed processing-limit response, offer “Retry same file,” block concurrent uploads, and clear the retained file on success or dialog reset. Successful confirmed imports may still use the intentional RLS-protected Statement Vault.