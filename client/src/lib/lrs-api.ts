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
};