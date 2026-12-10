"use client";

import {
  OS_NAMES,
  type Platform,
  archName,
  formatBytes,
  refinePlatform,
} from "@/lib/desktop-platform";
import {
  AppleLogo,
  ArrowRight,
  Check,
  Copy,
  Download,
  LinuxLogo,
  type LucideIcon,
  WindowsLogo,
} from "@/ui/icons";
import {
  type DesktopArch,
  type DesktopDownload,
  type DesktopOS,
  type DesktopReleaseFeed,
  pickDownload,
} from "@easel/desktop-bridge/releases";
import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { DesktopIllustration } from "../illustrations/desktop";

const LOGOS: Record<DesktopOS, LucideIcon> = {
  mac: AppleLogo,
  windows: WindowsLogo,
  linux: LinuxLogo,
};

const OSES: DesktopOS[] = ["mac", "windows", "linux"];
const KIND_LABEL: Record<DesktopDownload["kind"], string> = {
  dmg: "Disk image",
  zip: "Zip",
  exe: "Installer",
  appimage: "AppImage",
  deb: "Debian / Ubuntu",
};
const EXT: Record<DesktopDownload["kind"], string> = {
  dmg: ".dmg",
  zip: ".zip",
  exe: ".exe",
  appimage: ".AppImage",
  deb: ".deb",
};

const rise = (d: number) => ({ "--d": d }) as CSSProperties;

/** The desktop OS to show first: the visitor's own, or a Mac for phones and the unknown. */
const desktopOs = (p: Platform): DesktopOS =>
  p.os === "mac" || p.os === "windows" || p.os === "linux" ? p.os : "mac";

/**
 * The download page's living parts: the hero (button, platform switcher, the drawing that
 * follows them, and the steps once a download starts) and the full list of builds.
 *
 * The server's guess from the request headers renders first, so the right button is there from
 * the first byte; the browser then refines it (Apple silicon or Intel, Arm or x64), and the
 * button's small print settles quietly if it changes. Picking another platform redraws the
 * window in the drawing to match.
 */
export function DesktopDownloads({
  release,
  initial,
  children,
}: {
  release: DesktopReleaseFeed | null;
  initial: Platform;
  /** The page's other sections, between the hero and the full list of builds. */
  children?: ReactNode;
}) {
  const [platform, setPlatform] = useState<Platform>(initial);
  const [os, setOs] = useState<DesktopOS>(desktopOs(initial));
  const [arch, setArch] = useState<DesktopArch | null>(initial.arch);
  /** The visitor chose an OS or chip themselves; detection no longer moves anything. */
  const chose = useRef(false);
  const [started, setStarted] = useState<DesktopDownload | null>(null);
  const [burst, setBurst] = useState(0);

  useEffect(() => {
    let live = true;
    void refinePlatform(initial).then((p) => {
      if (!live) return;
      setPlatform(p);
      if (chose.current) return;
      setOs(desktopOs(p));
      setArch(p.arch);
    });
    return () => {
      live = false;
    };
  }, [initial]);

  const downloads = release?.downloads ?? [];
  const primary = pickDownload(downloads, os, arch);
  const isOwn = platform.os === os;
  const onPhone = platform.os === "ios" || platform.os === "android";
  const otherChip = primary
    ? pickDownload(downloads, os, primary.arch === "arm64" ? "x64" : "arm64")
    : null;
  const alternate = otherChip && otherChip.file !== primary?.file ? otherChip : null;
  const deb = os === "linux" ? pickDownload(downloads, "linux", arch, "deb") : null;

  const choose = (next: DesktopOS) => {
    chose.current = true;
    setOs(next);
    setArch(next === platform.os ? platform.arch : null);
    setStarted(null);
  };

  const begin = (download: DesktopDownload) => {
    setStarted(download);
    setBurst((n) => n + 1);
  };

  const Logo = LOGOS[os];
  const title = onPhone ? (
    <>
      Easel, on your <Scribble>desktop</Scribble>.
    </>
  ) : (
    <>
      Easel, on your <Scribble>{os === "mac" ? "Mac" : "desktop"}</Scribble>.
    </>
  );

  return (
    <>
      <section className="mk-dl-hero" aria-labelledby="mk-dl-title">
        <div className="mk-dl-copy">
          {release ? (
            <a href="#whats-new" className="mk-pill mk-rise">
              <span className="mk-pill-new">{release.version}</span>
              What’s new in Easel Desktop
              <ArrowRight size={13} aria-hidden />
            </a>
          ) : null}
          <h1 id="mk-dl-title" className="mk-h1 mk-dl-h1 mk-rise" style={rise(1)}>
            {title}
          </h1>
          <p className="mk-lede mk-rise" style={rise(2)}>
            Tabs, native notifications and a sidebar that stays put. It opens in a blink, keeps
            going when the Wi‑Fi doesn’t, and updates itself from Easel’s servers.
          </p>

          <div className="mk-dl-cta mk-rise" style={rise(3)}>
            {primary ? (
              <>
                {onPhone ? (
                  <p className="mk-dl-phone">
                    Easel Desktop is for Mac, Windows and Linux. Open this page on your computer, or
                    pick one below.
                  </p>
                ) : null}
                <div className="mk-dl-button-row">
                  <a
                    href={primary.url}
                    download
                    className="mk-btn mk-btn-lg mk-dl-button"
                    data-started={started?.file === primary.file || undefined}
                    onClick={() => begin(primary)}
                  >
                    <span className="mk-dl-button-icon" aria-hidden>
                      <Logo size={18} />
                    </span>
                    <span key={`${os}-${started?.file === primary.file}`} className="mk-dl-swap">
                      {started?.file === primary.file
                        ? "Downloading…"
                        : `Download for ${OS_NAMES[os]}`}
                    </span>
                    <Download size={16} aria-hidden className="mk-dl-button-arrow" />
                    {burst ? <Burst key={burst} /> : null}
                  </a>
                </div>
                <p className="mk-dl-fine" aria-live="polite">
                  <span key={primary.file} className="mk-dl-swap">
                    {archName(primary.os, primary.arch)} · {formatBytes(primary.size)} ·{" "}
                    {EXT[primary.kind]}
                    {release ? ` · v${release.version}` : ""}
                  </span>
                  {alternate ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="mk-dl-link"
                        onClick={() => {
                          chose.current = true;
                          setArch(alternate.arch);
                          setStarted(null);
                        }}
                      >
                        {os === "mac"
                          ? alternate.arch === "x64"
                            ? "Intel Mac?"
                            : "Apple silicon?"
                          : `${archName(os, alternate.arch)} instead?`}
                      </button>
                    </>
                  ) : null}
                </p>
              </>
            ) : (
              <p className="mk-dl-soon">
                {release
                  ? `There’s no ${OS_NAMES[os]} build of ${release.version} yet.`
                  : "The first release is on its way. Check back soon."}
              </p>
            )}

            <div className="mk-dl-switch" role="group" aria-label="Platform">
              {OSES.map((o) => {
                const Icon = LOGOS[o];
                return (
                  <button key={o} type="button" aria-pressed={o === os} onClick={() => choose(o)}>
                    <Icon size={14} aria-hidden />
                    {OS_NAMES[o]}
                    {o === platform.os ? <span className="mk-dl-you">You</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="mk-dl-art-wrap mk-rise" style={rise(2)} data-live>
          <DesktopIllustration className="mk-art" os={os} done={Boolean(started)} />
        </div>
      </section>

      {started ? (
        <NextSteps
          download={started}
          deb={deb}
          unsignedMac={release?.unsignedMac ?? false}
          chromeos={Boolean(platform.chromeos && isOwn)}
        />
      ) : null}

      {children}

      {release && downloads.length ? (
        <section id="all" className="mk-band mk-dl-all" aria-labelledby="mk-dl-all-title">
          <h2 id="mk-dl-all-title" className="mk-h2 mk-center" data-reveal>
            Every build.
          </h2>
          <p className="mk-body mk-center mk-sub" data-reveal>
            Version {release.version}, released {formatDate(release.publishedAt)}. Each file’s
            SHA-256 is there to check against what you downloaded.
          </p>
          <ul className="mk-dl-cards">
            {OSES.map((o) => {
              const files = downloads.filter((d) => d.os === o && d.kind !== "zip");
              if (!files.length) return null;
              const Icon = LOGOS[o];
              return (
                <li key={o} className="mk-dl-card" data-reveal data-current={o === os || undefined}>
                  <div className="mk-dl-card-head">
                    <span className="mk-dl-card-icon">
                      <Icon size={20} aria-hidden />
                    </span>
                    <h3 className="mk-h3">{OS_NAMES[o]}</h3>
                    {o === platform.os ? <span className="mk-dl-you">Your computer</span> : null}
                  </div>
                  <ul className="mk-dl-files">
                    {files.map((f) => (
                      <li key={f.file}>
                        <a
                          href={f.url}
                          download
                          className="mk-dl-file"
                          onClick={() => {
                            chose.current = true;
                            setOs(f.os);
                            setArch(f.arch);
                            begin(f);
                          }}
                        >
                          <span className="mk-dl-file-name">
                            {archName(f.os, f.arch)}
                            <span className="mk-dl-file-kind">
                              {KIND_LABEL[f.kind]} · {formatBytes(f.size)}
                            </span>
                          </span>
                          <Download size={16} aria-hidden className="mk-dl-file-go" />
                        </a>
                        {f.sha256 ? <CopyHash hash={f.sha256} file={f.file} /> : null}
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** A hand-drawn marker stroke under a word, drawn on as the heading arrives. */
function Scribble({ children }: { children: ReactNode }) {
  return (
    <span className="mk-dl-scribble">
      {children}
      <svg viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden focusable="false">
        <path
          pathLength={1}
          d="M4 13c40-7 90-9 128-7 22 1 40 3 62 6M30 17c40-4 90-5 140-2"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

/** Little sparkles thrown off the button when a download starts (CSS only; still with reduced motion). */
function Burst() {
  return (
    <span className="mk-dl-burst" aria-hidden>
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} style={{ "--k": i } as CSSProperties} />
      ))}
    </span>
  );
}

function CopyHash({ hash, file }: { hash: string; file: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      className="mk-dl-hash"
      title={hash}
      aria-label={`Copy the SHA-256 of ${file}`}
      onClick={() => {
        void navigator.clipboard?.writeText(hash).then(
          () => setCopied(true),
          () => {},
        );
      }}
    >
      {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
      <span>{copied ? "Copied" : `SHA-256 ${hash.slice(0, 10)}…`}</span>
    </button>
  );
}

function Command({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className="mk-dl-cmd">
      <code>{children}</code>
      <button
        type="button"
        aria-label="Copy command"
        onClick={() =>
          void navigator.clipboard?.writeText(children).then(
            () => setCopied(true),
            () => {},
          )
        }
      >
        {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      </button>
    </span>
  );
}

/** What to do with the file once it's downloaded, for its platform. */
function NextSteps({
  download,
  deb,
  unsignedMac,
  chromeos,
}: {
  download: DesktopDownload;
  deb: DesktopDownload | null;
  unsignedMac: boolean;
  chromeos: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  const id = useId();
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  const steps: { id: string; body: ReactNode }[] = [];
  const step = (id: string, body: ReactNode) => steps.push({ id, body });
  if (download.os === "mac" && download.kind === "dmg") {
    step(
      "open",
      <>
        Open <b>{download.file}</b> from your Downloads.
      </>,
    );
    step(
      "drag",
      <>
        Drag <b>Easel</b> into <b>Applications</b>.
      </>,
    );
    step(
      "launch",
      unsignedMac ? (
        <>
          Open Easel. The first time, macOS can’t tell who made it: choose <b>Done</b>, then{" "}
          <b>Open Anyway</b> under System Settings → Privacy &amp; Security. Or run{" "}
          <Command>xattr -dr com.apple.quarantine /Applications/Easel.app</Command>
        </>
      ) : (
        "Open Easel and sign in to your workspace."
      ),
    );
  } else if (download.os === "windows") {
    step(
      "run",
      <>
        Run <b>{download.file}</b> from your Downloads.
      </>,
    );
    step(
      "smartscreen",
      <>
        If SmartScreen steps in, choose <b>More info</b>, then <b>Run anyway</b>.
      </>,
    );
    step("install", "Pick where to install it, and Easel opens when it’s done.");
  } else if (download.kind === "deb") {
    step(
      "install",
      <>
        Install it: <Command>{`sudo apt install ./${download.file}`}</Command>
      </>,
    );
    step("open", "Open Easel from your apps and sign in to your workspace.");
  } else {
    step(
      "chmod",
      <>
        Make it runnable: <Command>{`chmod +x ${download.file}`}</Command>
      </>,
    );
    step("run", "Double-click it, or run it from a terminal. It keeps itself up to date.");
    if (deb) {
      step(
        "deb",
        <>
          On Debian or Ubuntu, you can install the{" "}
          <a href={deb.url} download className="mk-dl-link">
            .deb package
          </a>{" "}
          instead.
        </>,
      );
    }
  }

  return (
    <section
      ref={ref}
      tabIndex={-1}
      className="mk-dl-steps"
      aria-labelledby={`${id}-title`}
      aria-live="polite"
    >
      <div className="mk-dl-steps-card">
        <span className="mk-dl-steps-badge" aria-hidden>
          <Check size={18} />
        </span>
        <div>
          <h2 id={`${id}-title`} className="mk-h3 mk-dl-steps-title">
            Your download has started.{" "}
            <a href={download.url} download className="mk-dl-link">
              Try again
            </a>
          </h2>
          {chromeos ? (
            <p className="mk-dl-steps-note">
              On a Chromebook, turn on Linux under Settings → About ChromeOS → Developers first.
            </p>
          ) : null}
          <ol className="mk-dl-steps-list">
            {steps.map((s, i) => (
              <li key={s.id} style={{ "--i": i } as CSSProperties}>
                {s.body}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "recently";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
