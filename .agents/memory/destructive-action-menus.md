---
name: Destructive action menus
description: Project-wide placement convention for delete actions.
---

Always place delete actions inside a three-dot overflow menu, including actions labelled "Remove" for attachments. Do not expose standalone trash/delete/remove buttons in cards, rows, dialogs, or vaults.

**Why:** The user explicitly requires destructive actions to stay visually secondary and consistently hidden behind the three-dot action pattern, and reiterated that this applies to insurance attachment removal.

**How to apply:** Reuse the shared action-menu component for all new and modified UI. Keep ordinary non-destructive actions visible when useful, but put delete in the overflow menu.