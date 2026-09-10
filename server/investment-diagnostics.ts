import { randomUUID } from "node:crypto";
import type { Request } from "express";

type InvestmentDiagnostic = {
  requestId: string;
  tenantId: string;
  area: "lrs-holding-xirr" | "lrs-aggregate-xirr" | "dashboard-lrs";
  event: string;
  status: "ok" | "unavailable" | "warning";
  holdingId?: string;
  portfolioId?: string;
  details?: Record<string, unknown>;
};

export function investmentDiagnosticRequestId(req: Request): string {
  const forwarded = req.get("x-request-id") || req.get("x-replit-request-id");
  return forwarded?.trim() || randomUUID();
}

export function logInvestmentDiagnostic(event: InvestmentDiagnostic): void {
  try {
    console.info(`[investment-diagnostic] ${JSON.stringify(event)}`);
  } catch (error) {
    console.warn("[investment-diagnostic] failed to serialize diagnostic", {
      requestId: event.requestId,
      area: event.area,
      event: event.event,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}