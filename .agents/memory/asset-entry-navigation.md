---
name: Asset entry navigation
description: Per-asset Add / update menus, preserving existing entry forms and accounting safeguards
---

Use one consistent Add / update menu on each asset page, not a central Data entry hub. Keep contextual holding and transaction Edit actions directly accessible.

**Why:** The user explicitly chose per-asset menus to reduce competing entry paths, with preserving the working app as the priority.

**How to apply:** Consolidate existing entry launchers without copying or replacing their save logic. Keep reports and document viewing separate. Preserve mounted dialog state, native file inputs, staged cash-flow drafts, and original validation. Do not use navigation standardization as a reason to merge financial models or change balances.

History access must cover all asset classes, not only stocks and LRS. Treat this as navigation to each asset's own ledger, statement, balance, or policy workflow—not permission to invent transactions or automatically repair existing records.

**Why:** The user could not find history from a mutual-fund detail window and explicitly required broader access without disturbing existing displays or data.

**How to apply:** Verify that opening/cancelling history sends no writes and preserves displayed values. Keep bank balances and protection-policy records separate from investment cash-flow/XIRR models. Explain that explicit subsequent saves may affect balances or returns.