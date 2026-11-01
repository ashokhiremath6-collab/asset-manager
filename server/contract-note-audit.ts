export type ContractNoteAuditEvidence = {
  id: string;
  noteNumber: string;
  tradeDate: string;
  createdAt: Date;
  broker: string | null;
  entityName: string | null;
  tradesCount: number;
  entryMode: string;
  reversalOfImportId: string | null;
};

/** Project persisted evidence only. Trade date is never the audit timestamp. */
export function contractNoteAuditEvent(
  note: ContractNoteAuditEvidence,
  operation: "import" | "application",
  actor: string | null,
  applicationTime?: Date | null,
) {
  if (operation === "application" && !applicationTime) {
    throw new Error("Holding application requires its recorded timestamp");
  }
  return {
    id: `contract-note-${operation}:${note.id}`,
    kind: "contract_note",
    actor: actor || "Uploader not recorded",
    createdAt: operation === "application" ? applicationTime! : note.createdAt,
    resource: "Contract note",
    recordId: note.id,
    description: `Note ${note.noteNumber} · Trade date ${note.tradeDate} · ${
      operation === "application" ? "Applied to holdings" :
        note.reversalOfImportId ? "Recorded reversal" : "Imported"
    } · ${note.tradesCount} trade rows · ${note.entryMode === "HISTORY_ONLY" ? "History-only import" : "Balance-affecting import"}${
      note.broker ? ` · ${note.broker}` : ""
    }${note.entityName ? ` · ${note.entityName}` : ""}`,
    changes: [],
  };
}
