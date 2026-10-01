"use client";

import { apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import type { ViewDTO } from "../types";
import type { LayoutId } from "./layout-meta";

export type AddedSource = { sourceId: string; view: ViewDTO };

export const createDataSource = (containerId: string, title: string, layout: LayoutId = "table") =>
  apiPost<AddedSource>(`/api/databases/${containerId}/sources`, { mode: "new", title, layout });

export const linkDataSource = (containerId: string, sourceId: string, layout: LayoutId = "table") =>
  apiPost<AddedSource>(`/api/databases/${containerId}/sources`, {
    mode: "link",
    sourceId,
    layout,
  });

export const renameDataSource = (containerId: string, sourceId: string, title: string) =>
  apiPatch(`/api/databases/${containerId}/sources/${sourceId}`, { title });

export const removeDataSource = (containerId: string, sourceId: string, deleteSource: boolean) =>
  apiDelete<{ archived: boolean }>(
    `/api/databases/${containerId}/sources/${sourceId}${deleteSource ? "?delete=1" : ""}`,
  );

export const changeViewSource = (viewId: string, sourceId: string) =>
  apiPatch<{ view: ViewDTO }>(`/api/views/${viewId}`, { sourceId });
