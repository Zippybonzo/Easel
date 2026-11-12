import { ArrowLeft } from "@/ui/icons";
import Link from "next/link";
import type { ReactNode } from "react";
import { AdminNav } from "./nav";

export function AdminShell({
  pending,
  userName,
  children,
}: { pending: number; userName: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-primary)] text-[var(--text-primary)] md:flex-row">
      <aside className="shrink-0 border-b border-[var(--border)] bg-[var(--bg-sidebar)] md:sticky md:top-0 md:h-screen md:w-[220px] md:border-b-0 md:border-r">
        <div className="flex h-12 items-center justify-between gap-2 pl-4 pr-2 text-[14px]">
          <span className="truncate font-semibold">Easel admin</span>
          <Link
            href="/"
            className="easel-hover inline-flex h-6 shrink-0 items-center gap-1 rounded-[8px] px-1.5 text-[12px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
          >
            <ArrowLeft size={14} aria-hidden />
            Back to app
          </Link>
        </div>
        <AdminNav pending={pending} />
        <div
          className="hidden truncate border-t border-[var(--border)] px-4 py-3 text-[12px] text-[var(--text-tertiary)] md:absolute md:inset-x-0 md:bottom-0 md:block"
          title={userName}
        >
          Signed in as <span className="text-[var(--text-secondary)]">{userName}</span>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 pb-16 pt-8 sm:px-12 sm:pt-12">
        <div className="mx-auto max-w-[1080px]">{children}</div>
      </main>
    </div>
  );
}
