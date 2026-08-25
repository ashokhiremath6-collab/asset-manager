---
name: Production Google account links
description: How separate development and production user data affects Google sign-in.
---

Google sign-in requires the selected Google email to match an existing production user email (or an email-formatted username). Publishing schema changes does not copy user email values from development to production.

**Why:** A valid production administrator was locked out after a fresh Google sign-in because production user email fields were blank while development had the expected links. Restoring the verified email directly on the existing production user fixed access without changing identity, membership, or admin status.

**How to apply:** When an established Google user gets “Account not found,” first verify that the existing production user still has its admin/membership state and a nonblank matching email. Repair only the verified email link; never create a replacement user or alter IDs, passwords, or roles.