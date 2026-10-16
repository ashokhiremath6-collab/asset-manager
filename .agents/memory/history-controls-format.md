---
name: History controls format
description: Approved common presentation for investment history and period-return controls.
---

Use the Promoter Investments screenshot's disclosure format across investment sections: section-specific heading, scope/evidence notes, then “Position on a date”, “Movement bridge”, and “Period XIRR”, with the relevant dates beneath.

**Why:** The user explicitly chose layout standardisation only, not building missing history tools or changing calculations.

**How to apply:** Reuse existing tools, handlers and evidence rules. Clearly disable and explain unsupported options. Avoid separate duplicate period-entry controls, and never enable a placeholder that implies a calculation exists. Keep section-specific financial disclosures and return coverage intact.

Direct Stocks period dates must be explicitly applied through “Calculate period XIRR”; distinguish edited dates from the period belonging to the displayed results.

**Why:** The user could not tell whether changing dates recalculated the shown returns and explicitly requested the calculation button.

**How to apply:** Keep pending edits separate from applied dates, label the displayed annualised period, and retain the existing return engine and coverage rules.
