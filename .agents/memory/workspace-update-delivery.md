---

Keep a calculated report's last successful result and expanded disclosures mounted during same-scope background refreshes, including when the refresh fails. On-demand portfolio calculations should not refetch merely on window focus.

**Why:** The user could not capture the portfolio coverage table because a refresh removed the results while they were reading them. Preserving the review surface is necessary even when freshness updates continue.

**How to apply:** Show refresh progress or a clearly labelled refresh failure beside the retained result. Never reuse retained results across a changed owner scope or submitted period; keep those boundaries in the query key.
name: Workspace update delivery
description: Shared update propagation is separate from financial calculation and transaction authority.
---

Treat post-save notification as advisory metadata, never as the financial transaction itself. Keep a durable workspace-scoped signal shared by server instances, plus bounded read revalidation for missed signals and background changes.

**Why:** Per-screen refresh lists and process-local cache invalidation did not cover raw fetch uploads, other signed-in members, or another autoscale instance. A successful save can also outlive a failed acknowledgement. Reporting the committed save as failed or replaying it would risk duplicate transactions.

**How to apply:** Preserve existing transaction boundaries and audited confirmations. Notification failure after commit must not turn into a retryable write failure. Refresh reads only; never automatically repeat writes. Resolve notification scope from authenticated membership, not a supplied tenant ID. Fence cached aggregates with the revision captured before loading their source data.

In the AIF receipt workflow, a balanced draft is not a saved receipt. Show the opening setup requirement before submission and preserve the receipt draft while setup is reviewed.

**Why:** Staff interpreted the green reconciliation as a successful save and retried; the opening baseline was missing and no receipt existed in either ledger.

**How to apply:** Require a real source reference and reviewed baseline, confirm a save only on acknowledgment of the committed record for the same fund and owner, and refresh ledger reads separately without restarting or replaying the write. A receipt already included in bank cash uses the reviewed existing-bank-evidence treatment.

A paid Alternatives distribution may be entered from the fund statement without bank details. Bank reconciliation can come later and must not create a second receipt or credit.

**Why:** The user explicitly said linking the bank entry may not be possible at entry time and asked to record the distribution first.

**How to apply:** Default new standalone distributions to investment-ledger only. If bank evidence becomes available later, attach it through an audited correction against the same receipt and a same-owner, same-currency bank account. Do not post cash or change the amount/date as part of attaching that evidence. Keep the source reference and reviewed opening setup requirements.

Refresh snapshot indices, then source rows, then derived totals and returns. Exclude signed previews/reviews from automatic refresh.

**Why:** Derived queries sometimes consume cached source rows rather than independent server responses. Parallel invalidation can recompute a fresh-looking total from old holdings. Refreshing a signed review can also silently replace the token the user is approving.

**How to apply:** Test delayed pre-save reads, independent browser sessions, unchanged drafts/review tokens, actual stored create/edit/delete totals, failed refreshes and ambiguous acknowledgements. Keep one canonical financial calculation policy; notification delivery is not a substitute for valuation or ledger correctness.

End-of-day company facts and current portfolio weights have different freshness requirements.

**Why:** A browser could successfully refresh and still receive an end-of-day allocation aggregate. Clearing only the process-local entry reloaded the same old aggregate from durable storage.

**How to apply:** Fence both scoped and workspace-wide allocation aggregates by the source revision. Reweight changed holdings using stored classification facts without launching provider requests during navigation; never represent a missing aggregate cache as an empty portfolio.

Background revalidation must not cancel the first unresolved read of an active screen. Keep that deferral bounded, and show an explicit error and retry if the screen's source read fails rather than showing an empty portfolio.

**Why:** A real Direct Stocks session showed a persistent holdings skeleton while the workspace refresh banner appeared; slow sequential snapshot reads and periodic invalidation can repeatedly restart a page that has not yet produced its first result.

**How to apply:** Fetch independent snapshot evidence with bounded concurrency, preserve cached holdings during unrelated refreshes, and let committed writes or changed workspace revisions still trigger an authoritative refresh.

Keep routine unchanged-revision revalidation quiet; show refresh progress for actual saved changes or a changed workspace revision, but do not show a global read-refresh failure or “Retry refresh” popup.

Explicitly calculated financial reports must remain readable while the user reviews or screenshots them; routine tab focus/reconnect must not reset them. Refresh failures retain the last successful same-scope result with an explicit stale-result warning, never substitute a different scope.

**Why:** The user repeatedly reported calculated results disappearing before they could review or capture them.

**How to apply:** Preserve a completed same-date/scope report during revalidation; committed source changes can still trigger refresh. Do not claim this is cross-navigation or permanent report storage.

**Why:** A published session showed "Refreshing saved data" repeatedly across pages without any saves because regaining focus forced a full refresh and the fallback timer visibly refreshed everything.

**How to apply:** On focus, check the revision before refreshing. Preserve bounded fallback reads for missed notifications but do not present routine checks as new saved activity. On 2026-10-08 the user explicitly rejected the global retry-refresh popup and chose manual refresh when needed. Keep page-level source errors and genuine/uncertain save warnings visible; suppress only the advisory global refresh-failure notice, without replaying writes or removing background recovery.