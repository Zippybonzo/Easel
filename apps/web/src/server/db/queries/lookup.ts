import type { LookupCtx } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import type { SessionUser } from "../../auth/session";
import { localCached } from "../../cache/local";
import { fileAccess } from "../../files";
import { filterVisiblePageIds } from "../../permissions/resolve";
import { all, first } from "../client";
import { chunked, placeholders } from "../in-list";

export const NO_ACCESS_TITLE = "No access";

const PAGE_WORKSPACE_TTL_MS = 60_000;

export type PageRef = {
  id: string;
  title: string;
  icon?: any;
  noAccess?: true;
  /** In Trash: relations keep the link (a restore brings it back) but don't show it. */
  archived?: true;
};
export type FileRef = { id: string; name: string; mime: string; noAccess?: true };

export async function workspaceOfPage(pageId: string | null | undefined): Promise<string | null> {
  if (!pageId) return null;
  const found = await localCached<string | undefined>(
    `pws:${pageId}`,
    PAGE_WORKSPACE_TTL_MS,
    async () =>
      (
        await first<{ workspace_id: string | null }>(
          "SELECT workspace_id FROM pages WHERE id = ?",
          [pageId],
        )
      )?.workspace_id ?? undefined,
  );
  return found ?? null;
}

export async function inSameWorkspace(pageId: string, otherPageId: string): Promise<boolean> {
  if (pageId === otherPageId) return !!(await workspaceOfPage(pageId));
  const [a, b] = await Promise.all([workspaceOfPage(pageId), workspaceOfPage(otherPageId)]);
  return !!a && a === b;
}

export async function lookupContext(
  values: Map<string, Record<string, unknown>>,
  props: Map<string, PropertyDTO>,
  viewer?: SessionUser | null,
  workspaceId?: string | null,
): Promise<LookupCtx> {
  const userIds = new Set<string>();
  const pageIds = new Set<string>();
  const fileIds = new Set<string>();

  for (const bucket of values.values()) {
    for (const [propId, value] of Object.entries(bucket)) {
      const prop = props.get(propId);
      if (!prop || !Array.isArray(value)) continue;
      const target =
        prop.type === "person" || prop.type === "created_by" || prop.type === "last_edited_by"
          ? userIds
          : prop.type === "relation"
            ? pageIds
            : prop.type === "files"
              ? fileIds
              : null;
      if (target) for (const v of value) if (typeof v === "string") target.add(v);
    }
  }

  const scope =
    workspaceId !== undefined
      ? workspaceId
      : userIds.size || pageIds.size || fileIds.size
        ? await workspaceOfPage(props.values().next().value?.databaseId)
        : null;

  const [users, pages, files] = await Promise.all([
    fetchUsers([...userIds], scope),
    fetchPages([...pageIds], viewer, scope),
    fetchFiles([...fileIds], viewer, scope),
  ]);
  return { users, pages, files };
}

export async function fetchUsers(ids: string[], workspaceId: string | null) {
  const map = new Map<string, { id: string; name: string; avatarUrl?: string | null }>();
  const unique = [...new Set(ids)];
  if (!workspaceId || !unique.length) return map;
  for (const slice of chunked(unique, 89)) {
    const rows = await all<{
      id: string;
      username: string;
      global_name: string | null;
      avatar_url: string | null;
    }>(
      `SELECT u.id, u.username, u.global_name, u.avatar_url
       FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ? AND m.user_id IN (${placeholders(slice)})`,
      [workspaceId, ...slice],
    );
    for (const r of rows)
      map.set(r.id, { id: r.id, name: r.global_name || r.username, avatarUrl: r.avatar_url });
  }
  return map;
}

export async function fetchPages(
  ids: string[],
  viewer?: SessionUser | null,
  workspaceId?: string | null,
) {
  const map = new Map<string, PageRef>();
  const unique = [...new Set(ids)];
  if (!unique.length) return map;
  const visible = viewer === undefined ? null : await filterVisiblePageIds(viewer, unique);
  const readable = visible ? unique.filter((id) => visible.has(id)) : unique;
  if (workspaceId !== null)
    for (const slice of chunked(readable, workspaceId ? 89 : 90)) {
      const rows = await all<{
        id: string;
        title: string;
        icon_json: string | null;
        archived: number;
      }>(
        `SELECT id, title, icon_json, archived FROM pages WHERE ${workspaceId ? "workspace_id = ? AND " : ""}id IN (${placeholders(slice)})`,
        workspaceId ? [workspaceId, ...slice] : slice,
      );
      for (const r of rows)
        map.set(r.id, {
          id: r.id,
          title: r.title || "Untitled",
          icon: r.icon_json ? JSON.parse(r.icon_json) : null,
          ...(r.archived ? { archived: true as const } : {}),
        });
    }
  if (visible)
    for (const id of unique)
      if (!map.has(id)) map.set(id, { id, title: NO_ACCESS_TITLE, icon: null, noAccess: true });
  return map;
}

export async function fetchFiles(
  ids: string[],
  viewer?: SessionUser | null,
  workspaceId?: string | null,
) {
  const map = new Map<string, FileRef>();
  const unique = [...new Set(ids)];
  const rows: { id: string; name: string; mime: string; uploaded_by: string | null }[] = [];
  if (workspaceId !== null)
    for (const slice of chunked(unique, workspaceId ? 89 : 90))
      rows.push(
        ...(await all<{ id: string; name: string; mime: string; uploaded_by: string | null }>(
          `SELECT id, name, mime, uploaded_by FROM files WHERE ${workspaceId ? "workspace_id = ? AND " : ""}id IN (${placeholders(slice)})`,
          workspaceId ? [workspaceId, ...slice] : slice,
        )),
      );
  const access =
    viewer === undefined
      ? null
      : await fileAccess(
          viewer,
          rows.map((r) => ({ id: r.id, uploadedBy: r.uploaded_by })),
        );
  for (const r of rows)
    if (!access || access.get(r.id)?.allowed)
      map.set(r.id, { id: r.id, name: r.name, mime: r.mime });
  if (viewer !== undefined)
    for (const id of unique)
      if (!map.has(id)) map.set(id, { id, name: NO_ACCESS_TITLE, mime: "", noAccess: true });
  return map;
}

export async function filesInWorkspace(ids: string[], workspaceId: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const slice of chunked([...new Set(ids)], 89))
    for (const row of await all<{ id: string }>(
      `SELECT id FROM files WHERE workspace_id = ? AND id IN (${placeholders(slice)})`,
      [workspaceId, ...slice],
    ))
      out.add(row.id);
  return out;
}

export async function workspaceUsers(workspaceId: string) {
  const rows = await all<{
    id: string;
    username: string;
    global_name: string | null;
    avatar_url: string | null;
    email: string | null;
    role: string;
    status: string;
  }>(
    `SELECT u.id, u.username, u.global_name, u.avatar_url, u.email, m.role, m.status
     FROM workspace_members m JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = ? ORDER BY u.username`,
    [workspaceId],
  );
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    name: r.global_name || r.username,
    avatarUrl: r.avatar_url,
    email: r.email,
    role: r.role,
    disabled: r.status !== "active",
  }));
}
