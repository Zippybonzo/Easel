"use client";

import { useScrollEdges } from "@/database/ui/use-scroll-edges";
import { type AdminScope, roleCan } from "@/lib/admin-rbac";
import { cn } from "@/lib/cn";
import { AiMark } from "@/ui/ai";
import {
  Activity,
  Building2,
  Flag,
  Inbox,
  LayoutDashboard,
  Mail,
  ScrollText,
  ShieldCheck,
  Sparkles,
  SplitSquareVertical,
  Users,
} from "@/ui/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ComponentType, Fragment, useEffect, useRef } from "react";
import { useAdminRole } from "./access";

/** The AI mark drawn like the console's other icons: one colour, sized by the nav. */
const AiIcon = ({ size, className }: { size?: number; className?: string }) => (
  <AiMark size={size} tone="current" className={className} />
);

type Item = {
  href: string;
  label: string;
  icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  scope: AdminScope;
  exact?: boolean;
  badge?: "requests" | "mail";
};

const GROUPS: { label?: string; items: Item[] }[] = [
  {
    items: [
      {
        href: "/admin",
        label: "Overview",
        icon: LayoutDashboard,
        exact: true,
        scope: "overview.read",
      },
    ],
  },
  {
    label: "Customers",
    items: [
      {
        href: "/admin/requests",
        label: "Requests",
        icon: Inbox,
        badge: "requests",
        scope: "requests.read",
      },
      { href: "/admin/workspaces", label: "Workspaces", icon: Building2, scope: "workspaces.read" },
      { href: "/admin/users", label: "Users", icon: Users, scope: "users.read" },
      { href: "/admin/mail", label: "Mail", icon: Mail, badge: "mail", scope: "mail.read" },
    ],
  },
  {
    label: "Product",
    items: [
      { href: "/admin/plans", label: "Plans", icon: Sparkles, scope: "plans.read" },
      { href: "/admin/flags", label: "Flags", icon: Flag, scope: "flags.read" },
      {
        href: "/admin/experiments",
        label: "Experiments",
        icon: SplitSquareVertical,
        scope: "experiments.read",
      },
      { href: "/admin/ai", label: "AI", icon: AiIcon, scope: "ai.read" },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/admin/admins", label: "Admins", icon: ShieldCheck, scope: "admins.read" },
      { href: "/admin/audit", label: "Audit log", icon: ScrollText, scope: "audit.read" },
      { href: "/admin/jobs", label: "Jobs", icon: Activity, scope: "jobs.read" },
    ],
  },
];

/**
 * The console's sections: a grouped list beside the screen on a wide window, a row of tabs that
 * scrolls sideways where there isn't room for one.
 */
export function AdminNav({ pending, mailPending = 0 }: { pending: number; mailPending?: number }) {
  const pathname = usePathname();
  const role = useAdminRole();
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
      className="easel-scroll easel-edge-fade -mx-4 mb-8 flex gap-0.5 overflow-x-auto border-b border-[var(--border)] px-4 sm:mx-0 sm:px-0 [scrollbar-width:none] xl:sticky xl:top-6 xl:mb-0 xl:w-[152px] xl:shrink-0 xl:flex-col xl:overflow-visible xl:border-b-0"
    >
      {GROUPS.map((group) => {
        const items = group.items.filter((item) => roleCan(role, item.scope));
        if (!items.length) return null;
        return (
          <Fragment key={group.label ?? "top"}>
            {group.label ? (
              <span className="hidden px-2 pb-1 pt-4 text-[12px] font-medium text-[var(--text-tertiary)] xl:block">
                {group.label}
              </span>
            ) : null}
            {items.map((item) => (
              <NavItem
                key={item.href}
                item={item}
                pathname={pathname}
                activeRef={activeRef}
                pending={pending}
                mailPending={mailPending}
              />
            ))}
          </Fragment>
        );
      })}
    </nav>
  );
}

function NavItem({
  item,
  pathname,
  activeRef,
  pending,
  mailPending,
}: {
  item: Item;
  pathname: string;
  activeRef: React.MutableRefObject<HTMLAnchorElement | null>;
  pending: number;
  mailPending: number;
}) {
  const active = item.exact
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(`${item.href}/`);
  const Icon = item.icon;
  const count = item.badge === "mail" ? mailPending : item.badge ? pending : 0;
  return (
    <Link
      ref={active ? activeRef : undefined}
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "easel-hover relative -mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)] xl:mb-0 xl:h-[30px] xl:gap-2 xl:rounded-[6px] xl:border-b-0",
        active
          ? "border-[var(--text-primary)] font-medium text-[var(--text-primary)] xl:bg-[var(--bg-active)]"
          : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] xl:hover:bg-[var(--bg-hover)]",
      )}
    >
      <Icon size={15} aria-hidden className="shrink-0" />
      <span className="whitespace-nowrap">{item.label}</span>
      {count > 0 ? (
        <span className="flex h-[18px] min-w-[18px] xl:ml-auto items-center justify-center rounded-full bg-[var(--accent-fill)] px-1.5 text-[11px] font-semibold tabular-nums text-white">
          {count}
          <span className="sr-only"> pending</span>
        </span>
      ) : null}
    </Link>
  );
}
