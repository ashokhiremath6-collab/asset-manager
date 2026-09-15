---
name: MF Central reconciliation
description: Durable ownership, identity, concurrency, and history rules for CAS-driven mutual-fund reconciliation.
---

MF Central/CAS reconciliation is a discovery-and-review workflow, not a replacement import. Exact normalized PAN is the only automatic entity assignment. A unique exact holder-name or alias match is only a suggestion that requires an explicit user assignment; ambiguous, joint, or missing identity remains unmatched.

Gold funds such as Kotak Gold belong in Alternatives even though they arrive in an MF Central statement. Use the authoritative AMFI scheme name when its generic FoF category cannot distinguish gold from other funds.

**Why:** The user explicitly classifies gold funds as Alternative investments; an Equity/Debt-only destination gate otherwise leaves the entire source run blocked.

**How to apply:** Keep Alternatives in source accounting, confirmation, add/link/update checks and repeat-import identity detection. Preserve exact ISIN+folio ownership across asset classes; do not create a second equity-fund representation or silently move an existing holding from another class.

**Why:** Family-group membership and names are not proof of ownership. Silent ownership inference can put a folio under the wrong family entity.

**How to apply:** Keep authoritative parsed CAS data server-side and tenant/user-bound. Use normalized ISIN + folio as the sole position identity; scheme names are evidence only.

Fund name + folio may be presented as a strong user-confirmed linking aid when ISIN is missing, but it is never an automatic identity.

Debt-fund ISIN/folio corrections must atomically update the canonical identity columns alongside their append-only audit record, under the tenant investment-identity lock.

**Why:** MF Central comparisons and database cross-store guards read those columns directly. An overlay-only identity correction would look saved in the edit dialog but remain invisible to reconciliation.

**How to apply:** Preserve prior identity in correction history, validate and check collisions against debt and current fund holdings, update identity only, and leave dates and financial values unchanged unless explicitly edited.

**Why:** Folios are scoped to an AMC/registrar rather than globally unique, one folio may contain multiple schemes, and scheme names can change or blur Direct/Regular and Growth/IDCW options.

**How to apply:** Show the complete scheme/plan/option name and folio for manual review. Persist an entered folio independently, but require exact ISIN + folio before future runs can match automatically.

Every approved holding change must serialize first on a transaction advisory lock keyed by tenant + normalized ISIN + folio, then coordinate with the tenant-wide MF snapshot-write lock before re-reading current state. All MF snapshot inserts participate through a database trigger.

**Why:** Portfolio- or entity-only locks still allow simultaneous applies to create the same folio under different entities, while reconciliation-only locks do not protect against legacy snapshot writers.

**How to apply:** Keep the tenant snapshot trigger installed by the standard database-policy workflow. Reconciliation must lock existing MF portfolios deterministically before the tenant lock, then re-read. Reject source duplicates, current duplicates, and cross-entity conflicts.

A CAS apply may only advance effective state: its statement date must be a real calendar date in canonical ISO or `DD-MMM-YYYY` form and must not precede the relevant current snapshot dates.

**Why:** Snapshots are selected by creation time, so applying a historical CAS without a date guard can make old units and values look current.

**How to apply:** Validate dates strictly rather than relying on permissive runtime parsing. Reject missing, malformed, impossible, or stale source dates before creating a snapshot.

Reconciliation source rows are retained, item state is only a projection, and each assign/ignore/apply decision must also be written to an append-only event record in the same transaction.

**Why:** Review decisions and evidence must remain reconstructable even when the current projection changes.

**How to apply:** Never add destructive reconciliation routes or mutate historical snapshots. Snapshot creation, applied status, evidence, and the audit event commit atomically.

Legacy `EQUITY_MF` portfolios are part of the same reconciliation universe as `MUTUAL_FUND` portfolios.

**Why:** Excluding the legacy type from current-state reads can misclassify an existing ISIN+folio as missing and create a duplicate position.

**How to apply:** Include both types in holdings discovery, entity maps, snapshot freshness, coverage, and apply locking. New reconciliation-owned portfolios may still use the canonical `MUTUAL_FUND` type.

MF Central summary PDFs do not print ISINs. Resolve a row only through an exact normalized AMFI scheme-base + plan/option match; use the statement-date NAV only to disambiguate exact candidates. AMFI's scheme CSV concatenates payout and reinvestment ISINs in one malformed column, so preserve them separately and leave generic IDCW unresolved when they differ.

**Why:** Current-NAV matching breaks on older statements, fuzzy scheme-name matching can cross schemes, and treating the first concatenated AMFI token as universal can label an IDCW folio with the wrong option identity.

**How to apply:** Never synthesize an ISIN or fall back across Growth, payout, and reinvestment. Exclude ambiguous, missing-ISIN, and malformed rows with visible errors; handle demat client-ID rows only through the separate custody reconciliation rule below. Zero-balance rows are safe only after authoritative identity and complete numeric parsing.

Cross-store ISIN+folio uniqueness is a database boundary, not merely a reconciliation-route check. Current MF writes and Short Term Fund writes must share one tenant-scoped identity lock and reject a normalized identity already current in the other store.

**Why:** Ordinary imports and legacy writers can race a reconciliation route. Legacy MF rows may also carry their only ISIN in preserved JSON or raw text, so checking only the dedicated ISIN column leaves a duplicate-identity bypass.

**How to apply:** Keep the database-policy identity guards installed. Use the same effective MF ISIN priority as reconciliation (column, supported JSON keys, then raw-text ISIN), and fire the guard whenever any of those sources or the folio changes. Allow older same-portfolio snapshots and history-only evidence, but block same-snapshot and cross-current-portfolio duplicates.

Public AMFI evidence may establish an exact ISIN, but a scheme-name result is only a suggestion. Growth, payout, and reinvestment variants remain separate choices, and hybrid or unknown categories require an explicit Equity Mutual Funds versus Debt Funds decision.

**Why:** Name matching cannot prove plan/option identity, and silently routing an uncertain category can create the right value in the wrong wealth section.

**How to apply:** Bind every confirmation to the exact current ISIN and AMFI scheme evidence. Reject stale evidence, unavailable catalogues, or destination changes rather than falling back.

Before any holding write, the complete source statement must partition exactly once into Equity Mutual Funds plus Debt Funds, with no unresolved or ignored count/value. All review mutations and writes share a tenant+run transaction lock; the final write transaction reloads current AMFI evidence and revalidates the target destination.

**Why:** A per-row check can pass while another reviewer changes ownership, identity, or routing between preflight and write. A source-wide gate prevents partial classification from entering the register.

**How to apply:** Keep the run-level allocation gate and target-destination check inside the same locked transaction as the holding mutation. Per-position portfolio and identity locks still protect the actual current-state update.

Source-preparation actions must remain available before the run-wide apply gate passes. An exact AMFI match or a matched holding does not prove that all source prerequisites are complete.

**Why:** Gating identification/folio/destination saves behind the final run check creates a circular workflow: users cannot finish the very checks needed to enable Link & update.

**How to apply:** Separate saving source details from holding writes, show the specific blocking rows, and refresh authoritative checks after preparation. Unsaved source edits must block every holding-write action, not only Link & update.

The original MF Central PDF is immutable evidence and must commit atomically with its reconciliation run and source rows. Historical runs that predate retention may be repaired only by re-uploading the identical hashed source into the existing run.

**Why:** Parsed rows, filenames, and hashes prove what was extracted but cannot reproduce or independently audit the source document.

**How to apply:** Store the PDF behind forced tenant RLS with no update/delete path, return metadata in run history, and serve bytes only through an authenticated tenant-checked download using canonical PDF headers and private no-store caching.

Capture original encrypted PDF bytes before unlocking, and base new source identity on those original bytes. Re-decrypting the same original is not a reliable way to reproduce a historical decrypted-file hash.

**Why:** qpdf can change PDF trailer IDs during decryption, so repeated decryptions can produce different byte hashes. Historical imports sometimes hashed the transformed PDF rather than the uploaded original.

**How to apply:** Parse a separate decrypted copy. Restore historical evidence only on a genuinely equal source hash; otherwise retain the new original independently and leave the historical missing-file state explicit. Never substitute filename, date, holder name, or a guessed normalized hash for proof.

Archive a structurally valid CAS original before password unlocking or parsing, independently of reconciliation success; require a user-supplied statement date rather than inventing one.

**Why:** A successful upload/preview previously kept bytes only temporarily, leaving users' re-uploaded statements unavailable when parsing blocked later steps.

**How to apply:** Keep archive writes idempotent and tenant-private, acknowledge retention only after commit, and retain failed-preview evidence without importing holdings. When restoring an exactly matched legacy parsed hash, an original-hash archive alone does not link the old run.

MF Central parser exceptions are part of source accounting, not disposable warnings: retain positive rows with uncertain AMFI identity for review, and block reconciliation only when scheme, units, or current value cannot be recovered.

**Why:** Warning-only exclusions understate the statement total and can make an incomplete reconciliation appear complete; an empty ISIN can also falsely match another empty identity unless rejected before comparison.

**How to apply:** Detect candidate rows without requiring every optional column, list each exception with source evidence, include reviewable values in the run tally, reject invalid ISINs before holding-key matching, and enforce hard blocks on both client and server.

Demat mutual-fund rows use client ID + exact ISIN against one uniquely identified current custody account; they are read-only reconciliation evidence and must never enter folio-fund write paths.

**Why:** MF Central omits the DP ID for demat funds. A client ID alone can collide across DPs, while name matching or treating it as a folio can omit or double-count the same position.

**How to apply:** Trust only custody accounts created from a user/tenant-bound server parse of a custody CAS, with canonical depository/DP/client identity and source hash. Require the latest non-history holding to match that account, ISIN, units, and value. Any collision, duplicate source row, missing identity, or difference remains a blocking exception. Re-uploading an identical MF Central source may append missing demat evidence to a legacy run under its run lock, with append-only audit events.

Debt classification and destination register are separate decisions: retain both Debt Funds and Short Term Funds in reconciliation.

**Why:** The user requested Short Term Funds as an additional destination, not a renamed Debt Funds option. AMFI classifies both as debt, but they are separate registers.

**How to apply:** Bind confirmation to the selected register as well as the public identity; keep duplicate-identity checks shared across both registers and mutual funds.

AMFI's destination-review flag remains advisory after a saved, identity-bound confirmation; it is not a perpetual apply blocker.

**Why:** Hybrid schemes can retain `requiresConfirmation` even after the user confirms their destination. Also, reconfirming unchanged details can return structurally shared query data without triggering an effect.

**How to apply:** Honor saved confirmation only for the current ISIN and unchanged source/destination/register, retain server prerequisite and run-tally gates, and explicitly restore confirmation state after a successful confirmation refresh.