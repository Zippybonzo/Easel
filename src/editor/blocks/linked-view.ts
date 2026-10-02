"use client";

import { apiPost } from "@/lib/fetcher";

type CreatedView = { id: string; databaseId: string; containerId?: string | null };

export type LinkedViewProps = { databaseId: string; viewId: string; title: string };

/**
 * Gives a linked view block a view of its own, so its filters and sorts never touch the
 * database's views. Copying an existing view keeps that view's layout and settings.
 */
export async function createLinkedView(input: {
  blockId: string;
  pageId: string | null;
  databaseId: string;
  title: string;
  layout?: string;
  fromViewId?: string | null;
}): Promise<LinkedViewProps> {
  const owner = { ownerBlockId: input.blockId, ownerPageId: input.pageId };
  if (input.fromViewId && input.pageId) {
    const copy = await apiPost<{ view: CreatedView }>(
      `/api/views/${input.fromViewId}/duplicate`,
      owner,
    );
    return {
      databaseId: copy.view.containerId ?? copy.view.databaseId,
      viewId: copy.view.id,
      title: input.title,
    };
  }
  const created = await apiPost<{ view: CreatedView }>(`/api/databases/${input.databaseId}/views`, {
    layout: input.layout ?? "table",
    ...owner,
  });
  return { databaseId: input.databaseId, viewId: created.view.id, title: input.title };
}
