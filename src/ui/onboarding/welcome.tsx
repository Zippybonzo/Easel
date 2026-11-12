"use client";

import { ApiError, apiPost } from "@/lib/fetcher";
import { slugify } from "@/lib/ids";
import { type SwitcherWorkspace, pausedNote } from "@/lib/membership-labels";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { ArrowUpRight, Check, Loader2 } from "@/ui/icons";
import { Input, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { WorkspaceIcon } from "../app/workspace-switcher";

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
  e instanceof ApiError ? e.message : "Something went wrong. Please try again.";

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
      if (!res.present) toast("The bot is not in that server yet", { tone: "error" });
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
      <img src="/logo.svg" alt="" width={36} height={36} className="mb-6 rounded-[9px]" />
      <h1 className="text-[32px] font-bold leading-tight">Welcome, {name}</h1>
      <p className="mt-1 text-[15px] text-[var(--text-secondary)]">
        Pick a workspace to open, or create a new one.
      </p>

      <section className="mt-10">
        <h2 className="mb-2 text-[13px] font-medium text-[var(--text-tertiary)]">
          Your workspaces
        </h2>
        {workspaces.length ? (
          <div className="flex flex-col">
            {workspaces.map((w) => (
              <WorkspaceRow key={w.id} w={w} />
            ))}
          </div>
        ) : (
          <p className="rounded-[12px] bg-[var(--bg-hover)] px-3 py-3 text-[14px] text-[var(--text-secondary)]">
            You are not in any workspace yet. Open an invite link from a workspace admin, or create
            a workspace below.
          </p>
        )}
      </section>

      {!enabled ? (
        <p className="mt-10 border-t border-[var(--border)] pt-5 text-[14px] text-[var(--text-secondary)]">
          New workspaces aren’t open yet. Check back soon.
        </p>
      ) : (
        <section className="mt-10 border-t border-[var(--border)] pt-6">
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-[18px] font-semibold">Create a workspace</h2>
              <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                Pick a name and address. A platform admin approves it, and you become the owner.
                People join with invite links, so nobody needs Discord.
              </p>
            </div>
            {creating ? null : (
              <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                New workspace
              </Button>
            )}
          </div>
          {creating ? (
            <RequestForm
              guild={null}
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
          <h2 className="text-[18px] font-semibold">Use a Discord server you manage</h2>
          <p className="mb-3 mt-1 text-[14px] text-[var(--text-secondary)]">
            Add the Easel bot to your server, then request a workspace for it. Server members can
            sign in straight away and roles sync from Discord.
          </p>

          {guilds === null ? (
            <div className="rounded-[12px] bg-[var(--bg-hover)] px-3 py-3 text-[14px] text-[var(--text-secondary)]">
              We could not read your Discord servers.{" "}
              <a
                href="/auth/discord?redirect=/welcome"
                className="font-medium text-[var(--accent)]"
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
            <p className="text-[14px] text-[var(--text-secondary)]">
              You do not own or manage any Discord servers.
            </p>
          )}
        </section>
      ) : null}

      {enabled && visibleRequests.length ? (
        <section className="mt-10 border-t border-[var(--border)] pt-6">
          <h2 className="mb-2 text-[13px] font-medium text-[var(--text-tertiary)]">
            Your requests
          </h2>
          <div className="flex flex-col">
            {visibleRequests.map((r) => (
              <div key={r.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium">
                    {r.name} <span className="text-[var(--text-tertiary)]">/{r.slug}</span>
                  </div>
                  <div className="truncate text-[12px] text-[var(--text-secondary)]">
                    {r.guildName ?? "No Discord server"} ·{" "}
                    {r.status === "pending"
                      ? `waiting for approval, sent ${relativeTime(r.createdAt)}`
                      : r.status === "approved"
                        ? "approved"
                        : `not approved${r.reviewNote ? `: ${r.reviewNote}` : ""}`}
                  </div>
                </div>
                {r.status === "pending" ? (
                  <Button
                    size="sm"
                    variant="subtle"
                    disabled={busy === r.id}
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
        <span className="block truncate text-[15px] font-medium">{w.name}</span>
        <span
          className={`block truncate text-[13px] ${open ? "text-[var(--text-tertiary)]" : "text-[var(--text-secondary)]"}`}
        >
          {open ? `/${w.slug}` : note}
        </span>
      </span>
      {open ? <ArrowUpRight size={16} className="text-[var(--text-tertiary)]" /> : null}
    </>
  );
  return open ? (
    <Link
      href={workspacePath(w.slug)}
      className="easel-hover -mx-2 flex items-center gap-3 rounded-[12px] px-2 py-2.5 hover:bg-[var(--bg-hover)]"
    >
      {body}
    </Link>
  ) : (
    <div className="-mx-2 flex items-center gap-3 rounded-[12px] px-2 py-2.5">{body}</div>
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
      <div className="flex items-center gap-3">
        <WorkspaceIcon name={guild.name} iconFileId={null} guildIcon={guild.icon} size={32} />
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{guild.name}</span>
        {guild.state === "has_workspace" ? (
          <>
            <span className="flex items-center gap-1 text-[13px] text-[var(--text-secondary)]">
              <Check size={14} /> Already on Easel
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
            <Button size="sm" variant="subtle" disabled={busy} onClick={onRecheck}>
              {busy ? <Loader2 size={14} className="animate-spin" /> : null}
              Check again
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant={open ? "subtle" : "primary"}
            onClick={() => setOpen((v) => !v)}
          >
            Request a workspace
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

function RequestForm({ guild, onDone }: { guild: WelcomeGuild | null; onDone: () => void }) {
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
        if (!ready) return;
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
        <label htmlFor={`n-${key}`} className="mb-1 block text-[13px] font-medium">
          Workspace name
        </label>
        <Input
          id={`n-${key}`}
          value={name}
          maxLength={80}
          onChange={(e) => {
            setName(e.target.value);
            if (!touched) setSlug(suggestSlug(e.target.value));
          }}
        />
      </div>
      <div>
        <label htmlFor={`s-${key}`} className="mb-1 block text-[13px] font-medium">
          Address
        </label>
        <div className="flex items-center gap-1.5">
          <span className="text-[14px] text-[var(--text-tertiary)]">/w/</span>
          <Input
            id={`s-${key}`}
            value={slug}
            maxLength={40}
            onChange={(e) => {
              setTouched(true);
              setSlug(e.target.value.toLowerCase());
            }}
          />
        </div>
        {slugProblem ? (
          <p className="mt-1 text-[12px] text-[var(--danger)]">{slugProblem}</p>
        ) : null}
      </div>
      <div>
        <label htmlFor={`m-${key}`} className="mb-1 block text-[13px] font-medium">
          Message <span className="font-normal text-[var(--text-tertiary)]">(optional)</span>
        </label>
        <Textarea
          id={`m-${key}`}
          rows={3}
          maxLength={500}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>
      {error ? <p className="text-[13px] text-[var(--danger)]">{error}</p> : null}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={!ready || saving}>
          {saving ? <Loader2 size={14} className="animate-spin" /> : null}
          Send request
        </Button>
      </div>
    </form>
  );
}
