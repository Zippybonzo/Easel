"use client";

import type { ChatRoomSummary } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { type PersonStatus, type ProfileCard, accentGradient, untilLabel } from "@/lib/profile";
import { useIsMobile } from "@/lib/use-media-query";
import { usePresence, useWorkspace } from "@/ui/app/providers";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { useChatRouter } from "@/ui/chat/chat-router";
import { useOptionalChat } from "@/ui/chat/store";
import { CalendarDays, ImagePlus, MessageSquare, Pencil, SmilePlus, Trash2 } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { PRESENCE_LABEL, StatusLine, presenceTone, useLiveStatus } from "./bits";
import { openStatusDialog } from "./status-dialog-host";

const ROLE_LABEL: Record<string, string> = {
  owner: "Workspace owner",
  admin: "Workspace admin",
  member: "Member",
  guest: "Guest",
};

const memberSince = (iso: string | null): string | null => {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? null
    : at.toLocaleDateString(undefined, { month: "short", year: "numeric" });
};

type Known = {
  id: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  status?: PersonStatus | null;
  accent?: string | null;
  accent2?: string | null;
};

/** Editing the pictures right on the card (the profile editor's preview). */
export type CardMedia = {
  onPick: (kind: "avatar" | "banner", file: File) => void;
  onRemove: (kind: "avatar" | "banner") => void;
  busy: "avatar" | "banner" | null;
  hasBanner: boolean;
  hasAvatar: boolean;
  accept: string;
};

/** The card itself: banner, picture, who they are, and what they're up to. */
export function ProfileCardView({
  card,
  known,
  online,
  loading,
  self,
  onMessage,
  onEdit,
  media,
}: {
  /** The full profile once it has loaded. */
  card: ProfileCard | null;
  /** What was already known (a name and a picture) to draw while it loads. */
  known: Known;
  online: boolean;
  loading?: boolean;
  self?: boolean;
  onMessage?: () => void;
  onEdit?: () => void;
  media?: CardMedia;
}) {
  const bannerInput = useRef<HTMLInputElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const shown = card ?? {
    ...known,
    username: "",
    bannerUrl: null,
    bio: null,
    pronouns: null,
    role: "",
    memberSince: null,
    status: known.status ?? null,
    accent: known.accent ?? null,
    accent2: known.accent2 ?? null,
  };
  const status = useLiveStatus(shown.status);
  const tone = presenceTone(online, status);
  const gradient =
    accentGradient(shown.accent, shown.accent2) ??
    `linear-gradient(135deg, color-mix(in srgb, ${shown.color} 80%, #000), ${shown.color})`;
  const [bannerReady, setBannerReady] = useState(false);
  useEffect(() => setBannerReady(false), [shown.bannerUrl]);
  const since = memberSince(shown.memberSince);
  const clears = status ? untilLabel(status.until) : null;
  const style = {
    "--pc-a": shown.accent ?? shown.color,
    "--pc-b": shown.accent2 ?? shown.accent ?? shown.color,
  } as React.CSSProperties;

  return (
    <div className={cn("easel-pc", shown.accent && "has-accent")} style={style}>
      <div
        className={cn("easel-pc-banner", media && "is-editable", dragging && "is-dragging")}
        style={{ background: gradient }}
        onDragOver={
          media
            ? (e) => {
                if (!e.dataTransfer.types.includes("Files")) return;
                e.preventDefault();
                setDragging(true);
              }
            : undefined
        }
        onDragLeave={media ? () => setDragging(false) : undefined}
        onDrop={
          media
            ? (e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files[0];
                if (file) media.onPick("banner", file);
              }
            : undefined
        }
      >
        {shown.bannerUrl ? (
          <img
            src={shown.bannerUrl}
            alt=""
            draggable={false}
            className={cn("easel-pc-banner-img", bannerReady && "is-ready")}
            onLoad={() => setBannerReady(true)}
          />
        ) : null}
        {media ? (
          <div className={cn("easel-pc-edit", media.busy === "banner" && "is-busy")}>
            <input
              ref={bannerInput}
              type="file"
              accept={media.accept}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) media.onPick("banner", file);
              }}
            />
            <button
              type="button"
              className="easel-pc-edit-btn"
              disabled={media.busy === "banner"}
              onClick={() => bannerInput.current?.click()}
            >
              <ImagePlus size={14} />
              {media.busy === "banner"
                ? "Uploading…"
                : media.hasBanner
                  ? "Change banner"
                  : "Add banner"}
            </button>
            {media.hasBanner ? (
              <button
                type="button"
                className="easel-pc-edit-btn is-icon"
                aria-label="Remove banner"
                disabled={media.busy === "banner"}
                onClick={() => media.onRemove("banner")}
              >
                <Trash2 size={14} />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="easel-pc-body">
        <div className="easel-pc-avatar">
          <span className="easel-pc-avatar-ring">
            <Avatar name={shown.name} src={shown.avatarUrl} userId={shown.id} size={72} />
            {media ? (
              <>
                <input
                  ref={avatarInput}
                  type="file"
                  accept={media.accept}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) media.onPick("avatar", file);
                  }}
                />
                <button
                  type="button"
                  className={cn("easel-pc-avatar-edit", media.busy === "avatar" && "is-busy")}
                  aria-label={media.hasAvatar ? "Change profile picture" : "Add a profile picture"}
                  disabled={media.busy === "avatar"}
                  onClick={() => avatarInput.current?.click()}
                >
                  <ImagePlus size={15} />
                </button>
              </>
            ) : null}
          </span>
          <span
            className={cn("easel-pc-dot", `is-${tone}`)}
            role="img"
            aria-label={PRESENCE_LABEL[tone]}
            title={PRESENCE_LABEL[tone]}
          />
        </div>
        <div className="mt-2.5 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h3 className="easel-pc-name truncate">{shown.name}</h3>
          {shown.pronouns ? <span className="easel-pc-pronouns">{shown.pronouns}</span> : null}
        </div>
        {shown.username ? (
          <div className="truncate text-[13px] text-[var(--text-secondary)]">
            @{shown.username}
            {ROLE_LABEL[shown.role] && shown.role !== "member" ? (
              <> · {ROLE_LABEL[shown.role]}</>
            ) : null}
          </div>
        ) : loading ? (
          <div className="mt-1 h-3 w-24 animate-pulse rounded bg-[var(--bg-hover)]" />
        ) : null}

        {status && (status.emoji || status.text) ? (
          self ? (
            <button
              type="button"
              className="easel-pc-status is-editable"
              aria-label="Change your status"
              onClick={openStatusDialog}
            >
              <StatusLine status={status} className="easel-pc-status-line" />
              {clears ? <span className="easel-pc-clears">{clears}</span> : null}
              <Pencil size={13} className="easel-pc-status-pencil" aria-hidden />
            </button>
          ) : (
            <div className="easel-pc-status">
              <StatusLine status={status} className="easel-pc-status-line" />
              {clears ? <span className="easel-pc-clears">{clears}</span> : null}
            </div>
          )
        ) : self ? (
          <button type="button" className="easel-pc-status is-empty" onClick={openStatusDialog}>
            <SmilePlus size={15} aria-hidden />
            Set a status
          </button>
        ) : null}

        {shown.bio ? (
          <div className="easel-pc-section">
            <div className="easel-pc-label">About</div>
            <p className="easel-pc-bio">{shown.bio}</p>
          </div>
        ) : loading && !card ? (
          <div className="mt-3 space-y-1.5">
            <div className="h-3 w-full animate-pulse rounded bg-[var(--bg-hover)]" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-[var(--bg-hover)]" />
          </div>
        ) : null}

        {since ? (
          <div className="easel-pc-since">
            <CalendarDays size={13} aria-hidden />
            Member since {since}
          </div>
        ) : null}

        {self || onMessage ? (
          <div className="mt-3 flex gap-2">
            {onMessage && !self ? (
              <Button variant="primary" size="md" className="flex-1" onClick={onMessage}>
                <MessageSquare size={15} /> Message
              </Button>
            ) : null}
            {self && onEdit ? (
              <Button variant="outline" size="md" className="flex-1" onClick={onEdit}>
                <Pencil size={14} /> Edit profile
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The direct message you already have open with someone, if the sidebar is showing one. */
export const findDm = (rooms: ChatRoomSummary[] | null | undefined, userId: string) =>
  rooms?.find((r) => r.kind === "dm" && !r.hidden && r.members[0]?.id === userId);

const cache = new Map<string, { at: number; card: ProfileCard }>();
const TTL_MS = 30_000;

/** Loads a profile card when `enabled`; shows what it last knew while it refreshes. */
export function useProfileCard(userId: string, enabled: boolean) {
  const { workspace } = useWorkspace();
  const key = `${workspace.id}:${userId}`;
  const [card, setCard] = useState<ProfileCard | null>(() => cache.get(key)?.card ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const hit = cache.get(key);
    if (hit) setCard(hit.card);
    if (hit && Date.now() - hit.at < TTL_MS) return;
    let live = true;
    setFailed(false);
    apiGet<{ profile: ProfileCard }>(`/api/profiles/${userId}`)
      .then((res) => {
        cache.set(key, { at: Date.now(), card: res.profile });
        if (live) setCard(res.profile);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [enabled, key, userId]);
  return { card, failed };
}

/** Forget what was cached for you, so your own edits show at once. */
export function forgetProfileCards(): void {
  cache.clear();
}

/**
 * Wraps whatever opens someone's profile card: their picture, their name. A press (not a drag
 * or a text selection) opens it.
 */
export function ProfileTrigger({
  person,
  children,
  side = "right",
  align = "start",
  asChild = true,
}: {
  person: Known;
  children: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  asChild?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { user, workspace } = useWorkspace();
  const presence = usePresence();
  const chat = useOptionalChat();
  const router = useChatRouter();
  // A phone has no room beside a name for a 300px card; it goes under it instead.
  const mobile = useIsMobile();
  const { card, failed } = useProfileCard(person.id, open);
  const online = useMemo(() => presence.some((p) => p.userId === person.id), [presence, person.id]);
  const self = person.id === user.id;
  // The live directory knows newer status and colours than the card's cached copy.
  const live = chat?.people[person.id];
  const merged: Known = live ? { ...person, ...live } : person;
  const shownCard = card && live ? { ...card, status: live.status ?? card.status } : card;

  const message = async () => {
    if (!chat) return;
    const known = findDm(chat.rooms, person.id);
    if (known) {
      setOpen(false);
      return router.push(chat.href(known.id));
    }
    try {
      const res = await apiPost<{ room: ChatRoomSummary }>("/api/chat/rooms", {
        kind: "dm",
        userId: person.id,
      });
      chat.upsertRoom(res.room);
      setOpen(false);
      router.push(chat.href(res.room.id));
    } catch {
      // The button stays; trying again is one click.
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild={asChild}>{children}</PopoverTrigger>
      <PopoverContent
        side={mobile ? "bottom" : side}
        align={align}
        sideOffset={8}
        className="easel-pc-pop w-[300px] border border-[var(--border)] p-0"
        aria-label={`${person.name}’s profile`}
      >
        <ProfileCardView
          card={shownCard}
          known={merged}
          online={online}
          loading={!card && !failed}
          self={self}
          onMessage={chat?.enabled ? () => void message() : undefined}
          onEdit={() => {
            setOpen(false);
            router.push(workspacePath(workspace.slug, "settings/profile"));
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
