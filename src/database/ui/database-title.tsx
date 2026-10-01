"use client";

import { debounce } from "@/lib/debounce";
import { apiPatch } from "@/lib/fetcher";
import { PageIcon } from "@/ui/page-icon";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

export function DatabaseTitle({
  databaseId,
  title,
  icon,
  linked,
  readOnly,
}: {
  databaseId: string;
  title: string;
  icon?: any;
  linked?: boolean;
  readOnly?: boolean;
}) {
  const [value, setValue] = useState(title);
  useEffect(() => setValue(title), [title]);

  const save = useMemo(
    () =>
      debounce((next: string) => {
        void apiPatch(`/api/pages/${databaseId}`, { title: next }).then(() =>
          window.dispatchEvent(
            new CustomEvent("easel:page-title", { detail: { id: databaseId, title: next } }),
          ),
        );
      }, 400),
    [databaseId],
  );

  if (linked)
    return (
      <Link
        href={`/${databaseId}`}
        className="easel-hover group/title mb-1 inline-flex max-w-full items-center gap-1.5 rounded-[6px] px-0.5 text-[20px] font-bold leading-[30px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
      >
        {icon ? <PageIcon icon={icon} size={20} kind="database" /> : null}
        <ArrowUpRight
          size={18}
          strokeWidth={2.5}
          className="shrink-0 text-[var(--text-tertiary)] group-hover/title:text-[var(--text-secondary)]"
        />
        <span className="truncate">{title || "Untitled"}</span>
      </Link>
    );

  return (
    <div className="mb-1 flex min-w-0 items-center gap-1.5">
      {icon ? <PageIcon icon={icon} size={20} kind="database" /> : null}
      {readOnly ? (
        <span className="truncate text-[20px] font-bold leading-[30px]">{title || "Untitled"}</span>
      ) : (
        <input
          data-bare
          aria-label="Database title"
          value={value}
          placeholder="Untitled"
          maxLength={2000}
          onChange={(e) => {
            setValue(e.target.value);
            save(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            e.stopPropagation();
          }}
          className="min-w-0 flex-1 bg-transparent text-[20px] font-bold leading-[30px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-quaternary)]"
        />
      )}
    </div>
  );
}
