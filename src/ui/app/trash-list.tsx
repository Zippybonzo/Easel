"use client";

import { apiDelete, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { RotateCcw, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "../button";
import { Input } from "../inputs";
import { PageIcon } from "../page-icon";
import { useToast } from "../toast";

export function TrashList({ pages }: { pages: any[] }) {
  const { toast } = useToast();
  const [items, setItems] = useState(pages);
  const [query, setQuery] = useState("");

  const filtered = items.filter((p) => (p.title ?? "").toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="flex flex-col">
      <div className="relative mb-3">
        <Search
          size={14}
          className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
        />
        <Input
          className="pl-7"
          placeholder="Search pages in Trash"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {filtered.length ? (
        filtered.map((page) => (
          <div
            key={page.id}
            className="group flex items-center gap-2 rounded-[4px] px-2 py-2 hover:bg-[var(--bg-hover)]"
          >
            <PageIcon
              icon={page.icon_json ? JSON.parse(page.icon_json) : null}
              size={18}
              kind={page.kind}
            />
            <span className="min-w-0 flex-1 truncate text-[14px]">{page.title || "Untitled"}</span>
            <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
              {page.archived_at ? relativeTime(page.archived_at) : ""}
            </span>
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Restore"
              onClick={async () => {
                await apiPost(`/api/pages/${page.id}/restore`);
                setItems((prev) => prev.filter((p) => p.id !== page.id));
                window.dispatchEvent(new Event("easel:sidebar-refresh"));
                toast("Page restored");
              }}
            >
              <RotateCcw size={14} />
            </Button>
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Delete permanently"
              onClick={async () => {
                if (!confirm("Delete this page permanently? This cannot be undone.")) return;
                await apiDelete(`/api/trash/${page.id}`);
                setItems((prev) => prev.filter((p) => p.id !== page.id));
                toast("Page deleted permanently");
              }}
            >
              <Trash2 size={14} className="text-[var(--danger)]" />
            </Button>
          </div>
        ))
      ) : (
        <p className="py-12 text-center text-[14px] text-[var(--text-tertiary)]">
          Nothing in Trash
        </p>
      )}
    </div>
  );
}
