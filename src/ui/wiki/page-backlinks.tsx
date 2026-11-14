"use client";

import { Link2 } from "@/ui/icons";
import Link from "next/link";
import { PageContextMenu } from "../app/page-actions";
import { PageIcon } from "../page-icon";
import { PageTitle } from "../page-title";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import type { BacklinksMode } from "./use-page-extras";

export type BacklinkItem = {
  id: string;
  title: string;
  first_line?: string | null;
  icon_json: string | null;
};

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
            className="easel-hover flex min-h-[30px] min-w-0 items-center gap-2 rounded-[8px] px-2 text-[14px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]"
          >
            <PageIcon icon={parseIcon(link.icon_json)} size={16} />
            <PageTitle
              title={link.title}
              firstLine={link.first_line}
              className="min-w-0 truncate"
            />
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
        <div className="flex h-[26px] items-center gap-1.5 px-2 text-[12px] font-medium tabular-nums text-[var(--text-tertiary)]">
          <Link2 size={14} aria-hidden className="shrink-0" />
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
            className="easel-hover inline-flex h-[26px] items-center gap-1.5 rounded-[8px] px-2 text-[12px] font-medium tabular-nums text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]"
          >
            <Link2 size={14} aria-hidden className="shrink-0" />
            {label(links.length)}
          </button>
        </PopoverTrigger>
        <PopoverContent className="easel-scroll max-h-[320px] w-[300px] overflow-y-auto p-1">
          <BacklinkList links={links} />
        </PopoverContent>
      </Popover>
    </div>
  );
}
