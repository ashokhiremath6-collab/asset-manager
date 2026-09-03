---
name: Destructive action menus
description: Project-wide placement convention for delete actions.
---

Always place delete actions inside a three-dot overflow menu. Do not expose standalone trash/delete buttons in cards, rows, dialogs, or vaults.

**Why:** The user explicitly requires destructive actions to stay visually secondary and consistently hidden behind the three-dot action pattern.

**How to apply:** Reuse the shared action-menu component for all new and modified UI. Keep ordinary non-destructive actions visible when useful, but put delete in the overflow menu.