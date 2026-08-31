---
name: Prospective bridge cutover
description: Fixed opening date and evidence rules for the incremental bridge-setup workflow.
---

The household bridge has a one-time authorized opening baseline on 25 August 2026, with the first movement period running from 26 through 31 August. Every holding and balance already shown/imported is deemed present at its displayed value on 25 August. Original purchase dates and acquisition costs remain historical metadata; the baseline must never rewrite them. No purchase, sale, contribution, withdrawal, or transfer is synthesized for this cutover window. Future transactions are recorded prospectively.

**Why:** The user confirmed that data entry began around this date, all existing heads should be treated as already present, and there was no intervening buy/sell activity. This supplies explicit authorization to use displayed values as the opening evidence without confusing them with purchase cost.

**How to apply:** Apply this exception only to the fixed 26–31 August bridge report. Use the latest imported/displayed position through 31 August as the 25 August opening; unresolved manual values carry unchanged through 31 August, while exactly identified market instruments may use dated live pricing. Treat 25 August as the ledger cutover too: activity on or before it is already reflected in the displayed baseline and must not be replayed from an older statement date; only later activity may affect the bridge. Other historical periods retain strict evidence rules.