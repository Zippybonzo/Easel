"use client";

import { useScrollEdges } from "@/database/ui/use-scroll-edges";
import { cn } from "@/lib/cn";
import { AiMark } from "@/ui/ai";
import {
  Activity,
  Building2,
  Inbox,
  LayoutDashboard,
  Mail,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Users,
} from "@/ui/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** The AI mark drawn like the console's other icons: one colour, sized by the nav. */
const AiIcon = ({ size, className }: { size?: number; className?: string }) => (
  <AiMark size={size} tone="current" className={className} />
);

const ITEMS = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/admin/requests", label: "Requests", icon: Inbox, badge: "requests" as const },
  { href: "/admin/mail", label: "Mail", icon: Mail, badge: "mail" as const },
  { href: "/admin/workspaces", label: "Workspaces", icon: Building2 },
  { href: "/admin/plans", label: "Plans", icon: Sparkles },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/admins", label: "Admins", icon: ShieldCheck },
  { href: "/admin/ai", label: "AI", icon: AiIcon },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText },
  { href: "/admin/jobs", label: "Jobs", icon: Activity },
];

/** The console's sections, as a row of tabs that scrolls sideways on a phone. */
export function AdminNav({ pending, mailPending = 0 }: { pending: number; mailPending?: number }) {
  const pathname = usePathname();
  const activeRef = useRef<HTMLAnchorElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  // On a phone the row scrolls: the current tab sits in the middle, clear of the faded edges.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [pathname]);
  useScrollEdges(navRef, [pathname, pending, mailPending]);
  return (
    <nav
      ref={navRef}
      aria-label="Admin console"
      className="easel-scroll easel-edge-fade -mx-4 mb-8 flex gap-0.5 overflow-x-auto border-b border-[var(--border)] px-4 sm:mx-0 sm:px-0 [scrollbar-width:none]"
    >
      {ITEMS.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        const count = "badge" in item ? (item.badge === "mail" ? mailPending : pending) : 0;
        return (
          <Link
            key={item.href}
            ref={active ? activeRef : undefined}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "easel-hover relative -mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
              active
                ? "border-[var(--text-primary)] font-medium text-[var(--text-primary)]"
                : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            <Icon size={15} aria-hidden className="shrink-0" />
            <span className="whitespace-nowrap">{item.label}</span>
            {count > 0 ? (
              <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--accent-fill)] px-1.5 text-[11px] font-semibold tabular-nums text-white">
                {count}
                <span className="sr-only"> pending</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
