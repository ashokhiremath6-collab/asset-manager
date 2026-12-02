---
name: Insurance protection and investment register
description: Valuation and security rules for insurance policy records and their private documents.
---

Classify insurance explicitly as Protection or Investment. Exclude all Protection values, sum insured, premiums, and policy counts from net worth. For Investment policies, include only current fund/surrender value.

**Why:** Insured amounts are contingent cover and premiums are expenses, while the redeemable value of an investment-linked policy is owned wealth. Legacy positive fund/current values must remain recognized.

**How to apply:** Infer unclassified legacy rows as Investment only when fund/current value is positive; otherwise Protection. New policies require complete details and one private PDF/image atomically. Attribute investment value to the policy entity. Keep documents tenant-isolated and verify file bytes.

Every insurance investment endpoint must use the shared legacy-safe purpose resolver, not a literal `purpose = INVESTMENT` check.

**Why:** Legacy policies with positive fund/current value are correctly presented as investments by the UI and historical reports even when their newer purpose field is empty; literal server checks make those selectable policies fail with “Asset not found.”

**How to apply:** Use the shared resolved purpose for ledger access, dated history, current aggregation and UI filtering so the same policy cannot be accepted by one surface and rejected by another.

Renewals are explicit replacements, not inferred matches. Creating the replacement and its required document must atomically archive the old policy. Archived policies/documents are immutable and excluded from every wealth or AI aggregation; deletion guards belong at the storage boundary so alternate cleanup paths cannot erase history.

**Why:** Policy numbers can change at renewal, concurrent renewals must not create multiple current records, and retained prior-year documents are the evidence for historical cover.

**How to apply:** Show only current policies in category sections and keep archives collapsed/read-only. Alert on current policies expiring within 30 days and on expired current policies with no replacement.

Recognising a renewal upload provides suggestions, not permission to match or replace a policy automatically. The user selects the predecessor and confirms the document and details. Preserve its owner and all previous documents. Label the new cover start as the renewal effective date, expiry as next due, and app recording time separately.

**Why:** The user requires renewal uploads to retain earlier policy evidence and make the renewal date clear. A reminder or quote does not prove issued cover, and an upload/issue timestamp is not its effective date.

**How to apply:** Keep reading separate from saving; do not prefill issued-cover details from renewal invitations or unknown files. Preserve the file for explicit read retries and require a fresh confirmation after another read or file selection.

Keep document upload failures visible and retain the selected file for explicit retries; never rely solely on a short-lived toast or a hidden file input's change event.

**Why:** A valid PDF completed an authenticated development upload/download unchanged, while the reported live failure had no captured upload error. File validity alone does not establish that the user's browser submission succeeded, and selecting an identical file need not emit another change event.

**How to apply:** Show the filename and size, require an explicit attach/replace action, preserve the existing document on failure, and confirm successful persistence before clearing the selected file. Do not claim an unreproduced live failure is fixed solely because development accepts the file.

A live upload screenshot subsequently confirmed a row-level-security rejection on the insurance document table. Treat that error as an access-configuration problem, not a reason to delete policies or re-upload existing evidence.

**Why:** Stored attachments were still present with matching PDF headers and byte counts. A development upload test cannot establish that the production runtime has equivalent permissions.

**How to apply:** Keep tenant isolation enabled; validate any approved permission repair with a non-bypass role, including cross-workspace rejection. A policy listing or an empty document SELECT alone cannot establish that no attachment exists: verify the tenant visibility rules before declaring absence. Production repairs require the user-operated console; do not add startup DDL or claim the live repair has been applied from read-only access.

Premium and cover currencies must remain independent; selecting a currency labels the entered amount rather than converting it. Investment fund/surrender valuation is a separate concern.

**Why:** Travel policies can charge an INR premium while insuring a USD amount. A single policy-wide currency would mislabel one of these, and using cover currency for investment value would corrupt net worth.

**How to apply:** Preserve both currency choices through edits and renewals, default older records to INR, and keep native-currency totals separate unless an explicit dated FX conversion is requested.

Investment-linked historical reporting requires exact dated fund or surrender values and explicit cash movements. Protection policies never enter it. Premium amount/frequency, cover, policy dates, units, NAV, maturity, status and document timestamps do not establish a dated valuation or transaction.

**Why:** Register fields describe policy terms and a current redeemable value. They do not prove which premiums were paid, the investment/protection split, withdrawals, benefits, surrender or maturity proceeds, taxes, or prior values.

**How to apply:** Use the same fund-value-first fallback as current net worth only to reconcile today's exact mark. Count active recorded cash-flow chains after the opening date through the closing date. Archived, expired, matured or removed policies remain historical evidence but never imply proceeds or zero value. Disclose that premium and benefit completeness is unverified.

Total premium paid is annual premium multiplied by the *confirmed number of paid years*, entered by the user. Existing policy dates alone must never populate that count.

**Why:** The user chose paid-year calculation rather than separately entering a lifetime total. Policy duration does not prove a payment was made on each anniversary; confusing the annual premium with total paid overstates cash outflow.

**How to apply:** Show annual premium separately. Leave lifetime total unavailable on legacy policies until paid years are confirmed; keep premium and cover currencies independent and do not include premiums in net worth.

Treat a car and its individual policies as different things when explaining coverage. Several policies can cover the same vehicle; one expired policy does not establish that the car has no other cover.

**Why:** The user wants a subsection for each car, a clear validity comment and its renewal deadline, alongside separate Medical, Travel and Home insurance categories.

**How to apply:** Describe recorded evidence rather than claiming insurer verification. Use an identified vehicle within its owner scope, preserve individual policy terms and archives, and flag missing dates or identity instead of assuming cover. A list derived from policy records cannot establish that every owned vehicle has been registered.