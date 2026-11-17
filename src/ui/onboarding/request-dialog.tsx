"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import { slugify } from "@/lib/ids";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { AlertCircle, ArrowUpRight, Check, CheckCircle2, Clock, Loader2 } from "@/ui/icons";
import { Input, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useId, useRef, useState } from "react";
import {
  type MyRequest,
  REQUEST_WORKSPACE_EVENT,
  patchTenancyStatus,
  refreshTenancyStatus,
} from "./tenancy-status";
import { WorkspaceIcon } from "./workspace-icon";

const RESERVED = [
  "admin",
  "api",
  "w",
  "p",
  "f",
  "login",
  "welcome",
  "invite",
  "settings",
  "auth",
  "join",
];
const SLUG = /^[a-z0-9-]{3,40}$/;

export const suggestSlug = (name: string): string => {
  const base = slugify(name).slice(0, 40).replace(/-+$/, "");
  return base.length >= 3 && base !== "untitled" && !RESERVED.includes(base) ? base : "";
};

/** Instant feedback before the server is asked; null when the format is fine. */
function formatProblem(slug: string): string | null {
  if (!slug) return null;
  if (!SLUG.test(slug)) return "Use 3 to 40 lowercase letters, numbers or hyphens.";
  if (RESERVED.includes(slug)) return "That address is reserved.";
  return null;
}

type Guild = {
  id: string;
  name: string;
  icon: string | null;
  state: "has_workspace" | "needs_bot" | "ready" | "pending";
  workspaceSlug: string | null;
  isMember: boolean;
  botUrl: string;
};

type SlugState =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "free" }
  | { state: "taken"; message: string };

const errorMessage = (e: unknown): string =>
  e instanceof ApiError ? e.message : "Couldn’t reach Easel. Check your connection and try again.";

const LABEL = "mb-1.5 block text-[13px] font-medium";

type Done =
  | { kind: "ready"; name: string; slug: string }
  | { kind: "sent"; name: string; slug: string };

/**
 * Asking for a new workspace, without leaving the app: a name, an address that is checked as it
 * is typed, and an optional note, for a workspace on its own or for a Discord server.
 */
export function RequestWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const { toast } = useToast();
  const [mode, setMode] = useState<"plain" | "discord">("plain");
  const [guilds, setGuilds] = useState<Guild[] | null | undefined>(undefined);
  const [discord, setDiscord] = useState(false);
  const [guild, setGuild] = useState<Guild | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const [message, setMessage] = useState("");
  const [slugState, setSlugState] = useState<SlugState>({ state: "idle" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const slugRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setMode("plain");
    setGuild(null);
    setName("");
    setSlug("");
    setTouched(false);
    setMessage("");
    setSlugState({ state: "idle" });
    setError(null);
    setDone(null);
  };

  const loadGuilds = () =>
    apiGet<{ discord: boolean; guilds: Guild[] | null }>("/api/onboarding/guilds")
      .then((res) => {
        setDiscord(res.discord);
        setGuilds(res.guilds);
      })
      .catch(() => setGuilds(null));

  useEffect(() => {
    if (!open) return;
    void loadGuilds();
  }, [open]);

  const problem = formatProblem(slug);

  // The address is checked against the server once typing settles.
  useEffect(() => {
    if (!slug || problem) {
      setSlugState({ state: "idle" });
      return;
    }
    setSlugState({ state: "checking" });
    let live = true;
    const timer = setTimeout(() => {
      apiGet<{ available: boolean; message?: string }>(
        `/api/onboarding/slug?slug=${encodeURIComponent(slug)}`,
      )
        .then((res) => {
          if (!live) return;
          setSlugState(
            res.available
              ? { state: "free" }
              : { state: "taken", message: res.message ?? "That address is taken." },
          );
        })
        .catch(() => live && setSlugState({ state: "idle" }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [slug, problem]);

  const changeName = (value: string) => {
    setName(value);
    if (!touched) setSlug(suggestSlug(value));
  };

  const pickGuild = (g: Guild) => {
    setGuild(g);
    setName(g.name);
    setTouched(false);
    setSlug(suggestSlug(g.name));
  };

  const recheck = async (g: Guild) => {
    setChecking(g.id);
    try {
      const res = await apiPost<{ present: boolean }>("/api/onboarding/bot-check", {
        guildId: g.id,
      });
      if (!res.present)
        toast("The bot isn’t in that server yet. Add it, then check again.", { tone: "error" });
      await loadGuilds();
    } catch (e) {
      toast(errorMessage(e), { tone: "error" });
    } finally {
      setChecking(null);
    }
  };

  const hint =
    problem ??
    (slugState.state === "taken"
      ? slugState.message
      : slugState.state === "free"
        ? `Available: people will open it at /w/${slug}`
        : slugState.state === "checking"
          ? "Checking…"
          : "Lowercase letters, numbers and hyphens. You can’t change it later yourself.");
  const bad = !!problem || slugState.state === "taken";
  const ready = name.trim().length > 0 && !!slug && !bad && (mode === "plain" || !!guild);

  const submit = async () => {
    if (!ready) {
      if (!slug || bad) slugRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await apiPost<{
        request: { id: string; status: string; createdAt: string; guildName: string | null };
        workspace: { slug: string; name: string } | null;
      }>("/api/onboarding/requests", {
        guildId: mode === "discord" ? (guild?.id ?? null) : null,
        name: name.trim(),
        slug,
        message: message.trim() || null,
      });
      const pending: MyRequest = {
        id: res.request.id,
        name: name.trim(),
        slug,
        guildName: res.request.guildName,
        status: res.workspace ? "approved" : "pending",
        reviewNote: null,
        createdAt: res.request.createdAt,
        reviewedAt: null,
        workspace: null,
      };
      patchTenancyStatus((s) => ({ ...s, requests: [pending, ...s.requests] }));
      void refreshTenancyStatus();
      setDone(
        res.workspace
          ? { kind: "ready", name: res.workspace.name, slug: res.workspace.slug }
          : { kind: "sent", name: name.trim(), slug },
      );
    } catch (e) {
      const details = e instanceof ApiError ? (e.details as { reason?: string } | null) : null;
      if (details?.reason === "slug_taken") {
        setSlugState({ state: "taken", message: errorMessage(e) });
        slugRef.current?.focus();
      } else setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const change = (next: boolean) => {
    onOpenChange(next);
    if (!next) setTimeout(reset, 200);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent maxWidth={480} aria-describedby={undefined}>
        {done ? (
          <DoneView done={done} onClose={() => change(false)} />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <DialogHeader
              title="Request a workspace"
              description="A platform admin approves new workspaces. You become the owner."
            />
            <DialogBody className="flex flex-col gap-4">
              {discord ? (
                <div
                  role="radiogroup"
                  aria-label="Kind of workspace"
                  className="grid grid-cols-2 gap-1 rounded-[8px] bg-[var(--bg-hover)] p-1"
                >
                  {(
                    [
                      ["plain", "Invite links"],
                      ["discord", "Discord server"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={mode === value}
                      onClick={() => {
                        setMode(value);
                        setError(null);
                        if (value === "plain" && guild) {
                          setGuild(null);
                        }
                      }}
                      className={cn(
                        "easel-hover h-8 rounded-[6px] text-[13px] font-medium outline-none focus-visible:shadow-[var(--shadow-focus)]",
                        mode === value
                          ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}

              {mode === "discord" ? (
                <GuildPicker
                  guilds={guilds}
                  selected={guild?.id ?? null}
                  checking={checking}
                  onPick={pickGuild}
                  onRecheck={(g) => void recheck(g)}
                />
              ) : (
                <p className="text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
                  People join with invite links you create, so nobody needs Discord.
                </p>
              )}

              {mode === "plain" || guild ? (
                <>
                  <div>
                    <label htmlFor={`${id}-name`} className={LABEL}>
                      Name
                    </label>
                    <Input
                      id={`${id}-name`}
                      value={name}
                      maxLength={80}
                      required
                      autoFocus={mode === "plain"}
                      autoComplete="organization"
                      placeholder="Acme Studio"
                      onChange={(e) => changeName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor={`${id}-slug`} className={LABEL}>
                      Address
                    </label>
                    <div className="flex items-center gap-1.5">
                      <span
                        aria-hidden
                        className="shrink-0 text-[14px] text-[var(--text-secondary)]"
                      >
                        /w/
                      </span>
                      <div className="relative min-w-0 flex-1">
                        <Input
                          ref={slugRef}
                          id={`${id}-slug`}
                          value={slug}
                          maxLength={40}
                          required
                          autoComplete="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder="acme-studio"
                          aria-invalid={bad || undefined}
                          aria-describedby={`${id}-slug-hint`}
                          className="pr-8"
                          onChange={(e) => {
                            setTouched(true);
                            setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"));
                          }}
                        />
                        <span
                          aria-hidden
                          className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
                        >
                          {slugState.state === "checking" ? (
                            <Loader2 size={14} className="easel-spin text-[var(--text-tertiary)]" />
                          ) : slugState.state === "free" ? (
                            <Check size={14} className="text-[var(--color-text-green)]" />
                          ) : bad ? (
                            <AlertCircle size={14} className="text-[var(--danger-text)]" />
                          ) : null}
                        </span>
                      </div>
                    </div>
                    <p
                      id={`${id}-slug-hint`}
                      aria-live="polite"
                      className={cn(
                        "mt-1.5 text-[12px] leading-[16px]",
                        bad ? "text-[var(--danger-text)]" : "text-[var(--text-secondary)]",
                      )}
                    >
                      {hint}
                    </p>
                  </div>
                  <div>
                    <label htmlFor={`${id}-note`} className={LABEL}>
                      What it’s for{" "}
                      <span className="font-normal text-[var(--text-secondary)]">(optional)</span>
                    </label>
                    <Textarea
                      id={`${id}-note`}
                      rows={3}
                      maxLength={500}
                      placeholder="Who will use it, and for what. It helps the review."
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                    />
                  </div>
                </>
              ) : null}
              {error ? (
                <p
                  role="alert"
                  className="rounded-[6px] bg-[var(--color-bg-red)] px-3 py-2 text-[13px] leading-[18px] text-[var(--danger-text)]"
                >
                  {error}
                </p>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button variant="subtle" disabled={saving} onClick={() => change(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving} disabled={!ready && !saving}>
                Send request
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DoneView({ done, onClose }: { done: Done; onClose: () => void }) {
  return (
    <>
      <DialogHeader title={done.kind === "ready" ? "Your workspace is ready" : "Request sent"} />
      <DialogBody>
        <div className="easel-arrive flex flex-col items-center gap-3 py-4 text-center">
          <span
            aria-hidden
            className={cn(
              "easel-conjure flex h-10 w-10 items-center justify-center rounded-[8px]",
              done.kind === "ready"
                ? "bg-[var(--color-bg-green)] text-[var(--color-text-green)]"
                : "bg-[var(--accent-bg)] text-[var(--accent)]",
            )}
          >
            {done.kind === "ready" ? <CheckCircle2 size={20} /> : <Clock size={20} />}
          </span>
          <div className="text-[16px] font-semibold leading-6 tracking-[-0.01em] [overflow-wrap:anywhere]">
            {done.name}
          </div>
          <p className="max-w-[340px] text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {done.kind === "ready"
              ? `It’s at /w/${done.slug}, and you’re its owner. Invite people from Settings once you’re in.`
              : "A platform admin will review it. You’ll get a notification here when it’s approved or declined. Until then you can withdraw it."}
          </p>
        </div>
      </DialogBody>
      <DialogFooter>
        {done.kind === "ready" ? (
          <>
            <Button variant="subtle" onClick={onClose}>
              Later
            </Button>
            <Button
              variant="primary"
              onClick={() => window.location.assign(workspacePath(done.slug))}
            >
              Open workspace
              <ArrowUpRight size={14} aria-hidden />
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

function GuildPicker({
  guilds,
  selected,
  checking,
  onPick,
  onRecheck,
}: {
  guilds: Guild[] | null | undefined;
  selected: string | null;
  checking: string | null;
  onPick: (g: Guild) => void;
  onRecheck: (g: Guild) => void;
}) {
  if (guilds === undefined)
    return (
      <div className="flex items-center gap-2 py-3 text-[13px] text-[var(--text-secondary)]">
        <Loader2 size={14} className="easel-spin" aria-hidden /> Loading your servers…
      </div>
    );
  if (guilds === null)
    return (
      <p className="rounded-[8px] bg-[var(--bg-hover)] px-3 py-2.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
        Easel couldn’t read your Discord servers.{" "}
        <a
          href={`/auth/discord?redirect=${encodeURIComponent(typeof location === "undefined" ? "/welcome" : location.pathname)}`}
          className="font-medium text-[var(--accent-text)] underline-offset-2 hover:underline"
        >
          Sign in with Discord again
        </a>{" "}
        to refresh the list.
      </p>
    );
  if (!guilds.length)
    return (
      <p className="rounded-[8px] bg-[var(--bg-hover)] px-3 py-2.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
        You don’t own or manage any Discord servers. Choose “Invite links” instead.
      </p>
    );
  return (
    <div>
      <p className="mb-2 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
        Server members sign in with Discord and their roles sync. Add the Easel bot first.
      </p>
      <div
        role="radiogroup"
        aria-label="Discord server"
        className="easel-scroll max-h-[220px] overflow-y-auto rounded-[8px] border border-[var(--border)]"
      >
        {guilds.map((g) => {
          const pickable = g.state === "ready";
          const active = selected === g.id;
          return (
            <div
              key={g.id}
              className={cn(
                "flex min-h-[44px] items-center gap-2.5 border-b border-[var(--border)] px-2.5 py-1.5 last:border-b-0",
                active && "bg-[var(--accent-bg)]",
              )}
            >
              <WorkspaceIcon name={g.name} iconFileId={null} guildIcon={g.icon} size={24} />
              {pickable ? (
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onPick(g)}
                  className="min-w-0 flex-1 truncate rounded-[4px] text-left text-[14px] font-medium outline-none focus-visible:shadow-[var(--shadow-focus)]"
                >
                  {g.name}
                </button>
              ) : (
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{g.name}</span>
              )}
              {g.state === "ready" ? (
                active ? (
                  <Check size={16} className="shrink-0 text-[var(--accent)]" aria-hidden />
                ) : (
                  <Button size="xs" variant="outline" onClick={() => onPick(g)} tabIndex={-1}>
                    Choose
                  </Button>
                )
              ) : g.state === "needs_bot" ? (
                <span className="flex shrink-0 items-center gap-1">
                  <Button asChild size="xs" variant="outline">
                    <a href={g.botUrl} target="_blank" rel="noreferrer">
                      Add the bot
                    </a>
                  </Button>
                  <Button
                    size="xs"
                    variant="subtle"
                    loading={checking === g.id}
                    onClick={() => onRecheck(g)}
                  >
                    Check again
                  </Button>
                </span>
              ) : g.state === "pending" ? (
                <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
                  Request pending
                </span>
              ) : g.isMember && g.workspaceSlug ? (
                <Button asChild size="xs" variant="subtle">
                  <a href={workspacePath(g.workspaceSlug)}>Open</a>
                </Button>
              ) : (
                <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
                  Already on Easel
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A request's details from the switcher, with Withdraw while it waits. */
export function RequestDetailsDialog({
  request,
  onOpenChange,
}: {
  request: MyRequest | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const withdraw = async () => {
    if (!request) return;
    setBusy(true);
    try {
      await apiPost(`/api/onboarding/requests/${request.id}/withdraw`);
      patchTenancyStatus((s) => ({
        ...s,
        requests: s.requests.filter((r) => r.id !== request.id),
      }));
      toast("Request withdrawn");
      onOpenChange(false);
    } catch (e) {
      toast(errorMessage(e), { tone: "error" });
    } finally {
      setBusy(false);
      void refreshTenancyStatus();
    }
  };
  return (
    <Dialog open={!!request} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={420} aria-describedby={undefined}>
        {request ? (
          <>
            <DialogHeader title={request.name} />
            <DialogBody className="flex flex-col gap-2 text-[14px]">
              <Row label="Address">/w/{request.slug}</Row>
              <Row label="Discord server">{request.guildName ?? "None, invite links only"}</Row>
              <Row label="Sent">{relativeTime(request.createdAt)}</Row>
              <Row label="Status">
                {request.status === "pending"
                  ? "Waiting for a platform admin"
                  : request.status === "approved"
                    ? "Approved"
                    : "Declined"}
              </Row>
              {request.status === "rejected" && request.reviewNote ? (
                <p className="mt-1 rounded-[6px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                  “{request.reviewNote}”
                </p>
              ) : null}
            </DialogBody>
            <DialogFooter>
              {request.status === "pending" ? (
                <Button variant="danger" loading={busy} onClick={() => void withdraw()}>
                  Withdraw request
                </Button>
              ) : null}
              {request.workspace && request.workspace.status === "active" ? (
                <Button
                  variant="primary"
                  onClick={() => window.location.assign(workspacePath(request.workspace!.slug))}
                >
                  Open workspace
                </Button>
              ) : (
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
              )}
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="w-[110px] shrink-0 text-[var(--text-secondary)]">{label}</span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

/** Mounted once where the dialog can be opened by event (the switcher, /welcome). */
export function RequestWorkspaceHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(REQUEST_WORKSPACE_EVENT, onOpen);
    return () => window.removeEventListener(REQUEST_WORKSPACE_EVENT, onOpen);
  }, []);
  return <RequestWorkspaceDialog open={open} onOpenChange={setOpen} />;
}
