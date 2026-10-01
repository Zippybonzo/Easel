"use client";

import { AlertTriangle } from "lucide-react";
import { Component, type ReactNode } from "react";

export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === "ChunkLoadError" ||
    /Loading (CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
      error.message,
    )
  );
}

const RELOAD_KEY = "easel-chunk-reload";

export function reloadOnceForChunkError(error: unknown): boolean {
  if (!isChunkLoadError(error)) return false;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {}
  window.location.reload();
  return true;
}

type Props = {
  children: ReactNode;
  resetKey?: unknown;
  label?: string;
  fallback?: (props: { error: Error; reset: () => void }) => ReactNode;
  compact?: boolean;
};

type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown) {
    if (reloadOnceForChunkError(error)) return;
    console.error(`${this.props.label ?? "Component"} crashed`, error);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && !Object.is(prev.resetKey, this.props.resetKey))
      this.setState({ error: null });
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback({ error, reset: this.reset });
    return (
      <ErrorNotice
        title={`${this.props.label ?? "This section"} failed to load`}
        onRetry={this.reset}
        compact={this.props.compact}
      />
    );
  }
}

export function ErrorNotice({
  title,
  detail = "Something went wrong while rendering. Your content is safe.",
  onRetry,
  compact,
}: {
  title: string;
  detail?: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  return (
    <div
      role="alert"
      className={
        compact
          ? "flex items-center gap-2 px-2 py-1.5 text-[13px] text-[var(--text-secondary)]"
          : "flex items-start gap-3 rounded-[10px] bg-[var(--bg-hover)] px-4 py-3 text-[14px] text-[var(--text-secondary)]"
      }
    >
      <AlertTriangle
        size={compact ? 14 : 16}
        className="mt-[3px] shrink-0 text-[var(--text-tertiary)]"
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-[var(--text-primary)]">{title}</div>
        {compact ? null : <div className="mt-0.5 text-[13px]">{detail}</div>}
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="easel-hover shrink-0 rounded-[8px] px-2 py-1 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}
