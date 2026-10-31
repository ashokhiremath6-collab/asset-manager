---
name: Real estate legal vault
description: Durable privacy and relationship rules for property documents linked to seller-specific acquisitions.
---

Every property document and seller acquisition must carry its tenant directly. A document may apply to the whole property or one seller, but a seller link must match both the same property and tenant. Enforce these relationships in PostgreSQL as well as in routes.

**Why:** Independent tenant columns plus ordinary foreign keys can otherwise create cross-property or cross-tenant links that RLS hides rather than prevents. Composite foreign keys can also be awkward to add through schema push on existing tables, so a narrow consistency trigger is an acceptable equivalent.

**How to apply:** Keep vault tables under forced RLS, run policy provisioning before production serves traffic, validate file signatures and matching extensions, and never expose an unconfirmed bulk property deletion that cascades legal records.

Cloud document links are references only. Adding a link does not grant cloud-provider access; removing it must not delete the cloud file.

**Why:** Provider sharing permissions remain independent of workspace membership. A later approved transfer does not turn ordinary app links into permission grants.

**How to apply:** Authorize access through the property vault before opening a link, preserve the provider's own access controls, and do not add automatic downloads, permission changes or remote deletion without explicit approval.

Google Drive is the approved normal home for property legal documents; the app should retain their links and property/seller metadata rather than full PDFs in the database.

**Why:** The user approved this storage norm after learning that direct uploads were being stored in the app database, including large purchase deeds.

**How to apply:** Use a family-office-controlled account and restricted folders. Preserve existing database copies until the corresponding Drive files have been verified; never make legal documents publicly accessible to simplify viewing.

Verify family-office ownership before transferring originals; an available shared folder or a connected personal account does not establish organizational ownership. Staff access must be limited to their uploading duties, not general control of the archive.

**Why:** The user explicitly requires family-office ownership and limited staff access for uploading. An existing property folder was controlled by another account, despite being accessible through the connected account.

**How to apply:** Establish the office-controlled destination and verify its ownership and sharing. Prefer an organization-owned Shared Drive where available. Do not describe Google's Contributor role as upload-only: it also permits editing. Strict upload-only access requires separately enforced application permissions.