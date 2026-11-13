"use client";

import { ApiError, apiPost } from "@/lib/fetcher";
import { slugify } from "@/lib/ids";
import { type SwitcherWorkspace, pausedNote } from "@/lib/membership-labels";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { ArrowUpRight, Check } from "@/ui/icons";
import { Input, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { WorkspaceIcon } from "../app/workspace-switcher";
import { SwitchAccount } from "./switch-account";

const SECTION_LABEL_CLASS = "mb-2 text-[12px] font-medium text-[var(--text-secondary)]";
const SECTION_TITLE_CLASS = "text-[18px] font-semibold leading-[24px]";
const SECTION_BODY_CLASS =
  "mt-1 text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]";
const NOTE_CLASS =
  "rounded-[12px] bg-[var(--bg-hover)] px-3 py-3 text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]";
const FIELD_LABEL_CLASS = "mb-1.5 block text-[13px] font-medium";

export type WelcomeGuild = {
  id: string;
  name: string;
  icon: string | null;
  state: "has_workspace" | "needs_bot" | "ready";
  workspaceSlug: string | null;
  isMember: boolean;
  botUrl: string;
};

type WelcomeRequest = {
  id: string;
  guildName: string | null;
  name: string;
  slug: string;
  status: string;
  reviewNote: string | null;
  createdAt: string;
};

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

const suggestSlug = (name: string): string => {
  const base = slugify(name).slice(0, 40);
  return base.length >= 3 && !RESERVED.includes(base) ? base : "";
};

function statusNote(w: SwitcherWorkspace): string {
  if (w.status === "suspended") return "Paused by the platform";
  if (w.membershipStatus === "active") return "";
  switch (w.membershipReason) {
    case "no_mapped_role":
      return "Ask a server admin for a role that grants access";
    case "member_quota":
      return "Waiting for a free seat";
    case "left_guild":
      return "Rejoin the Discord server to get access back";
    case "left_workspace":
      return "You left this workspace";
    case "removed_by_admin":
      return "An admin removed your access";
    case "suspended_by_operator":
      return "Your access is suspended";
    default:
      return pausedNote(w) ?? "Your access is paused";
  }
}

const errorMessage = (e: unknown): string =>
  e instanceof ApiError ? e.message : "Couldn’t reach Easel. Check your connection and try again.";

export function Welcome({
  name,
  enabled,
  discord,
  workspaces,
  guilds,
  requests,
}: {
  name: string;
  enabled: boolean;
  discord: boolean;
  workspaces: SwitcherWorkspace[];
  guilds: WelcomeGuild[] | null;
  requests: WelcomeRequest[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [creating, setCreating] = useState(workspaces.length === 0);

  const withdraw = async (id: string) => {
    setBusy(id);
    try {
      await apiPost(`/api/onboarding/requests/${id}/withdraw`);
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const recheck = async (guildId: string) => {
    setBusy(guildId);
    try {
      const res = await apiPost<{ present: boolean }>("/api/onboarding/bot-check", { guildId });
      if (!res.present)
        toast("The bot isn’t in that server yet. Add it, then check again.", { tone: "error" });
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const visibleRequests = requests.filter((r) => r.status !== "withdrawn").slice(0, 10);

  return (
    <div>
      <span
        aria-hidden
        className="mb-6 flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--accent-fill)] text-[18px] font-bold text-white"
      >
        E
      </span>
      <h1 className="text-[32px] font-bold leading-[1.2] [overflow-wrap:anywhere] [text-wrap:balance]">
        Welcome, {name}
      </h1>
      <p className="mt-1 text-[15px] leading-[22px] text-[var(--text-secondary)]">
        {!enabled
          ? "Pick a workspace to open."
          : workspaces.length
            ? "Pick a workspace to open, or create a new one."
            : "Join a workspace with an invite link, or create your own."}
      </p>

      <section className="mt-10">
        <h2 className={SECTION_LABEL_CLASS}>Your workspaces</h2>
        {workspaces.length ? (
          <div className="flex flex-col">
            {workspaces.map((w) => (
              <WorkspaceRow key={w.id} w={w} />
            ))}
          </div>
        ) : (
          <p className={NOTE_CLASS}>
            You’re not in a workspace yet. Open an invite link from a workspace admin
            {enabled ? ", or create a workspace below." : "."}
          </p>
        )}
      </section>

      {!enabled ? (
        <p className="mt-10 border-t border-[var(--border)] pt-6 text-[14px] leading-[20px] text-[var(--text-secondary)]">
          New workspaces aren’t open yet. Check back soon.
        </p>
      ) : (
        <section className="mt-10 border-t border-[var(--border)] pt-6">
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <h2 className={SECTION_TITLE_CLASS}>Create a workspace</h2>
              <p className={SECTION_BODY_CLASS}>
                Pick a name and address. A platform admin approves it, and you become the owner.
                People join with invite links, so nobody needs Discord.
              </p>
            </div>
            {creating ? null : (
              <Button variant="primary" className="shrink-0" onClick={() => setCreating(true)}>
                New workspace
              </Button>
            )}
          </div>
          {creating ? (
            <RequestForm
              guild={null}
              onCancel={workspaces.length ? () => setCreating(false) : undefined}
              onDone={() => {
                setCreating(false);
                router.refresh();
              }}
            />
          ) : null}
        </section>
      )}

      {enabled && discord ? (
        <section className="mt-10 border-t border-[var(--border)] pt-6">
          <h2 className={SECTION_TITLE_CLASS}>Use a Discord server you manage</h2>
          <p className={`${SECTION_BODY_CLASS} mb-3`}>
            Add the Easel bot to your server, then request a workspace for it. Server members can
            sign in straight away and roles sync from Discord.
          </p>

          {guilds === null ? (
            <div className={NOTE_CLASS}>
              We couldn’t read your Discord servers.{" "}
              <a
                href="/auth/discord?redirect=/welcome"
                className="rounded-[4px] font-medium text-[var(--accent)] underline-offset-2 hover:underline"
              >
                Sign in again
              </a>{" "}
              to refresh the list.
            </div>
          ) : guilds.length ? (
            <div className="flex flex-col">
              {guilds.map((g) => (
                <GuildRow
                  key={g.id}
                  guild={g}
                  busy={busy === g.id}
                  onRecheck={() => recheck(g.id)}
                  onRequested={() => router.refresh()}
                />
              ))}
            </div>
          ) : (
            <p className={NOTE_CLASS}>
              You don’t own or manage any Discord servers. Create a workspace above instead; people
              can join it with invite links.
            </p>
          )}
        </section>
      ) : null}

      {enabled && visibleRequests.length ? (
        <section className="mt-10 border-t border-[var(--border)] pt-6">
          <h2 className={SECTION_LABEL_CLASS}>Your requests</h2>
          <div className="flex flex-col">
            {visibleRequests.map((r) => (
              <div key={r.id} className="flex min-h-[48px] items-center gap-3 py-1.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium leading-[20px]">
                    {r.name}{" "}
                    <span className="font-normal text-[var(--text-secondary)]">/{r.slug}</span>
                  </div>
                  <div className="text-[12px] leading-[16px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                    {r.guildName ?? "No Discord server"} ·{" "}
                    {r.status === "pending"
                      ? `Waiting for approval, sent ${relativeTime(r.createdAt)}`
                      : r.status === "approved"
                        ? "Approved"
                        : `Not approved${r.reviewNote ? `: ${r.reviewNote}` : ""}`}
                  </div>
                </div>
                {r.status === "pending" ? (
                  <Button
                    size="sm"
                    variant="subtle"
                    className="shrink-0"
                    loading={busy === r.id}
                    onClick={() => withdraw(r.id)}
                  >
                    Withdraw
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <footer className="mt-12 flex min-w-0 items-center gap-1.5 border-t border-[var(--border)] pt-4 text-[13px] text-[var(--text-secondary)]">
        <span className="min-w-0 truncate">Signed in as {name}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0">
          <SwitchAccount redirectTo="/welcome" />
        </span>
      </footer>
    </div>
  );
}

function WorkspaceRow({ w }: { w: SwitcherWorkspace }) {
  const note = statusNote(w);
  const open = !note;
  const body = (
    <>
      <WorkspaceIcon name={w.name} iconFileId={w.iconFileId} guildIcon={w.guildIcon} size={32} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium leading-[20px]">{w.name}</span>
        <span
          className={`block text-[13px] leading-[18px] text-[var(--text-secondary)]${open ? " truncate" : ""}`}
        >
          {open ? `/${w.slug}` : note}
        </span>
      </span>
      {open ? (
        <ArrowUpRight size={16} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
      ) : null}
    </>
  );
  return open ? (
    <Link
      href={workspacePath(w.slug)}
      className="easel-hover -mx-2 flex items-center gap-3 rounded-[8px] px-2 py-2 hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
    >
      {body}
    </Link>
  ) : (
    <div className="-mx-2 flex items-center gap-3 rounded-[8px] px-2 py-2">{body}</div>
  );
}

function GuildRow({
  guild,
  busy,
  onRecheck,
  onRequested,
}: {
  guild: WelcomeGuild;
  busy: boolean;
  onRecheck: () => void;
  onRequested: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-[var(--border)] py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <WorkspaceIcon name={guild.name} iconFileId={null} guildIcon={guild.icon} size={32} />
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{guild.name}</span>
        {guild.state === "has_workspace" ? (
          <>
            <span className="flex shrink-0 items-center gap-1 text-[13px] text-[var(--text-secondary)]">
              <Check size={14} aria-hidden /> Already on Easel
            </span>
            {guild.isMember && guild.workspaceSlug ? (
              <Button asChild size="sm" variant="outline">
                <Link href={workspacePath(guild.workspaceSlug)}>Open</Link>
              </Button>
            ) : null}
          </>
        ) : guild.state === "needs_bot" ? (
          <>
            <Button asChild size="sm" variant="outline">
              <a href={guild.botUrl} target="_blank" rel="noreferrer">
                Add the bot
              </a>
            </Button>
            <Button size="sm" variant="subtle" loading={busy} onClick={onRecheck}>
              Check again
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant={open ? "subtle" : "primary"}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Cancel" : "Request a workspace"}
          </Button>
        )}
      </div>
      {open && guild.state === "ready" ? (
        <RequestForm
          guild={guild}
          onDone={() => {
            setOpen(false);
            onRequested();
          }}
        />
      ) : null}
    </div>
  );
}

function RequestForm({
  guild,
  onDone,
  onCancel,
}: {
  guild: WelcomeGuild | null;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const { toast } = useToast();
  const key = guild?.id ?? "new";
  const [name, setName] = useState(guild?.name ?? "");
  const [slug, setSlug] = useState(suggestSlug(guild?.name ?? ""));
  const [touched, setTouched] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const slugProblem = !slug
    ? null
    : !SLUG.test(slug)
      ? "Use 3 to 40 lowercase letters, numbers or hyphens."
      : RESERVED.includes(slug)
        ? "That address is reserved."
        : null;
  const ready = name.trim().length > 0 && SLUG.test(slug) && !RESERVED.includes(slug);

  return (
    <form
      className="mt-3 flex flex-col gap-3 rounded-[12px] bg-[var(--bg-hover)] p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        // The browser already stops an empty name; a bad address sends focus to its hint.
        if (!ready) {
          document.getElementById(`s-${key}`)?.focus();
          return;
        }
        setSaving(true);
        setError(null);
        try {
          await apiPost("/api/onboarding/requests", {
            guildId: guild?.id ?? null,
            name: name.trim(),
            slug,
            message: message.trim() || null,
          });
          toast("Request sent. A platform admin will review it.");
          onDone();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setSaving(false);
        }
      }}
    >
      <div>
        <label htmlFor={`n-${key}`} className={FIELD_LABEL_CLASS}>
          Workspace name
        </label>
        <Input
          id={`n-${key}`}
          value={name}
          maxLength={80}
          required
          autoFocus
          autoComplete="organization"
          onChange={(e) => {
            setName(e.target.value);
            if (!touched) setSlug(suggestSlug(e.target.value));
          }}
        />
      </div>
      <div>
        <label htmlFor={`s-${key}`} className={FIELD_LABEL_CLASS}>
          Address
        </label>
        <div className="flex items-center gap-1.5">
          <span aria-hidden className="shrink-0 text-[14px] text-[var(--text-secondary)]">
            /w/
          </span>
          <Input
            id={`s-${key}`}
            value={slug}
            maxLength={40}
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={slugProblem ? true : undefined}
            aria-describedby={`s-${key}-hint`}
            onChange={(e) => {
              setTouched(true);
              setSlug(e.target.value.toLowerCase());
            }}
          />
        </div>
        <p
          id={`s-${key}-hint`}
          className={`mt-1.5 text-[12px] leading-[16px] ${slugProblem ? "text-[var(--danger-text)]" : "text-[var(--text-secondary)]"}`}
        >
          {slugProblem ?? "3 to 40 lowercase letters, numbers or hyphens."}
        </p>
      </div>
      <div>
        <label htmlFor={`m-${key}`} className={FIELD_LABEL_CLASS}>
          Message <span className="font-normal text-[var(--text-secondary)]">(optional)</span>
        </label>
        <Textarea
          id={`m-${key}`}
          rows={3}
          maxLength={500}
          placeholder="What the workspace is for, and who will use it"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>
      {error ? (
        <p role="alert" className="text-[13px] leading-[18px] text-[var(--danger-text)]">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {onCancel ? (
          <Button variant="subtle" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" variant="primary" loading={saving}>
          Send request
        </Button>
      </div>
    </form>
  );
}
