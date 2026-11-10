"use client";

import { Avatar } from "@/ui/avatar";
import { useMemo } from "react";
import type { Room, RoomUser } from "./room";

/** One entry per person: a person with two tabs open is still one avatar. */
export function distinctUsers(peers: { user: RoomUser }[]): RoomUser[] {
  const seen = new Map<string, RoomUser>();
  for (const peer of peers) if (!seen.has(peer.user.id)) seen.set(peer.user.id, peer.user);
  return [...seen.values()];
}

type Place = { id: string; name: string };

/**
 * Stacked avatars of who is here, for a toolbar or topbar. Each wears a ring in the colour
 * of that person's cursor, so an avatar and the pointer it belongs to are easy to match.
 *
 * With `places` (the views of a database, the tables of a base) an avatar also says where its
 * person is: someone elsewhere is dimmed, named in the tooltip with their place, and a click
 * goes there, since their pointer cannot be shown from here.
 */
export function PresenceAvatars({
  room,
  max = 4,
  size = 22,
  className,
  places,
  currentPlace,
  onGoTo,
}: {
  room: Room<any>;
  max?: number;
  size?: number;
  className?: string;
  places?: Place[];
  currentPlace?: string | null;
  onGoTo?: (placeId: string) => void;
}) {
  const users = useMemo(() => distinctUsers(room.peers), [room.peers]);
  const placeOf = useMemo(() => {
    const out = new Map<string, Place>();
    if (!places) return out;
    for (const peer of room.peers) {
      const id = (peer.cursor as { viewId?: string } | null)?.viewId;
      const place = id ? places.find((p) => p.id === id) : undefined;
      // A person with several tabs is "here" if any of them is.
      if (place && (!out.has(peer.user.id) || place.id === currentPlace))
        out.set(peer.user.id, place);
    }
    return out;
  }, [room.peers, places, currentPlace]);
  if (!users.length) return null;
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  return (
    <div
      className={className ?? "flex items-center"}
      role="group"
      aria-label={`${users.map((u) => u.name).join(", ")} ${users.length === 1 ? "is" : "are"} here`}
      data-collab-avatars=""
    >
      {shown.map((user, i) => {
        const place = placeOf.get(user.id);
        const elsewhere = !!place && !!currentPlace && place.id !== currentPlace;
        const style = {
          marginLeft: i === 0 ? 0 : -6,
          boxShadow: `0 0 0 2px var(--bg-primary), 0 0 0 3.5px ${user.color}`,
          zIndex: shown.length - i,
          opacity: elsewhere ? 0.55 : 1,
        };
        const label = elsewhere ? `${user.name} · in ${place.name}` : user.name;
        return elsewhere && onGoTo ? (
          <button
            key={user.id}
            type="button"
            title={`${label}. Click to go there`}
            aria-label={`${label}. Go to ${place.name}`}
            onClick={() => onGoTo(place.id)}
            className="rounded-full transition-opacity hover:!opacity-100"
            style={style}
          >
            <Avatar name={user.name} src={user.avatarUrl} size={size} userId={user.id} />
          </button>
        ) : (
          <span key={user.id} title={label} className="rounded-full" style={style}>
            <Avatar name={user.name} src={user.avatarUrl} size={size} userId={user.id} />
          </span>
        );
      })}
      {extra > 0 ? (
        <span
          className="ml-1 rounded-full bg-[var(--bg-hover)] px-1.5 text-[11px] font-medium text-[var(--text-secondary)]"
          style={{ minWidth: size }}
        >
          +{extra}
        </span>
      ) : null}
    </div>
  );
}
