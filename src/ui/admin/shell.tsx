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
        <div className="flex h-11 items-center justify-between px-3 text-[14px]">
          <span className="font-semibold">Easel admin</span>
          <Link href="/" className="text-[12px] text-[var(--text-secondary)] hover:underline">
            Back to app
          </Link>
        </div>
        <AdminNav pending={pending} />
        <div className="hidden truncate px-3 py-2 text-[12px] text-[var(--text-tertiary)] md:absolute md:bottom-0 md:block">
          {userName}
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-10">
        <div className="mx-auto max-w-[1080px]">{children}</div>
      </main>
    </div>
  );
}
