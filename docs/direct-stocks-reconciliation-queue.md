# Direct Stocks reconciliation queue

Use this list for each “Next item” request; do not rediscover the queue.
Update the selected row after each decision. Inspect only that item's records when execution is requested.

Source: the uploaded Direct Stocks report dated 9 October 2026, together with subsequent user decisions.
Report quantities below are diagnostic evidence, not confirmed current balances. The report predates the completed repairs.

## Next items

| Order | Security | Report owner | Evidence requiring connection | Status |
|---|---|---|---|---|
| 1 | South Indian Bank | Ashok | User confirmed zero remaining; saved 32,500-share position cost ₹9,91,391.06 linked to 89 broker fills, net proceeds ₹11,24,695.05 | Closed-history rule added; activation requires publishing; purchase date remains unavailable |
| 2 | GMR Airports | Ashok | User confirmed complete history and approved excluding the conflicting 54,000-share purchase: 52,600 bought 18 July 2025 for ₹49,86,961.29; all sold 24 March 2026 for ₹46,74,395.37; zero remain | Scoped history and stale-position repair implemented; original broker evidence and source snapshots retained. Verification and publishing pending |
| 3 | PCBL Chemical | Ashok | User approved full exit; saved 2,500-share position cost ₹10,21,530 linked to 98 broker fills on 24 March 2026, net proceeds ₹5,80,852.76 | Protected closed-history rule added; activation requires publishing; purchase date remains unavailable |
| 4 | IOL Chemicals & Pharmaceuticals | Ashok | User approved full exit; saved 28,500-share position cost ₹19,42,111.75 linked to 166 broker fills on 24 March 2026, net proceeds ₹21,95,195.75 | Protected closed-history rule added; activation requires publishing; purchase date remains unavailable |
| 5 | Patel Engineering | Ashok | User approved full exit; saved 55,225-share position cost ₹22,33,576 linked to 4 broker fills on 24 March 2026, net proceeds ₹13,26,723.93 | Protected closed-history rule added; activation requires publishing; purchase date remains unavailable |
| 6 | Siemens | Ashok | User approved full exit; saved 1,010-share position cost ₹29,86,489.25 linked to 102 broker fills on 24 March 2026, recorded proceeds ₹30,46,920.64 | Protected closed-history rule added; activation requires publishing; purchase date remains unavailable |
| 7 | Zee Entertainment | Ashok | User approved full exit; saved 7,400-share position cost ₹9,98,275.56 linked to 32 broker fills on 24 March 2026, recorded proceeds ₹5,15,984.13 | Protected closed-history rule added; activation requires publishing; purchase date remains unavailable |
| 8 | Triveni Engineering | Astec Crop Care | User approved zero remaining and ownership of the 668 unassigned sale fills on 4 March 2026 (19,827 shares; ₹80,69,327.04). Existing broker history: 23,000 bought on 18 July 2025, 3,173 sold on 18 February 2026 | Guarded ownership link and protection complete; 15 focused tests passed, including zero-share reconciliation and XIRR calculation. App restarted cleanly; original transactions retained. Live activation requires publishing; signed-in UI not verified |

## Separate ETF / identity review

**Partially parked at the user's request on 10 October 2026:** Astec's missing earlier Nifty BeES purchases await broker reports, expected Monday, 12 October 2026. The user subsequently confirmed the 26,320-unit April Nifty BeES sale belongs to Astec, approving that owner correction only, and supplied Astec's full 530-share Bharti Airtel sale on 29 July 2026. Do not invent missing Nifty purchases. The seven-fill ISIN correction remains in place.

Do not combine these with Direct Stocks or assume a zero holding from this report:

- Nifty BeES sale, Astec: user explicitly confirmed ownership of the 26,320 units sold 10 April 2026, ISIN INF204KB14I2, ten broker fills with proceeds ₹71,35,162.41, import `29089f9b-4e05-42ad-8ba3-aefed158eff1`. Owner correction and mutation protection implemented; original Ashok attribution retained as audit evidence. All 18 focused tests passed; app restarted cleanly. Publishing required for live activation.
- Nifty BeES, Astec: user confirmed zero remaining. Known purchases total 7,420 units (3,580 on 6 March 2026 and 3,840 on 18 March 2026). April's 26,320-unit sale is now approved as Astec's. The resulting 18,900-unit purchase-history gap remains parked for broker evidence. Do not fabricate an opening or claim full reconciliation.
- Nifty BeES, unassigned: net 11,300 units under ISIN INF204KB14I2.
- Astec's 6 March 2026 ISIN swap: approved correction of exactly two Nifty BeES fills (3,580 units) and five Bharti Airtel fills (530 shares) implemented and protected. All 15 focused tests passed; app restarted cleanly. Original dates, quantities, money and raw broker text retained. Missing sale histories remain unresolved. Publishing remains necessary for live activation.

## Awaiting broker information — skip until supplied

- Entero Healthcare, Ashok: user supplied four purchases (12 June 2025: 4,150 × ₹1,200.16; 17 June: 1,326 × ₹1,167.61; 23 June: 7,313 × ₹1,118; 24 June: 1,687 × ₹1,146.26), replacing the earlier incomplete 1 July date. Existing 38 broker sale fills retained: 11,000 and 3,476 shares, both dated 8 September 2025 per user; the saved 9 September date for 3,476 shares remains audit evidence. Explicitly link previously unassigned 11,000-share sale to Ashok, retain actual broker sale cash, derive purchase cash from supplied unit prices with provenance. 14,476 bought and sold; zero remain. Protected projection complete; 21 focused checks passed plus actual production-receipt verification of all 38 sale fills and zero balance. App restarted cleanly; signed-in UI not verified. Publishing required.
- Entero Healthcare, Astec: user confirmed 5,730 bought 8 August 2025 at ₹1,216.83 and all sold 29 July 2026 at ₹1,232.51. Explicitly approved correcting the saved September purchase date to August. Retain all 189 original broker fills and their actual cash; add only the missing full sale, ₹70,62,282.30 derived from the reported unit price (broker net settlement/charges not supplied). Zero remaining; suppress only the reviewed stale open holding from current statements. The separate September 11,000-share sale has an Ashok broker header and is not assigned to Astec. All 38 focused tests passed, plus a read-only production-receipt check verified the actual 189 purchases preserve their cash and reconcile to zero; app restarted cleanly. Publishing required.
- Virtual Galaxy Infotech, Ashok: complete user-supplied history: 18 June 2025 bought 19,000 at ₹178.90; 19 June 18,000 at ₹170.18; 20 June 40,000 at ₹170.26; 24 June 56,000 at explicitly clarified ₹175.43. Sold 73,000 on 4 September 2025 at reported ₹177.49 and 60,000 on 5 September at reported ₹178.02. Retain all 19 existing broker sale fills and their actual settlement cash, without duplicating sales. Purchase cash is price-derived with provenance. 133,000 bought/sold; zero remaining. Protected history complete; all seven focused tests passed, including zero balance, idempotence and unchanged earlier screenshot histories. App restarted cleanly; signed-in UI not verified. Publishing required.
- Dr Agarwal, Astec: user supplied five purchases: 2 November 2022 220 × ₹1,319.30; 4 November 1,109 × ₹1,448.42; 10 November 843 × ₹1,400.85; 11 November 4 × ₹1,388.75; 2 July 2024 850 × ₹3,244.86 (replaces the earlier incomplete 3 July date). Sales: 15 July 2025 2,200 at reported ₹4,393.14 and 17 July 826 at reported ₹4,444.32. Link the previously misassigned 2,200-share sale to Astec before Ashok's baseline retirement; retain all nine actual broker sale fills and actual cash. Five purchases are price-derived with provenance. 3,026 bought/sold; zero remain. Ashok's protected 188-share history remains unchanged. Complete; all 19 focused checks passed, including zero balance, stable repeated reads, owner repair before exclusion, and unchanged Ashok history. App restarted cleanly; signed-in UI not verified. Publishing required.
- Bharti Airtel, Astec: user confirmed 530 bought 6 March 2026 at ₹1,879.55 per share and all sold 29 July 2026 at ₹1,934.90. Five saved broker purchase fills are reused without altering cash or duplicating the purchase. The missing user-confirmed sale is recorded through the existing protected history-projection method, with ₹10,25,497 explicitly derived from 530 × reported sale price (separate broker net settlement/charges not supplied). Zero remaining; no current Astec holding found. All 19 focused tests passed, including report-level zero-balance reconciliation and duplicate protection; app restarted cleanly. Publishing required.

## Already addressed — do not reopen from the old report

Sealmatic; Varun's Dr Agarwal; Shivalik; Artemis; Astec's closed Cholamandalam;
Cabernet and Cellular SG Mart; NBCC; Network18; ITC Hotels;
Cabernet and Astec IRB; Astec Lifesciences promoter history; Ashok's Cholamandalam; Jyoti Structures.

Ashok's Dr Agarwal: approved 24-entry baseline closes at 188 shares.
The rejected 2,200-share July sale is retired from active history by the approved code-backed rule.
Publication and live verification are distinct from completing the repair; do not claim either without checking.
