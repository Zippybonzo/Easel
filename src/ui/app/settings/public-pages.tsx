"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Avatar } from "@/ui/avatar";
import { useConfirm } from "@/ui/confirm";
import { Copy, ExternalLink, Globe, MoreHorizontal, Search } from "@/ui/icons";
import { Select, Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuTrigger } from "@/ui/menu";
import { EntriesContextMenu, MenuEntries } from "@/ui/menu-entries";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  SettingsEmpty,
  SettingsNote,
  SettingsRow,
  SettingsSearch,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
  rowActionClass,
} from "./primitives";
import { usePolicy } from "./use-policy";

type PublicPage = {
  pageId: string;
  title: string;
  icon: any;
  kind: "page" | "database";
  archived: boolean;
  path: string;
  allowSearchEngines: boolean;
  publishedAt: string;
  publishedBy: { id: string; name: string; avatarUrl: string | null } | null;
  views30d: number;
};

export function PublicPagesSettings() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { policy, update } = usePolicy();
  const [pages, setPages] = useState<PublicPage[] | null>(null);
  const [analytics, setAnalytics] = useState(true);
  const [query, setQuery] = useState("");

  useEffect(() => {
    apiGet<{ pages: PublicPage[]; analytics: boolean }>("/api/workspace/public-pages")
      .then((r) => {
        setPages(r.pages);
        setAnalytics(r.analytics);
      })
      .catch(() => setPages([]));
  }, []);

  const url = (p: PublicPage) => `${window.location.origin}${p.path}`;
  const copy = (p: PublicPage) =>
    navigator.clipboard
      .writeText(url(p))
      .then(() => toast("Link copied"))
      .catch(() => toast("Could not copy the link", { tone: "error" }));

  const unpublish = async (p: PublicPage) => {
    const ok = await confirm({
      title: `Unpublish “${p.title || "Untitled"}”?`,
      description: "Its public link stops working for everyone who has it.",
      confirmLabel: "Unpublish",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/workspace/public-pages?pageId=${encodeURIComponent(p.pageId)}`);
      setPages((prev) => (prev ?? []).filter((x) => x.pageId !== p.pageId));
      toast("Page unpublished");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not unpublish the page", {
        tone: "error",
      });
    }
  };

  const off = policy?.publishing === "off";
  const q = query.trim().toLowerCase();
  const shown = (pages ?? []).filter((p) => !q || p.title.toLowerCase().includes(q));

  const entries = (p: PublicPage) => [
    {
      type: "item" as const,
      label: "Copy link",
      icon: <Copy size={15} />,
      onSelect: () => void copy(p),
    },
    {
      type: "item" as const,
      label: "Open public page",
      icon: <ExternalLink size={15} />,
      onSelect: () => window.open(p.path, "_blank", "noopener"),
    },
    { type: "separator" as const },
    {
      type: "item" as const,
      label: "Unpublish",
      icon: <Globe size={15} />,
      danger: true,
      onSelect: () => void unpublish(p),
    },
  ];

  return (
    <>
      <SettingsSection title="Publishing">
        {policy ? (
          <>
            <SettingsRow
              label="Who can publish"
              description={
                off
                  ? "Publishing is turned off in Security, so no pages are public right now."
                  : "People who can publish pages to the web from the Share menu. They also need full access to the page."
              }
              control={
                <Select
                  value={off ? "off" : policy.publishing}
                  onValueChange={(v) => void update({ publishing: v as typeof policy.publishing })}
                  options={[
                    { value: "members", label: "Anyone with full access" },
                    { value: "admins", label: "Only admins" },
                    { value: "off", label: "Nobody" },
                  ]}
                />
              }
            />
            <SettingsRow
              label="Allow search engines"
              description="When off, every public page asks search engines not to index it, whatever its own setting says."
              htmlFor="settings-search-indexing"
              control={
                <Switch
                  id="settings-search-indexing"
                  checked={policy.allowSearchIndexing}
                  onCheckedChange={(v) => void update({ allowSearchIndexing: v })}
                />
              }
            />
          </>
        ) : (
          <SettingsSkeleton rows={2} />
        )}
      </SettingsSection>

      <SettingsSection
        title="Published pages"
        description={
          analytics
            ? "Views are counted over the last 30 days."
            : "Page analytics is off in General, so views are not counted."
        }
        actions={
          pages && pages.length > 6 ? (
            <SettingsSearch
              value={query}
              onChange={setQuery}
              placeholder="Search pages"
              label="Search published pages"
            />
          ) : null
        }
      >
        {pages === null ? (
          <SettingsSkeleton table />
        ) : shown.length ? (
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="min-w-0 flex-1">Page</span>
              <span className="hidden w-[160px] md:block">Published by</span>
              {analytics ? (
                <span className="hidden w-[60px] text-right sm:block">Views</span>
              ) : null}
              <span className="w-7 shrink-0" />
            </div>
            {shown.map((p) => (
              <EntriesContextMenu key={p.pageId} entries={entries(p)}>
                <div data-tr className="group gap-3">
                  <span
                    className={cn("flex min-w-0 flex-1 items-center gap-2.5", off && "opacity-60")}
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <PageIcon icon={p.icon} kind={p.kind} size={16} />
                    </span>
                    <span className="min-w-0">
                      <Link
                        href={`/${p.pageId}`}
                        className="block truncate text-[14px] font-medium hover:underline"
                      >
                        {p.title || "Untitled"}
                      </Link>
                      <span className="block truncate font-mono text-[12px] text-[var(--text-secondary)]">
                        {p.path}
                        {p.archived ? " (in trash)" : ""}
                      </span>
                    </span>
                  </span>
                  <span
                    className={cn(
                      "hidden w-[160px] min-w-0 items-center gap-2 md:flex",
                      off && "opacity-60",
                    )}
                  >
                    {p.publishedBy ? (
                      <Avatar
                        name={p.publishedBy.name}
                        src={p.publishedBy.avatarUrl}
                        userId={p.publishedBy.id}
                        size={20}
                      />
                    ) : null}
                    <span className="min-w-0">
                      <span className="block truncate text-[13px]">
                        {p.publishedBy?.name ?? "Someone"}
                      </span>
                      <span className="block truncate text-[12px] tabular-nums text-[var(--text-secondary)]">
                        {relativeTime(p.publishedAt)}
                      </span>
                    </span>
                  </span>
                  {analytics ? (
                    <span
                      className={cn(
                        "hidden w-[60px] text-right text-[13px] tabular-nums text-[var(--text-secondary)] sm:block",
                        off && "opacity-60",
                      )}
                    >
                      {p.views30d.toLocaleString()}
                    </span>
                  ) : null}
                  <Menu>
                    <MenuTrigger asChild>
                      <button
                        type="button"
                        className={rowActionClass}
                        aria-label={`Actions for ${p.title || "Untitled"}`}
                      >
                        <MoreHorizontal size={16} aria-hidden />
                      </button>
                    </MenuTrigger>
                    <MenuContent align="end">
                      <MenuEntries entries={entries(p)} />
                    </MenuContent>
                  </Menu>
                </div>
              </EntriesContextMenu>
            ))}
          </SettingsTable>
        ) : q ? (
          <SettingsEmpty icon={<Search size={16} />}>
            No published pages match “{query.trim()}”
          </SettingsEmpty>
        ) : (
          <SettingsEmpty
            icon={<Globe size={16} />}
            description="Publish one from the Share menu of any page and it shows up here."
          >
            No pages are published
          </SettingsEmpty>
        )}
        {off && pages?.length ? (
          <SettingsNote>These pages are offline until publishing is turned back on.</SettingsNote>
        ) : null}
      </SettingsSection>
    </>
  );
}
