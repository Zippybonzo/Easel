"use client";

import { type PageStyle, moduleOn } from "@/lib/page-style-core";
import { type ReactNode, useRef } from "react";
import { EditedDate, type SubpageItem, SubpagesList } from "./blocks";
import { TocInline, TocRail, useDocumentHeadings } from "./toc";

/** The modules a published page can show: outline, sub-pages and when it was last updated. */
export function PublicPageModules({
  style,
  subpages,
  lastEditedAt,
  children,
}: {
  style: PageStyle;
  subpages: SubpageItem[];
  lastEditedAt: string | null;
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const tocOn = moduleOn(style, "toc");
  const headings = useDocumentHeadings(anchorRef, tocOn);

  return (
    <div
      ref={(node) => {
        anchorRef.current = node;
        articleRef.current = node?.closest("article") ?? null;
      }}
    >
      {style.modules.map((m) => {
        if (m.id === "content") return <div key="content">{children}</div>;
        if (!m.on) return null;
        if (m.id === "toc" && style.tocMode === "inline")
          return <TocInline key="toc" headings={headings} editable={false} />;
        if (m.id === "subpages")
          return <SubpagesList key="subpages" items={subpages} view={style.subpagesView} />;
        if (m.id === "byline") return <EditedDate key="byline" at={lastEditedAt} />;
        return null;
      })}
      {tocOn && style.tocMode === "rail" ? (
        <TocRail headings={headings} articleRef={articleRef} />
      ) : null}
    </div>
  );
}
