"use client";

import { ApiError, apiDelete, apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { AtSign, UserMinus } from "@/ui/icons";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useEffect, useState } from "react";
import { SeatMeter, type SeatUsage } from "./members";
import {
  SettingsEmpty,
  SettingsNote,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
} from "./primitives";

export type GuestItem = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  joinedAt: string;
  lastActiveAt: string | null;
  invitedByName: string | null;
  pages: { id: string; title: string; role: string }[];
};

const ROLE_LABEL: Record<string, string> = {
  view: "can view",
  comment: "can comment",
  edit: "can edit",
  full: "full access",
};

export function GuestsSettings({
  guests,
  seats,
  canManage,
}: {
  guests?: GuestItem[];
  seats?: SeatUsage | null;
  canManage: boolean;
}) {
  const { toast } = useToast();
  const [list, setList] = useState<GuestItem[] | null>(guests ?? null);
  const [usage, setUsage] = useState<SeatUsage | null>(seats ?? null);
  const [confirming, setConfirming] = useState<string | null>(null);

  useEffect(() => {
    if (guests || !canManage) return;
    apiGet<{ guests: GuestItem[]; seats: SeatUsage }>("/api/members/guests")
      .then((r) => {
        setList(r.guests);
        setUsage(r.seats);
      })
      .catch(() => setList([]));
  }, [guests, canManage]);

  if (!canManage) return <SettingsNote>Only workspace admins can manage guests.</SettingsNote>;

  const remove = async (g: GuestItem) => {
    try {
      await apiDelete(`/api/members/${g.id}?guest=1`);
      setList((prev) => (prev ?? []).filter((x) => x.id !== g.id));
      setUsage((u) => (u ? { ...u, guests: Math.max(0, u.guests - 1) } : u));
      toast(`${g.name} was removed`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not remove that guest", { tone: "error" });
    } finally {
      setConfirming(null);
    }
  };

  return (
    <>
      {usage ? (
        <SettingsSection
          title="Seats"
          description="The guest limit is set by the Easel platform admins."
        >
          <div className="py-3">
            <SeatMeter label="Guests" used={usage.guests} max={usage.maxGuests} />
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection
        title="Guests"
        description="Guests only see the pages shared with them. Invite one from the Share menu of any page."
      >
        {list === null ? (
          <SettingsSkeleton />
        ) : list.length ? (
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="min-w-0 flex-1">Guest</span>
              <span className="hidden w-[220px] sm:block">Access</span>
              <span className="w-[120px]" />
            </div>
            {list.map((g) => (
              <EntriesContextMenu
                key={g.id}
                entries={[
                  {
                    type: "item",
                    label: "Copy username",
                    icon: <AtSign size={15} />,
                    onSelect: () =>
                      void navigator.clipboard.writeText(`@${g.username}`).catch(() => {}),
                  },
                  { type: "separator" },
                  {
                    type: "item",
                    label: "Remove guest",
                    icon: <UserMinus size={15} />,
                    danger: true,
                    onSelect: () => setConfirming(g.id),
                  },
                ]}
              >
                <div data-tr className="gap-3 py-2">
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Avatar name={g.name} src={g.avatarUrl} userId={g.id} size={28} />
                    <span className="min-w-0">
                      <span className="block truncate text-[14px]">{g.name}</span>
                      <span className="block truncate text-[12px] text-[var(--text-secondary)]">
                        @{g.username}, joined {relativeTime(g.joinedAt)}
                        {g.invitedByName ? `, invited by ${g.invitedByName}` : ""}
                      </span>
                    </span>
                  </span>
                  <span className="hidden w-[220px] min-w-0 flex-col gap-0.5 sm:flex">
                    {g.pages.length ? (
                      g.pages.slice(0, 3).map((p) => (
                        <span
                          key={p.id}
                          className="truncate text-[13px] text-[var(--text-secondary)]"
                        >
                          <Link
                            href={`/${p.id}`}
                            className="text-[var(--text-primary)] hover:underline"
                          >
                            {p.title || "Untitled"}
                          </Link>{" "}
                          {ROLE_LABEL[p.role] ?? p.role}
                        </span>
                      ))
                    ) : (
                      <span className="text-[13px] text-[var(--text-secondary)]">No pages</span>
                    )}
                    {g.pages.length > 3 ? (
                      <span className="text-[12px] text-[var(--text-tertiary)]">
                        and {g.pages.length - 3} more
                      </span>
                    ) : null}
                  </span>
                  <span className="flex w-[120px] justify-end gap-1">
                    {confirming === g.id ? (
                      <>
                        <Button size="sm" variant="subtle" onClick={() => setConfirming(null)}>
                          Cancel
                        </Button>
                        <Button size="sm" variant="dangerFill" onClick={() => void remove(g)}>
                          Remove
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="subtle" onClick={() => setConfirming(g.id)}>
                        Remove
                      </Button>
                    )}
                  </span>
                </div>
              </EntriesContextMenu>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty>There are no guests yet.</SettingsEmpty>
        )}
      </SettingsSection>
    </>
  );
}
