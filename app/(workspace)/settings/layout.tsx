import { PageChrome } from "@/ui/app/shell";
import Link from "next/link";

const NAV = [
  { href: "/settings", label: "My account" },
  { href: "/settings/notifications", label: "Notifications" },
  { href: "/settings/workspace", label: "Workspace" },
  { href: "/settings/members", label: "Members" },
  { href: "/settings/teamspaces", label: "Teamspaces" },
  { href: "/settings/storage", label: "Storage" },
  { href: "/settings/import", label: "Import" },
  { href: "/settings/jobs", label: "Background jobs" },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PageChrome breadcrumbs={[{ id: "settings", title: "Settings" }]} meta={null} />
      <div className="mx-auto flex w-full max-w-[900px] gap-10 px-12 py-12">
        <nav className="w-[180px] shrink-0">
          <h2 className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
            Settings
          </h2>
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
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
