import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  CircleAlert,
  Database,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Hash,
  KeyRound,
  Mail,
  Ticket,
  User,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChromeState, ServerInfo, SignInError } from "../../shared/ipc";
import { EASEL_CANVAS, EASEL_LEGS, EASEL_SMILE, EaselMark } from "./EaselMark";
import { api } from "./state";

type Step = { kind: "server" } | { kind: "signin" } | { kind: "invite"; path: string };

/** Shown when a sign-in call fails outright (the bridge rejects), rather than answering. */
const GENERIC_ERROR: SignInError = {
  title: "Something went wrong",
  message: "Try again.",
};

/**
 * Signing in: pick the Easel server (people self-host, so there's no one address), then
 * Discord or a username and password, as on the web. An invite link pasted as the address
 * goes straight to joining. The left half is a little scene that draws itself.
 */
export function Login({ state }: { state: ChromeState }) {
  const [step, setStep] = useState<Step>(state.server ? { kind: "signin" } : { kind: "server" });

  // Signing out of the server you were on, or "Use another server", resets the step.
  useEffect(() => {
    if (!state.server && step.kind !== "server") setStep({ kind: "server" });
  }, [state.server]);

  return (
    <div className="login">
      <div className="login-drag" />
      <Scene />
      <main className="login-panel">
        <div className="login-card">
          <div className="login-mark">
            <EaselMark size={30} />
          </div>
          {state.adding ? (
            <button
              type="button"
              className="btn-link login-back"
              onClick={() => api().cancelAddAccount()}
            >
              <ArrowLeft size={14} /> Back to {state.user?.name || "your account"}
            </button>
          ) : null}
          {step.kind === "server" ? (
            <ServerStep
              state={state}
              onNext={(invite) =>
                setStep(invite ? { kind: "invite", path: invite } : { kind: "signin" })
              }
            />
          ) : step.kind === "invite" && state.server ? (
            <InviteStep
              server={state.server}
              path={step.path}
              onSignIn={() => setStep({ kind: "signin" })}
            />
          ) : state.server ? (
            <SignInStep server={state.server} />
          ) : null}
          <p className="login-foot">
            Easel Desktop {state.appVersion}. Your workspace stays on your Easel server; this app
            keeps a local copy of what you open so it loads fast and works through a dropped
            connection.
          </p>
        </div>
      </main>
    </div>
  );
}

// ----- Steps -------------------------------------------------------------------------------

function ServerStep({
  state,
  onNext,
}: {
  state: ChromeState;
  onNext: (invite: string | null) => void;
}) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SignInError | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  const connect = async (value: string) => {
    if (!value.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api().checkServer(value);
      if (result.ok) onNext(result.invite);
      else {
        setError(result.error);
        input.current?.focus();
      }
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="step">
      <h1>{state.adding ? "Add an account" : "Welcome to Easel"}</h1>
      <p className="login-sub">Enter your workspace’s address, or paste an invite link.</p>
      {error ? <Notice error={error} /> : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void connect(address);
        }}
      >
        <div className="field">
          <label htmlFor="server">Server address</label>
          <div className="input" data-invalid={!!error}>
            <Globe size={15} />
            <input
              id="server"
              ref={input}
              autoFocus
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="easel.example.com"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>
        </div>
        <button
          type="submit"
          className="btn btn-primary btn-block"
          disabled={busy || !address.trim()}
        >
          {busy ? <span className="spinner" /> : null}
          {busy ? "Connecting…" : "Continue"}
          {busy ? null : <ArrowRight size={15} />}
        </button>
      </form>

      {state.recentServers.length ? (
        <div className="recent">
          <div className="recent-label">Recent</div>
          {state.recentServers.map((server) => (
            <RecentServer
              key={server.url}
              server={server}
              disabled={busy}
              onPick={() => void connect(server.url)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RecentServer({
  server,
  disabled,
  onPick,
}: {
  server: ServerInfo;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <div
      className="recent-row"
      role="button"
      tabIndex={0}
      onClick={disabled ? undefined : onPick}
      onKeyDown={(e) => {
        // Keys from the row's own Forget button belong to that button.
        if (e.target !== e.currentTarget || disabled) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick();
        }
      }}
    >
      <ServerGlyph host={server.host} />
      <span className="server-chip-host">
        {server.host}
        <small>{server.url.startsWith("https:") ? "Secure connection" : "Local server"}</small>
      </span>
      <button
        type="button"
        className="tab-close"
        aria-label={`Forget ${server.host}`}
        title="Forget"
        onClick={(e) => {
          e.stopPropagation();
          void api().forgetServer(server.url);
        }}
      >
        <X size={13} />
      </button>
    </div>
  );
}

function SignInStep({ server }: { server: ServerInfo }) {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState<"discord" | "password" | null>(null);
  const [error, setError] = useState<SignInError | null>(null);

  const finish = (result: { ok: true } | { ok: false; error: SignInError }) => {
    setBusy(null);
    // A closed sign-in window comes back with an empty error: nothing to say.
    if (!result.ok && result.error.title) setError(result.error);
  };

  return (
    <div className="step">
      <h1>Sign in</h1>
      <p className="login-sub">Use your Easel web account.</p>
      <ServerChip server={server} />
      {error ? <Notice error={error} /> : null}

      <button
        type="button"
        className="btn btn-discord btn-block"
        disabled={!!busy}
        onClick={async () => {
          setBusy("discord");
          setError(null);
          try {
            finish(await api().signInWithDiscord());
          } catch {
            finish({ ok: false, error: GENERIC_ERROR });
          }
        }}
      >
        {busy === "discord" ? <span className="spinner" /> : <DiscordLogo />}
        {busy === "discord" ? "Waiting for Discord…" : "Continue with Discord"}
      </button>

      <div className="divider">or</div>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!login || !password) return;
          setBusy("password");
          setError(null);
          try {
            finish(await api().signInWithPassword(login, password));
          } catch {
            finish({ ok: false, error: GENERIC_ERROR });
          }
        }}
      >
        <div className="field">
          <label htmlFor="login">Username</label>
          <div className="input" data-invalid={error?.title.startsWith("Wrong")}>
            <User size={15} />
            <input
              id="login"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={32}
              value={login}
              onChange={(e) => setLogin(e.target.value)}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <div className="input" data-invalid={error?.title.startsWith("Wrong")}>
            <KeyRound size={15} />
            <input
              id="password"
              type={reveal ? "text" : "password"}
              autoComplete="current-password"
              maxLength={256}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="tab-close"
              style={{ opacity: 1 }}
              aria-label={reveal ? "Hide password" : "Show password"}
              onClick={() => setReveal((v) => !v)}
            >
              {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        </div>
        <button
          type="submit"
          className="btn btn-quiet btn-block"
          disabled={!!busy || !login || !password}
          style={{ marginTop: 4 }}
        >
          {busy === "password" ? <span className="spinner" /> : null}
          {busy === "password" ? "Signing in…" : "Sign in with password"}
        </button>
      </form>
    </div>
  );
}

function InviteStep({
  server,
  path,
  onSignIn,
}: {
  server: ServerInfo;
  path: string;
  onSignIn: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SignInError | null>(null);
  return (
    <div className="step">
      <h1>You’re invited</h1>
      <p className="login-sub">
        Accepting opens a small window. Join there and you’ll land back here.
      </p>
      <ServerChip server={server} />
      {error ? <Notice error={error} /> : null}
      <button
        type="button"
        className="btn btn-primary btn-block"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const result = await api().joinWithInvite(path);
            if (!result.ok && result.error.title) setError(result.error);
          } catch {
            setError(GENERIC_ERROR);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <span className="spinner" /> : <Ticket size={15} />}
        {busy ? "Waiting for you to join…" : "Accept invite"}
      </button>
      <p style={{ textAlign: "center", marginTop: 16 }}>
        <button type="button" className="btn-link" onClick={onSignIn}>
          I already have an account
        </button>
      </p>
    </div>
  );
}

// ----- Bits --------------------------------------------------------------------------------

function ServerChip({ server }: { server: ServerInfo }) {
  return (
    <div className="server-chip">
      <ServerGlyph host={server.host} />
      <span className="server-chip-host">
        {server.host}
        <small>Easel server</small>
      </span>
      <button type="button" className="btn-link" onClick={() => void api().clearServer()}>
        Change
      </button>
    </div>
  );
}

const GLYPH_TINTS = ["blue", "pink", "green", "orange", "purple", "yellow"] as const;

function ServerGlyph({ host }: { host: string }) {
  const name = host.replace(/^(www|app|easel)\./, "");
  let hash = 0;
  for (const c of host) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  const tint = GLYPH_TINTS[hash % GLYPH_TINTS.length];
  return (
    <span
      className="server-glyph"
      style={{
        background: `var(--chip-${tint})`,
        color: `var(--ink-${tint === "yellow" ? "orange" : tint})`,
      }}
    >
      {name.charAt(0)}
    </span>
  );
}

function Notice({ error }: { error: SignInError }) {
  return (
    <div className="notice" role="alert" key={error.title + error.message}>
      <CircleAlert size={16} style={{ color: "var(--danger)", flexShrink: 0, marginTop: 1 }} />
      <div>
        <strong>{error.title}</strong>
        {error.message ? <span>{error.message}</span> : null}
      </div>
    </div>
  );
}

function DiscordLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.49 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-1.99a.08.08 0 0 0-.04-.1 13.1 13.1 0 0 1-1.87-.9.08.08 0 0 1 0-.12l.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.07 0a.07.07 0 0 1 .08.01l.37.29a.08.08 0 0 1 0 .13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.78 1.36 1.23 1.99a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6-3.03.08.08 0 0 0 .03-.05c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.15-1.08-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z" />
    </svg>
  );
}

// ----- The scene ---------------------------------------------------------------------------

const FLOATERS = [
  {
    icon: FileText,
    label: "Q4 priorities",
    note: "Edited just now",
    tint: "orange",
    x: "6%",
    y: "12%",
    depth: 14,
    delay: 900,
  },
  {
    icon: Database,
    label: "Launch tracker",
    note: "12 tasks · 3 due today",
    tint: "blue",
    x: "63%",
    y: "8%",
    depth: 22,
    delay: 1100,
  },
  {
    icon: AtSign,
    label: "Maya mentioned you",
    note: "#design · “can you take a look?”",
    tint: "pink",
    x: "50%",
    y: "61%",
    depth: 18,
    delay: 1300,
  },
  {
    icon: Hash,
    label: "#launch-room",
    note: "4 new messages",
    tint: "green",
    x: "5%",
    y: "47%",
    depth: 10,
    delay: 1500,
  },
  {
    icon: Mail,
    label: "Re: Pricing question",
    note: "Mail · 2 minutes ago",
    tint: "purple",
    x: "68%",
    y: "33%",
    depth: 26,
    delay: 1700,
  },
] as const;

function Scene() {
  const ref = useRef<HTMLDivElement | null>(null);

  // A little parallax: the pieces lean towards the pointer, each by its own depth.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--px", ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
      el.style.setProperty("--py", ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  return (
    <aside className="login-stage" ref={ref} aria-hidden>
      <div className="aurora">
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="scene">
        <svg className="scene-easel" viewBox="0 0 48 48" fill="none">
          <g stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            <path d={EASEL_LEGS} />
            <path d={EASEL_CANVAS} fill="var(--page-bg)" />
            <path d={EASEL_SMILE} />
          </g>
          <g fill="currentColor">
            <ellipse cx={19.3} cy={20.7} rx={1.5} ry={1.85} />
            <ellipse cx={28.7} cy={20.7} rx={1.5} ry={1.85} />
          </g>
        </svg>
        {FLOATERS.map(({ icon: Icon, label, note, tint, x, y, depth, delay }) => (
          <div
            key={label}
            className="floater"
            style={
              {
                left: x,
                top: y,
                "--depth": depth,
                "--delay": `${delay}ms`,
              } as React.CSSProperties
            }
          >
            <span
              className="floater-icon"
              style={{ background: `var(--chip-${tint})`, color: `var(--ink-${tint})` }}
            >
              <Icon size={15} />
            </span>
            <span>
              {label}
              <small>{note}</small>
            </span>
          </div>
        ))}
      </div>
      <div className="stage-copy">
        <h2>Your workspace, in its own window.</h2>
        <p>Tabs for pages, a notification the moment someone needs you, and a quick start.</p>
      </div>
    </aside>
  );
}
