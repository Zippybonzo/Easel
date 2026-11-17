"use client";

import { ChevronRight } from "@/ui/icons";
import { type ReactNode, useId, useState } from "react";

export function Disclosure({
  label,
  defaultOpen = false,
  children,
}: {
  label: string;
  /** Starts open, e.g. after a failed sign-in, so the help is already there. */
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="mt-5 text-[13px] text-[var(--text-secondary)]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="easel-hover -ml-1.5 flex h-7 select-none items-center gap-1 rounded-[6px] px-1.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
      >
        <ChevronRight size={14} className="easel-chevron shrink-0" data-open={open} aria-hidden />
        {label}
      </button>
      <div
        id={id}
        inert={!open}
        className={`grid transition-[grid-template-rows] duration-[var(--dur-collapse)] ease-[var(--ease-out)] [&>*]:transition-opacity [&>*]:duration-[var(--dur-fade)] ${
          open ? "grid-rows-[1fr] [&>*]:opacity-100" : "grid-rows-[0fr] [&>*]:opacity-0"
        }`}
      >
        <div className="overflow-hidden">
          <div className="pt-2 leading-[19px] [text-wrap:pretty]">{children}</div>
        </div>
      </div>
    </div>
  );
}
