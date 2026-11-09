import { coverImageUrl } from "@/lib/cover-url";
import { pageStyleAttributes, resolvePageStyle } from "@/lib/page-style";
import { fileSrc } from "@/lib/upload";
import { db } from "@/server/db/client";
import { loadPublicPage, publicChildren } from "@/server/db/queries/public-pages";
import { pageDocuments } from "@/server/db/schema";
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
    robots: found.published.allowSearchEngines ? undefined : { index: false, follow: false },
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
  const centered = style.titleAlign === "center";
  const coverStyle =
    cover?.type === "gradient"
      ? { background: gradientCss(cover.id) }
      : cover?.type === "file"
        ? { backgroundImage: `url(${fileSrc(cover.fileId, "large")})` }
        : cover?.type === "external"
          ? { backgroundImage: `url(${cover.url})` }
          : undefined;

  return (
    <article className="pb-32" {...pageStyleAttributes(style)}>
      {cover ? (
        <div
          className="h-[30vh] max-h-[280px] w-full bg-cover"
          style={{ ...coverStyle, backgroundPosition: `center ${cover.position ?? 50}%` }}
        />
      ) : null}
      <div
        className="mx-auto px-[var(--editor-gutter)]"
        style={{ maxWidth: page.fullWidth ? "none" : "calc(var(--editor-width) + 192px)" }}
      >
        {page.iconJson ? (
          <div className={`${cover ? "-mt-12" : "pt-16"} ${centered ? "flex justify-center" : ""}`}>
            <PageIcon icon={page.iconJson as any} size={78} kind={page.kind as any} />
          </div>
        ) : null}
        <h1
          className={`mb-4 text-[length:var(--title-size)] font-bold leading-tight ${page.iconJson ? "pt-2" : "pt-16"} ${centered ? "text-center" : ""}`}
          style={titleFont === "default" ? undefined : { fontFamily: `var(--font-${titleFont})` }}
        >
          {page.title || "Untitled"}
        </h1>
        <PublicDocument
          content={(doc?.snapshotJson ?? []) as any[]}
          font={page.font}
          smallText={!!page.smallText}
        />
        {children.length ? (
          <nav className="mt-10 border-t border-[var(--border)] pt-4">
            {children.map((child) => {
              const icon = child.icon_json ? JSON.parse(child.icon_json) : null;
              return child.slug ? (
                <Link
                  key={child.id}
                  href={`/p/${workspace.slug}/${child.slug}`}
                  className="flex items-center gap-2 rounded-[4px] px-1.5 py-1.5 text-[15px] hover:bg-[var(--bg-hover)]"
                >
                  <PageIcon icon={icon} size={18} />
                  {child.title || "Untitled"}
                </Link>
              ) : (
                <span
                  key={child.id}
                  className="flex items-center gap-2 px-1.5 py-1.5 text-[15px] text-[var(--text-secondary)]"
                >
                  <PageIcon icon={icon} size={18} />
                  {child.title || "Untitled"}
                </span>
              );
            })}
          </nav>
        ) : null}
        <footer className="mt-16 text-[12px] text-[var(--text-tertiary)]">
          Published with Easel
        </footer>
      </div>
    </article>
  );
}
