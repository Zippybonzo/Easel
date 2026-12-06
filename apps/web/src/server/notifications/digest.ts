import { workspacePath } from "@/lib/paths";
import { nowIso } from "@/lib/time";
import type { SessionUser } from "../auth/session";
import { env } from "../cf";
import { all, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { type Prefs, normalizePrefs } from "../db/queries/notifications";
import { filterVisiblePageIds } from "../permissions/resolve";
import { enqueueMany } from "../queue/producer";

export const DIGEST_USER_CAP = 200;
export const DIGEST_MAX_LINES = 10;
export const DIGEST_MAX_CHARS = 1900;
const SCAN_LIMIT = 5000;
const HOUR_MS = 3_600_000;
const LOOKBACK_MS = 7 * 24 * HOUR_MS;
const PER_USER_ROWS = 200;
const USERS_PER_READ = 25;
const CLAIMS_PER_WRITE = 40;
const TITLE_MAX = 60;
const NAME_MAX = 40;

type ZoneParts = { hour: number; weekday: string; day: string };

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      hour: "numeric",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(zone, format);
  }
  return format;
}

export function localParts(now: Date, zone?: string | null): ZoneParts {
  let format: Intl.DateTimeFormat;
  try {
    format = formatterFor(zone || "UTC");
  } catch {
    format = formatterFor("UTC");
  }
  const parts = new Map(format.formatToParts(now).map((p) => [p.type, p.value]));
  return {
    hour: Number(parts.get("hour")) % 24,
    weekday: parts.get("weekday") ?? "",
    day: `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`,
  };
}

export function digestDue(prefs: Prefs, now: Date): { due: boolean; slot: string } {
  const none = { due: false, slot: "" };
  if (!prefs.discordDmEnabled || prefs.digest === "off") return none;
  const local = localParts(now, prefs.timezone);
  if (local.hour !== prefs.digestHour) return none;
  if (prefs.digest === "weekly" && local.weekday !== "Mon") return none;
  const last = prefs.lastDigestAt ? new Date(prefs.lastDigestAt).getTime() : Number.NaN;
  const minGap = prefs.digest === "weekly" ? 6 * 24 * HOUR_MS : 20 * HOUR_MS;
  if (Number.isFinite(last) && now.getTime() - last < minGap) return none;
  return { due: true, slot: `${local.day}T${String(local.hour).padStart(2, "0")}` };
}

type DueUser = { userId: string; prefs: Prefs; slot: string };

export async function dueDigestUsers(now: Date, cap = DIGEST_USER_CAP): Promise<DueUser[]> {
  const rows = await all<{ user_id: string; prefs_json: string | null }>(
    `SELECT p.user_id, p.prefs_json
     FROM notification_prefs p JOIN users u ON u.id = p.user_id
     WHERE json_extract(p.prefs_json, '$.discordDmEnabled') = 1
       AND json_extract(p.prefs_json, '$.digest') IN ('daily', 'weekly')
       AND u.banned_at IS NULL AND u.disabled = 0
     LIMIT ?`,
    [SCAN_LIMIT],
  );
  const out: DueUser[] = [];
  for (const row of rows) {
    let stored: unknown = null;
    try {
      stored = row.prefs_json ? JSON.parse(row.prefs_json) : null;
    } catch {
      continue;
    }
    const prefs = normalizePrefs(stored);
    const { due, slot } = digestDue(prefs, now);
    if (!due) continue;
    out.push({ userId: row.user_id, prefs, slot });
    if (out.length >= cap) break;
  }
  return out;
}

async function claimSlots(users: DueUser[], now: Date): Promise<Set<string>> {
  const claimed = new Set<string>();
  const expires = new Date(now.getTime() + 3 * 24 * HOUR_MS).toISOString();
  for (const slice of chunked(users, CLAIMS_PER_WRITE)) {
    const keys = slice.map((u) => `digest:${u.userId}:${u.slot}`);
    const inserted = await all<{ key: string }>(
      `INSERT INTO jobs_dedup (key, expires_at) VALUES ${keys.map(() => "(?, ?)").join(", ")}
       ON CONFLICT(key) DO NOTHING RETURNING key`,
      keys.flatMap((key) => [key, expires]),
    );
    for (const row of inserted) claimed.add(row.key);
  }
  return new Set(
    users.filter((u) => claimed.has(`digest:${u.userId}:${u.slot}`)).map((u) => u.userId),
  );
}

export type DigestRow = {
  user_id: string;
  kind: string;
  page_id: string | null;
  workspace_id: string;
  created_at: string;
  workspace_name: string;
  workspace_slug: string;
  page_title: string | null;
  actor_name: string | null;
};

async function unreadFor(userIds: string[], since: string): Promise<Map<string, DigestRow[]>> {
  const byUser = new Map<string, DigestRow[]>();
  for (const slice of chunked(userIds, USERS_PER_READ)) {
    const rows = await all<DigestRow>(
      `SELECT * FROM (
         SELECT n.user_id, n.kind, n.page_id, n.workspace_id, n.created_at,
                w.name AS workspace_name, w.slug AS workspace_slug,
                pg.title AS page_title, COALESCE(a.global_name, a.username) AS actor_name,
                ROW_NUMBER() OVER (PARTITION BY n.user_id ORDER BY n.created_at DESC) AS rn
         FROM notifications n
         JOIN workspace w ON w.id = n.workspace_id AND w.status = 'active'
         JOIN workspace_members m ON m.workspace_id = n.workspace_id AND m.user_id = n.user_id AND m.status = 'active'
         LEFT JOIN pages pg ON pg.id = n.page_id AND pg.workspace_id = n.workspace_id
         LEFT JOIN users a ON a.id = n.actor_id
         WHERE n.user_id IN (${placeholders(slice)}) AND n.read_at IS NULL AND n.created_at > ?
       ) WHERE rn <= ${PER_USER_ROWS}
       ORDER BY user_id, created_at DESC`,
      [...slice, since],
    );
    for (const row of rows) {
      const list = byUser.get(row.user_id);
      if (list) list.push(row);
      else byUser.set(row.user_id, [row]);
    }
  }
  return byUser;
}

const plain = (text: string, max: number): string => {
  const clean = text
    .replace(/[*_`~|>\\<\[\]\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

const PHRASES: Record<string, { withActor: string; without: string }> = {
  mention: { withActor: "mentioned you in", without: "You were mentioned in" },
  comment_reply: { withActor: "replied to you in", without: "New reply in" },
  assigned: { withActor: "assigned you to", without: "You were assigned to" },
  page_shared: { withActor: "shared with you", without: "Shared with you:" },
  access_request: { withActor: "requested access to", without: "Access requested for" },
  access_granted: { withActor: "gave you access to", without: "Access granted to" },
  form_submission: { withActor: "responded to", without: "New response to" },
  date_reminder: { withActor: "Reminder:", without: "Reminder:" },
  teamspace_invite: { withActor: "invited you to", without: "Teamspace invite:" },
  export_ready: { withActor: "Export ready:", without: "Export ready:" },
  verification_expired: {
    withActor: "Verification expired for",
    without: "Verification expired for",
  },
};

export function describeItem(
  row: Pick<DigestRow, "kind" | "actor_name">,
  title: string | null,
  url: string | null,
): string {
  const phrase = PHRASES[row.kind] ?? { withActor: row.kind, without: row.kind };
  const actor = row.actor_name ? plain(row.actor_name, NAME_MAX) : "";
  const lead =
    actor && row.kind !== "date_reminder" && row.kind !== "export_ready"
      ? `${actor} ${phrase.withActor}`
      : phrase.without;
  const target = ` ${title ? `*${title}*` : "a page"}`;
  return `• ${lead}${target}${url ? ` <${url}>` : ""}`;
}

type Line = { workspaceId: string; text: string };

export function composeDigest(
  workspaces: { id: string; name: string; count: number }[],
  lines: Line[],
  total: number,
): string {
  const single = workspaces.length === 1 ? workspaces[0] : null;
  const head = single
    ? `**Your Easel digest** — ${total} unread in ${plain(single.name, 60)}`
    : `**Your Easel digest** — ${total} unread across ${workspaces.length} workspaces`;
  const out: string[] = [head];
  let used = head.length;
  let shown = 0;
  let lastWorkspace = "";
  const reserve = 40;
  for (const line of lines) {
    if (shown >= DIGEST_MAX_LINES) break;
    const header =
      !single && line.workspaceId !== lastWorkspace
        ? `__${plain(workspaces.find((w) => w.id === line.workspaceId)?.name ?? "Workspace", 60)}__`
        : null;
    const cost = 1 + line.text.length + (header ? 2 + header.length : 0);
    if (used + cost + reserve > DIGEST_MAX_CHARS) break;
    if (header) out.push("", header);
    out.push(line.text);
    used += cost;
    shown++;
    lastWorkspace = line.workspaceId;
  }
  if (shown < total) out.push(`and ${total - shown} more`);
  return out.join("\n");
}

export async function buildDigest(userId: string, rows: DigestRow[]): Promise<string | null> {
  if (!rows.length) return null;
  const pageIds = [...new Set(rows.map((r) => r.page_id).filter((id): id is string => !!id))];
  const visible = pageIds.length
    ? await filterVisiblePageIds({ id: userId } as SessionUser, pageIds)
    : new Set<string>();

  const groups = new Map<string, { id: string; name: string; slug: string; rows: DigestRow[] }>();
  for (const row of rows) {
    const group = groups.get(row.workspace_id);
    if (group) group.rows.push(row);
    else
      groups.set(row.workspace_id, {
        id: row.workspace_id,
        name: row.workspace_name,
        slug: row.workspace_slug,
        rows: [row],
      });
  }

  const base = env().APP_URL;
  const lines: Line[] = [];
  for (const group of groups.values())
    for (const row of group.rows) {
      const canView = !!row.page_id && visible.has(row.page_id);
      const title = canView ? plain(row.page_title ?? "", TITLE_MAX) || "Untitled" : null;
      const url = canView ? `${base}${workspacePath(group.slug, row.page_id as string)}` : null;
      lines.push({ workspaceId: group.id, text: describeItem(row, title, url) });
    }

  return composeDigest(
    [...groups.values()].map((g) => ({ id: g.id, name: g.name, count: g.rows.length })),
    lines,
    rows.length,
  );
}

export async function runDigests(now = new Date()): Promise<number> {
  const due = await dueDigestUsers(now);
  if (!due.length) return 0;
  const claimed = await claimSlots(due, now);
  const users = due.filter((u) => claimed.has(u.userId));
  if (!users.length) return 0;

  const floor = now.getTime() - LOOKBACK_MS;
  const sinceFor = (u: DueUser) => {
    const last = u.prefs.lastDigestAt ? new Date(u.prefs.lastDigestAt).getTime() : Number.NaN;
    return new Date(Number.isFinite(last) ? Math.max(last, floor) : floor).toISOString();
  };
  const earliest = users.map(sinceFor).sort()[0] as string;
  const unread = await unreadFor(
    users.map((u) => u.userId),
    earliest,
  );

  const jobs: { type: "discord_dm"; userId: string; content: string }[] = [];
  const stamped: string[] = [];
  for (const user of users) {
    const since = sinceFor(user);
    const rows = (unread.get(user.userId) ?? []).filter((r) => r.created_at > since);
    const content = await buildDigest(user.userId, rows);
    if (!content) continue;
    jobs.push({ type: "discord_dm", userId: user.userId, content });
    stamped.push(user.userId);
  }
  if (!jobs.length) return 0;

  await enqueueMany(jobs);
  const stamp = nowIso();
  await raw().batch(
    stamped.map((userId) =>
      raw()
        .prepare(
          "UPDATE notification_prefs SET prefs_json = json_set(prefs_json, '$.lastDigestAt', ?) WHERE user_id = ?",
        )
        .bind(stamp, userId),
    ),
  );
  return jobs.length;
}
