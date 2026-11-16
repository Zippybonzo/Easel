import { cn } from "@/lib/cn";
import { ArrowLeft } from "@/ui/icons";
import type { ReactNode } from "react";
import { AuthIllustration } from "./illustration";

/**
 * Form column on the left; from `lg` up, an illustrated panel fills the other half. A fresh
 * visit stages the column in (`.easel-arrive`); a page that comes back with an error appears at
 * once, so the message is readable immediately.
 */
export function AuthShell({ children, arrive = true }: { children: ReactNode; arrive?: boolean }) {
  return (
    <main className="relative grid min-h-dvh grid-cols-1 lg:grid-cols-2">
      <a
        href="/"
        className="easel-hover absolute left-4 top-4 inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
      >
        <ArrowLeft size={14} aria-hidden />
        Easel home
      </a>
      <div className="flex items-center justify-center px-6 py-16">
        <div className={cn("w-full max-w-[360px]", arrive && "easel-arrive")}>{children}</div>
      </div>
      <aside
        aria-hidden
        className={cn(
          "hidden flex-col items-center justify-center gap-6 border-l border-[var(--border)] bg-[var(--bg-secondary)] px-12 py-16 lg:flex",
          arrive && "easel-arrive",
        )}
      >
        <AuthIllustration className="w-full max-w-[460px]" />
        <p className="max-w-[340px] text-center text-[20px] font-semibold leading-[28px] tracking-[-0.01em] [text-wrap:balance]">
          Pages, databases and forms.{" "}
          <span className="text-[var(--text-secondary)]">One place for your team’s work.</span>
        </p>
      </aside>
    </main>
  );
}

export function AuthHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <h1 className="mb-6 text-[24px] font-semibold leading-[30px] tracking-[-0.01em] [text-wrap:balance]">
      {title}
      <span className="block text-[var(--text-secondary)]">{subtitle}</span>
    </h1>
  );
}
