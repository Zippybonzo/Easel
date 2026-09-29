import { getAuth } from "@/server/auth/current-user";
import { first } from "@/server/db/client";
import { loadFormByToken } from "@/server/db/queries/forms";
import { FormPage } from "@/ui/app/form-page";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const form = await loadFormByToken(token);
  return { title: form?.settings.title ?? "Form", robots: { index: false } };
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
  const [form, auth] = await Promise.all([loadFormByToken(token), getAuth()]);
  if (!form) notFound();
  const workspace = await first<{ name: string; status: string }>(
    "SELECT w.name, w.status FROM workspace w JOIN pages p ON p.workspace_id = w.id WHERE p.id = ?",
    [form.databaseId],
  );
  if (!workspace || workspace.status !== "active") notFound();

  if (form.settings.requireLogin && !auth)
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <div className="text-center">
          <h1 className="mb-2 text-[24px] font-bold">{form.settings.title}</h1>
          <p className="mb-4 text-[15px] text-[var(--text-secondary)]">
            You need to sign in to respond to this form.
          </p>
          <a
            href={`/login?redirect=${encodeURIComponent(`/f/${token}`)}`}
            className="inline-flex h-10 items-center rounded-[6px] bg-[var(--accent)] px-4 text-[15px] font-medium text-white"
          >
            Sign in with Discord
          </a>
        </div>
      </main>
    );

  return (
    <main className={embed ? "px-4 py-6" : "px-6 py-16"}>
      <div className="mx-auto w-full max-w-[640px]">
        {!embed ? (
          <header className="mb-8">
            <h1 className="text-[32px] font-bold leading-tight">{form.settings.title}</h1>
          </header>
        ) : null}
        <FormPage
          form={form}
          turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null}
          loggedIn={!!auth}
        />
        {!embed ? (
          <footer className="mt-12 text-[12px] text-[var(--text-tertiary)]">
            Powered by {workspace.name}
          </footer>
        ) : null}
      </div>
    </main>
  );
}
