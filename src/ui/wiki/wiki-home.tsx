"use client";

import { apiGet, apiPost } from "@/lib/fetcher";
import { ArrowLeft, BadgeCheck, Plus, Search, Table2 } from "@/ui/icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { PageContextMenu } from "../app/page-actions";
import { PageIcon, type PageIconValue } from "../page-icon";
import { PageTitle } from "../page-title";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";

/**
 * A wiki's home reads as a page, not a table: its own notes on the left and the pages in it
 * listed on the right, with no view tabs, filters or columns. The table is still there, one
 * click away ("Open as a table"), for sorting, properties and verification in bulk.
 */

type WikiPageItem = {
  id: string;
  title: string;
  firstLine?: string;
  icon: PageIconValue;
  kind: string;
  verified: boolean;
};

type WikiPages = { pages: WikiPageItem[]; more: boolean; tableViewId: string | null };

/** A list this long gets a box to narrow it. */
const FILTER_FROM = 10;

export function WikiHome({
  wikiId,
  canEdit,
  children,
}: {
  wikiId: string;
  canEdit: boolean;
  /** The wiki's own notes: the page body. */
  children: ReactNode;
}) {
  return (
    <div className="easel-wiki-home">
      <div className="easel-wiki-home-grid">
        <div className="min-w-0">{children}</div>
        <WikiPagesColumn wikiId={wikiId} canEdit={canEdit} />
      </div>
    </div>
  );
}

function WikiPagesColumn({ wikiId, canEdit }: { wikiId: string; canEdit: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [data, setData] = useState<WikiPages | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(
    () =>
      apiGet<WikiPages>(`/api/pages/${wikiId}/wiki/pages`)
        .then((next) => {
          setData(next);
          setFailed(false);
        })
        .catch(() => setFailed(true)),
    [wikiId],
  );

  useEffect(() => {
    setData(null);
    void load();
    const reload = () => void load();
    window.addEventListener("easel:sidebar-refresh", reload);
    window.addEventListener("easel:sidebar-remote", reload);
    return () => {
      window.removeEventListener("easel:sidebar-refresh", reload);
      window.removeEventListener("easel:sidebar-remote", reload);
    };
  }, [load]);

  const create = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const res = await apiPost<{ row: { id: string } }>(`/api/databases/${wikiId}/rows`, {
        values: {},
      });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      router.push(`/${res.row.id}`);
    } catch (e) {
      toast((e as Error).message || "Couldn’t add a page", { tone: "error" });
    } finally {
      setCreating(false);
    }
  };

  const pages = data?.pages ?? [];
  const query = filter.trim().toLowerCase();
  const shown = query
    ? pages.filter((p) => (p.title || p.firstLine || "").toLowerCase().includes(query))
    : pages;

  return (
    <aside aria-label="Pages in this wiki" className="easel-wiki-pages">
      <div className="flex h-8 items-center gap-1 pl-2 pr-1">
        <h2 className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--text-tertiary)]">
          Pages
          {data && pages.length ? (
            <span className="ml-1.5 tabular-nums text-[var(--text-quaternary)]">
              {data.more ? `${pages.length}+` : pages.length}
            </span>
          ) : null}
        </h2>
        {canEdit ? (
          <Tooltip label="Add a page">
            <button
              type="button"
              aria-label="Add a page"
              onClick={() => void create()}
              disabled={creating}
              className="easel-hover easel-press flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] disabled:opacity-50"
            >
              <Plus size={16} />
            </button>
          </Tooltip>
        ) : null}
      </div>

      {pages.length >= FILTER_FROM ? (
        <label className="mx-1 mb-1 flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--bg-input)] px-2 text-[var(--text-tertiary)] shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]">
          <Search size={14} className="shrink-0" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && filter) {
                e.stopPropagation();
                setFilter("");
              }
            }}
            placeholder="Find a page"
            aria-label="Find a page in this wiki"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </label>
      ) : null}

      <div className="easel-wiki-pages-list easel-scroll">
        {!data ? (
          failed ? (
            <p className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">
              The pages couldn’t be loaded.{" "}
              <button
                type="button"
                onClick={() => void load()}
                className="underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--text-secondary)]"
              >
                Try again
              </button>
            </p>
          ) : (
            <div className="flex flex-col gap-2 px-2 py-1.5" aria-hidden>
              <Skeleton className="h-[18px] w-3/4" />
              <Skeleton className="h-[18px] w-1/2" />
              <Skeleton className="h-[18px] w-2/3" />
            </div>
          )
        ) : !pages.length ? (
          <p className="px-2 py-1.5 text-[13px] leading-5 text-[var(--text-tertiary)]">
            {canEdit
              ? "No pages yet. Add one with + and it shows up here."
              : "No pages in this wiki yet."}
          </p>
        ) : !shown.length ? (
          <p className="px-2 py-1.5 text-[13px] text-[var(--text-tertiary)]">
            Nothing matches “{filter.trim()}”.
          </p>
        ) : (
          <ul className="flex flex-col gap-px">
            {shown.map((item) => (
              <li key={item.id}>
                <PageContextMenu
                  page={{
                    id: item.id,
                    title: item.title,
                    icon: item.icon,
                    kind: item.kind as never,
                  }}
                  linksOnly
                >
                  <Link
                    href={`/${item.id}`}
                    prefetch={false}
                    className="easel-hover flex h-[30px] min-w-0 items-center gap-2 rounded-[8px] px-2 text-[14px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]"
                  >
                    <PageIcon icon={item.icon} size={16} kind={item.kind as never} />
                    <PageTitle
                      title={item.title}
                      firstLine={item.firstLine}
                      className="min-w-0 flex-1 truncate"
                    />
                    {item.verified ? (
                      <BadgeCheck
                        size={14}
                        className="shrink-0 text-[var(--accent)]"
                        aria-label="Verified"
                      />
                    ) : null}
                  </Link>
                </PageContextMenu>
              </li>
            ))}
          </ul>
        )}
      </div>

      {data?.tableViewId ? (
        <Link
          href={`/${wikiId}/v/${data.tableViewId}`}
          prefetch={false}
          className="easel-hover mx-1 mt-1 flex h-8 items-center gap-1.5 rounded-[8px] px-1.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        >
          <Table2 size={15} className="shrink-0" />
          {data.more ? "See them all as a table" : "Open as a table"}
        </Link>
      ) : null}
    </aside>
  );
}

/** Above the table, on the way back to the wiki's home. */
export function WikiHomeLink({ wikiId }: { wikiId: string }) {
  return (
    <Link
      href={`/${wikiId}`}
      prefetch={false}
      className="easel-hover mb-2 inline-flex h-7 items-center gap-1.5 rounded-[8px] px-1.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
    >
      <ArrowLeft size={14} />
      Back to the wiki’s home
    </Link>
  );
}
