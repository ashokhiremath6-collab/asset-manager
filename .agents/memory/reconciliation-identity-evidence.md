---
name: Reconciliation identity evidence
description: Durable rules for instrument identity reuse and historical market-price evidence.
---

Exact instrument aliases are scoped to the tenant, asset class, source account, normalized alias, and currency. Automatic evidence may confirm an alias when exact identifiers agree or when an authoritative exchange master yields one deterministic listed-security identity. Existing exact evidence must participate in later conflict checks; a new conflicting identifier makes the alias ambiguous rather than silently replacing the old identity. User-confirmed mappings take precedence.

**Why:** Imported names are not globally unique, and report requests can load different subsets of statement history. Treating each request as the whole evidence set can silently remap an older holding or race concurrent discovery.

**How to apply:** Reuse mappings only within their source account and currency, serialize automatic discovery per tenant, retain conflicting evidence, and never rewrite imported rows. For Indian listed equity without a source ISIN/ticker, consult current NSE and BSE security masters, prefer exact normalized name/symbol evidence, and permit only uniquely resolved bounded spelling or historical-name variants. Persist the confirmed ISIN plus exchange symbol and evidence URL. Never map a private/unlisted company to a similarly named listed company.

Accepted provider prices are durable observations keyed by provider instrument, actual provider market date, and native currency. Mixed-case minor units such as GBp must not be normalized into major currencies. A null, blank, zero, negative, or non-finite provider close is missing evidence, never an authoritative zero valuation.

**Why:** Historical reports must remain reproducible after restart or provider outage, unit/currency normalization can create 100x valuation errors, and numeric coercion can turn a provider's null close into zero and erase a valid statement holding.

**How to apply:** Read stored observations before live providers; persist every accepted historical or scheduled observation; require a strictly positive finite unit price; reject incomplete, wrong-currency, or minor-unit evidence. A stored observation older than the expected selected-date close remains a fallback but must not prevent a refresh attempt.