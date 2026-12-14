"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { workspacePath } from "@/lib/paths";
import { AiMark } from "@/ui/ai";
import {
  Bell,
  Clock,
  Download,
  HardDrive,
  LayoutGrid,
  Palette,
  Settings,
  ShieldCheck,
  Sparkles,
  User,
  UserPlus,
  Users,
} from "@/ui/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";

const AiIcon = ({ size, className }: { size?: number; className?: string }) => (
  <AiMark size={size} tone="current" className={className} />
);

const NAV = [
  { sub: "settings", label: "My account", icon: User },
  { sub: "settings/profile", label: "Profile", icon: Palette },
  { sub: "settings/notifications", label: "Notifications", icon: Bell },
  { sub: "settings/workspace", label: "Workspace", icon: Settings },
  { sub: "settings/plan", label: "Plan", icon: Sparkles, admin: true },
  { sub: "settings/members", label: "Members", icon: Users },
  { sub: "settings/guests", label: "Guests", icon: UserPlus, admin: true },
  { sub: "settings/security", label: "Security", icon: ShieldCheck, admin: true },
  { sub: "settings/ai", label: "AI", icon: AiIcon, admin: true },
  { sub: "settings/teamspaces", label: "Teamspaces", icon: LayoutGrid },
  { sub: "settings/storage", label: "Storage", icon: HardDrive },
  { sub: "settings/import", label: "Import", icon: Download },
  { sub: "settings/jobs", label: "Background jobs", icon: Clock },
];

/** The routed settings pages' nav, drawn like the settings dialog's. */
export function SettingsNav({ slug, admin }: { slug: string; admin: boolean }) {
  const pathname = usePathname();
  const { reason } = useAi();
  const aiExists = reason !== "not_configured" && reason !== "platform_off";
  return (
    <nav
      aria-label="Settings"
      className="easel-scroll -mx-2 flex shrink-0 gap-0.5 overflow-x-auto px-2 md:mx-0 md:w-[200px] md:flex-col md:overflow-visible md:px-0"
    >
      <h2 className="hidden h-6 items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)] md:flex">
        Settings
      </h2>
      {NAV.filter((item) => (admin || !item.admin) && (aiExists || item.sub !== "settings/ai")).map(
        (item) => {
          const href = workspacePath(slug, item.sub);
          const active =
            item.sub === "settings"
              ? pathname === href
              : pathname === href || pathname.startsWith(`${href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.sub}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "easel-hover flex min-h-[30px] shrink-0 items-center gap-2 rounded-[6px] px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
                active
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
              )}
            >
              <Icon size={15} aria-hidden className="shrink-0" />
              <span className="whitespace-nowrap">{item.label}</span>
            </Link>
          );
        },
      )}
    </nav>
  );
}
