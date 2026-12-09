"use client";

import { Eye, EyeOff, Loader2 } from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import {
  type ComponentProps,
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AUTH_ACTION_CLASS, AUTH_INPUT_CLASS, AUTH_SUBMIT_CLASS } from "./fields";

/**
 * Sign-in leaves the page with a full navigation, so "pending" only has to last until the
 * browser unloads. Coming back through the back/forward cache restores the old DOM state,
 * so the flag is cleared on pageshow.
 */
function usePendingNavigation() {
  const [pending, setPending] = useState(false);
  // A ref, not the state: two Enter presses before the re-render must still count as one submit.
  const started = useRef(false);
  useEffect(() => {
    const reset = () => {
      started.current = false;
      setPending(false);
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  // Returns false when a navigation is already under way and this one should be ignored.
  const begin = () => {
    if (started.current) return false;
    started.current = true;
    setPending(true);
    return true;
  };
  return [pending, begin] as const;
}

const PendingContext = createContext(false);

export function AuthForm({ children, ...props }: ComponentProps<"form">) {
  const [pending, begin] = usePendingNavigation();
  return (
    <form
      {...props}
      onSubmit={(event) => {
        if (!begin()) event.preventDefault();
      }}
    >
      <PendingContext.Provider value={pending}>{children}</PendingContext.Provider>
    </form>
  );
}

export function AuthSubmit({
  children,
  pendingLabel,
}: { children: ReactNode; pendingLabel: string }) {
  const pending = useContext(PendingContext);
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending || undefined}
      className={`${AUTH_SUBMIT_CLASS} mt-1`}
    >
      {pending ? <Loader2 size={16} className="easel-spin shrink-0" aria-hidden /> : null}
      {pending ? pendingLabel : children}
    </button>
  );
}

export function PasswordInput(props: Omit<ComponentProps<"input">, "type" | "className">) {
  const [visible, setVisible] = useState(false);
  return (
    <span className="relative flex">
      <input
        {...props}
        type={visible ? "text" : "password"}
        className={`${AUTH_INPUT_CLASS} pr-9`}
      />
      <Tooltip label={visible ? "Hide password" : "Show password"}>
        <button
          type="button"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
          className="easel-hover easel-press absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)] focus-visible:outline-none"
        >
          <span className="relative flex h-4 w-4">
            <Eye
              size={16}
              aria-hidden
              className={`absolute inset-0 transition-opacity duration-[var(--dur-hover)] ease-[var(--ease-out)] ${visible ? "opacity-0" : "opacity-100"}`}
            />
            <EyeOff
              size={16}
              aria-hidden
              className={`absolute inset-0 transition-opacity duration-[var(--dur-hover)] ease-[var(--ease-out)] ${visible ? "opacity-100" : "opacity-0"}`}
            />
          </span>
        </button>
      </Tooltip>
    </span>
  );
}

export function DiscordButton({ href }: { href: string }) {
  const [pending, begin] = usePendingNavigation();
  return (
    <a
      href={href}
      onClick={(event) => {
        // A modified or non-primary click opens a new tab and leaves this page where it is, so it
        // must not start (and lock) a sign-in here.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
          return;
        if (!begin()) event.preventDefault();
      }}
      aria-busy={pending || undefined}
      aria-disabled={pending || undefined}
      className={`${AUTH_ACTION_CLASS} bg-[#5865F2] text-white hover:bg-[#4752c4] active:brightness-95 aria-disabled:pointer-events-none aria-disabled:opacity-70`}
    >
      {pending ? (
        <Loader2 size={16} className="easel-spin shrink-0" aria-hidden />
      ) : (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="currentColor"
          className="shrink-0"
          aria-hidden
        >
          <path d="M20.317 4.369A19.79 19.79 0 0 0 15.885 3c-.2.36-.43.84-.59 1.22a18.27 18.27 0 0 0-5.48 0A12.6 12.6 0 0 0 9.21 3a19.74 19.74 0 0 0-4.43 1.37C1.98 8.57 1.22 12.66 1.6 16.69a19.9 19.9 0 0 0 6.06 3.07c.49-.67.92-1.38 1.3-2.12-.71-.27-1.39-.6-2.03-.99.17-.12.34-.25.5-.38a14.2 14.2 0 0 0 12.14 0c.16.14.33.26.5.38-.64.39-1.32.72-2.03.99.37.74.81 1.45 1.3 2.12a19.87 19.87 0 0 0 6.06-3.07c.45-4.67-.77-8.72-3.18-12.32ZM8.68 14.23c-1.18 0-2.16-1.09-2.16-2.42 0-1.34.95-2.43 2.16-2.43 1.21 0 2.19 1.1 2.17 2.43 0 1.33-.96 2.42-2.17 2.42Zm6.64 0c-1.18 0-2.16-1.09-2.16-2.42 0-1.34.95-2.43 2.16-2.43 1.22 0 2.19 1.1 2.17 2.43 0 1.33-.95 2.42-2.17 2.42Z" />
        </svg>
      )}
      {pending ? "Opening Discord…" : "Continue with Discord"}
    </a>
  );
}
