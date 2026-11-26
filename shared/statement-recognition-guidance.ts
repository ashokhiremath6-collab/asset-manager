/** Extraction preserves evidence; native review and save guards own decisions. */
export const STATEMENT_RECOGNITION_GUIDANCE = `
RECOGNITION AND CLARIFICATION:
Document headings, investor names, issuer names, abbreviations, legal suffixes and layouts can vary. A spelling or title mismatch alone is not a reason to reject the read or erase other fields.
Read available PAN, account/folio, ISIN/security/scheme code, policy number, share class, currency, manager and statement dates together. Preserve source identifiers verbatim; never manufacture or change an identifier to force a match.
Keep every independently supported field. Use null only for the specific unsupported field, not the entire document. Explain missing or conflicting evidence in the existing errors/warnings field when this response schema supports one.
Distinguish an unfamiliar label from contradictory ownership, security, share class, currency or monetary evidence. Suggest associations for user confirmation; do not merge people, investments or accounts from name similarity alone.
An unfamiliar document type should be reported for clarification, not disguised as a familiar type. Do not treat another asset's value or a distribution as the requested account balance.
Do not invent amounts, units, dates, cash flows or balancing entries. Do not suppress real duplicate, reconciliation or ownership conflicts. Return the requested schema only.
`;
