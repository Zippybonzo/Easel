import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

export function StatusScreen({
  title,
  description,
  detail,
  actions,
  inShell,
}: {
  title: string;
  description: string;
  detail?: ReactNode;
  actions?: ReactNode;
  inShell?: boolean;
}) {
  return (
    <main
      className={cn(
        "easel-fade mx-auto flex w-full max-w-[420px] flex-col items-center justify-center gap-2 px-6 text-center",
        inShell ? "min-h-[60vh] pb-12" : "min-h-dvh",
      )}
    >
      <img src="/logo.svg" alt="" width={40} height={40} className="mb-3 rounded-[10px]" />
      <h1 className="text-[22px] font-semibold leading-tight [text-wrap:balance]">{title}</h1>
      <p className="text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
        {description}
      </p>
      {actions ? <div className="mt-3 flex items-center gap-2">{actions}</div> : null}
      {detail ? (
        <div className="mt-4 text-[12px] text-[var(--text-tertiary)] [overflow-wrap:anywhere]">
          {detail}
        </div>
      ) : null}
    </main>
  );
}
