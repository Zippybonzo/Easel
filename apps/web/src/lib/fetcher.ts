export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const PLAN_REQUIRED_EVENT = "easel:plan-required";

let currentWorkspaceId: string | null = null;

export const setApiWorkspace = (id: string | null) => {
  currentWorkspaceId = id;
};

let roomHints: (() => string) | null = null;

/** Set by the shared-room client; see `x-easel-room` in docs/architecture.md. */
export const setRoomWriteHints = (fn: (() => string) | null) => {
  roomHints = fn;
};

export const workspaceHeaders = (): Record<string, string> =>
  currentWorkspaceId ? { "x-easel-workspace": currentWorkspaceId } : {};

export async function api<T = any>(
  url: string,
  init?: RequestInit & { json?: unknown },
): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: {
      ...workspaceHeaders(),
      ...(roomHints && (rest.method ?? "GET") !== "GET" ? { "x-easel-room": roomHints() } : {}),
      ...(json !== undefined ? { "content-type": "application/json" } : {}),
      ...(rest.headers ?? {}),
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    if (res.ok)
      throw new ApiError(res.status, "bad_response", "The server sent an unreadable response");
    data = undefined;
  }
  if (!res.ok) {
    const err = data?.error ?? {};
    // A feature the workspace's plan lacks: the app shows an upgrade prompt wherever this came from.
    if (err.code === "plan_required" && typeof window !== "undefined")
      window.dispatchEvent(
        new CustomEvent(PLAN_REQUIRED_EVENT, { detail: { message: err.message, ...err.details } }),
      );
    throw new ApiError(
      res.status,
      err.code ?? "internal",
      err.message ?? res.statusText,
      err.details,
    );
  }
  return data as T;
}

export const apiGet = <T = any>(url: string) => api<T>(url);
export const apiPost = <T = any>(url: string, json?: unknown) =>
  api<T>(url, { method: "POST", json });
export const apiPatch = <T = any>(url: string, json?: unknown) =>
  api<T>(url, { method: "PATCH", json });
export const apiPut = <T = any>(url: string, json?: unknown) =>
  api<T>(url, { method: "PUT", json });
export const apiDelete = <T = any>(url: string) => api<T>(url, { method: "DELETE" });
