"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import type { SubpageView } from "@/lib/page-style-core";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Avatar } from "../../avatar";
import { Timestamp } from "../../comments/timestamp";
import { PageIcon, type PageIconValue } from "../../page-icon";
import { PageTitle } from "../../page-title";
import { Skeleton } from "../../skeleton";
import { PageContextMenu } from "../page-actions";

export type SubpageItem = {
  id: string;
  title: string;
  firstLine?: string;
  icon: PageIconValue;
  kind?: string;
  href?: string | null;
};

type Person = { id: string; name: string; avatarUrl: string | null } | null;
export type BylineData = {
  createdAt: string | null;
  lastEditedAt: string | null;
  createdBy: Person;
  lastEditedBy: Person;
};

type ModuleData = { byline?: BylineData | null; subpages?: SubpageItem[] };

const cache = new Map<string, ModuleData>();

/** Fetches only what the visible modules need, and re-fetches when the page changes. */
export function usePageModuleData(pageId: string, want: { byline: boolean; subpages: boolean }) {
  const key = `${pageId}:${want.byline ? 1 : 0}${want.subpages ? 1 : 0}`;
  const [data, setData] = useState<ModuleData | null>(() => cache.get(key) ?? null);
  useEffect(() => {
    if (!want.byline && !want.subpages) return;
    let live = true;
    setData(cache.get(key) ?? null);
    const load = () =>
      apiGet<ModuleData>(
        `/api/pages/${pageId}/modules?byline=${want.byline ? 1 : 0}&subpages=${want.subpages ? 1 : 0}`,
      )
        .then((next) => {
          cache.set(key, next);
          if (live) setData(next);
        })
        .catch(() => {
          if (live) setData((prev) => prev ?? {});
        });
    void load();
    const reload = () => void load();
    window.addEventListener("easel:sidebar-refresh", reload);
    return () => {
      live = false;
      window.removeEventListener("easel:sidebar-refresh", reload);
    };
  }, [key]);
  return data;
}

export function SubpagesList({
  items,
  view,
  loading,
  emptyHint,
}: {
  items: SubpageItem[];
  view: SubpageView;
  loading?: boolean;
  emptyHint?: string | null;
}) {
  if (loading)
    return (
      <div className="my-4 flex flex-col gap-2">
        <Skeleton className="h-[20px] w-1/3" />
        <Skeleton className="h-[20px] w-1/4" />
      </div>
    );
  if (!items.length)
    return emptyHint ? (
      <p className="my-4 px-0.5 text-[14px] text-[var(--text-tertiary)]">{emptyHint}</p>
    ) : null;

  const link = (item: SubpageItem, className: string, children: React.ReactNode) => {
    const href = item.href === undefined ? `/${item.id}` : item.href;
    if (!href)
      return (
        <span key={item.id} className={cn(className, "cursor-default")}>
          {children}
        </span>
      );
    const anchor = (
      <Link key={item.id} href={href} prefetch={false} className={className}>
        {children}
      </Link>
    );
    return item.href === undefined ? (
      <PageContextMenu
        key={item.id}
        page={{ id: item.id, title: item.title, icon: item.icon, kind: item.kind as never }}
        linksOnly
      >
        {anchor}
      </PageContextMenu>
    ) : (
      anchor
    );
  };

  return (
    <section aria-label="Sub-pages" className="easel-page-subpages my-6">
      <h2 className="mb-1.5 px-0.5 text-[12px] font-medium text-[var(--text-tertiary)]">
        Pages inside
      </h2>
      {view === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2">
          {items.map((item) =>
            link(
              item,
              "easel-hover flex min-h-[76px] min-w-0 flex-col justify-between gap-3 rounded-[8px] p-3 text-[14px] font-medium text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]",
              <>
                <PageIcon icon={item.icon} size={22} kind={item.kind as never} />
                <PageTitle
                  title={item.title}
                  firstLine={item.firstLine}
                  className="line-clamp-2 break-words leading-[19px]"
                />
              </>,
            ),
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-px">
          {items.map((item) =>
            link(
              item,
              "easel-hover -mx-1.5 flex min-h-[30px] min-w-0 items-center gap-2 rounded-[6px] px-1.5 text-[15px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]",
              <>
                <PageIcon icon={item.icon} size={18} kind={item.kind as never} />
                <PageTitle
                  title={item.title}
                  firstLine={item.firstLine}
                  className="min-w-0 truncate underline decoration-[var(--border-strong)] underline-offset-[3px]"
                />
              </>,
            ),
          )}
        </div>
      )}
    </section>
  );
}

function Who({ person }: { person: Person }) {
  if (!person) return null;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
      <Avatar name={person.name} src={person.avatarUrl} userId={person.id} size={18} />
      <span className="truncate">{person.name}</span>
    </span>
  );
}

export function Byline({
  data,
  loading,
}: { data: BylineData | null | undefined; loading?: boolean }) {
  if (loading) return <Skeleton className="mb-4 h-[22px] w-[260px]" />;
  if (!data) return null;
  const sameAuthor = data.createdBy?.id === data.lastEditedBy?.id;
  return (
    <div className="easel-page-byline mb-4 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--text-tertiary)]">
      {data.createdBy ? (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          Created by <Who person={data.createdBy} />
          {data.createdAt ? <Timestamp iso={data.createdAt} className="shrink-0" /> : null}
        </span>
      ) : null}
      {data.lastEditedAt && (!sameAuthor || data.lastEditedAt !== data.createdAt) ? (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          Edited{" "}
          {sameAuthor ? null : (
            <>
              by <Who person={data.lastEditedBy} />
            </>
          )}
          <Timestamp iso={data.lastEditedAt} className="shrink-0" />
        </span>
      ) : null}
    </div>
  );
}

export function EditedDate({ at }: { at: string | null }) {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    if (at) setLabel(new Date(at).toLocaleDateString(undefined, { dateStyle: "long" }));
  }, [at]);
  if (!at || !label) return null;
  return <p className="mb-4 text-[13px] text-[var(--text-tertiary)]">Last updated {label}</p>;
}
