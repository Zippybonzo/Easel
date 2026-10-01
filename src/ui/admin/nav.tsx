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
} from "lucide-react";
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
      className="easel-scroll flex gap-0.5 overflow-x-auto p-2 md:flex-col md:overflow-visible"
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
              "easel-hover flex h-7 shrink-0 items-center gap-2 rounded-[8px] px-2 text-[14px] hover:bg-[var(--bg-hover)]",
              active ? "bg-[var(--bg-active)] font-medium" : "text-[var(--text-secondary)]",
            )}
          >
            <Icon size={16} className="shrink-0" />
            <span className="whitespace-nowrap">{item.label}</span>
            {item.badge && pending > 0 ? (
              <span className="ml-auto rounded-full bg-[var(--accent-bg)] px-1.5 text-[12px] font-medium tabular-nums text-[var(--accent)]">
                {pending}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
