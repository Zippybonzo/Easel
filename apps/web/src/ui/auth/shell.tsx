import { cn } from "@/lib/cn";
import { ArrowLeft, Database, FileText, Hash, type LucideIcon, Mail } from "@/ui/icons";
import type { ReactNode } from "react";
import { EaselAgentFace } from "../ai/agent-avatar";
import { AuthIllustration } from "./illustration";

const APPS: { icon: LucideIcon; label: string; tint: string }[] = [
  { icon: FileText, label: "Pages", tint: "orange" },
  { icon: Database, label: "Databases", tint: "blue" },
  { icon: Hash, label: "Chat", tint: "pink" },
  { icon: Mail, label: "Mail", tint: "green" },
];

/**
 * Form column on the left; from `lg` up, an illustrated card fills the other half, on the same
 * dotted paper as the landing page's drawings, naming what's waiting on the other side. A fresh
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
      <aside aria-hidden className="sticky top-0 hidden h-dvh p-3 lg:flex">
        <div
          className={cn(
            "flex flex-1 flex-col items-center justify-center gap-7 rounded-[20px] bg-[var(--bg-secondary)] px-12 py-16 shadow-[inset_0_0_0_1px_var(--border)] [background-image:radial-gradient(color-mix(in_srgb,var(--text-primary)_10%,transparent)_1px,transparent_1.4px)] [background-position:11px_11px] [background-size:22px_22px]",
            arrive && "easel-arrive",
          )}
        >
          <AuthIllustration className="w-full max-w-[440px]" />
          <div className="flex flex-col items-center gap-5">
            <p className="max-w-[380px] text-center text-[22px] font-semibold leading-[30px] tracking-[-0.015em] [text-wrap:balance]">
              Pages, databases, chat and mail.{" "}
              <span className="text-[var(--text-secondary)]">One place for your team’s work.</span>
            </p>
            <ul className="flex flex-wrap justify-center gap-2">
              {APPS.map(({ icon: Icon, label, tint }) => (
                <li
                  key={label}
                  className="inline-flex h-8 items-center gap-2 rounded-full bg-[var(--bg-primary)] pl-1.5 pr-3 text-[13px] font-medium shadow-[inset_0_0_0_1px_var(--border)]"
                >
                  <span
                    className="flex h-5 w-5 items-center justify-center rounded-full"
                    style={{
                      background: `var(--color-bg-${tint})`,
                      color: `var(--callout-icon-${tint})`,
                    }}
                  >
                    <Icon size={12} />
                  </span>
                  {label}
                </li>
              ))}
              <li className="inline-flex h-8 items-center gap-2 rounded-full bg-[var(--bg-primary)] pl-1.5 pr-3 text-[13px] font-medium shadow-[inset_0_0_0_1px_var(--border)]">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--ai-bg-strong)] text-[var(--ai-text)]">
                  <EaselAgentFace size={14} />
                </span>
                Easel Agent
              </li>
            </ul>
          </div>
        </div>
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
