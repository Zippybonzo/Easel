import type { Platform } from "@/lib/desktop-platform";
import {
  AppWindow,
  Bell,
  Globe,
  Keyboard,
  type LucideIcon,
  PanelLeft,
  RefreshCw,
  Search,
  Sparkles,
  WifiOff,
} from "@/ui/icons";
import { type DesktopReleaseFeed, notesFrom } from "@easel/desktop-bridge/releases";
import type { CSSProperties } from "react";
import { EaselLogo } from "../../easel-logo";
import { LandingMotion } from "../reveal";
import { SketchDefs } from "../sketch";
import { DesktopDownloads } from "./downloads";

const ROOT_ID = "mk";

const tint = (name: string) =>
  ({
    "--mk-tint": `var(--color-bg-${name})`,
    "--mk-tint-ink": `var(--callout-icon-${name})`,
  }) as CSSProperties;

const WHY: { icon: LucideIcon; tint: string; title: string; body: string }[] = [
  {
    icon: AppWindow,
    tint: "blue",
    title: "Tabs",
    body: "Pages, databases, chat and mail side by side. ⌘T, ⌘W and ⌘⇧T work the way you expect.",
  },
  {
    icon: PanelLeft,
    tint: "orange",
    title: "One sidebar",
    body: "Shared by every tab in the window, so it never reloads when you switch.",
  },
  {
    icon: Bell,
    tint: "pink",
    title: "Native notifications",
    body: "Mentions and DMs arrive as real notifications, with a badge on the dock or taskbar.",
  },
  {
    icon: Search,
    tint: "green",
    title: "Spotlight on a Mac",
    body: "Your pages show up in Spotlight. Pick one and it opens in a tab.",
  },
  {
    icon: WifiOff,
    tint: "gray",
    title: "Quick to open",
    body: "Tabs come back as you left them, and what you opened stays on hand when the connection drops.",
  },
  {
    icon: Keyboard,
    tint: "yellow",
    title: "Links that open it",
    body: "easel:// links from Raycast, Shortcuts or a script open pages, search or Easel Agent.",
  },
  {
    icon: RefreshCw,
    tint: "brown",
    title: "Updates itself",
    body: "New versions download quietly from Easel’s servers and install when you restart.",
  },
  {
    icon: Globe,
    tint: "red",
    title: "Any server",
    body: "Sign in to whichever Easel your team runs, self-hosted or not.",
  },
];

/** The download page at /download: Easel Desktop for the computer you're on. */
export function DownloadPage({
  release,
  initial,
  signedIn,
}: {
  release: DesktopReleaseFeed | null;
  initial: Platform;
  signedIn: boolean;
}) {
  const notes = release ? notesFrom(release.notes, { max: 8, maxChars: 140 }) : [];
  return (
    <div id={ROOT_ID} className="mk mk-dl">
      <SketchDefs />
      <LandingMotion rootId={ROOT_ID} />
      <span className="mk-top" data-mk-top aria-hidden />
      <a href="#main" className="mk-skip">
        Skip to content
      </a>

      <header className="mk-nav">
        <div className="mk-nav-inner">
          <a href="/" className="mk-brand" aria-label="Easel home">
            <EaselLogo className="mk-mark" />
            <span>Easel</span>
          </a>
          <nav aria-label="Sections" className="mk-nav-links">
            <a href="/#suite">Product</a>
            <a href="#why">Why desktop</a>
            {release ? <a href="#whats-new">What’s new</a> : null}
            {release ? <a href="#all">All downloads</a> : null}
          </nav>
          <a href={signedIn ? "/" : "/login"} className="mk-btn mk-btn-sm">
            {signedIn ? "Open Easel" : "Sign in"}
          </a>
        </div>
      </header>

      <main id="main">
        <DesktopDownloads release={release} initial={initial}>
          <section id="why" className="mk-band" aria-labelledby="mk-dl-why-title">
            <h2 id="mk-dl-why-title" className="mk-h2 mk-center" data-reveal>
              Made for working all day.
            </h2>
            <p className="mk-body mk-center mk-sub" data-reveal>
              The same Easel as the web, in a window of its own, with the parts a browser tab can’t
              give it.
            </p>
            <ul className="mk-grid" data-cols={4}>
              {WHY.map((x) => {
                const Icon = x.icon;
                return (
                  <li key={x.title} className="mk-tile" data-reveal style={tint(x.tint)}>
                    <span className="mk-tile-icon">
                      <Icon size={18} aria-hidden />
                    </span>
                    <h3 className="mk-h3">{x.title}</h3>
                    <p>{x.body}</p>
                  </li>
                );
              })}
            </ul>
          </section>

          {release ? (
            <section id="whats-new" className="mk-band" aria-labelledby="mk-dl-new-title">
              <div className="mk-dl-new" data-reveal>
                <p className="mk-eyebrow" style={tint("blue")}>
                  <span className="mk-eyebrow-icon">
                    <Sparkles size={16} aria-hidden />
                  </span>
                  Version {release.version}
                </p>
                <h2 id="mk-dl-new-title" className="mk-h2">
                  What’s new.
                </h2>
                {notes.length ? (
                  <ul className="mk-dl-notes">
                    {notes.map((n, i) => (
                      <li key={n} style={{ "--i": i } as CSSProperties}>
                        {n}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mk-body">Fixes and polish all round.</p>
                )}
              </div>
            </section>
          ) : null}
        </DesktopDownloads>

        <div className="mk-dl-end" />
      </main>

      <footer className="mk-footer">
        <div className="mk-footer-inner">
          <span className="mk-brand mk-brand-sm">
            <EaselLogo className="mk-mark" />
            <span>Easel</span>
          </span>
          <p>Easel Desktop is open source under the AGPL, like the rest of Easel.</p>
          <nav aria-label="Footer" className="mk-footer-links">
            <a href="/">Home</a>
            <a href="#why">Why desktop</a>
            <a href={signedIn ? "/" : "/login"}>{signedIn ? "Open Easel" : "Sign in"}</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
