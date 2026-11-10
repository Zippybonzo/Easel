"use client";

import { api } from "@/lib/fetcher";

// Writes go through the shared fetcher, which tags them with this tab's room client id
// (`x-easel-room`) so the server can mark the delta and this tab can drop its own echo.
export const basePost = <T = unknown>(url: string, json?: unknown) =>
  api<T>(url, { method: "POST", json });
export const basePatch = <T = unknown>(url: string, json?: unknown) =>
  api<T>(url, { method: "PATCH", json });
export const baseDelete = <T = unknown>(url: string) => api<T>(url, { method: "DELETE" });
