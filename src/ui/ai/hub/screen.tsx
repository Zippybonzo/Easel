"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { workspacePath } from "@/lib/paths";
import { Eye, MessageSquare, Plug, Users, Zap } from "@/ui/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useWorkspace } from "../../app/providers";
import { HubPage, type HubWidth } from "./kit";

/**
 * The hub's navigation: its screens as view tabs, the way a database shows its views. Pill
 * tabs with an icon each, the current one filled. Screens a person can't use are left out, and
 * with only one left there is nothing to switch between, so nothing is drawn.
 */
export function AiHubNav({ className }: { className?: string }) {
  const ai = useAi();
  const pathname = usePathname();
  const { workspace } = useWorkspace();
  const base = workspacePath(workspace.slug, "ai");

  const tabs = [
    { id: "chat", label: "Chat", href: base, icon: MessageSquare, show: ai.can("agent") },
    {
      id: "agents",
      label: "Agents",
      href: `${base}/agents`,
      icon: Users,
      show: ai.can("customAgents"),
    },
    { id: "skills", label: "Skills", href: `${base}/skills`, icon: Zap, show: ai.can("agent") },
    {
      id: "connections",
      label: "Connected tools",
      href: `${base}/connections`,
      icon: Plug,
      show: ai.can("connectors"),
    },
    {
      id: "watching",
      label: "Watching",
      href: `${base}/watching`,
      icon: Eye,
      show: ai.can("customAgents"),
    },
  ].filter((tab) => tab.show);
  if (tabs.length < 2) return null;

  const active =
    tabs.find((tab) => tab.id !== "chat" && pathname.startsWith(tab.href))?.id ??
    (pathname === base || pathname === `${base}/` ? "chat" : null);

  return (
    <nav aria-label="Easel Agent" className={cn("pt-4 sm:pt-6", className)} data-ai-hub-nav>
      <div className="easel-scroll -mx-1 -mt-1 flex gap-0.5 overflow-x-auto overscroll-x-contain p-1 max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-28px),transparent)] max-sm:pr-7">
        {tabs.map((tab) => {
          const current = active === tab.id;
          const Icon = tab.icon;
          return (
            <Link
              key={tab.id}
              href={tab.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "easel-hover flex h-8 shrink-0 select-none items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2.5 text-[14px] font-medium outline-none transition-[background-color,color] focus-visible:shadow-[var(--shadow-focus)]",
                current
                  ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
              )}
            >
              <Icon size={16} className="shrink-0" />
              {tab.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * A hub screen: the page column with the hub's tabs at its top. A conversation open full page
 * leaves the tabs out (`nav={false}`): it is a place to read and write, not to browse.
 *
 * Every screen with the tabs sits in the same column, so going from one tab to the next the
 * tabs stay exactly where they are and line up with what is under them, the way a database's
 * views do. `width` applies to the screens without them (a new agent, an agent's settings).
 */
export function AiHubScreen({
  width,
  nav = true,
  className,
  children,
}: {
  width?: HubWidth;
  nav?: boolean;
  className?: string;
  children: ReactNode;
}) {
  if (!nav)
    return (
      <HubPage width={width} className={className}>
        {children}
      </HubPage>
    );
  return (
    <HubPage width="default" className={className}>
      <AiHubNav />
      {children}
    </HubPage>
  );
}
