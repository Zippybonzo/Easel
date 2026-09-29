import { fileSrc } from "@/lib/upload";
import { db } from "@/server/db/client";
import { getPage, pageChildren } from "@/server/db/queries/pages";
import { pageBySlug } from "@/server/db/queries/shares";
import { pageDocuments } from "@/server/db/schema";
import { syncPageFileRefs } from "@/server/files";
import { PublicDocument } from "@/ui/app/public-document";
import { gradientCss } from "@/ui/gradients";
import { PageIcon } from "@/ui/page-icon";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const published = await pageBySlug(slug);
  if (!published) return { title: "Not found" };
  const page = await getPage(published.pageId);
  return {
    title: page?.title || "Untitled",
    robots: published.allowSearchEngines ? undefined : { index: false, follow: false },
  };
}

export default async function PublishedPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const published = await pageBySlug(slug);
  if (!published) notFound();
  const page = await getPage(published.pageId);
  if (!page || page.archived) notFound();

  const [doc, children] = await Promise.all([
    db().query.pageDocuments.findFirst({ where: eq(pageDocuments.pageId, page.id) }),
    pageChildren(page.id),
  ]);
  await syncPageFileRefs(page.id, {
    blocks: (doc?.snapshotJson ?? []) as unknown[],
    icon: page.iconJson,
    cover: page.coverJson,
  }).catch(() => {});

  const cover = page.coverJson as any;
  const coverStyle =
    cover?.type === "gradient"
      ? { background: gradientCss(cover.id) }
      : cover?.type === "file"
        ? { backgroundImage: `url(${fileSrc(cover.fileId, "large")})` }
        : cover?.type === "external"
          ? { backgroundImage: `url(${cover.url})` }
          : undefined;

  return (
    <article className="pb-32">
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
          <div className={cover ? "-mt-12" : "pt-16"}>
            <PageIcon icon={page.iconJson as any} size={78} kind={page.kind as any} />
          </div>
        ) : null}
        <h1
          className={`mb-4 text-[length:var(--title-size)] font-bold leading-tight ${page.iconJson ? "pt-2" : "pt-16"}`}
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
            {children.map((child: any) => (
              <Link
                key={child.id}
                href={`/p/${slug}`}
                className="flex items-center gap-2 rounded-[4px] px-1.5 py-1.5 text-[15px] hover:bg-[var(--bg-hover)]"
              >
                <PageIcon icon={child.icon_json ? JSON.parse(child.icon_json) : null} size={18} />
                {child.title || "Untitled"}
              </Link>
            ))}
          </nav>
        ) : null}
        <footer className="mt-16 text-[12px] text-[var(--text-tertiary)]">
          Published with Easel
        </footer>
      </div>
    </article>
  );
}
