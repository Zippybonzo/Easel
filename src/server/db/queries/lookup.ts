import type { LookupCtx } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import { all } from "../client";

export async function lookupContext(
  values: Map<string, Record<string, unknown>>,
  props: Map<string, PropertyDTO>,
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
    fetchPages([...pageIds]),
    fetchFiles([...fileIds]),
  ]);
  return { users, pages, files };
}

export async function fetchUsers(ids: string[]) {
  const map = new Map<string, { id: string; name: string; avatarUrl?: string | null }>();
  if (!ids.length) return map;
  const rows = await all<{
    id: string;
    username: string;
    global_name: string | null;
    avatar_url: string | null;
  }>(
    `SELECT id, username, global_name, avatar_url FROM users WHERE id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  for (const r of rows)
    map.set(r.id, { id: r.id, name: r.global_name || r.username, avatarUrl: r.avatar_url });
  return map;
}

export async function fetchPages(ids: string[]) {
  const map = new Map<string, { id: string; title: string; icon?: any }>();
  if (!ids.length) return map;
  const rows = await all<{ id: string; title: string; icon_json: string | null }>(
    `SELECT id, title, icon_json FROM pages WHERE id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  for (const r of rows)
    map.set(r.id, {
      id: r.id,
      title: r.title || "Untitled",
      icon: r.icon_json ? JSON.parse(r.icon_json) : null,
    });
  return map;
}

export async function fetchFiles(ids: string[]) {
  const map = new Map<string, { id: string; name: string; mime: string }>();
  if (!ids.length) return map;
  const rows = await all<{ id: string; name: string; mime: string }>(
    `SELECT id, name, mime FROM files WHERE id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  for (const r of rows) map.set(r.id, r);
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
