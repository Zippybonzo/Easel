import type { LookupCtx } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import type { SessionUser } from "../../auth/session";
import { fileAccess } from "../../files";
import { filterVisiblePageIds } from "../../permissions/resolve";
import { all } from "../client";
import { chunked, placeholders } from "../in-list";

export const NO_ACCESS_TITLE = "No access";

export type PageRef = { id: string; title: string; icon?: any; noAccess?: true };
export type FileRef = { id: string; name: string; mime: string; noAccess?: true };

export async function lookupContext(
  values: Map<string, Record<string, unknown>>,
  props: Map<string, PropertyDTO>,
  viewer?: SessionUser | null,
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

  const [users, pages, files] = await Promise.all([
    fetchUsers([...userIds]),
    fetchPages([...pageIds], viewer),
    fetchFiles([...fileIds], viewer),
  ]);
  return { users, pages, files };
}

export async function fetchUsers(ids: string[]) {
  const map = new Map<string, { id: string; name: string; avatarUrl?: string | null }>();
  for (const slice of chunked([...new Set(ids)])) {
    const rows = await all<{
      id: string;
      username: string;
      global_name: string | null;
      avatar_url: string | null;
    }>(
      `SELECT id, username, global_name, avatar_url FROM users WHERE id IN (${placeholders(slice)})`,
      slice,
    );
    for (const r of rows)
      map.set(r.id, { id: r.id, name: r.global_name || r.username, avatarUrl: r.avatar_url });
  }
  return map;
}

export async function fetchPages(ids: string[], viewer?: SessionUser | null) {
  const map = new Map<string, PageRef>();
  const unique = [...new Set(ids)];
  if (!unique.length) return map;
  const visible = viewer === undefined ? null : await filterVisiblePageIds(viewer, unique);
  for (const slice of chunked(visible ? unique.filter((id) => visible.has(id)) : unique)) {
    const rows = await all<{ id: string; title: string; icon_json: string | null }>(
      `SELECT id, title, icon_json FROM pages WHERE id IN (${placeholders(slice)})`,
      slice,
    );
    for (const r of rows)
      map.set(r.id, {
        id: r.id,
        title: r.title || "Untitled",
        icon: r.icon_json ? JSON.parse(r.icon_json) : null,
      });
  }
  if (visible)
    for (const id of unique)
      if (!map.has(id)) map.set(id, { id, title: NO_ACCESS_TITLE, icon: null, noAccess: true });
  return map;
}

export async function fetchFiles(ids: string[], viewer?: SessionUser | null) {
  const map = new Map<string, FileRef>();
  const unique = [...new Set(ids)];
  const rows: { id: string; name: string; mime: string; uploaded_by: string | null }[] = [];
  for (const slice of chunked(unique))
    rows.push(
      ...(await all<{ id: string; name: string; mime: string; uploaded_by: string | null }>(
        `SELECT id, name, mime, uploaded_by FROM files WHERE id IN (${placeholders(slice)})`,
        slice,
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

export async function allWorkspaceUsers() {
  const rows = await all<{
    id: string;
    username: string;
    global_name: string | null;
    avatar_url: string | null;
    email: string | null;
    role: string;
    disabled: number;
  }>(
    "SELECT id, username, global_name, avatar_url, email, role, disabled FROM users ORDER BY username",
  );
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    name: r.global_name || r.username,
    avatarUrl: r.avatar_url,
    email: r.email,
    role: r.role,
    disabled: !!r.disabled,
  }));
}
