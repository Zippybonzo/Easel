import { getAuth } from "@/server/auth/current-user";
import { resolvePublicForm } from "@/server/db/queries/forms";
import { FormPage } from "@/ui/app/form-page";
import { Button } from "@/ui/button";
import { StatusScreen } from "@/ui/status-screen";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

const loadAccess = cache(async (token: string) => {
  const auth = await getAuth();
  return { auth, access: await resolvePublicForm(token, auth?.user.id ?? null) };
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const { access } = await loadAccess(token);
  if (access.state === "missing") return { title: "Not found", robots: { index: false } };
  return { title: access.form.settings.title || "Untitled form", robots: { index: false } };
}

export default async function PublicFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ embed?: string }>;
}) {
  const { token } = await params;
  const { embed } = await searchParams;
  const { auth, access } = await loadAccess(token);
  if (access.state === "missing") notFound();
  const { form, workspaceName } = access;
  const title = form.settings.title || "Untitled form";

  if (access.state === "signin")
    return (
      <StatusScreen
        brand={false}
        title={title}
        description="You need to sign in to respond to this form."
        actions={
          <Button asChild variant="primary">
            <a href={`/login?redirect=${encodeURIComponent(`/f/${token}`)}`}>Sign in</a>
          </Button>
        }
      />
    );

  if (access.state === "members_only")
    return (
      <StatusScreen
        brand={false}
        title={title}
        description={`Only members of ${workspaceName} can respond to this form. Ask a workspace admin for access.`}
      />
    );

  if (access.state === "closed")
    return (
      <StatusScreen
        brand={false}
        title={title}
        description={
          access.reason === "limit"
            ? "This form has reached its response limit, so it isn’t taking new responses."
            : "This form is no longer accepting responses."
        }
      />
    );

  return (
    <FormPage
      form={form}
      turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null}
      loggedIn={!!auth}
      fillToken={access.fillToken}
      embed={!!embed}
      workspaceName={workspaceName}
    />
  );
}
