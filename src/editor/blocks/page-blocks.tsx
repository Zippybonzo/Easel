"use client";

import { debounce } from "@/lib/debounce";
import { ApiError, apiGet } from "@/lib/fetcher";
import { scrollBehavior } from "@/lib/motion";
import { pageTitleText } from "@/lib/page-title";
import { announceNavigation } from "@/ui/app/nav-intent";
import { FileText, Link2, Lock, Search } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { PageTitle } from "@/ui/page-title";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useEaselEditorContext } from "./editor-context";

type PageRef = {
  id: string;
  title: string;
  /** The body's first line, which names an untitled page (muted). */
  firstLine?: string;
  icon: any;
  kind: "page" | "database";
  archived?: boolean;
};

const parseIcon = (raw: string | null): any => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const SUMMARY_TTL_MS = 60_000;
const summaries = new Map<string, { page: PageRef | null; at: number }>();
const inflight = new Map<string, Promise<PageRef | null>>();

export type PageRefState = {
  page: PageRef | null;
  status: "loading" | "ready" | "denied" | "error";
};

const refState = (page: PageRef | null): PageRefState =>
  page ? { page, status: "ready" } : { page: null, status: "denied" };

function readSummary(pageId: string | undefined): { state: PageRefState; fresh: boolean } {
  if (!pageId) return { state: { page: null, status: "denied" }, fresh: true };
  const hit = summaries.get(pageId);
  if (!hit) return { state: { page: null, status: "loading" }, fresh: false };
  return { state: refState(hit.page), fresh: Date.now() - hit.at < SUMMARY_TTL_MS };
}

function loadSummary(pageId: string): Promise<PageRef | null> {
  const pending = inflight.get(pageId);
  if (pending) return pending;
  const request = apiGet<PageRef>(`/api/pages/${pageId}?summary=1`)
    .then((page) => {
      summaries.set(pageId, { page, at: Date.now() });
      return page;
    })
    .catch((error) => {
      if (!(error instanceof ApiError) || (error.status !== 403 && error.status !== 404))
        throw error;
      summaries.set(pageId, { page: null, at: Date.now() });
      return null;
    })
    .finally(() => inflight.delete(pageId));
  inflight.set(pageId, request);
  return request;
}

export function usePageRefState(pageId: string | undefined): PageRefState {
  const [state, setState] = useState<PageRefState>(() => readSummary(pageId).state);

  useEffect(() => {
    const { state: current, fresh } = readSummary(pageId);
    setState((prev) =>
      prev.status === current.status && prev.page === current.page ? prev : current,
    );
    if (!pageId || fresh) return;
    let cancelled = false;
    loadSummary(pageId)
      .then((page) => {
        if (!cancelled) setState(refState(page));
      })
      .catch(() => {
        if (!cancelled)
          setState((prev) => (prev.status === "loading" ? { page: null, status: "error" } : prev));
      });
    return () => {
      cancelled = true;
    };
  }, [pageId]);

  return state;
}

export function usePageRef(pageId: string | undefined): PageRef | null {
  return usePageRefState(pageId).page;
}

export function announcePageRef(page: PageRef | null) {
  if (page)
    announceNavigation({ id: page.id, title: page.title, icon: page.icon, kind: page.kind });
}

function PageLinkInner({
  pageId,
  variant,
  title,
}: {
  pageId: string;
  variant: "child" | "link";
  title?: string;
}) {
  const router = useRouter();
  const { page, status } = usePageRefState(pageId);

  if (status === "denied")
    return (
      <span
        contentEditable={false}
        className="flex min-w-0 items-center gap-1.5 rounded-[6px] py-1 pl-1 pr-2 text-[var(--text-tertiary)]"
        title="You don’t have access to this page, or it was deleted"
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
          <Lock size={16} aria-hidden />
        </span>
        <span className="truncate font-medium">Private page</span>
      </span>
    );

  return (
    <a
      href={`/${pageId}`}
      contentEditable={false}
      onClick={(e) => {
        e.preventDefault();
        announcePageRef(page);
        router.push(`/${pageId}`);
      }}
      className="easel-hover group flex min-w-0 items-center gap-1.5 rounded-[6px] py-1 pl-1 pr-2 hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">
        <PageIcon icon={page?.icon} size={20} kind={page?.kind ?? "page"} />
      </span>
      <span
        className={`min-w-0 truncate font-medium underline decoration-[var(--text-quaternary)] underline-offset-2 ${
          page?.archived ? "line-through opacity-60" : ""
        }`}
        title={page?.archived ? "This page is in the trash" : undefined}
      >
        {page ? (
          <PageTitle
            title={page.title}
            firstLine={page.firstLine}
            mutedClassName="text-[var(--text-secondary)]"
          />
        ) : (
          title || "Untitled"
        )}
      </span>
      {variant === "link" ? (
        <span className="easel-hover-reveal shrink-0 whitespace-nowrap text-[12px] text-[var(--text-tertiary)]">
          Linked page
        </span>
      ) : null}
    </a>
  );
}

type PageHit = { id: string; title: string; icon: any; kind: "page" | "database" };

function PageSearchPicker({
  open,
  onOpenChange,
  onSelect,
  trigger,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSelect: (page: PageHit) => void;
  trigger: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PageHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // The page this block is on is never the one to link, so the first recent is the page you
  // came from (as in Quick find).
  const { pageId: hereId } = useEaselEditorContext();

  // A slow answer to an earlier query must not replace the answer to the current one.
  const latest = useRef(0);

  const search = useMemo(
    () =>
      debounce((q: string) => {
        const mine = ++latest.current;
        const settle = (list: PageHit[] | null) => {
          if (mine !== latest.current) return;
          setResults(list ?? []);
          setFailed(!list);
          setLoading(false);
        };
        if (!q.trim()) {
          apiGet<{ id: string; title: string; icon_json: string | null }[]>("/api/pages/recent")
            .then((recent) =>
              settle(
                recent
                  .filter((r) => r.id !== hereId)
                  .map((r) => ({
                    id: r.id,
                    title: r.title,
                    icon: parseIcon(r.icon_json),
                    kind: "page" as const,
                  })),
              ),
            )
            .catch(() => settle(null));
          return;
        }
        apiGet<{ hits: { pageId: string; title: string; icon: any; kind: "page" | "database" }[] }>(
          `/api/search?q=${encodeURIComponent(q)}&limit=20`,
        )
          .then((r) =>
            settle(
              r.hits
                .filter((h) => h.pageId !== hereId)
                .map((h) => ({ id: h.pageId, title: h.title, icon: h.icon, kind: h.kind })),
            ),
          )
          .catch(() => settle(null));
      }, 200),
    [hereId],
  );

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    search(query);
  }, [open, query, search]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-[320px] p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-2 py-1.5">
          <Search size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
          <Input
            autoFocus
            aria-label="Search pages"
            placeholder="Search for a page…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="bg-transparent"
          />
        </div>
        <div className="easel-scroll max-h-[300px] overflow-y-auto p-1">
          {results.length ? (
            results.map((r) => (
              <button
                type="button"
                key={r.id}
                className="easel-hover flex min-h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus-visible:outline-none"
                onClick={() => onSelect(r)}
              >
                <PageIcon icon={r.icon} size={16} kind={r.kind} />
                <span className="min-w-0 flex-1 truncate text-[14px]">{r.title || "Untitled"}</span>
              </button>
            ))
          ) : (
            <div className="px-2 py-3 text-center text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
              {loading
                ? "Searching…"
                : failed
                  ? "Couldn’t load pages. Check your connection and try again."
                  : query.trim()
                    ? "No pages found"
                    : "No recent pages"}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export const ChildPage = createReactBlockSpec(
  {
    type: "childPage",
    propSchema: { ...defaultProps, pageId: { default: "" }, title: { default: "" } },
    content: "none",
  },
  {
    render: ({ block }) =>
      block.props.pageId ? (
        <PageLinkInner pageId={block.props.pageId} variant="child" title={block.props.title} />
      ) : (
        <div className="py-1 text-[var(--text-tertiary)]">Untitled page</div>
      ),
  },
);

export const LinkToPage = createReactBlockSpec(
  {
    type: "linkToPage",
    propSchema: { ...defaultProps, pageId: { default: "" }, title: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const [open, setOpen] = useState(!block.props.pageId);
      if (block.props.pageId)
        return (
          <PageLinkInner pageId={block.props.pageId} variant="link" title={block.props.title} />
        );
      return (
        <PageSearchPicker
          open={open}
          onOpenChange={setOpen}
          onSelect={(page) => {
            editor.updateBlock(block, { props: { pageId: page.id, title: page.title } });
            setOpen(false);
          }}
          trigger={
            <button type="button" contentEditable={false} className="easel-block-placeholder">
              <Link2 size={16} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
              Link to a page
            </button>
          }
        />
      );
    },
  },
);

export const PageEmbed = createReactBlockSpec(
  {
    type: "pageEmbed",
    propSchema: { ...defaultProps, pageId: { default: "" }, title: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const [open, setOpen] = useState(!block.props.pageId);
      if (!block.props.pageId)
        return (
          <PageSearchPicker
            open={open}
            onOpenChange={setOpen}
            onSelect={(page) => {
              editor.updateBlock(block, { props: { pageId: page.id, title: page.title } });
              setOpen(false);
            }}
            trigger={
              <button type="button" contentEditable={false} className="easel-block-placeholder">
                <FileText size={16} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
                Embed a page
              </button>
            }
          />
        );
      return <PageEmbedPreview pageId={block.props.pageId} />;
    },
  },
);

function embedInlineText(content: any): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(embedInlineText).join("");
  if (content.type === "text") return content.text ?? "";
  if (content.type === "link") return embedInlineText(content.content);
  if (content.props?.label) return String(content.props.label);
  return "";
}

function embedBlockLines(blocks: any[], limit = 30): { id: string; text: string; level: number }[] {
  const out: { id: string; text: string; level: number }[] = [];
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (out.length >= limit) return;
      const text = embedInlineText(b.content).trim();
      const level =
        b.type === "heading" || b.type === "toggleHeading" ? Number(b.props?.level ?? 1) : 0;
      if (text) out.push({ id: b.id, text, level });
      if (b.children?.length) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

function PageEmbedPreview({ pageId }: { pageId: string }) {
  const router = useRouter();
  const { page, status } = usePageRefState(pageId);
  const [lines, setLines] = useState<{ id: string; text: string; level: number }[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    apiGet<{ blocks: any[] }>(`/api/pages/${pageId}/document`)
      .then((r) => {
        if (!cancelled) setLines(embedBlockLines(r.blocks));
      })
      .catch(() => {
        if (cancelled) return;
        setLines([]);
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [pageId]);

  if (status === "denied")
    return (
      <div
        contentEditable={false}
        className="flex min-h-[46px] items-center gap-2.5 rounded-[6px] border border-[var(--border)] px-3.5 text-[14px] text-[var(--text-secondary)]"
      >
        <Lock size={16} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
        <span className="font-medium">Private page</span>
        <span className="min-w-0 truncate text-[13px] text-[var(--text-tertiary)]">
          You don’t have access to this page, or it was deleted
        </span>
      </div>
    );

  return (
    <div
      contentEditable={false}
      role="link"
      tabIndex={0}
      aria-label={`Open ${pageTitleText(page?.title, page?.firstLine)}`}
      onClick={() => {
        announcePageRef(page);
        router.push(`/${pageId}`);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        announcePageRef(page);
        router.push(`/${pageId}`);
      }}
      className="cursor-pointer overflow-hidden rounded-[6px] border border-[var(--border)] transition-[border-color,background-color] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <PageIcon icon={page?.icon} size={18} kind={page?.kind ?? "page"} />
        <PageTitle
          title={page?.title}
          firstLine={page?.firstLine}
          className="min-w-0 truncate font-medium"
        />
      </div>
      <div className="max-h-[220px] overflow-hidden px-3 py-2">
        {lines === null ? (
          <div className="flex flex-col gap-2 py-1" aria-label="Loading page preview">
            <Skeleton className="h-3 w-[55%]" />
            <Skeleton className="h-3 w-[80%]" />
            <Skeleton className="h-3 w-[40%]" />
          </div>
        ) : failed ? (
          <div className="text-[13px] text-[var(--text-tertiary)]">
            Couldn’t load a preview of this page
          </div>
        ) : lines.length ? (
          lines.map((line) => (
            <p
              key={line.id}
              className={
                line.level
                  ? "truncate text-[13px] font-semibold"
                  : "truncate text-[13px] text-[var(--text-secondary)]"
              }
            >
              {line.text}
            </p>
          ))
        ) : (
          <div className="text-[13px] text-[var(--text-tertiary)]">This page is empty</div>
        )}
      </div>
    </div>
  );
}

export const Breadcrumb = createReactBlockSpec(
  { type: "breadcrumb", propSchema: { ...defaultProps }, content: "none" },
  {
    render: () => {
      const [crumbs, setCrumbs] = useState<
        { id: string; title: string; firstLine?: string }[] | null
      >(null);
      useEffect(() => {
        const pageId = /^\/([0-9A-HJKMNP-TV-Z]{26})/.exec(location.pathname)?.[1];
        if (!pageId) {
          setCrumbs([]);
          return;
        }
        apiGet<{ ancestors: { id: string; title: string; firstLine?: string }[] }>(
          `/api/pages/${pageId}/breadcrumbs`,
        )
          .then((r) => setCrumbs(r.ancestors))
          .catch(() => setCrumbs([]));
      }, []);
      return (
        <nav
          contentEditable={false}
          aria-label="Breadcrumb"
          className="flex min-h-[30px] min-w-0 flex-wrap items-center gap-1 py-1 text-[14px] text-[var(--text-secondary)]"
        >
          {crumbs === null ? (
            <Skeleton className="h-3 w-[160px]" />
          ) : crumbs.length ? (
            crumbs.map((c, i) => (
              <span key={c.id} className="flex min-w-0 items-center gap-1">
                {i > 0 ? (
                  <span className="text-[var(--text-tertiary)]" aria-hidden>
                    /
                  </span>
                ) : null}
                <a
                  href={`/${c.id}`}
                  className="max-w-[240px] truncate rounded-[4px] px-1 py-0.5 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <PageTitle title={c.title} firstLine={c.firstLine} />
                </a>
              </span>
            ))
          ) : (
            <span className="text-[var(--text-tertiary)]">This page has no parent pages</span>
          )}
        </nav>
      );
    },
  },
);

type Heading = { id: string; text: string; level: number };

const HEADING_TYPES = new Set(["heading", "toggleHeading"]);

function documentHeadings(doc: PMNode): Heading[] {
  const list: Heading[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) return false;
    if (node.type.name !== "blockContainer") return true;
    const content = node.firstChild;
    if (content && HEADING_TYPES.has(content.type.name)) {
      const text = content.textContent.trim();
      if (text) list.push({ id: node.attrs.id, level: Number(content.attrs.level ?? 1), text });
    }
    return true;
  });
  return list;
}

const sameHeadings = (a: Heading[], b: Heading[]) =>
  a.length === b.length &&
  a.every((h, i) => h.id === b[i]!.id && h.level === b[i]!.level && h.text === b[i]!.text);

export const TableOfContents = createReactBlockSpec(
  {
    type: "tableOfContents",
    propSchema: { ...defaultProps, color: { default: "default" } },
    content: "none",
  },
  {
    render: ({ editor }) => {
      const [headings, setHeadings] = useState<Heading[]>([]);
      useEffect(() => {
        const update = () => {
          const next = documentHeadings(editor.prosemirrorState.doc);
          setHeadings((prev) => (sameHeadings(prev, next) ? prev : next));
        };
        update();
        return editor.onChange(update) as unknown as () => void;
      }, [editor]);

      return (
        <div contentEditable={false} className="py-1">
          {headings.length ? (
            headings.map((h) => (
              <a
                key={h.id}
                href={`#${h.id}`}
                className="block truncate rounded-[4px] py-0.5 pr-1 text-[14px] underline decoration-[var(--text-quaternary)] underline-offset-2 transition-colors hover:bg-[var(--bg-hover)]"
                style={{ paddingLeft: (h.level - 1) * 20 }}
                onClick={(e) => {
                  e.preventDefault();
                  document
                    .querySelector(`[data-id="${h.id}"]`)
                    ?.scrollIntoView({ behavior: scrollBehavior() });
                }}
              >
                {h.text}
              </a>
            ))
          ) : (
            <span className="text-[var(--text-tertiary)]">
              Add headings to create a table of contents
            </span>
          )}
        </div>
      );
    },
  },
);
