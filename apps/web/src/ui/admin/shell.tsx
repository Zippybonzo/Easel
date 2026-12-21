"use client";

import { EaselLogo } from "@/ui/easel-logo";
import { ArrowLeft } from "@/ui/icons";
import Link from "next/link";
import type { ReactNode } from "react";
import { PageChrome } from "../app/shell";
import { RequestWorkspaceHost } from "../onboarding/request-dialog";
import { AdminNav } from "./nav";

/**
 * The console's column inside the app shell: its sections beside the screen on a wide window,
 * and as a row of tabs above it on a narrower one.
 */
export function AdminFrame({
  pending,
  mailPending,
  children,
}: { pending: number; mailPending?: number; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[1080px] px-4 pb-16 pt-6 sm:px-12 sm:pt-10 xl:flex xl:max-w-[1180px] xl:items-start xl:gap-6 xl:px-6">
      <AdminNav pending={pending} mailPending={mailPending} />
      <div className="min-w-0 xl:flex-1">{children}</div>
    </div>
  );
}

/** Breadcrumbs in the app's top bar: "Admin console" and where in it you are. */
export function AdminChrome({ trail }: { trail: { title: string; href?: string }[] }) {
  return (
    <PageChrome
      breadcrumbs={[
        { id: "admin", title: "Admin console", href: "/admin" },
        ...trail.map((t, i) => ({ id: `admin-${i}-${t.title}`, title: t.title, href: t.href })),
      ]}
      meta={null}
    />
  );
}

/**
 * For a platform admin who belongs to no workspace: the console on its own, styled like the
 * app, with a way to the welcome screen.
 */
export function AdminStandalone({
  pending,
  mailPending,
  userName,
  children,
}: { pending: number; mailPending?: number; userName: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-20 flex h-[var(--topbar-height,44px)] items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-primary)] px-3">
        <EaselLogo size={26} />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">Admin console</span>
        <span className="hidden truncate text-[12px] text-[var(--text-tertiary)] sm:block">
          Signed in as {userName}
        </span>
        <Link
          href="/welcome"
          className="easel-hover inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-2 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft size={14} aria-hidden />
          Your workspaces
        </Link>
      </header>
      <AdminFrame pending={pending} mailPending={mailPending}>
        {children}
      </AdminFrame>
      <RequestWorkspaceHost />
    </div>
  );
}
