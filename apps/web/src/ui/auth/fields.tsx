import type { ReactNode } from "react";
import { EaselLogo } from "../easel-logo";

export const AUTH_INPUT_CLASS =
  "h-9 w-full rounded-[6px] bg-[var(--bg-input)] px-2.5 text-[14px] text-[var(--text-primary)] [@media(pointer:coarse)]:text-[16px] shadow-[inset_0_0_0_1px_var(--border-strong)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)] aria-invalid:not-focus:shadow-[inset_0_0_0_1px_var(--danger)]";

/** Every full-width action on the sign-in pages shares this box: as tall as the fields, 6px corners. */
export const AUTH_ACTION_CLASS =
  "easel-press flex h-9 w-full items-center justify-center gap-2 rounded-[6px] px-3 text-[14px] font-medium";

export const AUTH_SUBMIT_CLASS = `${AUTH_ACTION_CLASS} bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)] active:brightness-95 disabled:pointer-events-none disabled:opacity-70 aria-disabled:pointer-events-none aria-disabled:opacity-70`;

export const AUTH_LINK_CLASS =
  "rounded-[4px] font-medium text-[var(--accent-text)] underline-offset-2 hover:underline";

export function AuthField({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  /** The id of the input inside; a hint is exposed as `${htmlFor}-hint` for aria-describedby. */
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-[var(--text-secondary)]">
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${htmlFor}-hint`} className="text-[12px] text-[var(--text-secondary)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A workspace's initial and name, or with `brand`, Easel's logo beside the name. */
export function WorkspaceBadge({ name, brand = false }: { name: string; brand?: boolean }) {
  return (
    <div className="mb-6 flex min-w-0 items-center gap-2">
      {brand ? (
        <EaselLogo size={34} className="-ml-1" />
      ) : (
        <span
          aria-hidden
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-fill)] text-[15px] font-semibold text-white"
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="min-w-0 truncate text-[18px] font-semibold tracking-[-0.01em]">{name}</span>
    </div>
  );
}

export function AuthNotice({
  id,
  title,
  message,
  children,
}: {
  /** Fields that failed point aria-describedby here. */
  id?: string;
  title: string;
  message: string;
  children?: ReactNode;
}) {
  return (
    <div id={id} role="alert" className="mb-4 rounded-[6px] bg-[var(--color-bg-red)] px-3 py-2.5">
      <p className="text-[14px] font-medium leading-[20px] [text-wrap:balance]">{title}</p>
      <p className="mt-0.5 text-[13px] leading-[18px] text-[var(--text-primary)] [text-wrap:pretty]">
        {message}
      </p>
      {children}
    </div>
  );
}

/** A problem with a link or invitation: what happened, then what to do about it. */
export function AuthProblem({
  title,
  message,
  children,
}: {
  title: string;
  message: string;
  children?: ReactNode;
}) {
  return (
    <>
      <h1 className="text-[24px] font-semibold leading-[30px] tracking-[-0.01em] [text-wrap:balance]">
        {title}
      </h1>
      <p className="mt-2 text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
        {message}
      </p>
      {children ? (
        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]">
          {children}
        </div>
      ) : null}
    </>
  );
}

export function AuthDivider() {
  return (
    <div className="my-5 flex items-center gap-3 text-[12px] text-[var(--text-tertiary)]">
      <span aria-hidden className="h-px flex-1 bg-[var(--border)]" />
      or
      <span aria-hidden className="h-px flex-1 bg-[var(--border)]" />
    </div>
  );
}
