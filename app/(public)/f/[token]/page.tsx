import { getAuth } from "@/server/auth/current-user";
import { resolvePublicForm } from "@/server/db/queries/forms";
import { FormPage } from "@/ui/app/form-page";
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
  return { title: access.form.settings.title ?? "Form", robots: { index: false } };
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="text-center">
        <h1 className="mb-2 text-[24px] font-bold">{title}</h1>
        {children}
      </div>
    </main>
  );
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

  if (access.state === "signin")
    return (
      <Notice title={form.settings.title ?? "Form"}>
        <p className="mb-4 text-[15px] text-[var(--text-secondary)]">
          You need to sign in to respond to this form.
        </p>
        <a
          href={`/login?redirect=${encodeURIComponent(`/f/${token}`)}`}
          className="easel-hover easel-press inline-flex h-10 items-center rounded-[8px] bg-[var(--accent)] px-4 text-[15px] font-medium text-white hover:bg-[var(--accent-hover)]"
        >
          Sign in with Discord
        </a>
      </Notice>
    );

  if (access.state === "members_only")
    return (
      <Notice title={form.settings.title ?? "Form"}>
        <p className="text-[15px] text-[var(--text-secondary)]">
          Only members of {workspaceName} can respond to this form.
        </p>
      </Notice>
    );

  if (access.state === "closed")
    return (
      <Notice title={form.settings.title ?? "Form"}>
        <p className="text-[15px] text-[var(--text-secondary)]">
          {access.reason === "limit"
            ? "This form has reached its response limit."
            : "This form is no longer accepting responses."}
        </p>
      </Notice>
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
