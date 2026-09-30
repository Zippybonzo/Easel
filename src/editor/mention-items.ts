"use client";

import { apiGet, apiPost } from "@/lib/fetcher";
import { dateSuggestions, formatLongDate, parseIsoDay } from "./natural-date";
import type { MentionItem } from "./suggestion-menu";

type Hit = { pageId: string; title: string; icon: unknown; kind: "page" | "database" };
type Recent = { id: string; title: string; icon_json: string | null; kind?: string };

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

async function findPages(query: string, limit: number): Promise<Hit[]> {
  if (!query.trim()) {
    const recent = await apiGet<Recent[]>("/api/pages/recent").catch(() => [] as Recent[]);
    return recent.slice(0, limit).map((r) => ({
      pageId: r.id,
      title: r.title,
      icon: parseIcon(r.icon_json),
      kind: r.kind === "database" ? "database" : "page",
    }));
  }
  const res = await apiGet<{ hits: Hit[] }>(
    `/api/search?q=${encodeURIComponent(query)}&limit=${limit}&titleOnly=1`,
  ).catch(() => ({ hits: [] as Hit[] }));
  return res.hits;
}

const pageItem = (editor: any, hit: Hit, group?: string): MentionItem => ({
  title: hit.title,
  kind: "page",
  group,
  pageIcon: hit.icon,
  pageKind: hit.kind,
  onItemClick: () => insertMention(editor, { kind: "page", id: hit.pageId, label: hit.title }),
});

export async function atMenuItems(
  editor: any,
  query: string,
  userId: string,
): Promise<MentionItem[]> {
  const [members, pages] = await Promise.all([
    apiGet<{ users: { id: string; name: string; avatarUrl: string | null }[] }>(
      `/api/members?q=${encodeURIComponent(query)}`,
    ).catch(() => ({ users: [] })),
    findPages(query, query.trim() ? 6 : 3),
  ]);
  const people: MentionItem[] = members.users.slice(0, 6).map((u) => ({
    title: u.name,
    kind: "user",
    group: "People",
    userId: u.id,
    avatarUrl: u.avatarUrl,
    onItemClick: () => insertMention(editor, { kind: "user", id: u.id, label: u.name }),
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
  return [...people, ...pages.map((hit) => pageItem(editor, hit, "Link to page")), ...dates];
}

export async function pageLinkItems(
  editor: any,
  query: string,
  context: { pageId: string },
): Promise<MentionItem[]> {
  const pages = await findPages(query, 8);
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
