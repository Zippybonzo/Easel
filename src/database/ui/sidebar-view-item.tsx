"use client";

import { cn } from "@/lib/cn";
import { apiPatch } from "@/lib/fetcher";
import type { SidebarNode } from "@/server/db/queries/sidebar";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/ui/context-menu";
import { Link2, MoreHorizontal, PanelLeft } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ViewDTO } from "../types";
import { ViewIcon } from "./view-icon";

export function SidebarViewItem({ node, indent }: { node: SidebarNode; indent: number }) {
  const pathname = usePathname();
  const { toast } = useToast();
  const href = `/${node.parentId}/v/${node.id}`;
  const active = pathname === href;
  const view = {
    icon: node.view?.icon ?? null,
    layout: (node.view?.layout ?? "table") as ViewDTO["layout"],
  };

  const unpin = async () => {
    try {
      await apiPatch(`/api/views/${node.id}`, { options: { sidebar: false } });
      window.dispatchEvent(
        new CustomEvent("easel:sidebar-children", { detail: { parentId: node.parentId } }),
      );
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    } catch {
      toast("Could not remove the view from the sidebar", { tone: "error" });
    }
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}${href}`);
      toast("Link to view copied");
    } catch {
      toast("Could not copy the link", { tone: "error" });
    }
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={cn(
            "group easel-sidebar-row easel-hover relative flex min-w-0 cursor-pointer select-none items-center rounded-[8px] pr-1",
            active
              ? "bg-[var(--sidebar-active)] text-[var(--text-primary)]"
              : "hover:bg-[var(--sidebar-hover)]",
          )}
          style={{ paddingLeft: indent }}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
            <ViewIcon view={view} size={15} />
          </span>
          <Link
            href={href}
            prefetch={false}
            aria-current={active ? "page" : undefined}
            className={cn(
              "ml-1.5 flex min-w-0 flex-1 items-center rounded-[6px] py-1 focus-visible:outline-offset-[-2px]",
              active ? "font-medium text-[var(--text-primary)]" : "text-[var(--sidebar-text)]",
            )}
          >
            <span className="truncate text-[14px]">{node.title}</span>
          </Link>
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`Options for ${node.title}`}
                className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              >
                <MoreHorizontal size={14} />
              </button>
            </MenuTrigger>
            <MenuContent align="start">
              <MenuItem icon={<Link2 size={15} />} onSelect={() => void copyLink()}>
                Copy link to view
              </MenuItem>
              <MenuItem icon={<PanelLeft size={15} />} onSelect={() => void unpin()}>
                Remove from sidebar
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem icon={<Link2 size={15} />} onSelect={() => void copyLink()}>
          Copy link to view
        </ContextMenuItem>
        <ContextMenuItem icon={<PanelLeft size={15} />} onSelect={() => void unpin()}>
          Remove from sidebar
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
