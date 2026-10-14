---
name: Asset entry navigation
description: Per-asset Add / update menus, preserving existing entry forms and accounting safeguards
---

For Alternatives, keep a single visible new-entry launcher: Alternatives → Add / update → Enter transaction history. Do not add Payment buttons or new-entry shortcuts on fund detail pages.

**Why:** The user explicitly confirmed that multiple launchers are confusing even when they open the same underlying form.

**How to apply:** Keep setup, distributions and annual tax allocations within that entry workflow. Fund detail pages retain viewing, audit history and explicit corrections/reversals, not competing new-entry forms.

Use one consistent Add / update menu on each asset page, not a central Data entry hub. Keep contextual holding and transaction Edit actions directly accessible.

Alternatives must have one manual transaction-entry workflow. Keep specialized distribution accounting within that workflow, rather than offering independent simple and detailed ways to record the same receipt.

**Why:** The user explicitly requested one method to prevent duplicate entries and conflicting records. This is not permission to discard distribution components, tax evidence, existing corrections, or valuation uploads.

**How to apply:** Any fund-page transaction launcher should open the same workflow. Separate annual tax allocations and audit corrections remain available, but must not become another route for creating the same cash transaction.

Keep specialized bank reconciliation and unit/cost review controls out of the routine distribution-entry view.

**Why:** The user identified these controls as unnecessary clutter while requesting a simple payment-entry workflow.

**How to apply:** Offer exceptional reconciliation controls as collapsed optional fields without resetting saved choices, changing accounting defaults, or removing required safeguards.

**Why:** The user explicitly chose per-asset menus to reduce competing entry paths, with preserving the working app as the priority.

**How to apply:** Consolidate existing entry launchers without copying or replacing their save logic. Keep reports and document viewing separate. Preserve mounted dialog state, native file inputs, staged cash-flow drafts, and original validation. Do not use navigation standardization as a reason to merge financial models or change balances.

History access must cover all asset classes, not only stocks and LRS. Treat this as navigation to each asset's own ledger, statement, balance, or policy workflow—not permission to invent transactions or automatically repair existing records.

**Why:** The user could not find history from a mutual-fund detail window and explicitly required broader access without disturbing existing displays or data.

**How to apply:** Verify that opening/cancelling history sends no writes and preserves displayed values. Keep bank balances and protection-policy records separate from investment cash-flow/XIRR models. Explain that explicit subsequent saves may affect balances or returns.