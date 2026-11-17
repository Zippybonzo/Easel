import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

/**
 * The one layout for "this page can't be shown": the brand mark, what happened, what to do
 * next, then the actions. Inside the workspace shell it is a region of the shell's own <main>.
 */
export function StatusScreen({
  title,
  description,
  detail,
  actions,
  inShell,
  brand = true,
}: {
  title: string;
  description: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
  inShell?: boolean;
  /** Off for pages that speak for a workspace rather than for Easel, such as a shared form. */
  brand?: boolean;
}) {
  const Root = inShell ? "div" : "main";
  return (
    <Root
      className={cn(
        // A rare moment, so its parts stage in (mark, title, words, actions) like sign-in does.
        "easel-arrive mx-auto flex w-full max-w-[420px] flex-col items-center justify-center px-6 text-center",
        inShell ? "min-h-[60vh] pb-12" : "min-h-dvh py-12",
      )}
    >
      {brand ? (
        <span
          aria-hidden
          className="mb-5 flex h-10 w-10 items-center justify-center rounded-[8px] bg-[var(--accent-fill)] text-[18px] font-semibold text-white"
        >
          E
        </span>
      ) : null}
      <h1 className="text-[20px] font-semibold leading-[28px] tracking-[-0.01em] [text-wrap:balance]">
        {title}
      </h1>
      <p className="mt-2 text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
        {description}
      </p>
      {actions ? (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">{actions}</div>
      ) : null}
      {detail ? (
        <p className="mt-6 text-[12px] leading-[16px] text-[var(--text-tertiary)] [overflow-wrap:anywhere]">
          {detail}
        </p>
      ) : null}
    </Root>
  );
}

/** The reference a person can quote when they report an error; one click selects it. */
export function ErrorReference({ digest }: { digest?: string }) {
  if (!digest) return null;
  return (
    <>
      Error ID: <span className="select-all tabular-nums">{digest}</span>
    </>
  );
}
