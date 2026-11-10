import type { ReactNode } from "react";

export const AUTH_INPUT_CLASS =
  "h-9 rounded-[8px] bg-[var(--bg-input)] px-2.5 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-strong)] outline-none focus:shadow-[var(--shadow-focus)]";

export const AUTH_SUBMIT_CLASS =
  "mt-1 h-10 rounded-[8px] bg-[var(--accent)] text-[14px] font-medium text-white transition-colors hover:bg-[var(--accent-hover)] active:brightness-95 disabled:pointer-events-none disabled:opacity-60";

export function AuthField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-[13px] text-[var(--text-secondary)]">
      {label}
      {children}
      {hint ? <span className="text-[12px] text-[var(--text-tertiary)]">{hint}</span> : null}
    </label>
  );
}

export function WorkspaceBadge({ name }: { name: string }) {
  return (
    <div className="mb-8 flex items-center gap-2">
      <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[var(--accent)] text-[15px] font-bold text-white">
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="text-[20px] font-semibold">{name}</span>
    </div>
  );
}

export function AuthNotice({
  title,
  message,
  children,
}: {
  title: string;
  message: string;
  children?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="mb-5 rounded-[8px] border border-[var(--border)] bg-[var(--color-bg-red)] p-3"
    >
      <p className="text-[14px] font-medium">{title}</p>
      <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{message}</p>
      {children}
    </div>
  );
}

export function AuthDivider() {
  return (
    <div className="my-5 flex items-center gap-3 text-[12px] text-[var(--text-tertiary)]">
      <span className="h-px flex-1 bg-[var(--border)]" />
      or
      <span className="h-px flex-1 bg-[var(--border)]" />
    </div>
  );
}
