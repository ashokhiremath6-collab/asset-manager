import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { APIConnectionError, APIConnectionTimeoutError, APIError } from "openai";

const context = new AsyncLocalStorage<{ requestId: string }>();
const instanceId = randomUUID();
type Fields = { route?: string; method?: string; stage?: string; code?: string; operationId?: string; elapsedMs?: number;
  status?: number; calls?: number; finalizing?: boolean; remainingMs?: number; failed?: boolean };

/** Deliberate allowlist: never serialize errors, headers, URLs, bodies or records. */
export function diagnostic(event: string, fields: Fields = {}, error?: unknown) {
  const safe: Record<string, unknown> = {};
  if (typeof fields.route === "string" && /^\/api\/[a-zA-Z0-9/:_*-]{1,200}$/.test(fields.route)) safe.route = fields.route;
  if (fields.method && ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"].includes(fields.method)) safe.method = fields.method;
  for (const key of ["stage", "code", "operationId"] as const) {
    const value = fields[key];
    if (typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value)) safe[key] = value;
  }
  for (const key of ["elapsedMs", "status", "calls", "remainingMs"] as const) {
    if (typeof fields[key] === "number" && Number.isFinite(fields[key])) safe[key] = fields[key];
  }
  for (const key of ["finalizing", "failed"] as const) if (typeof fields[key] === "boolean") safe[key] = fields[key];
  const row = { timestamp: new Date().toISOString(), level: error !== undefined ? "error" : "info",
    event: /^[a-z_.]{1,80}$/.test(event) ? event : "unknown", instanceId,
    requestId: context.getStore()?.requestId, ...safe,
    ...(error !== undefined ? { error: safeError(error) } : {}) };
  console.log(JSON.stringify(row));
}

export function safeError(error: unknown, depth = 0): Record<string, unknown> {
  if (!error || typeof error !== "object" || depth > 2) return { kind: "unknown" };
  const e = error as { constructor?: { name?: string }; status?: unknown; code?: unknown; stack?: unknown; cause?: unknown };
  // instanceof survives production minification; constructor.name alone does not.
  const name = error instanceof APIConnectionTimeoutError ? "APIConnectionTimeoutError"
    : error instanceof APIConnectionError ? "APIConnectionError"
    : error instanceof APIError ? "APIError" : e.constructor?.name;
  const kind = name && ["Error", "TypeError", "RangeError", "SyntaxError", "ZodError",
    "APIError", "APIConnectionError", "APIConnectionTimeoutError", "InternalServerError",
    "BadRequestError", "AuthenticationError", "PermissionDeniedError", "RateLimitError"].includes(name) ? name : "unknown";
  const code = typeof e.code === "string" && ["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EPIPE",
    "ENOTFOUND", "EAI_AGAIN", "57014", "42703", "42P01", "42501", "53300", "57P01", "23505"].includes(e.code) ? e.code : undefined;
  const locations = typeof e.stack === "string" ? e.stack.split("\n").slice(1).flatMap(line => {
    const match = line.match(/\/([a-zA-Z0-9_.-]+\.(?:ts|js|cjs|mjs)):(\d+):(\d+)\)?$/);
    return match ? [`${match[1]}:${match[2]}:${match[3]}`] : [];
  }).slice(0, 4) : [];
  return { kind, code, status: typeof e.status === "number" ? e.status : undefined, locations,
    ...(e.cause && e.cause !== error && depth < 2 ? { cause: safeError(e.cause, depth + 1) } : {}) };
}

export function startDiagnostic(stage: string, fields: Fields = {}) {
  const start = performance.now();
  const operationId = randomUUID();
  diagnostic("operation.started", { ...fields, stage, operationId });
  let ended = false;
  return (error?: unknown) => {
    if (ended) return;
    ended = true;
    diagnostic("operation.finished",
      { ...fields, stage, operationId, elapsedMs: Math.round(performance.now() - start), failed: error !== undefined }, error);
  };
}

export async function traceOperation<T>(stage: string, work: () => Promise<T>): Promise<T> {
  const finish = startDiagnostic(stage);
  try { const result = await work(); finish(); return result; }
  catch (error) { finish(error); throw error; }
}

export const diagnosticRequests: RequestHandler = (req, res, next) => {
  if (!req.path.startsWith("/api/")) return next();
  // Never trust a caller-supplied correlation ID or log a URL containing record IDs.
  const requestId = randomUUID();
  context.run({ requestId }, () => {
    res.setHeader("X-Request-ID", requestId);
    const started = performance.now();
    diagnostic("request.started", { method: req.method });
    const json = res.json;
    res.json = function(body) {
      if (res.statusCode >= 400 && body && typeof body === "object" && !Array.isArray(body)) {
        body = { ...body, requestId };
      }
      return json.call(this, body);
    };
    const timer = setInterval(() => diagnostic("request.waiting",
      { elapsedMs: Math.round(performance.now() - started) }), 30000);
    timer.unref();
    let finished = false;
    const end = (aborted: boolean) => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      context.run({ requestId }, () => diagnostic(aborted ? "request.aborted" : "request.finished",
        { route: typeof req.route?.path === "string" ? req.route.path : undefined,
          method: req.method, status: res.statusCode, elapsedMs: Math.round(performance.now() - started) }));
    };
    res.once("finish", () => end(false));
    res.once("close", () => end(!res.writableFinished));
    next();
  });
};