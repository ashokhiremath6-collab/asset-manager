import { apiRequest } from "@/lib/queryClient";
export { LRS_INVESTMENT_TYPES, type LrsInvestmentType, LRS_TYPE_GROUPS } from "@shared/lrs-entry";
import type { LrsInvestmentType } from "@shared/lrs-entry";

export async function lrsJson<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await apiRequest(method, url, body);
  return response.status === 204 ? undefined as T : response.json();
}

export const lrsApi = {
  advisors: () => lrsJson<{ id: string; name: string }[]>("GET", "/api/lrs/advisors"),
  addAdvisor: (name: string) => lrsJson("POST", "/api/lrs/advisors", { name }),
  renameAdvisor: (id: string, name: string) => lrsJson("PATCH", `/api/lrs/advisors/${id}`, { name }),
  deleteAdvisor: (id: string) => lrsJson("DELETE", `/api/lrs/advisors/${id}`),
  saveEntry: (id: string | undefined, body: Record<string, unknown>) =>
    lrsJson(id ? "PATCH" : "POST", id ? `/api/lrs/entries/${id}` : "/api/lrs/entries", body),
  deleteEntry: (id: string) => lrsJson("DELETE", `/api/lrs/entries/${id}`),
  history: (holdingId: string) => lrsJson<LrsHistoryResponse>("GET", `/api/lrs/entries/${encodeURIComponent(holdingId)}/history`),
  addHistory: async (holdingId: string, body: LrsHistoryPayload) =>
    (await lrsJson<{ transaction: LrsHistoryRecord; message?: string }>("POST", `/api/lrs/entries/${encodeURIComponent(holdingId)}/history`, body)).transaction,
  updateHistory: (holdingId: string, recordId: string, body: LrsHistoryPayload & { version: number }) =>
    lrsJson<{ transaction: LrsHistoryRecord; message?: string }>("PATCH", `/api/lrs/entries/${encodeURIComponent(holdingId)}/history/${encodeURIComponent(recordId)}`, body).then(result => result.transaction),
  deleteHistory: (holdingId: string, recordId: string, version: number) =>
    lrsJson<void>("DELETE", `/api/lrs/entries/${encodeURIComponent(holdingId)}/history/${encodeURIComponent(recordId)}`, { version }),
};

export type LrsHistoryPayload = {
  action: "BUY" | "SELL";
  tradeDate: string;
  quantity: number;
  price: number;
  fees: number;
  currency: string;
  notes?: string | null;
};

export type LrsHistoryRecord = LrsHistoryPayload & {
  id: string;
  version: number;
  amount?: number | null;
  source: "manual" | "imported";
};

export type LrsHistoryResponse = {
  transactions: LrsHistoryRecord[];
  currentHoldingId?: string | null;
  isWritable?: boolean;
  reason?: string | null;
};