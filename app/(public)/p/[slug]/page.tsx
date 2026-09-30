import { pageByLegacySlug } from "@/server/db/queries/shares";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function LegacyPublishedPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const found = await pageByLegacySlug(slug);
  if (!found) notFound();
  permanentRedirect(`/p/${found.workspace.slug}/${found.published.slug}`);
}
