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

  if (!canManage)
    return (
      <div>
        <p className="text-[14px] text-[var(--text-secondary)]">Only admins can manage guests.</p>
      </div>
    );

  return (
    <div>
      <p className="mb-5 text-[14px] text-[var(--text-secondary)]">
        Guests sign in with Discord and only see the pages shared with them. Invite one from the
        Share menu of any page.
      </p>

      {usage ? (
        <div className="mb-5 rounded-[10px] bg-[var(--bg-hover)] p-3">
          <SeatMeter label="Guest seats" used={usage.guests} max={usage.maxGuests} />
          <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
            The guest limit is set by the Easel platform admins.
          </p>
        </div>
      ) : null}

      {list === null ? (
        <div className="flex flex-col gap-3 pt-2">
          <div className="easel-skeleton h-[20px] w-full" />
          <div className="easel-skeleton h-[20px] w-[70%]" />
        </div>
      ) : list.length ? (
        <div className="flex flex-col">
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
              <div className="border-b border-[var(--border)] py-3">
                <div className="flex items-center gap-3">
                  <Avatar name={g.name} src={g.avatarUrl} userId={g.id} size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium">{g.name}</div>
                    <div className="truncate text-[12px] text-[var(--text-tertiary)]">
                      @{g.username} · joined {relativeTime(g.joinedAt)}
                      {g.invitedByName ? ` · invited by ${g.invitedByName}` : ""}
                    </div>
                  </div>
                  {confirming === g.id ? (
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="dangerFill"
                        onClick={async () => {
                          try {
                            await apiDelete(`/api/members/${g.id}?guest=1`);
                            setList((prev) => (prev ?? []).filter((x) => x.id !== g.id));
                            setUsage((u) => (u ? { ...u, guests: Math.max(0, u.guests - 1) } : u));
                            toast(`${g.name} was removed`);
                          } catch (e) {
                            toast(
                              e instanceof ApiError ? e.message : "Could not remove that guest",
                              {
                                tone: "error",
                              },
                            );
                          } finally {
                            setConfirming(null);
                          }
                        }}
                      >
                        Remove
                      </Button>
                      <Button size="sm" variant="subtle" onClick={() => setConfirming(null)}>
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="danger" onClick={() => setConfirming(g.id)}>
                      <UserMinus size={14} /> Remove guest
                    </Button>
                  )}
                </div>
                <div className="ml-[40px] mt-1.5 flex flex-col gap-0.5">
                  {g.pages.length ? (
                    g.pages.map((p) => (
                      <div key={p.id} className="truncate text-[13px] text-[var(--text-secondary)]">
                        <Link href={`/${p.id}`} className="hover:underline">
                          {p.title}
                        </Link>{" "}
                        <span className="text-[var(--text-tertiary)]">
                          · {ROLE_LABEL[p.role] ?? p.role}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="text-[13px] text-[var(--text-tertiary)]">
                      No pages shared right now.
                    </div>
                  )}
                </div>
              </div>
            </EntriesContextMenu>
          ))}
        </div>
      ) : (
        <p className="text-[14px] text-[var(--text-tertiary)]">There are no guests yet.</p>
      )}
    </div>
  );
}
