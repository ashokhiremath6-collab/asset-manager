import type { WealthRegisterResult } from "./wealth-register-parser";

export type WealthRegisterParseSession = {
  tenantId: string;
  userId: string;
  expiresAt: number;
  result: WealthRegisterResult;
  fileHash?: string;
};

export type WealthRegisterSessionValidation =
  | { ok: true; session: WealthRegisterParseSession; selectedGroupKeys: string[] }
  | { ok: false; message: string };

export function validateWealthRegisterParseSession(
  session: WealthRegisterParseSession | null | undefined,
  tenantId: string,
  userId: string,
  selectedGroupKeys: unknown,
  now = Date.now(),
): WealthRegisterSessionValidation {
  if (!session || session.expiresAt <= now) {
    return { ok: false, message: "This Wealth Register preview has expired. Please upload the report again." };
  }
  if (session.tenantId !== tenantId || session.userId !== userId) {
    return { ok: false, message: "This Wealth Register preview does not belong to your active workspace." };
  }
  if (!Array.isArray(selectedGroupKeys) || selectedGroupKeys.length === 0 ||
    selectedGroupKeys.some((key) => typeof key !== "string" || !key)) {
    return { ok: false, message: "Select at least one Wealth Register group." };
  }
  const known = new Set(session.result.groups.map((group) => group.groupKey));
  const selected = Array.from(new Set(selectedGroupKeys));
  if (selected.some((key) => !known.has(key))) {
    return { ok: false, message: "One or more selected Wealth Register groups are not in this preview." };
  }
  return { ok: true, session, selectedGroupKeys: selected };
}