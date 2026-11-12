import { ArrowLeft } from "@/ui/icons";
import type { ReactNode } from "react";
import { AuthIllustration } from "./illustration";

/** Form column on the left; from `lg` up, an illustrated panel fills the other half. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="relative grid min-h-dvh lg:grid-cols-2">
      <a
        href="/"
        className="easel-hover absolute left-4 top-4 inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
      >
        <ArrowLeft size={14} aria-hidden />
        Easel home
      </a>
      <div className="flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-[360px]">{children}</div>
      </div>
      <aside
        aria-hidden
        className="hidden flex-col items-center justify-center gap-8 border-l border-[var(--border)] bg-[var(--bg-secondary)] px-12 py-16 lg:flex"
      >
        <AuthIllustration className="w-full max-w-[460px]" />
        <p className="max-w-[340px] text-balance text-center text-[22px] font-semibold leading-snug">
          Pages, databases and forms.{" "}
          <span className="text-[var(--text-tertiary)]">One place for your team’s work.</span>
        </p>
      </aside>
    </main>
  );
}

export function AuthHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <h1 className="mb-7 text-balance text-[26px] font-bold leading-[1.2]">
      {title}
      <span className="block text-[var(--text-tertiary)]">{subtitle}</span>
    </h1>
  );
}
