import { workspacePath } from "@/lib/paths";
import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageChrome } from "@/ui/app/shell";
import Link from "next/link";

const NAV: { sub: string; label: string; admin?: boolean }[] = [
  { sub: "settings", label: "My account" },
  { sub: "settings/notifications", label: "Notifications" },
  { sub: "settings/workspace", label: "Workspace" },
  { sub: "settings/members", label: "Members" },
  { sub: "settings/guests", label: "Guests", admin: true },
  { sub: "settings/security", label: "Security", admin: true },
  { sub: "settings/teamspaces", label: "Teamspaces" },
  { sub: "settings/storage", label: "Storage" },
  { sub: "settings/import", label: "Import" },
  { sub: "settings/jobs", label: "Background jobs" },
];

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
      <div className="mx-auto flex w-full max-w-[900px] gap-10 px-12 py-12">
        <nav className="w-[180px] shrink-0">
          <h2 className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
            Settings
          </h2>
          {NAV.filter((item) => admin || !item.admin).map((item) => (
            <Link
              key={item.sub}
              href={workspacePath(slug, item.sub)}
              className="flex h-8 items-center rounded-[4px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </>
  );
}
