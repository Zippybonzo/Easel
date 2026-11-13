"use client";

import { apiDelete, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { RotateCcw, Search, Trash2 } from "@/ui/icons";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "../button";
import { useConfirm } from "../confirm";
import { EmptyState } from "../empty-state";
import { Input } from "../inputs";
import { EntriesContextMenu } from "../menu-entries";
import { PageIcon } from "../page-icon";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";

export function TrashList({ pages, autoFocus }: { pages: any[]; autoFocus?: boolean }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState(pages);
  const [query, setQuery] = useState("");
  const router = useRouter();
  const listRef = useRef<HTMLDivElement | null>(null);

  const filtered = items.filter((p) => (p.title ?? "").toLowerCase().includes(query.toLowerCase()));

  // The row's own buttons disappear with it, so keyboard focus moves to the next row's
  // Restore (or the previous one, or the search field) instead of falling to the page.
  const removeRow = (id: string) => {
    const index = filtered.findIndex((p) => p.id === id);
    setItems((prev) => prev.filter((p) => p.id !== id));
    requestAnimationFrame(() => {
      const root = listRef.current;
      const buttons = root?.querySelectorAll<HTMLElement>("[data-restore]");
      const next = buttons?.[Math.min(index, (buttons?.length ?? 1) - 1)];
      (next ?? root?.querySelector<HTMLElement>("input"))?.focus({ preventScroll: true });
    });
  };

  const restore = async (page: any) => {
    try {
      await apiPost(`/api/pages/${page.id}/restore`);
    } catch {
      toast("Couldn't restore the page", { tone: "error" });
      return;
    }
    removeRow(page.id);
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
    toast("Page restored", {
      action: { label: "Open", onClick: () => router.push(`/${page.id}`) },
    });
  };

  const purge = async (page: any) => {
    const ok = await confirm({
      title: `Delete “${page.title || "Untitled"}” permanently?`,
      description: "This cannot be undone.",
      confirmLabel: "Delete permanently",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/trash/${page.id}`);
    } catch {
      toast("Couldn't delete the page", { tone: "error" });
      return;
    }
    removeRow(page.id);
    toast("Page deleted permanently");
  };

  return (
    <div ref={listRef} className="flex flex-col">
      {items.length ? (
        <div className="relative mb-3">
          <Search
            size={14}
            aria-hidden
            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
          />
          <Input
            className="pl-7"
            placeholder="Search pages in Trash"
            aria-label="Search pages in Trash"
            autoFocus={autoFocus}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      ) : null}

      {filtered.length ? (
        filtered.map((page) => (
          <EntriesContextMenu
            key={page.id}
            entries={[
              {
                type: "item",
                label: "Restore",
                icon: <RotateCcw size={15} />,
                onSelect: () => void restore(page),
              },
              { type: "separator" },
              {
                type: "item",
                label: "Delete permanently",
                icon: <Trash2 size={15} />,
                danger: true,
                onSelect: () => void purge(page),
              },
            ]}
          >
            <div className="easel-hover group flex min-h-9 items-center gap-2.5 rounded-[8px] px-2 py-1.5 hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]">
              <PageIcon
                icon={page.icon_json ? JSON.parse(page.icon_json) : null}
                size={18}
                kind={page.kind}
              />
              <span className="min-w-0 flex-1 truncate text-[14px]">
                {page.title || "Untitled"}
              </span>
              {page.archived_at ? (
                <span
                  className="shrink-0 text-[12px] text-[var(--text-secondary)]"
                  suppressHydrationWarning
                >
                  Deleted {relativeTime(page.archived_at)}
                </span>
              ) : null}
              <Tooltip label="Restore">
                <Button
                  size="iconSm"
                  variant="subtle"
                  className="easel-hover-reveal"
                  data-restore
                  aria-label={`Restore ${page.title || "Untitled"}`}
                  onClick={() => void restore(page)}
                >
                  <RotateCcw size={14} />
                </Button>
              </Tooltip>
              <Tooltip label="Delete permanently">
                <Button
                  size="iconSm"
                  variant="danger"
                  className="easel-hover-reveal"
                  aria-label={`Delete ${page.title || "Untitled"} permanently`}
                  onClick={() => void purge(page)}
                >
                  <Trash2 size={14} />
                </Button>
              </Tooltip>
            </div>
          </EntriesContextMenu>
        ))
      ) : (
        <EmptyState
          icon={<Trash2 size={16} />}
          title={query.trim() ? `Nothing in Trash matches “${query}”` : "Trash is empty"}
          description={
            query.trim()
              ? undefined
              : "When you delete a page it waits here, in case you change your mind."
          }
        />
      )}
    </div>
  );
}
