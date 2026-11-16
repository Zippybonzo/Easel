"use client";

import { api } from "@/lib/fetcher";
import { latestSaver } from "@/ui/app/latest-saver";
import { ArrowUpRight } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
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
  const { toast } = useToast();
  const [value, setValue] = useState(title);
  useEffect(() => setValue(title), [title]);

  const saver = useMemo(
    () =>
      latestSaver<string>(
        async (next, { keepalive }) => {
          await api(`/api/pages/${databaseId}`, {
            method: "PATCH",
            json: { title: next },
            keepalive,
          });
          window.dispatchEvent(
            new CustomEvent("easel:page-title", { detail: { id: databaseId, title: next } }),
          );
        },
        400,
        (e) => toast((e as Error).message || "Could not rename the database", { tone: "error" }),
      ),
    [databaseId, toast],
  );
  // A rename still waiting when you leave (or close the tab) is sent, not dropped.
  useEffect(() => {
    const onHide = () => void saver.flush(true);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void saver.flush();
    };
  }, [saver]);
  const save = saver.set;

  if (linked)
    return (
      <Link
        href={`/${databaseId}`}
        className="easel-hover group/title mb-1 inline-flex max-w-full items-center gap-1.5 rounded-[6px] px-1 text-[20px] font-semibold leading-[30px] tracking-[-0.01em] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
      >
        {icon ? <PageIcon icon={icon} size={20} kind="database" /> : null}
        <ArrowUpRight
          size={16}
          className="shrink-0 text-[var(--text-tertiary)] group-hover/title:text-[var(--text-secondary)]"
        />
        <span className="truncate">{title || "Untitled"}</span>
      </Link>
    );

  return (
    <div className="mb-1 flex min-w-0 items-center gap-1.5">
      {icon ? <PageIcon icon={icon} size={20} kind="database" /> : null}
      {readOnly ? (
        <span className="truncate text-[20px] font-semibold leading-[30px] tracking-[-0.01em]">
          {title || "Untitled"}
        </span>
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
          onBlur={() => void saver.flush()}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            e.stopPropagation();
          }}
          className="min-w-0 flex-1 bg-transparent text-[20px] font-semibold leading-[30px] tracking-[-0.01em] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-quaternary)]"
        />
      )}
    </div>
  );
}
