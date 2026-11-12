"use client";

import { cn } from "@/lib/cn";
import {
  Activity,
  Building2,
  Inbox,
  LayoutDashboard,
  ScrollText,
  ShieldCheck,
  Users,
} from "@/ui/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/admin/requests", label: "Requests", icon: Inbox, badge: true },
  { href: "/admin/workspaces", label: "Workspaces", icon: Building2 },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/admins", label: "Platform admins", icon: ShieldCheck },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText },
  { href: "/admin/jobs", label: "Jobs", icon: Activity },
];

export function AdminNav({ pending }: { pending: number }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Admin"
      className="easel-scroll flex gap-0.5 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible"
    >
      {ITEMS.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "easel-hover flex min-h-[30px] shrink-0 items-center gap-2 rounded-[8px] px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
              active
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
            )}
          >
            <Icon size={15} aria-hidden className="shrink-0" />
            <span className="whitespace-nowrap">{item.label}</span>
            {item.badge && pending > 0 ? (
              <span className="ml-auto flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--accent-bg)] px-1.5 text-[12px] font-medium tabular-nums text-[var(--accent)]">
                {pending}
                <span className="sr-only"> pending</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
