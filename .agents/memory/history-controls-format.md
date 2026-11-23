---
name: History controls format
description: Approved common presentation for investment history and period-return controls.
---

Use the Promoter Investments screenshot's disclosure format across investment sections: section-specific heading, scope/evidence notes, then “Position on a date”, “Movement bridge”, and “Period XIRR”, with the relevant dates beneath.

**Why:** The user explicitly chose layout standardisation only, not building missing history tools or changing calculations.

**How to apply:** Reuse existing tools, handlers and evidence rules. Clearly disable and explain unsupported options. Avoid separate duplicate period-entry controls, and never enable a placeholder that implies a calculation exists. Keep section-specific financial disclosures and return coverage intact.

Inline document and statement history should start collapsed on every page.

**Why:** The user wants these lists to take up less space until needed.

**How to apply:** Provide a clearly labeled, keyboard-accessible toggle; keep document actions intact. Vaults already behind a button and pages dedicated to browsing documents do not need a second disclosure.

Direct Stocks period dates must be explicitly applied through “Calculate period XIRR”; distinguish edited dates from the period belonging to the displayed results.

**Why:** The user could not tell whether changing dates recalculated the shown returns and explicitly requested the calculation button.

**How to apply:** Keep pending edits separate from applied dates, label the displayed annualised period, and retain the existing return engine and coverage rules.

Direct Stocks “Movement bridge” must let the user choose two dates and explicitly calculate the bridge, rather than automatically running a history/comparison report when the tab is selected.

**Why:** The user requested a clear two-date bridge calculation instead of the ambiguous “Show history” action and same-date comparison.

**How to apply:** Use “Calculate bridge”, show calculation progress, and keep the current-holdings same-date check confined to position mode. Preserve the existing bridge mathematics and evidence rules.
