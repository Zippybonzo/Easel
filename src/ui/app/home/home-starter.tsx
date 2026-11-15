"use client";

import { ScreenSection } from "@/ui/app/screen";
import { CREATE_PAGE_EVENT } from "@/ui/app/sidebar";
import { Download, FilePlus, LayoutTemplate } from "@/ui/icons";
import Link from "next/link";
import type { ReactNode } from "react";

const tileClass =
  "easel-hover flex min-h-[52px] items-center gap-3 rounded-[12px] bg-[var(--bg-primary)] px-3 py-2 text-left hover:bg-[var(--bg-hover)] focus-visible:outline-offset-2";

function Tile({ icon, title, hint }: { icon: ReactNode; title: string; hint: string }) {
  return (
    <>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-[14px] font-medium leading-5">{title}</span>
        <span className="truncate text-[12px] leading-4 text-[var(--text-secondary)]">{hint}</span>
      </span>
    </>
  );
}

/**
 * What Home shows in place of "Jump back in" before there is anything to jump back into: the
 * member's Getting started page when they have one (`starter`, server-rendered), and the three
 * ways in. One block, not a set of empty sections. The sidebar's checklist stays where it is;
 * this only offers the first step.
 */
export function HomeStarter({
  starter,
  templatesHref,
  importHref,
  canCreate,
}: {
  starter: ReactNode;
  templatesHref: string;
  importHref: string;
  /** Guests can't start pages in the workspace. */
  canCreate: boolean;
}) {
  return (
    <ScreenSection title="First steps" icon={<FilePlus size={14} />}>
      {starter}
      {canCreate ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button
            type="button"
            className={tileClass}
            style={{ boxShadow: "var(--shadow-card)" }}
            onClick={() => window.dispatchEvent(new CustomEvent(CREATE_PAGE_EVENT))}
          >
            <Tile icon={<FilePlus size={16} />} title="New page" hint="A blank page in Private" />
          </button>
          <Link
            href={templatesHref}
            className={tileClass}
            style={{ boxShadow: "var(--shadow-card)" }}
          >
            <Tile
              icon={<LayoutTemplate size={16} />}
              title="Start from a template"
              hint="Docs, trackers, wikis"
            />
          </Link>
          <Link href={importHref} className={tileClass} style={{ boxShadow: "var(--shadow-card)" }}>
            <Tile icon={<Download size={16} />} title="Import" hint="Notion, Markdown, CSV" />
          </Link>
        </div>
      ) : (
        <p className="px-0.5 text-[14px] text-[var(--text-secondary)]">
          Pages you open will show up here.
        </p>
      )}
    </ScreenSection>
  );
}
