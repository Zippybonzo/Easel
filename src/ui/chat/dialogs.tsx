"use client";

import { channelSlug, roomLabel } from "@/lib/chat/format";
import {
  CHAT_GROUP_MAX,
  type ChatAgent,
  type ChatMinRole,
  type ChatNotify,
  type ChatPerson,
  type ChatPostPolicy,
  type ChatRoomSummary,
  type ChatTeamspaceLevel,
  type ChatVisibility,
} from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Archive, Check, Hash, Lock, LogOut, Search, Sparkles, X } from "@/ui/icons";
import { Field, Input, Select, Switch, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { AgentBadge, AuthorAvatar } from "./bits";
import { useChat } from "./store";

type Teamspace = { id: string; name: string };

const LEVELS: { value: ChatTeamspaceLevel; label: string }[] = [
  { value: "view", label: "Can view" },
  { value: "comment", label: "Can comment" },
  { value: "edit", label: "Can edit" },
  { value: "full", label: "Full access" },
];

function useTeamspaces(open: boolean): Teamspace[] {
  const [list, setList] = useState<Teamspace[]>([]);
  useEffect(() => {
    if (!open) return;
    apiGet<{ teamspaces: Teamspace[] }>("/api/teamspaces")
      .then((res) => setList(res.teamspaces.map((t) => ({ id: t.id, name: t.name }))))
      .catch(() => setList([]));
  }, [open]);
  return list;
}

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

// ---------------------------------------------------------------------------------------------
// Who can get in: shared by "new channel" and a channel's settings.

type Gates = {
  visibility: ChatVisibility;
  minRole: ChatMinRole;
  teamspaceId: string | null;
  teamspaceLevel: ChatTeamspaceLevel;
  postPolicy: ChatPostPolicy;
};

function GateFields({
  value,
  onChange,
  teamspaces,
}: {
  value: Gates;
  onChange: (patch: Partial<Gates>) => void;
  teamspaces: Teamspace[];
}) {
  const { user } = useWorkspace();
  const admin = user.role === "owner" || user.role === "admin";
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        <VisibilityCard
          selected={value.visibility === "public"}
          onSelect={() => onChange({ visibility: "public" })}
          icon={<Hash size={16} />}
          title="Public"
          text="Anyone who passes the rules below can find and join it."
        />
        <VisibilityCard
          selected={value.visibility === "private"}
          onSelect={() => onChange({ visibility: "private" })}
          icon={<Lock size={16} />}
          title="Private"
          text="Only people who are added can see it."
        />
      </div>
      <div className="rounded-[8px] border border-[var(--border)] px-3 py-1">
        <Field
          label="Teamspace members only"
          description="People need access to a teamspace to see this channel. Lose it, lose the channel."
        >
          <Switch
            checked={!!value.teamspaceId}
            disabled={!teamspaces.length}
            onCheckedChange={(on) =>
              onChange({ teamspaceId: on ? (teamspaces[0]?.id ?? null) : null })
            }
            aria-label="Teamspace members only"
          />
        </Field>
        {value.teamspaceId ? (
          <div className="easel-chat-reveal flex items-center gap-2 pb-2.5">
            <Select
              className="min-w-0 flex-1 shadow-[inset_0_0_0_1px_var(--border)]"
              value={value.teamspaceId}
              onValueChange={(teamspaceId) => onChange({ teamspaceId })}
              options={teamspaces.map((t) => ({ value: t.id, label: t.name }))}
              aria-label="Teamspace"
            />
            <Select
              className="shadow-[inset_0_0_0_1px_var(--border)]"
              value={value.teamspaceLevel}
              onValueChange={(v) => onChange({ teamspaceLevel: v as ChatTeamspaceLevel })}
              options={LEVELS}
              aria-label="Access level needed"
            />
          </div>
        ) : null}
        {admin ? (
          <Field label="Admins only" description="Only workspace owners and admins can see it.">
            <Switch
              checked={value.minRole === "admin"}
              onCheckedChange={(on) => onChange({ minRole: on ? "admin" : "member" })}
              aria-label="Admins only"
            />
          </Field>
        ) : null}
        <Field label="Announcements" description="Only admins and the channel’s owners can post.">
          <Switch
            checked={value.postPolicy === "admins"}
            onCheckedChange={(on) => onChange({ postPolicy: on ? "admins" : "everyone" })}
            aria-label="Only admins and owners can post"
          />
        </Field>
      </div>
    </div>
  );
}

function VisibilityCard({
  selected,
  onSelect,
  icon,
  title,
  text,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn("easel-chat-option", selected && "is-selected")}
    >
      <span className="flex items-center gap-1.5 text-[14px] font-medium">
        {icon}
        {title}
        <Check size={14} className="easel-chat-option-check ml-auto" />
      </span>
      <span className="mt-1 text-left text-[12px] leading-[16px] text-[var(--text-secondary)]">
        {text}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------------------------

export function CreateChannelDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const chat = useChat();
  const router = useRouter();
  const { toast } = useToast();
  const teamspaces = useTeamspaces(open);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [gates, setGates] = useState<Gates>({
    visibility: "public",
    minRole: "member",
    teamspaceId: null,
    teamspaceLevel: "view",
    postPolicy: "everyone",
  });
  const [busy, setBusy] = useState(false);
  const slug = channelSlug(name);

  useEffect(() => {
    if (!open) return;
    setName("");
    setTopic("");
    setGates({
      visibility: "public",
      minRole: "member",
      teamspaceId: null,
      teamspaceLevel: "view",
      postPolicy: "everyone",
    });
  }, [open]);

  const create = async () => {
    if (!slug) return;
    setBusy(true);
    try {
      const res = await apiPost<{ room: ChatRoomSummary }>("/api/chat/rooms", {
        kind: "channel",
        name: slug,
        topic: topic.trim() || null,
        ...gates,
        teamspaceLevel: gates.teamspaceId ? gates.teamspaceLevel : null,
      });
      chat.upsertRoom(res.room);
      onOpenChange(false);
      router.push(chat.href(res.room.id));
    } catch (e) {
      toast(errorText(e, "Couldn’t make that channel"), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={520}>
        <DialogHeader
          title="New channel"
          description="Channels are where a team talks about one thing, out in the open."
        />
        <DialogBody className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Name</span>
            <div className="relative">
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]">
                {gates.visibility === "private" ? <Lock size={14} /> : <Hash size={14} />}
              </span>
              <Input
                autoFocus
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void create()}
                placeholder="e.g. launch-plans"
                className="pl-7"
              />
            </div>
            {name && slug !== name ? (
              <span className="text-[12px] text-[var(--text-tertiary)]">
                Will be <strong className="text-[var(--text-secondary)]">#{slug || "…"}</strong>
              </span>
            ) : null}
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">
              Topic <span className="font-normal text-[var(--text-tertiary)]">(optional)</span>
            </span>
            <Input
              value={topic}
              maxLength={250}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="What’s it for?"
            />
          </label>
          <GateFields
            value={gates}
            onChange={(p) => setGates((g) => ({ ...g, ...p }))}
            teamspaces={teamspaces}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void create()} disabled={!slug} loading={busy}>
            Create channel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------

function PeoplePicker({
  selected,
  onChange,
  exclude,
  max,
}: {
  selected: ChatPerson[];
  onChange: (people: ChatPerson[]) => void;
  exclude: Set<string>;
  max: number;
}) {
  const chat = useChat();
  const [people, setPeople] = useState<ChatPerson[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    chat.loadPeople().then(setPeople, () => setPeople([]));
  }, []);
  const chosen = new Set(selected.map((p) => p.id));
  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    return (people ?? [])
      .filter((p) => !exclude.has(p.id))
      .filter(
        (p) =>
          !query ||
          p.name
            .toLowerCase()
            .split(/\s+/)
            .some((w) => w.startsWith(query)) ||
          p.name.toLowerCase().startsWith(query),
      )
      .slice(0, 50);
  }, [people, q, exclude]);
  const toggle = (p: ChatPerson) =>
    onChange(
      chosen.has(p.id)
        ? selected.filter((s) => s.id !== p.id)
        : selected.length >= max
          ? selected
          : [...selected, p],
    );

  return (
    <div className="flex flex-col gap-2">
      <div className="easel-chat-picker">
        {selected.map((p) => (
          <span key={p.id} className="easel-chat-token">
            <AuthorAvatar person={p} size={16} />
            {p.name}
            <button type="button" aria-label={`Remove ${p.name}`} onClick={() => toggle(p)}>
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !q && selected.length) onChange(selected.slice(0, -1));
            if (e.key === "Enter" && shown[0]) {
              e.preventDefault();
              toggle(shown[0]);
              setQ("");
            }
          }}
          placeholder={selected.length ? "" : "Find people by name"}
          className="min-w-[120px] flex-1 bg-transparent py-1 text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
        />
      </div>
      <div className="easel-scroll -mx-1 max-h-[300px] overflow-y-auto">
        {people === null ? (
          <div className="p-3 text-[13px] text-[var(--text-tertiary)]">Loading people…</div>
        ) : shown.length ? (
          shown.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                toggle(p);
                setQ("");
              }}
              className={cn("easel-chat-pick", chosen.has(p.id) && "is-on")}
            >
              <AuthorAvatar person={p} size={24} />
              <span className="min-w-0 flex-1 truncate text-left">{p.name}</span>
              <Check size={14} className="easel-chat-pick-check" />
            </button>
          ))
        ) : (
          <div className="p-3 text-[13px] text-[var(--text-tertiary)]">
            {q.trim() ? "Nobody by that name." : "Everyone’s already in here."}
          </div>
        )}
      </div>
    </div>
  );
}

export function NewMessageDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const chat = useChat();
  const { user } = useWorkspace();
  const router = useRouter();
  const { toast } = useToast();
  const [selected, setSelected] = useState<ChatPerson[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setSelected([]);
      setName("");
    }
  }, [open]);
  const exclude = useMemo(() => new Set([user.id]), [user.id]);

  const start = async () => {
    if (!selected.length) return;
    setBusy(true);
    try {
      const res = await apiPost<{ room: ChatRoomSummary }>(
        "/api/chat/rooms",
        selected.length === 1
          ? { kind: "dm", userId: selected[0]!.id }
          : { kind: "group", members: selected.map((p) => p.id), name: name.trim() || null },
      );
      chat.upsertRoom(res.room);
      onOpenChange(false);
      router.push(chat.href(res.room.id));
    } catch (e) {
      toast(errorText(e, "Couldn’t start that conversation"), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={480}>
        <DialogHeader
          title="New message"
          description={`Pick one person for a direct message, or up to ${CHAT_GROUP_MAX - 1} for a group.`}
        />
        <DialogBody className="flex flex-col gap-3">
          <PeoplePicker
            selected={selected}
            onChange={setSelected}
            exclude={exclude}
            max={CHAT_GROUP_MAX - 1}
          />
          {selected.length > 1 ? (
            <label className="easel-chat-reveal flex flex-col gap-1.5">
              <span className="text-[13px] font-medium">
                Group name{" "}
                <span className="font-normal text-[var(--text-tertiary)]">(optional)</span>
              </span>
              <Input
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Launch crew"
              />
            </label>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!selected.length}
            loading={busy}
            onClick={() => void start()}
          >
            {selected.length > 1 ? "Start group" : "Message"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AddPeopleDialog({
  open,
  onOpenChange,
  room,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: ChatRoomSummary;
  /** With a room when adding to a DM started a new group (a DM stays between two people). */
  onAdded: (group?: ChatRoomSummary) => void;
}) {
  const { toast } = useToast();
  const [selected, setSelected] = useState<ChatPerson[]>([]);
  const [name, setName] = useState("");
  const dm = room.kind === "dm";
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!open) return;
    setSelected([]);
    setName("");
    apiGet<{ members: { id: string }[] }>(`/api/chat/rooms/${room.id}/members`)
      .then((res) => setExisting(new Set(res.members.map((m) => m.id))))
      .catch(() => {});
  }, [open, room.id]);

  const add = async () => {
    setBusy(true);
    try {
      if (dm) {
        // Like Slack: the DM stays as it is, and the three (or more) of you get a new group.
        const res = await apiPost<{ room: ChatRoomSummary }>("/api/chat/rooms", {
          kind: "group",
          members: [...room.members.map((m) => m.id), ...selected.map((p) => p.id)],
          name: name.trim() || null,
        });
        onOpenChange(false);
        onAdded(res.room);
        return;
      }
      await apiPost(`/api/chat/rooms/${room.id}/members`, { userIds: selected.map((p) => p.id) });
      toast(
        selected.length === 1 ? `Added ${selected[0]!.name}` : `Added ${selected.length} people`,
        { tone: "success" },
      );
      onOpenChange(false);
      onAdded();
    } catch (e) {
      toast(errorText(e, "Couldn’t add them"), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={480}>
        <DialogHeader
          title={
            dm
              ? `Start a group with ${roomLabel(room)}`
              : `Add people to ${room.kind === "channel" ? `#${room.name}` : roomLabel(room)}`
          }
          description={
            dm
              ? "Your direct message stays just the two of you; this starts a new group."
              : room.kind === "channel" && (room.teamspaceId || room.minRole === "admin")
                ? "Only people who pass the channel’s rules can be added."
                : room.kind === "group"
                  ? "They’ll see the whole conversation so far."
                  : undefined
          }
        />
        <DialogBody>
          <PeoplePicker
            selected={selected}
            onChange={setSelected}
            exclude={existing}
            max={
              room.kind === "channel"
                ? 100
                : Math.max(0, CHAT_GROUP_MAX - (dm ? 2 : room.memberCount))
            }
          />
          {dm && selected.length ? (
            <div className="easel-chat-arrive mt-3">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name the group (optional)"
                maxLength={80}
              />
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!selected.length}
            loading={busy}
            onClick={() => void add()}
          >
            {dm ? "Start group" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------

export function BrowseChannelsDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: () => void;
}) {
  const chat = useChat();
  const router = useRouter();
  const { toast } = useToast();
  const [channels, setChannels] = useState<ChatRoomSummary[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!open) return;
    setQ("");
    setChannels(null);
    apiGet<{ channels: ChatRoomSummary[] }>("/api/chat/browse")
      .then((res) => setChannels(res.channels))
      .catch(() => setChannels([]));
  }, [open]);
  const shown = (channels ?? []).filter((c) => {
    const query = q.trim().toLowerCase();
    return (
      !query || (c.name ?? "").includes(query) || (c.topic ?? "").toLowerCase().includes(query)
    );
  });

  const join = async (c: ChatRoomSummary) => {
    try {
      const res = await apiPost<{ room: ChatRoomSummary }>(`/api/chat/rooms/${c.id}/join`);
      chat.upsertRoom(res.room);
      setChannels((prev) => prev?.map((x) => (x.id === c.id ? res.room : x)) ?? prev);
      toast(`Joined #${c.name}`, { tone: "success" });
    } catch (e) {
      toast(errorText(e, "Couldn’t join"), { tone: "error" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={560}>
        <DialogHeader
          title="Browse channels"
          description="Every channel you can see in this workspace."
        />
        <div className="border-b border-[var(--border)] px-4 py-2 sm:px-5">
          <label className="easel-chat-search">
            <Search size={15} className="text-[var(--text-tertiary)]" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search channels"
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </label>
        </div>
        <DialogBody className="px-2 py-2 sm:px-2">
          {channels === null ? (
            <div className="p-4 text-[13px] text-[var(--text-tertiary)]">Loading channels…</div>
          ) : shown.length ? (
            shown.map((c, i) => (
              <div
                key={c.id}
                className="easel-chat-browse-row group/row"
                style={{ animationDelay: `${Math.min(i, 12) * 20}ms` }}
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  onClick={() => {
                    chat.upsertRoom(c);
                    onOpenChange(false);
                    router.push(chat.href(c.id));
                  }}
                >
                  <span className="mt-0.5 text-[var(--text-tertiary)]">
                    {c.visibility === "private" ? <Lock size={15} /> : <Hash size={15} />}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-medium">{c.name}</span>
                    <span className="block truncate text-[12px] text-[var(--text-secondary)]">
                      {c.joined ? (
                        <span className="text-[var(--accent-text)]">Joined · </span>
                      ) : null}
                      {c.memberCount} {c.memberCount === 1 ? "member" : "members"}
                      {c.topic ? ` · ${c.topic}` : ""}
                    </span>
                  </span>
                </button>
                {c.joined ? null : (
                  <Button size="xs" variant="outline" onClick={() => void join(c)}>
                    Join
                  </Button>
                )}
              </div>
            ))
          ) : (
            <div className="flex flex-col items-center gap-2 p-6 text-center text-[13px] text-[var(--text-secondary)]">
              {q ? "No channels match." : "No channels yet."}
              <Button variant="outline" size="sm" onClick={onCreate}>
                Create a channel
              </Button>
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------

export function RoomSettingsDialog({
  open,
  onOpenChange,
  room,
  onChanged,
  onLeft,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: ChatRoomSummary;
  onChanged: (room: ChatRoomSummary) => void;
  onLeft: () => void;
}) {
  const chat = useChat();
  const { toast } = useToast();
  const confirm = useConfirm();
  const teamspaces = useTeamspaces(open && room.kind === "channel" && room.canManage);
  const [name, setName] = useState(room.name ?? "");
  const [topic, setTopic] = useState(room.topic ?? "");
  const [gates, setGates] = useState<Gates>(() => gatesOf(room));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(room.name ?? "");
    setTopic(room.topic ?? "");
    setGates(gatesOf(room));
  }, [open, room]);

  const editable = room.kind === "channel" ? room.canManage : room.kind === "group";
  const dirty =
    (name.trim() || null) !== (room.name || null) ||
    (topic.trim() || null) !== (room.topic || null) ||
    JSON.stringify(gates) !== JSON.stringify(gatesOf(room));

  const save = async () => {
    setBusy(true);
    try {
      const res = await apiPatch<{ room: ChatRoomSummary }>(`/api/chat/rooms/${room.id}`, {
        name: room.kind === "channel" ? channelSlug(name) : name.trim() || null,
        topic: topic.trim() || null,
        ...(room.kind === "channel"
          ? { ...gates, teamspaceLevel: gates.teamspaceId ? gates.teamspaceLevel : null }
          : {}),
      });
      onChanged(res.room);
      onOpenChange(false);
      toast("Saved", { tone: "success" });
    } catch (e) {
      toast(errorText(e, "Couldn’t save"), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const setNotify = async (notify: ChatNotify) => {
    chat.patchRoom(room.id, { notify });
    onChanged({ ...room, notify });
    await apiPatch(`/api/chat/rooms/${room.id}/prefs`, { notify }).catch(() => {});
  };

  const leave = async () => {
    const dm = room.kind === "dm";
    if (
      !dm &&
      !(await confirm({
        title: `Leave ${room.kind === "channel" ? `#${room.name}` : "this group"}?`,
        description:
          room.kind === "channel" && room.visibility === "public"
            ? "You can join again whenever you like."
            : "You’ll need someone to add you back.",
        confirmLabel: "Leave",
      }))
    )
      return;
    try {
      await apiPost(`/api/chat/rooms/${room.id}/leave`);
      onOpenChange(false);
      onLeft();
    } catch (e) {
      toast(errorText(e, "Couldn’t leave"), { tone: "error" });
    }
  };

  const archive = async () => {
    if (
      !(await confirm({
        title: `Archive #${room.name}?`,
        description:
          "Nobody can post in it any more, and it leaves everyone’s sidebar. Its messages are kept.",
        confirmLabel: "Archive",
      }))
    )
      return;
    try {
      await apiDelete(`/api/chat/rooms/${room.id}`);
      onOpenChange(false);
      onLeft();
      toast(`Archived #${room.name}`);
    } catch (e) {
      toast(errorText(e, "Couldn’t archive"), { tone: "error" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={520}>
        <DialogHeader
          title={room.kind === "channel" ? `#${room.name}` : roomLabel(room)}
          description={
            room.kind === "channel"
              ? `${room.visibility === "private" ? "Private" : "Public"} channel · ${room.memberCount} ${room.memberCount === 1 ? "member" : "members"}`
              : room.kind === "group"
                ? `Group · ${room.memberCount} people`
                : "Direct message"
          }
        />
        <DialogBody className="flex flex-col gap-4">
          {room.joined ? (
            <section>
              <div className="mb-1.5 text-[13px] font-medium">Notifications</div>
              <div className="grid grid-cols-3 gap-1 rounded-[8px] bg-[var(--bg-hover)] p-0.5">
                {(
                  [
                    ["all", "Everything"],
                    ["mentions", "Mentions"],
                    ["none", "Muted"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => void setNotify(value)}
                    className={cn("easel-chat-seg", room.notify === value && "is-on")}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[12px] text-[var(--text-secondary)]">
                {room.notify === "all"
                  ? "Unread counts and a ping when you’re mentioned."
                  : room.notify === "mentions"
                    ? "Only mentions and replies to you stand out."
                    : "No badges or pings from here at all."}
              </p>
            </section>
          ) : null}
          {editable ? (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium">Name</span>
                <Input
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={room.kind === "group" ? "Name this group" : "channel-name"}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium">Topic</span>
                <Textarea
                  rows={2}
                  value={topic}
                  maxLength={250}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="What’s it for?"
                  className="resize-none"
                />
              </label>
              {room.kind === "channel" ? (
                <GateFields
                  value={gates}
                  onChange={(p) => setGates((g) => ({ ...g, ...p }))}
                  teamspaces={teamspaces}
                />
              ) : null}
            </>
          ) : room.topic ? (
            <p className="text-[14px] text-[var(--text-secondary)]">{room.topic}</p>
          ) : null}
          <section className="flex flex-col gap-1 border-t border-[var(--border)] pt-3">
            {room.joined ? (
              <Button
                variant="danger"
                size="sm"
                className="justify-start"
                onClick={() => void leave()}
              >
                <LogOut size={15} />
                {room.kind === "dm"
                  ? "Close conversation"
                  : room.kind === "channel"
                    ? "Leave channel"
                    : "Leave group"}
              </Button>
            ) : null}
            {room.kind === "channel" && room.canManage ? (
              <Button
                variant="danger"
                size="sm"
                className="justify-start"
                onClick={() => void archive()}
              >
                <Archive size={15} /> Archive channel
              </Button>
            ) : null}
          </section>
        </DialogBody>
        {editable ? (
          <DialogFooter>
            <Button variant="subtle" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>
              Save
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const gatesOf = (room: ChatRoomSummary): Gates => ({
  visibility: room.visibility,
  minRole: room.minRole,
  teamspaceId: room.teamspaceId,
  teamspaceLevel: room.teamspaceLevel ?? "view",
  postPolicy: room.postPolicy,
});

// ---------------------------------------------------------------------------------------------

export function AgentsDialog({
  open,
  onOpenChange,
  room,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: ChatRoomSummary;
  onChanged: () => void;
}) {
  const chat = useChat();
  const { toast } = useToast();
  const [available, setAvailable] = useState<ChatAgent[] | null>(null);
  const [here, setHere] = useState<ChatAgent[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const canChange = room.kind === "channel" ? room.canManage : room.joined;

  useEffect(() => {
    if (!open) return;
    setAvailable(null);
    Promise.all([
      apiGet<{ agents: ChatAgent[] }>("/api/chat/agents"),
      apiGet<{ agents: ChatAgent[] }>(`/api/chat/rooms/${room.id}/agents`),
    ])
      .then(([all, inRoom]) => {
        setAvailable(all.agents);
        setHere(inRoom.agents);
        chat.learn({
          agents: Object.fromEntries([...all.agents, ...inRoom.agents].map((a) => [a.id, a])),
        });
      })
      .catch(() => setAvailable([]));
  }, [open, room.id]);

  const change = async (agent: ChatAgent, add: boolean) => {
    setBusy(agent.id);
    try {
      const res = add
        ? await apiPost<{ agents: ChatAgent[] }>(`/api/chat/rooms/${room.id}/agents`, {
            agentId: agent.id,
          })
        : await apiDelete<{ agents: ChatAgent[] }>(
            `/api/chat/rooms/${room.id}/agents?agentId=${agent.id}`,
          );
      setHere(res.agents);
      onChanged();
    } catch (e) {
      toast(errorText(e, "Couldn’t change that"), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const hereIds = new Set(here.map((a) => a.id));
  const rest = (available ?? []).filter((a) => !hereIds.has(a.id));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={480}>
        <DialogHeader
          title="Agents in this conversation"
          description="Mention an agent, or reply to one, to ask it something. It answers in the conversation, working with what the person who asked can see."
        />
        <DialogBody className="flex flex-col gap-1 px-2 sm:px-3">
          {available === null ? (
            <div className="p-3 text-[13px] text-[var(--text-tertiary)]">Loading agents…</div>
          ) : (
            <>
              {here.map((a) => (
                <AgentRow
                  key={a.id}
                  agent={a}
                  action={
                    canChange ? (
                      <Button
                        size="xs"
                        variant="subtle"
                        loading={busy === a.id}
                        onClick={() => void change(a, false)}
                      >
                        Remove
                      </Button>
                    ) : null
                  }
                  here
                />
              ))}
              {here.length && rest.length && canChange ? (
                <div className="my-1 h-px bg-[var(--border)]" />
              ) : null}
              {canChange
                ? rest.map((a) => (
                    <AgentRow
                      key={a.id}
                      agent={a}
                      action={
                        <Button
                          size="xs"
                          variant="outline"
                          loading={busy === a.id}
                          onClick={() => void change(a, true)}
                        >
                          <Sparkles size={12} /> Bring in
                        </Button>
                      }
                    />
                  ))
                : null}
              {!here.length && !rest.length ? (
                <div className="p-4 text-center text-[13px] text-[var(--text-secondary)]">
                  No agents are available to you here. Easel Agent and custom agents appear once AI
                  is on for this workspace.
                </div>
              ) : null}
              {!canChange && room.kind === "channel" ? (
                <p className="px-2 pt-2 text-[12px] text-[var(--text-tertiary)]">
                  The channel’s owners and workspace admins choose which agents are here.
                </p>
              ) : null}
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function AgentRow({
  agent,
  action,
  here,
}: { agent: ChatAgent; action: ReactNode; here?: boolean }) {
  return (
    <div className="easel-chat-pick">
      <AuthorAvatar agent={agent} size={28} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 truncate text-[14px] font-medium">
          {agent.name} <AgentBadge />
        </span>
        <span className="block text-[12px] text-[var(--text-secondary)]">
          {here ? `Here · ask with @${agent.name}` : "Not in this conversation"}
        </span>
      </span>
      {action}
    </div>
  );
}
