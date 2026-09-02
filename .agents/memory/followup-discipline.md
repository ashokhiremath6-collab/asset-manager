---
name: Follow-up task discipline
description: User preference on how to propose follow-up tasks after completing work on this project.
---

The user explicitly does not want endless lists of follow-up tasks. Quality over quantity.

**Rule:** Build the requested robust foundation completely and default to zero follow-ups. Propose one only when something is actively broken or blocking the requested outcome, unless the user explicitly asks for ideas or next steps.

**Why:** User feedback — proposing 3 follow-ups each time felt like an "endless list" of churn rather than meaningful next steps.

**How to apply:**
- Default to zero follow-ups. Do not propose optional extensions, admin screens, dashboards, polish, or "we could also..." work.
- Never propose follow-ups just because the `follow-up-tasks` skill mentions "up to 3" — that is a ceiling, not a target.
- Skip tech-debt / test-gap follow-ups unless the debt is actively blocking users.
- This applies to **isolated task agents too**. When writing a project-task plan file in `.local/tasks/`, include an explicit line in the task brief: "Do NOT propose follow-up tasks unless something is actively broken or blocking." The user cannot distinguish follow-ups proposed by the main agent vs. by task agents — both feel like noise.
