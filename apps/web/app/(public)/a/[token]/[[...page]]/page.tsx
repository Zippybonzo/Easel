import { AppRuntime } from "@/bases/ui/apps/runtime";
import { getAuth } from "@/server/auth/current-user";
import { resolvePreviewApp, resolvePublishedApp } from "@/server/bases/apps";
import { Button } from "@/ui/button";
import { StatusScreen } from "@/ui/status-screen";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

type Query = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * A published app at its own address: `/a/<token>`, optionally `/a/<token>/<page>`.
 * `?preview=1` shows the draft instead, to people who can open the base.
 */
const load = cache(async (token: string, preview: boolean) => {
  const auth = await getAuth();
  if (preview) {
    const draft = await resolvePreviewApp(token, auth);
    if (draft) return { kind: "preview" as const, ...draft };
  }
  return { kind: "published" as const, found: await resolvePublishedApp(token, auth) };
});

export async function generateMetadata({
  params,
  searchParams,
}: { params: Promise<{ token: string }>; searchParams: Promise<Query> }): Promise<Metadata> {
  const { token } = await params;
  const res = await load(token, one((await searchParams).preview) === "1");
  const robots = { index: false };
  if (res.kind === "preview") return { title: { absolute: `${res.app.name} (preview)` }, robots };
  if (res.found.state === "missing") return { title: "Not found", robots };
  const name = res.found.state === "open" ? res.found.app.name : res.found.name;
  return { title: { absolute: name }, robots };
}

export default async function AppPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; page?: string[] }>;
  searchParams: Promise<Query>;
}) {
  const { token, page } = await params;
  const query = await searchParams;
  const preview = one(query.preview) === "1";
  const res = await load(token, preview);
  const here = `/a/${token}${page?.[0] ? `/${page[0]}` : ""}`;
  const signInHref = `/login?redirect=${encodeURIComponent(here)}`;

  let app = res.kind === "preview" ? res.app : null;
  let endpoint = res.kind === "preview" ? `/api/bases/${res.baseId}/apps/${res.ctx.appId}` : "";
  if (res.kind === "published") {
    const found = res.found;
    if (found.state === "missing") notFound();
    if (found.state === "signin")
      return (
        <StatusScreen
          brand={false}
          title={found.name}
          description={
            found.reason === "own"
              ? "Sign in to see your own records in this app."
              : "You need to sign in to open this app."
          }
          actions={
            <Button asChild variant="primary">
              <a href={signInHref}>Sign in</a>
            </Button>
          }
        />
      );
    if (found.state === "members_only")
      return (
        <StatusScreen
          brand={false}
          title={found.name}
          description={`Only members of ${found.workspaceName} can open this app. Ask a workspace admin for access.`}
        />
      );
    app = found.app;
    endpoint = `/api/apps/${token}`;
  }
  if (!app) notFound();

  const record = /^\d{1,15}$/.test(one(query.r) ?? "") ? Number(one(query.r)) : null;
  const current = app.pages.find((p) => p.id === page?.[0]) ?? null;
  if (page?.[0] && !current) notFound();
  const panelPage = app.pages.find((p) => p.id === one(query.open) && p.record);
  return (
    <AppRuntime
      app={app}
      endpoint={endpoint}
      basePath={`/a/${token}`}
      signInHref={signInHref}
      initial={{
        pageId: current?.id ?? null,
        recordId: current?.record ? record : null,
        panel: panelPage && record ? { pageId: panelPage.id, recordId: record } : null,
      }}
    />
  );
}
