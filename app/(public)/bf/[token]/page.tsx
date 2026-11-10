import { prefillFromQuery } from "@/bases/forms";
import { PublicBaseForm } from "@/bases/ui/forms/public-form";
import { getAuth } from "@/server/auth/current-user";
import { resolveBaseForm } from "@/server/bases/forms";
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
      <Notice title={access.title}>
        <p className="text-[15px] text-[var(--text-secondary)]">
          This form is no longer accepting responses.
        </p>
      </Notice>
    );
  if (access.state === "signin")
    return (
      <Notice title={access.title}>
        <p className="mb-4 text-[15px] text-[var(--text-secondary)]">
          You need to sign in to respond to this form.
        </p>
        <a
          href={`/login?redirect=${encodeURIComponent(`/bf/${token}`)}`}
          className="easel-hover easel-press inline-flex h-10 items-center rounded-[8px] bg-[var(--accent)] px-4 text-[15px] font-medium text-white hover:bg-[var(--accent-hover)]"
        >
          Sign in
        </a>
      </Notice>
    );
  if (access.state === "members_only")
    return (
      <Notice title={access.title}>
        <p className="text-[15px] text-[var(--text-secondary)]">
          Only members of {access.workspaceName} can respond to this form.
        </p>
      </Notice>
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
