"use client";

import { apiGet } from "@/lib/fetcher";
import { PageIcon } from "@/ui/page-icon";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type PageRef = {
  id: string;
  title: string;
  icon: any;
  kind: "page" | "database";
  archived?: boolean;
};

const cache = new Map<string, PageRef>();

export function usePageRef(pageId: string | undefined): PageRef | null {
  const [data, setData] = useState<PageRef | null>(pageId ? (cache.get(pageId) ?? null) : null);
  useEffect(() => {
    if (!pageId) return;
    if (cache.has(pageId)) return setData(cache.get(pageId)!);
    apiGet<PageRef>(`/api/pages/${pageId}?summary=1`)
      .then((page) => {
        cache.set(pageId, page);
        setData(page);
      })
      .catch(() => setData(null));
  }, [pageId]);
  return data;
}

function PageLinkInner({
  pageId,
  variant,
}: {
  pageId: string;
  variant: "child" | "link";
}) {
  const router = useRouter();
  const page = usePageRef(pageId);
  return (
    <a
      href={`/${pageId}`}
      contentEditable={false}
      onClick={(e) => {
        e.preventDefault();
        router.push(`/${pageId}`);
      }}
      className="group flex items-center gap-1.5 rounded-[4px] py-1 pl-1 pr-2 transition-colors hover:bg-[var(--bg-hover)]"
    >
      <PageIcon icon={page?.icon} size={20} kind={page?.kind ?? "page"} />
      <span
        className={`truncate font-medium underline decoration-[var(--text-quaternary)] underline-offset-2 ${
          page?.archived ? "line-through opacity-60" : ""
        }`}
        title={page?.archived ? "This page is in the trash" : undefined}
      >
        {page?.title || "Untitled"}
      </span>
      {variant === "link" ? (
        <span className="text-[11px] text-[var(--text-tertiary)] opacity-0 group-hover:opacity-100">
          Linked page
        </span>
      ) : null}
    </a>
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
        <PageLinkInner pageId={block.props.pageId} variant="child" />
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
    render: ({ block }) =>
      block.props.pageId ? (
        <PageLinkInner pageId={block.props.pageId} variant="link" />
      ) : (
        <div className="py-1 text-[var(--text-tertiary)]">Link to page</div>
      ),
  },
);

export const Breadcrumb = createReactBlockSpec(
  { type: "breadcrumb", propSchema: { ...defaultProps }, content: "none" },
  {
    render: () => {
      const [crumbs, setCrumbs] = useState<{ id: string; title: string }[]>([]);
      useEffect(() => {
        const pageId = /^\/([0-9A-HJKMNP-TV-Z]{26})/.exec(location.pathname)?.[1];
        if (!pageId) return;
        apiGet<{ ancestors: { id: string; title: string }[] }>(`/api/pages/${pageId}/breadcrumbs`)
          .then((r) => setCrumbs(r.ancestors))
          .catch(() => {});
      }, []);
      return (
        <nav
          contentEditable={false}
          className="flex items-center gap-1 py-1 text-[14px] text-[var(--text-secondary)]"
        >
          {crumbs.length ? (
            crumbs.map((c, i) => (
              <span key={c.id} className="flex items-center gap-1">
                {i > 0 ? <span className="text-[var(--text-tertiary)]">/</span> : null}
                <a href={`/${c.id}`} className="hover:underline">
                  {c.title || "Untitled"}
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

export const TableOfContents = createReactBlockSpec(
  {
    type: "tableOfContents",
    propSchema: { ...defaultProps, color: { default: "default" } },
    content: "none",
  },
  {
    render: ({ editor }) => {
      const [headings, setHeadings] = useState<{ id: string; text: string; level: number }[]>([]);
      useEffect(() => {
        const update = () => {
          const list: { id: string; text: string; level: number }[] = [];
          const walk = (blocks: any[]) => {
            for (const b of blocks) {
              if (b.type === "heading" || b.type === "toggleHeading")
                list.push({
                  id: b.id,
                  level: Number(b.props?.level ?? 1),
                  text: (b.content ?? [])
                    .map((c: any) => c.text ?? "")
                    .join("")
                    .trim(),
                });
              if (b.children?.length) walk(b.children);
            }
          };
          walk(editor.document as any[]);
          setHeadings(list.filter((h) => h.text));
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
                className="block truncate rounded-[3px] py-0.5 text-[14px] underline decoration-[var(--text-quaternary)] underline-offset-2 hover:bg-[var(--bg-hover)]"
                style={{ paddingLeft: (h.level - 1) * 20 }}
                onClick={(e) => {
                  e.preventDefault();
                  document
                    .querySelector(`[data-id="${h.id}"]`)
                    ?.scrollIntoView({ behavior: "smooth" });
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
