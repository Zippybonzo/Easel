"use client";

import { cn } from "@/lib/cn";
import { debounce } from "@/lib/debounce";
import { apiGet, apiPatch } from "@/lib/fetcher";
import { fileSrc } from "@/lib/upload";
import { ImagePlus, Lock, MessageSquarePlus, Smile } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../button";
import { CoverPicker, type CoverValue, gradientCss } from "../cover-picker";
import { IconPicker } from "../emoji-picker";
import { PageIcon, type PageIconValue } from "../page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { useWorkspace } from "./providers";
import { useShell } from "./shell";

const PageEditor = dynamic(() => import("@/editor/editor").then((m) => m.PageEditor), {
  ssr: false,
  loading: () => (
    <div className="flex flex-col gap-3 pt-2">
      <Skeleton className="h-[20px] w-full" />
      <Skeleton className="h-[20px] w-[92%]" />
      <Skeleton className="h-[20px] w-[70%]" />
    </div>
  ),
});

const ReadOnlyEditor = dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-32 w-full" />,
});

const DatabaseSurface = dynamic(
  () => import("@/database/database-surface").then((m) => m.DatabaseSurface),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> },
);

const PropertiesStripStandalone = dynamic(
  () => import("@/database/ui/row-properties").then((m) => m.RowProperties),
  { ssr: false },
);

export type PageViewProps = {
  page: {
    id: string;
    title: string;
    icon: PageIconValue;
    cover: CoverValue;
    kind: "page" | "database";
    fullWidth: boolean;
    smallText: boolean;
    font: "default" | "serif" | "mono";
    locked: boolean;
    databaseId: string | null;
    teamspaceId: string | null;
  };
  document: any[];
  canEdit: boolean;
  backlinks: { id: string; title: string; icon_json: string | null }[];
  viewId?: string;
};

export function PageView({
  page,
  document: initialDocument,
  canEdit,
  backlinks,
  viewId,
}: PageViewProps) {
  const { user } = useWorkspace();
  const { toast } = useToast();
  const [title, setTitle] = useState(page.title);
  const [icon, setIcon] = useState<PageIconValue>(page.icon);
  const [cover, setCover] = useState<CoverValue>(page.cover);
  const [repositioning, setRepositioning] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setTitle(page.title);
    setIcon(page.icon);
    setCover(page.cover);
  }, [page.id, page.title, page.icon, page.cover]);

  useEffect(() => {
    if (titleRef.current) {
      titleRef.current.style.height = "auto";
      titleRef.current.style.height = `${titleRef.current.scrollHeight}px`;
    }
  }, [title]);

  const saveTitle = useCallback(
    debounce(async (next: string) => {
      await apiPatch(`/api/pages/${page.id}`, { title: next });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    }, 500),
    [page.id],
  );

  const patch = async (body: Record<string, unknown>) => {
    await apiPatch(`/api/pages/${page.id}`, body);
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
  };

  const coverStyle =
    cover?.type === "gradient"
      ? { background: gradientCss(cover.id) }
      : cover?.type === "file"
        ? { backgroundImage: `url(${fileSrc(cover.fileId, "large")})` }
        : cover?.type === "external"
          ? { backgroundImage: `url(${cover.url})` }
          : undefined;

  const width = page.fullWidth ? "100%" : "var(--editor-width)";

  return (
    <article className="pb-32">
      {cover ? (
        <div
          className="group relative h-[30vh] max-h-[280px] w-full bg-cover bg-center"
          style={{
            ...coverStyle,
            backgroundPosition: `center ${cover.position ?? 50}%`,
          }}
        >
          {canEdit ? (
            <div className="absolute bottom-3 right-12 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
              {repositioning ? (
                <>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={cover.position ?? 50}
                    onChange={(e) =>
                      setCover({ ...cover, position: Number(e.target.value) } as CoverValue)
                    }
                    className="w-40"
                    aria-label="Reposition cover"
                  />
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={async () => {
                      setRepositioning(false);
                      await patch({ cover });
                    }}
                  >
                    Save position
                  </Button>
                </>
              ) : (
                <>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button size="xs" variant="outline" className="bg-[var(--bg-primary)]">
                        Change cover
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="end">
                      <CoverPicker
                        onChange={async (next) => {
                          setCover(next);
                          await patch({ cover: next });
                        }}
                        onRemove={async () => {
                          setCover(null);
                          await patch({ cover: null });
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                  <Button
                    size="xs"
                    variant="outline"
                    className="bg-[var(--bg-primary)]"
                    onClick={() => setRepositioning(true)}
                  >
                    Reposition
                  </Button>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className="group/page mx-auto px-24"
        style={{ maxWidth: page.fullWidth ? "none" : "calc(var(--editor-width) + 192px)" }}
      >
        {icon ? (
          <div className={cn("relative", cover ? "-mt-12" : "pt-16")}>
            <Popover>
              <PopoverTrigger asChild disabled={!canEdit}>
                <button
                  type="button"
                  className="rounded-[8px] p-1 transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <PageIcon icon={icon} size={78} kind={page.kind} />
                </button>
              </PopoverTrigger>
              <PopoverContent>
                <IconPicker
                  value={icon}
                  onChange={async (next) => {
                    setIcon(next);
                    await patch({ icon: next });
                  }}
                  onRemove={async () => {
                    setIcon(null);
                    await patch({ icon: null });
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
        ) : null}

        <div className={cn("flex gap-1 pb-1", !icon && !cover && "pt-24", icon ? "pt-1" : "")}>
          {canEdit ? (
            <div className="flex gap-1 opacity-0 transition-opacity group-hover/page:opacity-100">
              {!icon ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button size="xs" variant="subtle">
                      <Smile size={14} /> Add icon
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent>
                    <IconPicker
                      onChange={async (next) => {
                        setIcon(next);
                        await patch({ icon: next });
                      }}
                    />
                  </PopoverContent>
                </Popover>
              ) : null}
              {!cover ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button size="xs" variant="subtle">
                      <ImagePlus size={14} /> Add cover
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent>
                    <CoverPicker
                      onChange={async (next) => {
                        setCover(next);
                        await patch({ cover: next });
                      }}
                      onRemove={() => setCover(null)}
                    />
                  </PopoverContent>
                </Popover>
              ) : null}
              <Button
                size="xs"
                variant="subtle"
                onClick={() => toast("Select text to comment on it")}
              >
                <MessageSquarePlus size={14} /> Add comment
              </Button>
            </div>
          ) : null}
          {page.locked ? (
            <span className="flex items-center gap-1 text-[12px] text-[var(--text-tertiary)]">
              <Lock size={12} /> Locked
            </span>
          ) : null}
        </div>

        <textarea
          ref={titleRef}
          value={title}
          readOnly={!canEdit || page.locked}
          placeholder="Untitled"
          rows={1}
          className="mb-3 w-full resize-none overflow-hidden bg-transparent text-[40px] font-bold leading-[1.2] outline-none placeholder:text-[var(--text-quaternary)]"
          style={{
            fontFamily:
              page.font === "serif"
                ? "var(--font-serif)"
                : page.font === "mono"
                  ? "var(--font-mono)"
                  : undefined,
          }}
          onChange={(e) => {
            setTitle(e.target.value);
            saveTitle(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
        />

        {page.databaseId ? (
          <div className="mb-6">
            <PropertiesStripStandalone
              pageId={page.id}
              databaseId={page.databaseId}
              readOnly={!canEdit}
            />
          </div>
        ) : null}

        {backlinks.length ? (
          <details className="mb-4 text-[14px]">
            <summary className="cursor-pointer text-[var(--text-tertiary)]">
              {backlinks.length} {backlinks.length === 1 ? "backlink" : "backlinks"}
            </summary>
            <div className="mt-2 flex flex-col gap-1 pl-2">
              {backlinks.map((link) => (
                <Link
                  key={link.id}
                  href={`/${link.id}`}
                  className="flex items-center gap-1.5 rounded-[4px] px-1.5 py-1 hover:bg-[var(--bg-hover)]"
                >
                  <PageIcon icon={link.icon_json ? JSON.parse(link.icon_json) : null} size={15} />
                  <span className="truncate">{link.title || "Untitled"}</span>
                </Link>
              ))}
            </div>
          </details>
        ) : null}

        {page.kind === "database" ? (
          <DatabaseSurface
            databaseId={page.id}
            initialViewId={viewId}
            readOnly={!canEdit}
            ownerBlockId={null}
          />
        ) : canEdit && !page.locked ? (
          <PageEditor
            key={page.id}
            pageId={page.id}
            user={{ id: user.id, name: user.name, color: user.color, avatarUrl: user.avatarUrl }}
            initialContent={initialDocument}
            editable
            font={page.font}
            smallText={page.smallText}
            teamspaceId={page.teamspaceId}
          />
        ) : (
          <ReadOnlyEditor
            key={page.id}
            content={initialDocument}
            font={page.font}
            smallText={page.smallText}
          />
        )}
      </div>
    </article>
  );
}
