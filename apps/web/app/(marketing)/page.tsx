import { decideLegacyRedirect, landingLoginHref } from "@/lib/paths";
import { listPlans } from "@/server/plans";
import { tenancyEnabled } from "@/server/tenancy/flags";
import { Landing } from "@/ui/marketing/landing";
import { currentSlug } from "@app/(redirects)/legacy";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

const TITLE = "Easel · Pages, databases, chat and mail you host yourself";
const DESCRIPTION =
  "An open source workspace for pages, databases, team chat and mail, with an AI agent that answers from your work and does what you hand it. Self-hosted on your own Cloudflare account, and AI stays off until you turn it on.";

export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  let base: URL | undefined;
  try {
    base = host ? new URL(`${proto}://${host}`) : undefined;
  } catch {}
  return {
    title: { absolute: TITLE },
    description: DESCRIPTION,
    metadataBase: base,
    alternates: { canonical: "/" },
    openGraph: {
      type: "website",
      siteName: "Easel",
      title: TITLE,
      description: DESCRIPTION,
      url: "/",
      images: [{ url: "/logo.svg", width: 32, height: 32, alt: "Easel" }],
    },
    twitter: { card: "summary", title: TITLE, description: DESCRIPTION, images: ["/logo.svg"] },
  };
}

const safeBack = (value: string | string[] | undefined): string | null =>
  typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : null;

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string | string[] }>;
}) {
  const { signedIn, slug } = await currentSlug();
  const decision = decideLegacyRedirect({ signedIn, slug, pathname: "/" });
  if (decision.kind !== "landing") redirect(decision.location);
  const { redirect: back } = await searchParams;
  // The plans come from the same table the app enforces. A self-hosted install has nothing to sell.
  const plans = tenancyEnabled() ? await listPlans().catch(() => []) : [];
  return <Landing signInHref={landingLoginHref(safeBack(back))} plans={plans} />;
}
