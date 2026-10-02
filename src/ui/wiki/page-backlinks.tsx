"use client";

import { Link2 } from "@/ui/icons";
import Link from "next/link";
import { PageContextMenu } from "../app/page-actions";
import { PageIcon } from "../page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import type { BacklinksMode } from "./use-page-extras";

export type BacklinkItem = { id: string; title: string; icon_json: string | null };

const parseIcon = (raw: string | null) => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const label = (n: number) => `${n} ${n === 1 ? "backlink" : "backlinks"}`;

function BacklinkList({ links }: { links: BacklinkItem[] }) {
  return (
    <div className="flex flex-col gap-px">
      {links.map((link) => (
        <PageContextMenu
          key={link.id}
          page={{ id: link.id, title: link.title, icon: parseIcon(link.icon_json) }}
          linksOnly
        >
          <Link
            href={`/${link.id}`}
            prefetch={false}
            className="easel-hover flex min-h-[30px] items-center gap-2 rounded-[8px] px-2 text-[14px] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
          >
            <PageIcon icon={parseIcon(link.icon_json)} size={16} />
            <span className="truncate">{link.title || "Untitled"}</span>
          </Link>
        </PageContextMenu>
      ))}
    </div>
  );
}

export function PageBacklinks({
  links,
  mode,
}: {
  links: BacklinkItem[];
  mode: BacklinksMode;
}) {
  if (mode === "off" || !links.length) return null;

  if (mode === "expanded")
    return (
      <div className="mb-3 text-[14px]">
        <div className="flex h-[26px] items-center gap-1.5 px-1 text-[13px] text-[var(--text-tertiary)]">
          <Link2 size={14} />
          {label(links.length)}
        </div>
        <BacklinkList links={links} />
      </div>
    );

  return (
    <div className="mb-3">
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="easel-hover inline-flex h-[26px] items-center gap-1.5 rounded-[8px] px-1.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
          >
            <Link2 size={14} />
            {label(links.length)}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[300px] p-1.5">
          <BacklinkList links={links} />
        </PopoverContent>
      </Popover>
    </div>
  );
}
