"use client";

import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Check, Copy, Link2, Trash2 } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { PanelError } from "@/ui/panel-error";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useState } from "react";
import {
  SettingsEmpty,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
  rowDangerActionClass,
} from "./primitives";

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
  const confirm = useConfirm();
  const [links, setLinks] = useState<JoinLink[] | null>(null);
  const [expiry, setExpiry] = useState("7");
  const [uses, setUses] = useState("unlimited");
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  // A failed first load says so, with a retry; a failed refresh keeps the list already shown.
  const load = () => {
    setLoadError(false);
    apiGet<{ links: JoinLink[] }>("/api/workspace/join-links")
      .then((res) => setLinks(res.links))
      .catch(() => setLoadError(true));
  };
  useEffect(() => {
    load();
  }, []);

  const copy = async (link: JoinLink) => {
    try {
      await navigator.clipboard.writeText(linkUrl(link.path));
      setCopied(link.id);
      window.setTimeout(() => setCopied((id) => (id === link.id ? null : id)), 1600);
      return true;
    } catch {
      toast("Could not copy the link", { tone: "error" });
      return false;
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
      if (await copy(res.link)) toast("Invite link created and copied");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not create an invite link", {
        tone: "error",
      });
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (link: JoinLink) => {
    const ok = await confirm({
      title: "Turn off this invite link?",
      description: "Nobody can join with it any more. People who already joined keep their access.",
      confirmLabel: "Turn off link",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/workspace/join-links/${link.id}`);
      setLinks((prev) => (prev ?? []).filter((l) => l.id !== link.id));
      toast("Invite link turned off");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not turn off that link", { tone: "error" });
    }
  };

  return (
    <SettingsSection
      title="Invite links"
      description={`Anyone with a link can join as a member, with Discord or a username and password.${discordLinked ? " They don’t need to be in the Discord server." : ""}`}
    >
      <div className="flex flex-wrap items-center gap-1 py-2.5" data-settings-row>
        <Select
          className="-ml-2"
          value={expiry}
          onValueChange={setExpiry}
          options={EXPIRY_OPTIONS}
        />
        <Select value={uses} onValueChange={setUses} options={USE_OPTIONS} />
        <Button size="sm" variant="primary" className="ml-auto" loading={creating} onClick={create}>
          {creating ? null : <Link2 size={14} />}
          Create link
        </Button>
      </div>

      {links === null && loadError ? (
        <PanelError title="Couldn’t load invite links" onRetry={load} />
      ) : links === null ? (
        <SettingsSkeleton rows={1} table />
      ) : links.length ? (
        <SettingsTable>
          {links.map((link) => (
            <EntriesContextMenu
              key={link.id}
              entries={[
                {
                  type: "item",
                  label: "Copy link",
                  icon: <Copy size={15} />,
                  onSelect: () => void copy(link).then((ok) => ok && toast("Link copied")),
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
              <div data-tr className="group gap-3 py-1.5">
                <Link2 size={16} className="shrink-0 text-[var(--text-tertiary)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-[12px] leading-5">{linkUrl(link.path)}</p>
                  <p className="truncate text-[12px] leading-4 tabular-nums text-[var(--text-secondary)]">
                    {describe(link)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="min-w-[78px]"
                  onClick={() => void copy(link)}
                >
                  {copied === link.id ? <Check size={14} /> : <Copy size={14} />}
                  {copied === link.id ? "Copied" : "Copy"}
                </Button>
                <Tooltip label="Turn off link">
                  <button
                    type="button"
                    aria-label="Turn off link"
                    className={rowDangerActionClass}
                    onClick={() => void revoke(link)}
                  >
                    <Trash2 size={15} />
                  </button>
                </Tooltip>
              </div>
            </EntriesContextMenu>
          ))}
        </SettingsTable>
      ) : (
        <SettingsEmpty
          icon={<Link2 size={16} />}
          description="Create a link and send it to the people you want to invite."
        >
          No active invite links
        </SettingsEmpty>
      )}
    </SettingsSection>
  );
}
