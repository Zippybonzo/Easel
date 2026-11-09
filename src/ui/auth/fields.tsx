import type { ReactNode } from "react";

export const AUTH_INPUT_CLASS =
  "h-9 rounded-[8px] bg-[var(--bg-input)] px-2.5 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-strong)] outline-none focus:shadow-[var(--shadow-focus)]";

export const AUTH_SUBMIT_CLASS =
  "mt-1 h-10 rounded-[8px] bg-[var(--accent)] text-[14px] font-medium text-white transition-colors hover:bg-[var(--accent-hover)] active:brightness-95 disabled:pointer-events-none disabled:opacity-60";

export function AuthField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[13px] text-[var(--text-secondary)]">
      {label}
      {children}
    </label>
  );
}

export function DiscordButton({ href }: { href: string }) {
  return (
    <a
      href={href}
      className="flex h-11 w-full items-center justify-center gap-2 rounded-[8px] bg-[#5865F2] text-[15px] font-medium text-white transition-colors hover:bg-[#4752c4]"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M20.317 4.369A19.79 19.79 0 0 0 15.885 3c-.2.36-.43.84-.59 1.22a18.27 18.27 0 0 0-5.48 0A12.6 12.6 0 0 0 9.21 3a19.74 19.74 0 0 0-4.43 1.37C1.98 8.57 1.22 12.66 1.6 16.69a19.9 19.9 0 0 0 6.06 3.07c.49-.67.92-1.38 1.3-2.12-.71-.27-1.39-.6-2.03-.99.17-.12.34-.25.5-.38a14.2 14.2 0 0 0 12.14 0c.16.14.33.26.5.38-.64.39-1.32.72-2.03.99.37.74.81 1.45 1.3 2.12a19.87 19.87 0 0 0 6.06-3.07c.45-4.67-.77-8.72-3.18-12.32ZM8.68 14.23c-1.18 0-2.16-1.09-2.16-2.42 0-1.34.95-2.43 2.16-2.43 1.21 0 2.19 1.1 2.17 2.43 0 1.33-.96 2.42-2.17 2.42Zm6.64 0c-1.18 0-2.16-1.09-2.16-2.42 0-1.34.95-2.43 2.16-2.43 1.22 0 2.19 1.1 2.17 2.43 0 1.33-.95 2.42-2.17 2.42Z" />
      </svg>
      Continue with Discord
    </a>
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

export function AuthNotice({ title, message }: { title: string; message: string }) {
  return (
    <div className="mb-5 rounded-[8px] border border-[var(--border)] bg-[var(--color-bg-red)] p-3">
      <p className="text-[14px] font-medium">{title}</p>
      <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{message}</p>
    </div>
  );
}
