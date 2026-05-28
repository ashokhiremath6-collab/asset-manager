---
name: Follow-up task discipline
description: User preference on how to propose follow-up tasks after completing work on this project.
---

The user explicitly does not want endless lists of follow-up tasks. Quality over quantity.

**Rule:** Only propose follow-ups that represent genuine, high-impact functional improvements. It is fine — and often correct — to propose zero follow-ups.

**Why:** User feedback after Task #10 (Opportunity Screener) — proposing 3 follow-ups each time felt like an "endless list" of churn rather than meaningful next steps.

**How to apply:**
- Default to zero follow-ups. Only add one if it would meaningfully improve the product for the user (not just polish, not just "we could also...").
- Never propose follow-ups just because the `follow-up-tasks` skill mentions "up to 3" — that is a ceiling, not a target.
- Skip tech-debt / test-gap follow-ups unless the debt is actively blocking users.
- This applies to **isolated task agents too**. When writing a project-task plan file in `.local/tasks/`, include an explicit line in the task brief: "Do NOT propose follow-up tasks unless something is actively broken or blocking." The user cannot distinguish follow-ups proposed by the main agent vs. by task agents — both feel like noise.
