export type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "bad_request"
  | "conflict"
  | "rate_limited"
  | "payload_too_large"
  | "unsplash_not_configured"
  | "unsplash_rate_limited"
  | "upstream_failed"
  | "ai_unavailable"
  | "ai_over_budget"
  | "plan_required"
  | "internal";

const statusByCode: Record<ErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  bad_request: 400,
  conflict: 409,
  rate_limited: 429,
  payload_too_large: 413,
  unsplash_not_configured: 503,
  unsplash_rate_limited: 429,
  upstream_failed: 502,
  ai_unavailable: 503,
  ai_over_budget: 402,
  plan_required: 402,
  internal: 500,
};

export class AppError extends Error {
  code: ErrorCode;
  status: number;
  details?: unknown;
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.status = statusByCode[code];
    this.details = details;
  }
}

export const unauthorized = (m = "Not signed in") => new AppError("unauthorized", m);
export const forbidden = (m = "You do not have access to this") => new AppError("forbidden", m);
export const notFound = (m = "Not found") => new AppError("not_found", m);
export const badRequest = (m: string, details?: unknown) => new AppError("bad_request", m, details);
export const conflict = (m: string) => new AppError("conflict", m);
export const rateLimited = (m = "Too many requests") => new AppError("rate_limited", m);
