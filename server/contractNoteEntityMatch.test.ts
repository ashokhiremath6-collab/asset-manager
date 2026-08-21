import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findUniqueContractNoteEntityName,
  normalizeContractNoteEntityName,
} from "../shared/contract-note-entity";

test("contract-note entity matching ignores case and repeated whitespace", () => {
  assert.equal(
    findUniqueContractNoteEntityName(
      "  CELLULAR   FAMILY TRUST ",
      [{ name: "Cellular Family Trust" }, { name: "Other Family" }],
    ),
    "Cellular Family Trust",
  );
  assert.equal(
    normalizeContractNoteEntityName(" CELLULAR   FAMILY TRUST "),
    "cellular family trust",
  );
});

test("contract-note entity matching does not guess an ambiguous or fuzzy owner", () => {
  assert.equal(
    findUniqueContractNoteEntityName(
      "CELLULAR FAMILY TRUST",
      [{ name: "Cellular Family Trust" }, { name: " cellular family trust " }],
    ),
    null,
  );
  assert.equal(
    findUniqueContractNoteEntityName(
      "CELLULAR",
      [{ name: "Cellular Family Trust" }],
    ),
    null,
  );
  assert.equal(findUniqueContractNoteEntityName(null, [{ name: "Cellular Family Trust" }]), null);
});