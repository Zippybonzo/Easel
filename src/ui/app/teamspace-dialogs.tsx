"use client";

import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import type { TeamspaceColor } from "@/lib/teamspace-settings";
import { updateSidebarPrefs, useSidebarPrefs } from "@/ui/app/sidebar-prefs";
import { Check, LayoutGrid, Plus, RotateCcw, Search } from "@/ui/icons";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button } from "../button";
import { useConfirm } from "../confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "../dialog";
import { EmptyState } from "../empty-state";
import { Input, Textarea } from "../inputs";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { useWorkspace } from "./providers";
import {
  ACCESS_OPTIONS,
  AccessPicker,
  ColorSwatches,
  type TeamspaceAccess,
  TeamspaceIconButton,
} from "./teamspace-fields";
import { TeamspaceSettingsDialog, type TeamspaceSettingsTab } from "./teamspace-settings";
import { TeamspaceTile, teamspaceHref } from "./teamspace-tile";

const EVENT = "easel:teamspace-dialog";

const fieldLabelClass = "mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]";

type DialogRequest =
  | { kind: "create" }
  | { kind: "browse" }
  | { kind: "settings"; id: string; tab?: TeamspaceSettingsTab };

const request = (detail: DialogRequest) =>
  window.dispatchEvent(new CustomEvent<DialogRequest>(EVENT, { detail }));

export const openCreateTeamspace = () => request({ kind: "create" });
export const openTeamspaceBrowser = () => request({ kind: "browse" });
export const openTeamspaceSettings = (id: string, tab?: TeamspaceSettingsTab) =>
  request({ kind: "settings", id, tab });

export const refreshSidebar = () => window.dispatchEvent(new Event("easel:sidebar-refresh"));

/** Mounted once by the sidebar; any part of the app can open these through the helpers above. */
export function TeamspaceDialogsHost({
  pagesFor,
  onChanged,
}: {
  pagesFor?: (id: string) => { id: string; title: string; icon: unknown; kind: string }[];
  onChanged: () => void | Promise<void>;
}) {
  const [current, setCurrent] = useState<DialogRequest | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const handler = (event: Event) => {
      setCurrent((event as CustomEvent<DialogRequest>).detail);
      setOpen(true);
    };
    window.addEventListener(EVENT, handler);
    return () => window.removeEventListener(EVENT, handler);
  }, []);

  if (!current) return null;
  const close = (next: boolean) => setOpen(next);
  if (current.kind === "create")
    return <CreateTeamspaceDialog open={open} onOpenChange={close} onCreated={onChanged} />;
  if (current.kind === "browse")
    return <BrowseTeamspacesDialog open={open} onOpenChange={close} onChanged={onChanged} />;
  return (
    <TeamspaceSettingsDialog
      key={current.id}
      teamspaceId={current.id}
      initialTab={current.tab}
      pages={pagesFor?.(current.id) ?? []}
      open={open}
      onOpenChange={close}
      onChanged={onChanged}
    />
  );
}

function CreateTeamspaceDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void | Promise<void>;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const { workspace } = useWorkspace();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [access, setAccess] = useState<TeamspaceAccess>("open");
  const [color, setColor] = useState<TeamspaceColor | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const { teamspace } = await apiPost<{ teamspace: { id: string } }>("/api/teamspaces", {
        name: name.trim(),
        icon: icon ?? undefined,
        description: description.trim() || undefined,
        access,
        color,
      });
      onOpenChange(false);
      await onCreated();
      toast(`${name.trim()} is ready`);
      router.push(teamspaceHref(workspace.slug, teamspace));
    } catch (e) {
      toast((e as Error).message || "Could not create the teamspace", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={480}>
        <DialogHeader
          title="Create a teamspace"
          description="A home for a team's pages, with its own members and permissions."
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <DialogBody className="flex flex-col gap-5">
            <div>
              <label htmlFor="ts-create-name" className={fieldLabelClass}>
                Icon and name
              </label>
              <div className="flex items-center gap-1.5">
                <TeamspaceIconButton
                  name={name}
                  icon={icon}
                  color={color}
                  onChange={setIcon}
                  size={28}
                />
                <Input
                  id="ts-create-name"
                  autoFocus
                  value={name}
                  maxLength={120}
                  placeholder="Design, Engineering, Art club"
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            </div>
            <div>
              <label htmlFor="ts-create-desc" className={fieldLabelClass}>
                Description{" "}
                <span className="font-normal text-[var(--text-tertiary)]">Optional</span>
              </label>
              <Textarea
                id="ts-create-desc"
                rows={2}
                value={description}
                maxLength={2000}
                placeholder="What is this teamspace for?"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div>
              <div className={fieldLabelClass}>Colour</div>
              <ColorSwatches value={color} onChange={setColor} />
            </div>
            <div>
              <div className={fieldLabelClass}>Who can see it</div>
              <AccessPicker value={access} onChange={setAccess} />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>
              Create teamspace
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type BrowseTeamspace = {
  id: string;
  name: string;
  icon: string | null;
  description: string | null;
  access: TeamspaceAccess;
  memberCount: number;
  myRole: string | null;
  canManage: boolean;
  settings: { color: TeamspaceColor | null; landingPageId: string | null };
};

function BrowseTeamspacesDialog({
  open,
  onOpenChange,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void | Promise<void>;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const { user, workspace } = useWorkspace();
  const [prefs] = useSidebarPrefs();
  const [list, setList] = useState<BrowseTeamspace[] | null>(null);
  const [archived, setArchived] = useState<BrowseTeamspace[] | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const admin = user.role === "owner" || user.role === "admin";

  const load = async () => {
    try {
      const res = await apiGet<{ teamspaces: BrowseTeamspace[]; canCreate?: boolean }>(
        "/api/teamspaces",
      );
      setList(res.teamspaces);
      setCanCreate(!!res.canCreate);
    } catch {
      setList([]);
    }
    if (admin)
      apiGet<{ teamspaces: BrowseTeamspace[] }>("/api/teamspaces?archived=1")
        .then((res) => setArchived(res.teamspaces))
        .catch(() => setArchived([]));
  };

  useEffect(() => {
    if (open) void load();
  }, [open]);

  const hidden = useMemo(() => new Set(prefs.hiddenTeamspaces), [prefs.hiddenTeamspaces]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list ?? []).filter(
      (ts) => !q || ts.name.toLowerCase().includes(q) || ts.description?.toLowerCase().includes(q),
    );
  }, [list, query]);

  const run = async (id: string, work: () => Promise<void>) => {
    setBusy(id);
    try {
      await work();
    } catch (e) {
      toast((e as Error).message || "Something went wrong", { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const join = (ts: BrowseTeamspace) =>
    run(ts.id, async () => {
      const res = await apiPost<{ status: string }>(`/api/teamspaces/${ts.id}/join`);
      if (res.status === "requested") {
        toast(`Asked the owners of ${ts.name} to add you`);
        return;
      }
      showInSidebar(ts.id);
      toast(`You joined ${ts.name}`);
      await Promise.all([load(), onChanged()]);
    });

  const leave = async (ts: BrowseTeamspace) => {
    const ok = await confirm({
      title: `Leave “${ts.name}”?`,
      description:
        ts.access === "open"
          ? "It leaves your sidebar. You can join again whenever you like."
          : "It leaves your sidebar. Someone has to add you again before you can come back.",
      confirmLabel: "Leave teamspace",
    });
    if (!ok) return;
    await run(ts.id, async () => {
      await apiDelete(`/api/teamspaces/${ts.id}/members/${user.id}`);
      toast(`You left ${ts.name}`);
      await Promise.all([load(), onChanged()]);
    });
  };

  const restore = (ts: BrowseTeamspace) =>
    run(ts.id, async () => {
      await apiPatch(`/api/teamspaces/${ts.id}`, { archived: false });
      toast(`${ts.name} restored`);
      await Promise.all([load(), onChanged()]);
    });

  const showInSidebar = (id: string) =>
    updateSidebarPrefs((prev) => ({
      hiddenTeamspaces: prev.hiddenTeamspaces.filter((h) => h !== id),
    }));

  const action = (ts: BrowseTeamspace) => {
    const loading = busy === ts.id;
    if (hidden.has(ts.id))
      return (
        <Button size="sm" variant="outline" onClick={() => showInSidebar(ts.id)}>
          Show in sidebar
        </Button>
      );
    if (ts.myRole)
      return (
        <Button
          size="sm"
          variant="subtle"
          loading={loading}
          className="group/joined min-w-[78px]"
          onClick={() => void leave(ts)}
          aria-label={`Leave ${ts.name}`}
        >
          <span className="flex items-center gap-1 group-hover/joined:hidden group-focus-visible/joined:hidden">
            <Check size={14} /> Joined
          </span>
          <span className="hidden text-[var(--danger)] group-hover/joined:inline group-focus-visible/joined:inline">
            Leave
          </span>
        </Button>
      );
    if (admin || ts.access === "open")
      return (
        <Button size="sm" variant="softPrimary" loading={loading} onClick={() => void join(ts)}>
          Join
        </Button>
      );
    if (ts.access === "closed")
      return (
        <Button size="sm" variant="outline" loading={loading} onClick={() => void join(ts)}>
          Request to join
        </Button>
      );
    return null;
  };

  const openTeamspace = (ts: BrowseTeamspace) => {
    onOpenChange(false);
    router.push(
      teamspaceHref(workspace.slug, { id: ts.id, landingPageId: ts.settings?.landingPageId }),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={600}>
        <DialogHeader title="Teamspaces" description={`Every teamspace in ${workspace.name}.`} />
        <div className="px-4 pt-3 sm:px-5">
          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search teamspaces"
              aria-label="Search teamspaces"
              className="pl-8"
            />
          </div>
        </div>
        <DialogBody className="pt-2">
          {list === null ? (
            <div className="flex flex-col" aria-hidden>
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex h-[52px] items-center gap-3">
                  <Skeleton className="h-8 w-8 shrink-0" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="h-[12px] w-[32%]" />
                    <Skeleton className="h-[10px] w-[52%]" />
                  </div>
                </div>
              ))}
            </div>
          ) : filtered.length ? (
            <ul className="-mx-2 flex flex-col">
              {filtered.map((ts) => {
                const access = ACCESS_OPTIONS.find((a) => a.value === ts.access);
                return (
                  <li
                    key={ts.id}
                    className="easel-hover group flex min-h-[52px] items-center gap-3 rounded-[8px] px-2 py-2 focus-within:bg-[var(--bg-hover)] hover:bg-[var(--bg-hover)]"
                  >
                    <button
                      type="button"
                      onClick={() => openTeamspace(ts)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:underline"
                    >
                      <TeamspaceTile
                        name={ts.name}
                        icon={ts.icon}
                        color={ts.settings?.color}
                        size={32}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium">{ts.name}</span>
                        <span className="block truncate text-[12px] tabular-nums text-[var(--text-secondary)]">
                          {access?.label} · {ts.memberCount} member
                          {ts.memberCount === 1 ? "" : "s"}
                          {ts.description ? ` · ${ts.description}` : ""}
                        </span>
                      </span>
                    </button>
                    <div className="shrink-0">{action(ts)}</div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState
              compact
              icon={query.trim() ? <Search size={16} /> : <LayoutGrid size={16} />}
              title={query.trim() ? `No teamspaces match “${query.trim()}”` : "No teamspaces yet"}
              description={
                !query.trim() && canCreate
                  ? "Create one to give a team its own pages and members."
                  : undefined
              }
            />
          )}
          {archived?.length ? (
            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <div className="mb-1 text-[12px] font-medium text-[var(--text-tertiary)]">
                Archived
              </div>
              <ul className="-mx-2 flex flex-col">
                {archived.map((ts) => (
                  <li
                    key={ts.id}
                    className="flex min-h-[40px] items-center gap-3 rounded-[8px] px-2 py-1 text-[var(--text-secondary)]"
                  >
                    <span className="flex w-8 shrink-0 justify-center opacity-60">
                      <TeamspaceTile name={ts.name} icon={ts.icon} size={24} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[14px]">{ts.name}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busy === ts.id}
                      onClick={() => void restore(ts)}
                    >
                      {busy === ts.id ? null : <RotateCcw size={14} />} Restore
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </DialogBody>
        {canCreate ? (
          <DialogFooter>
            <Button
              variant="outline"
              className="mr-auto"
              onClick={() => {
                onOpenChange(false);
                openCreateTeamspace();
              }}
            >
              <Plus size={14} /> New teamspace
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
