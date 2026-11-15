"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { workspacePath } from "@/lib/paths";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useWorkspace } from "../../app/providers";

/**
 * The tabs across the top of the Easel Agent hub: Chat, Agents, Skills, Connected tools. Agents
 * and Connected tools only appear when those features are on. A conversation open full page
 * hides them: it is a place to read and write, not to browse.
 */
export function AiHubTabs() {
  const ai = useAi();
  const pathname = usePathname();
  const { workspace } = useWorkspace();
  const base = workspacePath(workspace.slug, "ai");
  if (pathname.startsWith(`${base}/chat/`)) return null;

  const tabs = [
    { id: "chat", label: "Chat", href: base, show: ai.can("agent") },
    { id: "agents", label: "Agents", href: `${base}/agents`, show: ai.can("customAgents") },
    { id: "skills", label: "Skills", href: `${base}/skills`, show: ai.can("agent") },
    {
      id: "connections",
      label: "Connected tools",
      href: `${base}/connections`,
      show: ai.can("connectors"),
    },
  ].filter((tab) => tab.show);
  if (tabs.length < 2) return null;

  const active =
    tabs.find((tab) => tab.id !== "chat" && pathname.startsWith(tab.href))?.id ??
    (pathname === base || pathname === `${base}/` ? "chat" : null);

  return (
    <nav
      aria-label="Easel Agent"
      className="mx-auto w-full max-w-[760px] px-4 pt-4 sm:px-12 sm:pt-6"
      data-ai-hub-tabs
    >
      <div className="easel-scroll -mx-1 flex gap-1 overflow-x-auto border-b border-[var(--border)]">
        {tabs.map((tab) => (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={active === tab.id ? "page" : undefined}
            className={cn(
              "easel-hover relative -mb-px flex h-8 shrink-0 items-center rounded-t-[8px] px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
              active === tab.id
                ? "font-medium text-[var(--text-primary)] shadow-[inset_0_-2px_0_var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            {tab.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
