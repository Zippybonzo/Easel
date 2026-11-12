import { prefillFromQuery } from "@/bases/forms";
import { PublicBaseForm } from "@/bases/ui/forms/public-form";
import { getAuth } from "@/server/auth/current-user";
import { resolveBaseForm } from "@/server/bases/forms";
import { Button } from "@/ui/button";
import { StatusScreen } from "@/ui/status-screen";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

const load = cache(async (token: string) => {
  const auth = await getAuth();
  return { auth, access: await resolveBaseForm(token, auth?.user.id ?? null) };
});

export async function generateMetadata({
  params,
}: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const { access } = await load(token);
  if (access.state === "missing") return { title: "Not found", robots: { index: false } };
  return {
    title: access.state === "open" ? access.form.title : access.title,
    robots: { index: false },
  };
}

export default async function BaseFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const { access } = await load(token);
  if (access.state === "missing") notFound();
  if (access.state === "closed")
    return (
      <StatusScreen
        brand={false}
        title={access.title}
        description="This form is no longer accepting responses."
      />
    );
  if (access.state === "signin")
    return (
      <StatusScreen
        brand={false}
        title={access.title}
        description="You need to sign in to respond to this form."
        actions={
          <Button asChild variant="primary">
            <a href={`/login?redirect=${encodeURIComponent(`/bf/${token}`)}`}>Sign in</a>
          </Button>
        }
      />
    );
  if (access.state === "members_only")
    return (
      <StatusScreen
        brand={false}
        title={access.title}
        description={`Only members of ${access.workspaceName} can respond to this form. Ask a workspace admin for access.`}
      />
    );
  return (
    <PublicBaseForm
      token={token}
      form={access.form}
      prefill={prefillFromQuery(access.form, query)}
      workspaceName={access.workspaceName}
      turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null}
    />
  );
}
