import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChromeState, UpdateState } from "../../shared/ipc";
import { api } from "./state";

/**
 * Everything the title bar says about updates, and the update card that opens from it:
 *
 * - downloading: a quiet circle with a sparkle and a thin progress ring. No words.
 * - ready (or available, on builds that download from the download page): a pill with a single
 *   shimmer as it arrives. Clicking it opens the card: what's new, and Restart now or Later.
 * - just updated: "Updated to <version>" for a few seconds after the first launch of a new
 *   version. Hovering keeps it; clicking opens the release notes.
 *
 * The slot keeps its width and animates it, so the tabs slide over rather than jump.
 */

const LINGER_MS = 6000;
const FADE_MS = 400;
const MIN_LINGER_MS = 1500;
const RING_RADIUS = 12.25;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

export function UpdateSlot({ state }: { state: ChromeState }) {
  const active = pick(state);
  // The last thing shown stays rendered while the slot closes, so it can fade and shrink.
  const last = useRef<ReactNode>(null);
  if (active) last.current = active;
  return (
    <div className="update-slot" data-open={active ? "true" : "false"}>
      {active ?? last.current}
    </div>
  );
}

function pick(state: ChromeState): ReactNode {
  const update = state.update;
  if (update.kind === "downloading")
    return <DownloadRing key="ring" version={update.version} percent={update.percent} />;
  if (update.kind === "available" || update.kind === "ready")
    return <UpdatePill key="pill" update={update} />;
  if (state.justUpdated)
    return (
      <JustUpdated
        key={`updated-${state.justUpdated.version}`}
        version={state.justUpdated.version}
      />
    );
  return null;
}

function DownloadRing({ version, percent }: { version: string; percent: number }) {
  const label = `Downloading Easel ${version}… ${percent}%`;
  return (
    <span className="update-ring" role="status" aria-label={label} title={label}>
      <span className="update-ring-disc" aria-hidden="true" />
      <svg className="update-ring-svg" viewBox="0 0 26 26" aria-hidden="true">
        <circle className="update-ring-track" cx="13" cy="13" r={RING_RADIUS} />
        <circle
          className="update-ring-progress"
          cx="13"
          cy="13"
          r={RING_RADIUS}
          strokeDasharray={RING_LENGTH}
          strokeDashoffset={RING_LENGTH * (1 - percent / 100)}
        />
      </svg>
      <Sparkle size={11} className="update-ring-glyph" />
    </span>
  );
}

function UpdatePill({ update }: { update: Extract<UpdateState, { kind: "available" | "ready" }> }) {
  const send = api();
  const ready = update.kind === "ready";
  const ref = useRef<HTMLButtonElement | null>(null);
  return (
    <button
      ref={ref}
      type="button"
      className="update-pill"
      aria-haspopup="dialog"
      title={
        ready
          ? `Easel ${update.version} is ready to install`
          : `Easel ${update.version} is available`
      }
      onClick={() => {
        const rect = ref.current?.getBoundingClientRect();
        if (rect) send.openUpdateCard({ left: rect.left, right: rect.right, bottom: rect.bottom });
      }}
    >
      <Sparkle size={12} className="update-pill-glyph" />
      <span className="update-pill-text">
        {ready ? `Easel ${update.version} is ready` : `Easel ${update.version} is available`}
      </span>
      <span className="update-pill-action">{ready ? "Restart" : "Download"}</span>
    </button>
  );
}

/** Lingers for a few seconds, pauses while the pointer or focus is on it, then fades away. */
function JustUpdated({ version }: { version: string }) {
  const send = api();
  const [paused, setPaused] = useState(false);
  const [out, setOut] = useState(false);
  const remaining = useRef(LINGER_MS);

  useEffect(() => {
    if (paused || out) return;
    const since = Date.now();
    const id = window.setTimeout(() => setOut(true), remaining.current);
    return () => {
      window.clearTimeout(id);
      remaining.current = Math.max(MIN_LINGER_MS, remaining.current - (Date.now() - since));
    };
  }, [paused, out]);

  useEffect(() => {
    if (!out) return;
    const id = window.setTimeout(() => send.dismissJustUpdated(), FADE_MS);
    return () => window.clearTimeout(id);
  }, [out, send]);

  return (
    <button
      type="button"
      className="update-note"
      data-out={out}
      title="Open the release notes"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onClick={() => {
        send.openRelease(version);
        setOut(true);
      }}
    >
      <Sparkle size={11} className="update-note-glyph" />
      <span>Updated to {version}</span>
    </button>
  );
}

/**
 * The update card's page (the same chrome page, loaded with `?card=update`). It shows what's
 * new and the two choices; Escape and Later close it, and losing focus closes it in the main
 * process.
 */
export function UpdateCard({ state }: { state: ChromeState }) {
  const send = api();
  const frame = useRef<HTMLDivElement | null>(null);
  const update = state.update;
  const open = update.kind === "ready" || update.kind === "available";

  useEffect(() => {
    if (!open) send.closeUpdateCard();
  }, [open, send]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      send.closeUpdateCard();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send]);

  // The window is as tall as the card, so it always fits its content.
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    // offsetHeight, not the bounding box: the card's entrance scale would skew a transformed box.
    const report = () => send.resizeUpdateCard(el.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, send]);

  if (!open) return null;
  const ready = update.kind === "ready";
  const notes = update.notes.length ? update.notes : ["Bug fixes and polish."];

  return (
    <div className="update-card-frame" ref={frame}>
      <div className="update-card" role="dialog" aria-labelledby="update-card-title">
        <div className="update-card-head">
          <span className="update-card-badge" aria-hidden="true">
            <Sparkle size={14} />
          </span>
          <h2 id="update-card-title" className="update-card-title">
            What's new in {update.version}
          </h2>
        </div>
        <ul className="update-card-notes">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        {ready ? (
          <p className="update-card-tabs">Your tabs will be right where you left them.</p>
        ) : null}
        <div className="update-card-actions">
          <button
            type="button"
            className="update-card-button"
            data-variant="quiet"
            title={ready ? "Installs when you quit" : undefined}
            onClick={() => send.closeUpdateCard()}
          >
            Later
          </button>
          <button
            type="button"
            className="update-card-button"
            data-variant="primary"
            autoFocus
            onClick={() => {
              if (ready) send.installUpdate();
              else send.downloadUpdate();
              send.closeUpdateCard();
            }}
          >
            {ready ? "Restart now" : "Download"}
          </button>
        </div>
        {ready ? (
          <p className="update-card-hint">Or it installs itself next time you quit.</p>
        ) : null}
      </div>
    </div>
  );
}

/** Easel's sparkle: a four-point star with a smaller one beside it. */
function Sparkle({ size, className }: { size: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M11.2 2.6c.5 4.9 2.8 7.2 7.7 7.7-4.9.5-7.2 2.8-7.7 7.7-.5-4.9-2.8-7.2-7.7-7.7 4.9-.5 7.2-2.8 7.7-7.7Z" />
      <path d="M19.2 14.6c.2 1.7 1 2.5 2.7 2.7-1.7.2-2.5 1-2.7 2.7-.2-1.7-1-2.5-2.7-2.7 1.7-.2 2.5-1 2.7-2.7Z" />
    </svg>
  );
}
