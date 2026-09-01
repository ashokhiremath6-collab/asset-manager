---
name: Reconciliation identity evidence
description: Durable rules for instrument identity reuse and historical market-price evidence.
---

Exact instrument aliases are scoped to the tenant, asset class, source account, normalized alias, and currency. Automatic evidence may confirm an alias only when exact identifiers agree. Existing exact evidence must participate in later conflict checks; a new conflicting identifier makes the alias ambiguous rather than silently replacing the old identity. User-confirmed mappings take precedence.

**Why:** Imported names are not globally unique, and report requests can load different subsets of statement history. Treating each request as the whole evidence set can silently remap an older holding or race concurrent discovery.

**How to apply:** Reuse mappings only within their source account and currency, serialize automatic discovery per tenant, retain conflicting evidence, and never rewrite imported rows.

Accepted provider prices are durable observations keyed by provider instrument, actual provider market date, and native currency. Mixed-case minor units such as GBp must not be normalized into major currencies.

**Why:** Historical reports must remain reproducible after restart or provider outage, and unit/currency normalization can create 100x valuation errors.

**How to apply:** Read stored observations before live providers; persist every accepted historical or scheduled observation; reject incomplete, stale, wrong-currency, or minor-unit evidence.