"use client";

import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { Check, Copy, Link2, Loader2, Trash2 } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";

type JoinLink = {
  id: string;
  path: string;
  createdBy: { id: string; name: string } | null;
  maxUses: number | null;
  uses: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};

const EXPIRY_OPTIONS = [
  { value: "never", label: "Never expires" },
  { value: "1", label: "Expires in 1 day" },
  { value: "7", label: "Expires in 7 days" },
  { value: "30", label: "Expires in 30 days" },
];

const USE_OPTIONS = [
  { value: "unlimited", label: "No use limit" },
  { value: "1", label: "1 use" },
  { value: "5", label: "5 uses" },
  { value: "10", label: "10 uses" },
  { value: "25", label: "25 uses" },
  { value: "100", label: "100 uses" },
];

const linkUrl = (path: string) =>
  typeof window === "undefined" ? path : `${window.location.origin}${path}`;

function describe(link: JoinLink): string {
  const parts = [
    link.maxUses === null
      ? `${link.uses} ${link.uses === 1 ? "use" : "uses"}`
      : `${link.uses} of ${link.maxUses} uses`,
    link.expiresAt ? `expires ${relativeTime(link.expiresAt)}` : "never expires",
  ];
  if (link.createdBy) parts.push(`created by ${link.createdBy.name}`);
  return parts.join(" · ");
}

export function InviteLinks({ discordLinked }: { discordLinked: boolean }) {
  const { toast } = useToast();
  const [links, setLinks] = useState<JoinLink[] | null>(null);
  const [expiry, setExpiry] = useState("7");
  const [uses, setUses] = useState("unlimited");
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ links: JoinLink[] }>("/api/workspace/join-links")
      .then((res) => setLinks(res.links))
      .catch(() => setLinks([]));
  }, []);

  const copy = async (link: JoinLink) => {
    try {
      await navigator.clipboard.writeText(linkUrl(link.path));
      setCopied(link.id);
      window.setTimeout(() => setCopied((id) => (id === link.id ? null : id)), 1600);
    } catch {
      toast("Could not copy the link", { tone: "error" });
    }
  };

  const create = async () => {
    setCreating(true);
    try {
      const res = await apiPost<{ link: JoinLink }>("/api/workspace/join-links", {
        expiresInDays: expiry === "never" ? null : Number(expiry),
        maxUses: uses === "unlimited" ? null : Number(uses),
      });
      setLinks((prev) => [res.link, ...(prev ?? [])]);
      await copy(res.link);
      toast("Invite link created and copied");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not create an invite link", {
        tone: "error",
      });
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (link: JoinLink) => {
    try {
      await apiDelete(`/api/workspace/join-links/${link.id}`);
      setLinks((prev) => (prev ?? []).filter((l) => l.id !== link.id));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not turn off that link", { tone: "error" });
    }
  };

  return (
    <section className="mb-8">
      <h2 className="mb-1 text-[15px] font-semibold">Invite links</h2>
      <p className="mb-3 text-[13px] text-[var(--text-secondary)]">
        Anyone with a link can join as a member, using Discord or a username and password.
        {discordLinked ? " They don't need to be in the Discord server." : null}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={expiry} onValueChange={setExpiry} options={EXPIRY_OPTIONS} />
        <Select value={uses} onValueChange={setUses} options={USE_OPTIONS} />
        <Button size="sm" variant="primary" disabled={creating} onClick={create}>
          {creating ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
          Create link
        </Button>
      </div>

      {links === null ? (
        <div className="mt-3 h-12 animate-pulse rounded-[8px] bg-[var(--bg-hover)]" />
      ) : links.length ? (
        <ul className="mt-3 flex flex-col">
          {links.map((link) => (
            <EntriesContextMenu
              key={link.id}
              entries={[
                {
                  type: "item",
                  label: "Copy link",
                  icon: <Copy size={15} />,
                  onSelect: () => void copy(link),
                },
                { type: "separator" },
                {
                  type: "item",
                  label: "Turn off link",
                  icon: <Trash2 size={15} />,
                  danger: true,
                  onSelect: () => void revoke(link),
                },
              ]}
            >
              <li className="group flex items-center gap-3 rounded-[8px] px-2 py-2 hover:bg-[var(--bg-hover)]">
                <Link2 size={16} className="shrink-0 text-[var(--text-tertiary)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-[12px]">{linkUrl(link.path)}</p>
                  <p className="truncate text-[12px] text-[var(--text-tertiary)]">
                    {describe(link)}
                  </p>
                </div>
                <Button size="xs" variant="subtle" onClick={() => copy(link)}>
                  {copied === link.id ? <Check size={14} /> : <Copy size={14} />}
                  {copied === link.id ? "Copied" : "Copy"}
                </Button>
                <Button
                  size="xs"
                  variant="subtle"
                  aria-label="Turn off link"
                  title="Turn off link"
                  onClick={() => revoke(link)}
                >
                  <Trash2 size={14} />
                </Button>
              </li>
            </EntriesContextMenu>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-[13px] text-[var(--text-tertiary)]">No active invite links.</p>
      )}
    </section>
  );
}
