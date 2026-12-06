import { workspacePath } from "@/lib/paths";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageChrome } from "@/ui/app/shell";
import { SettingsNav } from "./settings-nav";

export default async function SettingsLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const admin = isWorkspaceAdmin(await requireShellContext());
  return (
    <>
      <PageChrome
        breadcrumbs={[{ id: "settings", title: "Settings", href: workspacePath(slug, "settings") }]}
        meta={null}
      />
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 pb-16 pt-8 sm:px-12 sm:pt-12 md:flex-row md:gap-10">
        <SettingsNav slug={slug} admin={admin} />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </>
  );
}
