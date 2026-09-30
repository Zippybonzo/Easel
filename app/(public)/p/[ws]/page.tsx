import { pageByLegacySlug } from "@/server/db/queries/shares";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function LegacyPublishedPage({
  params,
}: {
  params: Promise<{ ws: string }>;
}) {
  const { ws: legacySlug } = await params;
  const found = await pageByLegacySlug(legacySlug);
  if (!found) notFound();
  permanentRedirect(`/p/${found.workspace.slug}/${found.published.slug}`);
}
