import { coverImageUrl } from "@/lib/cover-url";
import { moduleOn, resolvePageStyle } from "@/lib/page-style";
import { fileSrc } from "@/lib/upload";
import { db } from "@/server/db/client";
import { loadPublicPage, publicChildren } from "@/server/db/queries/public-pages";
import { pageDocuments } from "@/server/db/schema";
import { searchIndexingAllowed } from "@/server/workspace-policy";
import {
  PAGE_DESCRIPTION_CLASS,
  PAGE_TITLE_TEXT_CLASS,
  PageFrame,
  pageIconPixels,
} from "@/ui/app/page-frame";
import { PAGE_ICON_BOX_CLASS } from "@/ui/app/page-layout";
import { PublicPageModules } from "@/ui/app/page-modules/public";
import { PublicDocument } from "@/ui/app/public-document";
import { gradientCss } from "@/ui/gradients";
import { PageIcon } from "@/ui/page-icon";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { preload } from "react-dom";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ ws: string; slug: string }>;
}): Promise<Metadata> {
  const { ws, slug } = await params;
  const found = await loadPublicPage(ws, slug);
  if (!found) return { title: "Not found", robots: { index: false, follow: false } };
  return {
    title: found.page.title || "Untitled",
    robots: searchIndexingAllowed(
      found.workspace.settingsJson,
      !!found.published.allowSearchEngines,
    )
      ? undefined
      : { index: false, follow: false },
  };
}

export default async function PublishedPage({
  params,
}: {
  params: Promise<{ ws: string; slug: string }>;
}) {
  const { ws, slug } = await params;
  const found = await loadPublicPage(ws, slug);
  if (!found) notFound();
  const { page, workspace } = found;

  const [doc, children] = await Promise.all([
    db().query.pageDocuments.findFirst({
      columns: { snapshotJson: true },
      where: eq(pageDocuments.pageId, page.id),
    }),
    publicChildren(page.id, workspace.id),
  ]);

  const cover = page.coverJson as any;
  const coverUrl = coverImageUrl(cover);
  if (coverUrl) preload(coverUrl, { as: "image", fetchPriority: "high" });
  const style = resolvePageStyle(page.styleJson);
  const titleFont = style.headingFont === "default" ? page.font : style.headingFont;
  const coverStyle =
    cover?.type === "gradient"
      ? { background: gradientCss(cover.id) }
      : cover?.type === "file"
        ? { backgroundImage: `url(${fileSrc(cover.fileId, "large")})` }
        : cover?.type === "external"
          ? { backgroundImage: `url(${cover.url})` }
          : undefined;
  const subpagesOn = moduleOn(style, "subpages");

  return (
    <PageFrame
      style={style}
      kind={page.kind as "page" | "database"}
      hasCover={!!cover && !style.coverHidden}
      hasIcon={!!page.iconJson}
      fullWidth={!!page.fullWidth}
      underTopbar={false}
      cover={
        <div
          className="easel-page-cover relative w-full bg-cover"
          style={{ ...coverStyle, backgroundPosition: `center ${cover?.position ?? 50}%` }}
        />
      }
      icon={
        <div className={PAGE_ICON_BOX_CLASS}>
          <PageIcon
            icon={page.iconJson as any}
            size={pageIconPixels(style)}
            kind={page.kind as any}
          />
        </div>
      }
      actions={<div className="mt-2" />}
      title={
        <h1
          className={`${PAGE_TITLE_TEXT_CLASS} whitespace-pre-wrap break-words`}
          style={titleFont === "default" ? undefined : { fontFamily: `var(--font-${titleFont})` }}
        >
          {page.title || "Untitled"}
        </h1>
      }
      description={
        page.description && !style.descriptionHidden ? (
          <p className={`${PAGE_DESCRIPTION_CLASS} whitespace-pre-wrap`}>{page.description}</p>
        ) : null
      }
    >
      <PublicPageModules
        style={style}
        lastEditedAt={page.lastEditedAt}
        subpages={children.map((child) => ({
          id: child.id,
          title: child.title,
          icon: child.icon_json ? JSON.parse(child.icon_json) : null,
          href: child.slug ? `/p/${workspace.slug}/${child.slug}` : null,
        }))}
      >
        <PublicDocument
          content={(doc?.snapshotJson ?? []) as any[]}
          font={page.font}
          smallText={!!page.smallText}
        />
      </PublicPageModules>
      {children.length && !subpagesOn ? (
        <nav
          aria-label="Sub-pages"
          className="mt-10 flex flex-col border-t border-[var(--border)] pt-3"
        >
          {children.map((child) => {
            const icon = child.icon_json ? JSON.parse(child.icon_json) : null;
            return child.slug ? (
              <Link
                key={child.id}
                href={`/p/${workspace.slug}/${child.slug}`}
                className="easel-hover -mx-1.5 flex min-h-[34px] min-w-0 items-center gap-2 rounded-[8px] px-1.5 text-[15px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
              >
                <PageIcon icon={icon} size={18} />
                <span className="min-w-0 truncate">{child.title || "Untitled"}</span>
              </Link>
            ) : (
              <span
                key={child.id}
                className="-mx-1.5 flex min-h-[34px] min-w-0 items-center gap-2 px-1.5 text-[15px] text-[var(--text-secondary)]"
              >
                <PageIcon icon={icon} size={18} />
                <span className="min-w-0 truncate">{child.title || "Untitled"}</span>
              </span>
            );
          })}
        </nav>
      ) : null}
      <footer className="mt-16 border-t border-[var(--border)] pt-4 text-[12px] leading-[16px] text-[var(--text-tertiary)]">
        Published with Easel
      </footer>
    </PageFrame>
  );
}
