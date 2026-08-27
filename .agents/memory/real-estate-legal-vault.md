---
name: Real estate legal vault
description: Durable privacy and relationship rules for property documents linked to seller-specific acquisitions.
---

Every property document and seller acquisition must carry its tenant directly. A document may apply to the whole property or one seller, but a seller link must match both the same property and tenant. Enforce these relationships in PostgreSQL as well as in routes.

**Why:** Independent tenant columns plus ordinary foreign keys can otherwise create cross-property or cross-tenant links that RLS hides rather than prevents. Composite foreign keys can also be awkward to add through schema push on existing tables, so a narrow consistency trigger is an acceptable equivalent.

**How to apply:** Keep vault tables under forced RLS, run policy provisioning before production serves traffic, validate file signatures and matching extensions, and never expose an unconfirmed bulk property deletion that cascades legal records.