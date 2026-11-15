"use client";

import { apiGet, apiPost, workspaceHeaders } from "@/lib/fetcher";
import { pagePeople } from "@/lib/page-people";
import {
  matchQuality,
  rankPeople,
  readRecentPeople,
  rememberPickedPerson,
} from "@/lib/rank-people";
import { loadMentionableAgents } from "@/ui/comments/mentionable-agents";
import type { Awareness } from "y-protocols/awareness";
import { noteAgentMentionInserted } from "./agent-mention";
import { dateSuggestions, formatLongDate, parseIsoDay, parseNaturalDate } from "./natural-date";
import type { MentionItem } from "./suggestion-menu";

type Hit = { pageId: string; title: string; icon: unknown; kind: "page" | "database" };
type Recent = { id: string; title: string; icon_json: string | null; kind?: string };
type Member = { id: string; name: string; username?: string; avatarUrl: string | null };

/** The page the editor is on, and who else has it open. */
export type MentionContext = { pageId: string; awareness?: Awareness | null };

const parseIcon = (raw: string | null) => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const blankProps = { id: "", label: "", date: "", reminder: "", remindUser: "", url: "" };

function insertMention(editor: any, props: Record<string, string>) {
  editor.insertInlineContent([{ type: "mention", props: { ...blankProps, ...props } }, " "]);
}

/**
 * Recent pages or title matches, leaving out the page you're on: linking a page to itself is
 * never what's meant, so the first recent is the page you came from (as in Quick find).
 */
async function findPages(query: string, limit: number, hereId?: string | null): Promise<Hit[]> {
  const notHere = (hit: Hit) => hit.pageId !== hereId;
  if (!query.trim()) {
    const recent = await apiGet<Recent[]>("/api/pages/recent").catch(() => [] as Recent[]);
    return recent
      .map((r) => ({
        pageId: r.id,
        title: r.title,
        icon: parseIcon(r.icon_json),
        kind: (r.kind === "database" ? "database" : "page") as Hit["kind"],
      }))
      .filter(notHere)
      .slice(0, limit);
  }
  const res = await apiGet<{ hits: Hit[] }>(
    `/api/search?q=${encodeURIComponent(query)}&limit=${limit + 1}&titleOnly=1`,
  ).catch(() => ({ hits: [] as Hit[] }));
  return res.hits.filter(notHere).slice(0, limit);
}

const pageItem = (editor: any, hit: Hit, group?: string): MentionItem => ({
  title: hit.title,
  kind: "page",
  group,
  pageIcon: hit.icon,
  pageKind: hit.kind,
  onItemClick: () => insertMention(editor, { kind: "page", id: hit.pageId, label: hit.title }),
});

const MEMBERS_TTL_MS = 60_000;
let membersCache: { key: string; at: number; value: Promise<Member[]> } | null = null;

/** Everyone in the workspace, fetched once a minute and ranked here on every keystroke. */
function workspaceMembers(): Promise<Member[]> {
  const key = workspaceHeaders()["x-easel-workspace"] ?? "";
  if (membersCache && membersCache.key === key && Date.now() - membersCache.at < MEMBERS_TTL_MS)
    return membersCache.value;
  const value = apiGet<{ users: Member[] }>("/api/members")
    .then((r) => r.users ?? [])
    .catch(() => {
      membersCache = null;
      return [] as Member[];
    });
  membersCache = { key, at: Date.now(), value };
  return value;
}

/** People with this page open in another tab or on another device, other than you. */
function presentPeople(awareness: Awareness | null | undefined, me: string): Set<string> {
  const out = new Set<string>();
  try {
    awareness?.getStates().forEach((state: any) => {
      const id = state?.user?.id;
      if (typeof id === "string" && id !== me) out.add(id);
    });
  } catch {}
  return out;
}

/** People already @-mentioned in the open document (fresher than the stored snapshot). */
function mentionedHere(editor: any): string[] {
  const out = new Set<string>();
  try {
    editor.prosemirrorState.doc.descendants((node: any) => {
      if (node.type.name === "mention" && node.attrs?.kind === "user" && node.attrs?.id)
        out.add(node.attrs.id);
    });
  } catch {}
  return [...out];
}

/**
 * Tells the server who was just mentioned where. It waits a minute and only notifies them if
 * the mention is still in the page by then, so a mis-pick and Backspace sends nothing.
 */
function announceMention(editor: any, pageId: string, userId: string) {
  let blockId: string | undefined;
  try {
    blockId = editor.getTextCursorPosition().block?.id;
  } catch {}
  if (!blockId) return;
  void apiPost(`/api/pages/${pageId}/mentions`, { userId, blockId }).catch(() => {});
}

export async function atMenuItems(
  editor: any,
  query: string,
  userId: string,
  context?: MentionContext,
): Promise<MentionItem[]> {
  const pageId = context?.pageId ?? null;
  const workspaceId = workspaceHeaders()["x-easel-workspace"] ?? null;
  const [members, pages, around, agentList] = await Promise.all([
    workspaceMembers(),
    findPages(query, query.trim() ? 6 : 3, pageId),
    pagePeople(pageId),
    // Easel Agent and the custom agents this person may use; none for a guest or with AI off.
    editor.isEditable ? loadMentionableAgents() : Promise.resolve([]),
  ]);
  const ranked = rankPeople(members, query, {
    me: userId,
    present: presentPeople(context?.awareness, userId),
    involved: [...around.involved, ...mentionedHere(editor)],
    sharedWith: around.sharedWith,
    recent: readRecentPeople(workspaceId),
  });
  const shown = ranked.slice(0, 6);
  // Two people with the same name are told apart by their username.
  const nameCount = new Map<string, number>();
  for (const u of shown) {
    const key = u.name.trim().toLowerCase();
    nameCount.set(key, (nameCount.get(key) ?? 0) + 1);
  }
  const people: MentionItem[] = shown.map((u) => ({
    title: u.name || u.username || "Unnamed",
    subtitle:
      (nameCount.get(u.name.trim().toLowerCase()) ?? 0) > 1 && u.username
        ? `@${u.username}`
        : undefined,
    kind: "user",
    group: "People",
    userId: u.id,
    avatarUrl: u.avatarUrl,
    onItemClick: () => {
      insertMention(editor, { kind: "user", id: u.id, label: u.name || u.username || "Unnamed" });
      rememberPickedPerson(workspaceId, u.id);
      if (pageId && u.id !== userId) announceMention(editor, pageId, u.id);
    },
  }));
  // Picking an agent drops its chip and waits for the instruction: nothing runs until Enter.
  const agents: MentionItem[] = agentList
    .filter((a) => matchQuality({ id: a.id, name: a.name }, query) !== null)
    .slice(0, 3)
    .map((a) => ({
      title: a.name,
      subtitle: "Agent",
      kind: "agent" as const,
      group: "Agents",
      agentId: a.id,
      agentIcon: a.icon,
      onItemClick: () => {
        insertMention(editor, { kind: "agent", id: a.id, label: a.name });
        let blockId: string | undefined;
        try {
          blockId = editor.getTextCursorPosition().block?.id;
        } catch {}
        noteAgentMentionInserted(blockId, a.name);
      },
    }));
  const dates: MentionItem[] = dateSuggestions(query).map((d) => ({
    title: d.title,
    subtitle: d.title === d.subtitle ? undefined : d.subtitle,
    kind: d.reminder ? "reminder" : "date",
    group: "Date",
    onItemClick: () => {
      const day = parseIsoDay(d.date);
      insertMention(editor, {
        kind: "date",
        date: d.date,
        reminder: d.reminder,
        remindUser: d.reminder ? userId : "",
        label: day ? formatLongDate(day) : d.date,
      });
    },
  }));
  const links = pages.map((hit) => pageItem(editor, hit, "Link to page"));
  // "@tomorrow", "@next friday" or "@remind me friday" means a date, so Enter should insert it.
  // A name that starts the same way ("@tom" with a Tom in the workspace) still wins.
  const meansDate =
    dates.length > 0 &&
    (!!parseNaturalDate(query) || /^remind\b/i.test(query.trim())) &&
    !ranked.some((u) => matchQuality(u, query) === "word");
  return meansDate
    ? [...dates, ...people, ...agents, ...links]
    : [...people, ...agents, ...links, ...dates];
}

export async function pageLinkItems(
  editor: any,
  query: string,
  context: { pageId: string },
): Promise<MentionItem[]> {
  const pages = await findPages(query, 8, context.pageId);
  const items = pages.map((hit) => pageItem(editor, hit, query.trim() ? "Pages" : "Recent"));
  const title = query.trim();
  if (title)
    items.push({
      title: `New “${title}” sub-page`,
      kind: "new-page",
      group: "New",
      onItemClick: () => {
        void apiPost<{ id: string }>("/api/pages", {
          parentType: "page",
          parentId: context.pageId,
          title,
        })
          .then((page) => {
            insertMention(editor, { kind: "page", id: page.id, label: title });
            window.dispatchEvent(new Event("easel:sidebar-refresh"));
          })
          .catch(() => {});
      },
    });
  return items;
}
