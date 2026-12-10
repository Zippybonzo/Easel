import { platformFromUserAgent } from "@/lib/desktop-platform";
import { getAuth } from "@/server/auth/current-user";
import { latestDesktopRelease } from "@/server/desktop/releases";
import { DownloadPage } from "@/ui/marketing/download/download-page";
import type { Metadata } from "next";
import { headers } from "next/headers";

export const dynamic = "force-dynamic";

const TITLE = "Download Easel Desktop";
const DESCRIPTION =
  "Easel for Mac, Windows and Linux: tabs, native notifications, Spotlight and a sidebar that stays put. It updates itself.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: "/download" },
  openGraph: { type: "website", siteName: "Easel", title: TITLE, description: DESCRIPTION },
};

/** Easel Desktop's download page, for anyone, signed in or not. */
export default async function Download() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const initial = platformFromUserAgent(h.get("user-agent") ?? "", h.get("sec-ch-ua-platform"));
  const [release, auth] = await Promise.all([
    latestDesktopRelease(`${proto}://${host}`).catch(() => null),
    getAuth().catch(() => null),
  ]);
  return <DownloadPage release={release} initial={initial} signedIn={Boolean(auth)} />;
}
