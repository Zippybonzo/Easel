"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import { SHARE_ROLES, readLastChoice, shareRoleFrom, writeLastChoice } from "@/lib/last-choice";
import { type PagePeople, pagePeople } from "@/lib/page-people";
import { rankPeople, readRecentPeople, rememberPickedPerson } from "@/lib/rank-people";
import { relativeTime } from "@/lib/time";
import { useIsMobile } from "@/lib/use-media-query";
import {
  Check,
  Copy,
  Globe,
  Link2,
  Lock,
  PenLine,
  Search,
  Trash2,
  UserCog,
  UserMinus,
  UserPlus,
} from "@/ui/icons";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { Avatar } from "../avatar";
import { Button } from "../button";
import { Dialog, DialogBody, DialogContent } from "../dialog";
import { ErrorNotice } from "../error-boundary";
import { Input, Select, Switch } from "../inputs";
import { EntriesContextMenu } from "../menu-entries";
import { markOnboardingStep } from "../onboarding/use-onboarding";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { AccessRequestActions } from "./access-requests";
import { usePresence, useWorkspace } from "./providers";

type ShareRow = {
  subjectType: "user" | "teamspace" | "everyone" | "public";
  subjectId: string;
  role: "full" | "edit" | "comment" | "view";
  inherited: boolean;
  name: string | null;
  avatarUrl: string | null;
  guest?: boolean;
};

type Candidate = { id: string; name: string; avatarUrl: string | null; kind: "user" | "teamspace" };

type PendingRequest = {
  id: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  message: string | null;
  guest: boolean;
  requestedAt: string;
};

const COPY_FAILED = "Couldn’t copy. Select the link and copy it manually";

/** True once the text is on the clipboard. False when the browser has no clipboard or refuses. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const loadRequests = (pageId: string) =>
  apiGet<{ requests: PendingRequest[] }>(`/api/pages/${pageId}/access-requests`)
    .then((r) => r.requests)
    .catch(() => [] as PendingRequest[]);

type Restriction = {
  mode: "hidden" | "comment";
  inherited: boolean;
  from: { id: string; title: string } | null;
} | null;

const RESTRICT_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "hidden", label: "Hidden from others" },
  { value: "comment", label: "Others can only view" },
];

const ROLE_OPTIONS = [
  { value: "full", label: "Full access" },
  { value: "edit", label: "Can edit" },
  { value: "comment", label: "Can comment" },
  { value: "view", label: "Can view" },
  { value: "none", label: "Remove" },
];

function ShareShell({
  open,
  onOpenChange,
  onEscapeKeyDown,
  anchor,
  children,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  anchor?: ReactNode;
  children: ReactNode;
}) {
  if (anchor)
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>{anchor}</PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          className="w-[480px] overflow-hidden p-0"
          onEscapeKeyDown={onEscapeKeyDown}
        >
          {children}
        </PopoverContent>
      </Popover>
    );
  return (
    <>
      {anchor}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent maxWidth={480} onEscapeKeyDown={onEscapeKeyDown}>
          {children}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ShareDialog({
  pageId,
  open,
  onOpenChange,
  canShare,
  anchor,
}: {
  pageId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  canShare: boolean;
  anchor?: ReactNode;
}) {
  const mobile = useIsMobile();
  const { toast } = useToast();
  const { user: viewer, workspace } = useWorkspace();
  const presence = usePresence();
  const [tab, setTab] = useState<"share" | "publish">("share");
  const [copied, setCopied] = useState<"link" | "public" | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const flashCopied = (which: "link" | "public") => {
    clearTimeout(copiedTimer.current);
    setCopied(which);
    copiedTimer.current = setTimeout(() => setCopied(null), 1600);
  };
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [isPrivate, setIsPrivate] = useState(false);
  const [ownTeamspace, setOwnTeamspace] = useState<string | null>(null);
  const [requests, setRequests] = useState<PendingRequest[]>([]);
  const [restriction, setRestriction] = useState<Restriction>(null);
  const [commenterSuggestions, setCommenterSuggestions] = useState(true);
  const [query, setQuery] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [around, setAround] = useState<PagePeople>({ involved: [], sharedWith: [] });
  const [recent, setRecent] = useState<string[]>([]);
  const adding = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [publishing, setPublishing] = useState(false);
  // The slug the server last confirmed. Blur only saves a slug that differs from it.
  const savedSlug = useRef("");
  const [publish, setPublish] = useState<{
    slug: string;
    path: string;
    allowSearchEngines: boolean;
    allowDuplicate: boolean;
    published: boolean;
  }>({ slug: "", path: "", allowSearchEngines: false, allowDuplicate: false, published: false });

  useEffect(() => {
    if (!open) return;
    markOnboardingStep("share");
    setLoading(true);
    setLoadError(false);
    setRecent(readRecentPeople(workspace.id));
    // Ranking only, but a failed read is still shown with a retry rather than passed over.
    pagePeople(pageId)
      .then(setAround)
      .catch(() => setLoadError(true));
    Promise.all([
      apiGet<{
        shares: ShareRow[];
        candidates: Candidate[];
        private?: boolean;
        teamspaceId?: string | null;
        restriction?: Restriction;
        commenterSuggestions?: boolean;
      }>(`/api/pages/${pageId}/shares`),
      apiGet<any>(`/api/pages/${pageId}/publish`).catch(() => null),
      canShare ? loadRequests(pageId) : Promise.resolve([]),
    ])
      .then(([s, p, r]) => {
        setShares(s.shares);
        setCandidates(s.candidates);
        setIsPrivate(!!s.private);
        setOwnTeamspace(s.teamspaceId ?? null);
        setRestriction(s.restriction ?? null);
        setCommenterSuggestions(s.commenterSuggestions !== false);
        setRequests(r);
        if (p) {
          savedSlug.current = p.slug ?? "";
          setPublish({
            slug: p.slug ?? "",
            path: p.path ?? "",
            allowSearchEngines: !!p.allowSearchEngines,
            allowDuplicate: !!p.allowDuplicate,
            published: !!p.published,
          });
        }
      })
      // The lists keep whatever they showed before; the error sits above them with a retry.
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [open, pageId, reloadTick]);

  // The field only exists once the lists have loaded, so the dialog's own focus lands on a tab:
  // move it to the search field, and Share, type a name, Enter works without the mouse.
  useEffect(() => {
    // Not on a touch screen, where it would raise the keyboard over the list. Focus alone doesn't
    // open the suggestions: they would cover who is asking and who already has access.
    if (open && !loading && canShare && tab === "share" && !matchMedia("(pointer: coarse)").matches)
      searchRef.current?.focus();
  }, [open, loading, canShare, tab]);

  const reloadShares = () =>
    apiGet<{ shares: ShareRow[]; restriction?: Restriction }>(`/api/pages/${pageId}/shares`)
      .then((next) => {
        setShares(next.shares);
        setRestriction(next.restriction ?? null);
      })
      .catch(() => {});

  // Restricting adds you with full access first, so the list below changes too.
  const changeRestriction = async (mode: string) => {
    const previous = restriction;
    setRestriction(
      mode === "off" ? null : { mode: mode as "hidden" | "comment", inherited: false, from: null },
    );
    try {
      await apiPut(`/api/pages/${pageId}/shares`, { subjectType: "restricted", mode });
      await reloadShares();
      if (mode !== "off")
        toast(
          mode === "hidden"
            ? "Only people added below can open this now"
            : "Only people added below can edit this now",
          {
            action: {
              label: "Undo",
              onClick: () =>
                void apiPut(`/api/pages/${pageId}/shares`, {
                  subjectType: "restricted",
                  mode: previous?.inherited ? "off" : (previous?.mode ?? "off"),
                })
                  .then(reloadShares)
                  .catch(() => toast("Couldn’t undo that change", { tone: "error" })),
            },
          },
        );
    } catch (e) {
      setRestriction(previous);
      toast(e instanceof ApiError ? e.message : "Couldn’t change who can open this", {
        tone: "error",
      });
    }
  };

  const changeSuggestions = async (on: boolean) => {
    setCommenterSuggestions(on);
    try {
      await apiPatch(`/api/pages/${pageId}/suggestions/settings`, { commenterSuggestions: on });
    } catch {
      setCommenterSuggestions(!on);
      toast("Couldn’t change that setting", { tone: "error" });
    }
  };

  const setRole = async (row: { subjectType: string; subjectId: string }, role: string) => {
    if (role === "none") {
      await apiDelete(
        `/api/pages/${pageId}/shares?subjectType=${row.subjectType}&subjectId=${row.subjectId}`,
      );
    } else {
      await apiPut(`/api/pages/${pageId}/shares`, { ...row, role });
    }
    const next = await apiGet<{ shares: ShareRow[] }>(`/api/pages/${pageId}/shares`);
    setShares(next.shares);
  };

  // Changing or removing someone from their row. A removal can be taken back from the toast;
  // a failure says so instead of leaving the row looking changed.
  const changeAccess = async (s: ShareRow, role: string) => {
    const row = { subjectType: s.subjectType, subjectId: s.subjectId };
    const who = s.name ?? "them";
    try {
      await setRole(row, role);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : `Couldn’t change access for ${who}`, {
        tone: "error",
      });
      void reloadShares();
      return;
    }
    // The role picked for someone is what the next one-click share gives (capped below Full).
    if (role !== "none" && s.subjectType !== "everyone")
      writeLastChoice("share-role", viewer.id, role);
    if (role === "none")
      toast(`Removed ${who}`, {
        action: {
          label: "Undo",
          onClick: () =>
            void setRole(row, s.role).catch(() =>
              toast(`Couldn’t give ${who} access back`, { tone: "error" }),
            ),
        },
      });
  };

  // Who you most likely mean: people on the page now, mentioned or commenting in it, and your
  // last picks, never yourself. An empty field suggests the top five.
  const suggestions = useMemo(() => {
    const available = candidates.filter(
      (c) =>
        !shares.some((s) => s.subjectId === c.id) && !(c.kind === "user" && c.id === viewer.id),
    );
    const q = query.trim();
    const people = rankPeople(
      available.filter((c) => c.kind === "user"),
      q,
      {
        present: presence.filter((p) => p.pageId === pageId).map((p) => p.userId),
        involved: around.involved,
        recent,
      },
    );
    if (!q) return people.slice(0, 5);
    const teams = available.filter(
      (c) => c.kind === "teamspace" && c.name.toLowerCase().includes(q.toLowerCase()),
    );
    return [...people, ...teams].slice(0, 20);
  }, [candidates, shares, viewer.id, query, presence, pageId, around, recent]);
  const offersTeamspaces = candidates.some((c) => c.kind === "teamspace");
  const highlighted = Math.min(active, Math.max(suggestions.length - 1, 0));
  const showList = listOpen && suggestions.length > 0;

  const add = async (c: Candidate) => {
    if (adding.current) return;
    adding.current = true;
    const row = { subjectType: c.kind, subjectId: c.id };
    // The role you last gave someone, never more than Can edit; the toast says which.
    const role = shareRoleFrom(readLastChoice("share-role", viewer.id, SHARE_ROLES));
    try {
      await setRole(row, role);
      if (c.kind === "user") {
        rememberPickedPerson(workspace.id, c.id);
        setRecent(readRecentPeople(workspace.id));
      }
      setQuery("");
      setActive(0);
      const label = ROLE_OPTIONS.find((o) => o.value === role)?.label ?? "";
      toast(`Shared with ${c.name} · ${label}`, {
        action: {
          label: "Undo",
          onClick: () =>
            void setRole(row, "none").catch(() =>
              toast(`Couldn’t remove ${c.name}`, { tone: "error" }),
            ),
        },
      });
    } catch (e) {
      toast((e as Error).message || `Couldn’t share with ${c.name}`, { tone: "error" });
    } finally {
      adding.current = false;
      searchRef.current?.focus();
    }
  };

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!showList) {
        setListOpen(true);
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((highlighted + step + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter" && showList) {
      e.preventDefault();
      const pick = suggestions[highlighted];
      if (pick) void add(pick);
    }
  };

  const everyone = shares.find((s) => s.subjectType === "everyone");
  const hiddenByRestriction = restriction?.mode === "hidden";

  return (
    <ShareShell
      open={open}
      onOpenChange={onOpenChange}
      anchor={mobile ? undefined : anchor}
      onEscapeKeyDown={(e) => {
        // The first Escape closes the suggestions; the next one closes the dialog.
        if (!showList) return;
        e.preventDefault();
        setListOpen(false);
      }}
    >
      <div
        role="tablist"
        aria-label="Sharing"
        className="flex items-center gap-1 border-b border-[var(--border)] px-2.5 pt-1"
      >
        {(["share", "publish"] as const).map((t) => (
          <button
            type="button"
            role="tab"
            aria-selected={tab === t}
            key={t}
            className={`easel-hover relative flex h-9 items-center rounded-[6px] px-1.5 text-[14px] font-medium capitalize outline-none focus-visible:shadow-[var(--shadow-focus)] ${
              tab === t
                ? "text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
            onClick={() => setTab(t)}
          >
            {t}
            <span
              aria-hidden
              className={cn(
                "absolute inset-x-1.5 -bottom-px h-0.5 origin-center rounded-full bg-[var(--text-primary)] transition-[opacity,transform] duration-(--dur-fade) ease-(--ease-out)",
                tab === t ? "scale-x-100 opacity-100" : "scale-x-50 opacity-0",
              )}
            />
          </button>
        ))}
        <button
          type="button"
          className="easel-hover ml-auto flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] outline-none focus-visible:shadow-[var(--shadow-focus)]"
          onClick={async () => {
            if (!(await copyText(`${location.origin}/${pageId}`))) {
              toast(COPY_FAILED, { tone: "error" });
              return;
            }
            flashCopied("link");
            toast("Link copied");
          }}
        >
          {copied === "link" ? <Check size={14} className="easel-check" /> : <Link2 size={14} />}
          {copied === "link" ? "Copied" : "Copy link"}
        </button>
      </div>

      {loading ? (
        <div className="flex min-h-[260px] flex-col gap-3 px-4 py-3" aria-hidden>
          <Skeleton className="h-8 w-full" radius={8} />
          <Skeleton className="h-[11px] w-24" />
          <div className="flex items-center gap-2">
            <Skeleton className="h-[26px] w-[26px]" radius={9999} />
            <Skeleton className="h-[13px] w-40" />
            <Skeleton className="ml-auto h-7 w-20" radius={8} />
          </div>
          <Skeleton className="mt-1 h-[11px] w-28" />
          {[0, 1].map((row) => (
            <div key={row} className="flex items-center gap-2">
              <Skeleton className="h-6 w-6" radius={9999} />
              <Skeleton className="h-[13px]" style={{ width: row ? 96 : 128 }} />
              <Skeleton className="ml-auto h-[13px] w-14" />
            </div>
          ))}
        </div>
      ) : tab === "share" ? (
        <DialogBody className="easel-fade min-h-[260px] px-4 py-3">
          {canShare && requests.length ? (
            <section aria-label="Access requests" className="mb-3">
              <div className="mb-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                {requests.length === 1
                  ? "1 person is asking for access"
                  : `${requests.length} people are asking for access`}
              </div>
              {requests.map((r) => (
                <div
                  key={r.id}
                  className="-mx-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[6px] px-1 py-1.5"
                >
                  <Avatar name={r.name} src={r.avatarUrl} userId={r.userId} size={26} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px]">
                      {r.name}
                      {r.guest ? (
                        <span className="text-[12px] text-[var(--text-secondary)]"> · Guest</span>
                      ) : null}
                    </div>
                    {r.message ? (
                      <div className="line-clamp-2 text-[12px] text-[var(--text-secondary)]">
                        “{r.message}”
                      </div>
                    ) : null}
                  </div>
                  <AccessRequestActions
                    requestId={r.id}
                    name={r.name}
                    guest={r.guest}
                    className="ml-auto"
                    onResolved={(status) => {
                      if (status === "pending")
                        void loadRequests(pageId)
                          .then(setRequests)
                          .catch(() => {});
                      else {
                        setRequests((prev) => prev.filter((x) => x.id !== r.id));
                        // The row goes; keep focus in the dialog, where the next person is added.
                        requestAnimationFrame(() => searchRef.current?.focus());
                      }
                      void reloadShares();
                    }}
                  />
                </div>
              ))}
            </section>
          ) : null}
          {canShare ? (
            <div className="relative mb-3">
              <Search
                size={14}
                className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
              />
              <Input
                ref={searchRef}
                placeholder={offersTeamspaces ? "Search people and teamspaces…" : "Search people…"}
                aria-label={offersTeamspaces ? "Search people and teamspaces" : "Search people"}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showList}
                aria-controls={showList ? listId : undefined}
                aria-activedescendant={showList ? `${listId}-${highlighted}` : undefined}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                  setListOpen(true);
                }}
                onClick={() => setListOpen(true)}
                onBlur={() => setListOpen(false)}
                onKeyDown={onSearchKey}
                className="pl-7"
              />
              {showList ? (
                <div
                  id={listId}
                  role="listbox"
                  aria-label={query.trim() ? "People and teamspaces" : "Suggested people"}
                  className="easel-scroll easel-fade absolute inset-x-0 top-9 z-10 max-h-56 overflow-y-auto rounded-[8px] bg-[var(--bg-primary)] p-1"
                  style={{ boxShadow: "var(--shadow-popover)" }}
                >
                  {!query.trim() ? (
                    <div
                      className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]"
                      aria-hidden
                    >
                      Suggested
                    </div>
                  ) : null}
                  {suggestions.map((c, i) => (
                    <button
                      type="button"
                      key={c.id}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === highlighted}
                      tabIndex={-1}
                      className={cn(
                        "easel-hover flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left",
                        i === highlighted && "bg-[var(--bg-hover)]",
                      )}
                      // Keep focus in the field, so the next person is one keystroke away.
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseMove={() => i !== highlighted && setActive(i)}
                      onClick={() => void add(c)}
                    >
                      <Avatar name={c.name} src={c.avatarUrl} userId={c.id} size={20} />
                      <span className="truncate text-[14px]">{c.name}</span>
                      <span className="ml-auto text-[12px] capitalize text-[var(--text-secondary)]">
                        {c.kind === "user" ? "Person" : c.kind}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mb-2 text-[12px] font-medium text-[var(--text-secondary)]">
            General access
          </div>
          {isPrivate ? (
            // A private page opens only for its owner and people added by name, so "Everyone
            // in the workspace" would promise something that doesn't happen.
            <div className="mb-3 flex items-center gap-2">
              <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[var(--bg-hover)]">
                <Lock size={15} className="text-[var(--text-secondary)]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[14px]">Only people invited</div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  This page is private. Move it to a teamspace to share it with everyone.
                </div>
              </div>
            </div>
          ) : (
            <div className="mb-3 flex items-center gap-2">
              <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[var(--bg-hover)]">
                <Globe size={15} className="text-[var(--text-secondary)]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[14px]">Everyone in the workspace</div>
                {restriction ? (
                  <div className="text-[12px] text-[var(--text-secondary)]">
                    {hiddenByRestriction
                      ? "Doesn’t apply while access is restricted"
                      : "Can view and suggest at most while restricted"}
                  </div>
                ) : null}
              </div>
              <Select
                value={everyone?.role ?? "none"}
                onValueChange={(v) => setRole({ subjectType: "everyone", subjectId: "" }, v)}
                options={ROLE_OPTIONS.map((o) => ({
                  ...o,
                  label: o.value === "none" ? "No access" : o.label,
                }))}
                aria-label="Access for everyone in the workspace"
                disabled={!canShare}
              />
            </div>
          )}

          <div
            className={cn(
              "easel-hover -mx-1 mb-1 flex items-center gap-2 rounded-[8px] px-1 py-1 transition-[background-color] duration-(--dur-fade)",
              restriction && "bg-[var(--accent-bg)]",
            )}
          >
            <span
              className={cn(
                "flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full transition-colors duration-(--dur-fade)",
                restriction ? "bg-[var(--accent-fill)] text-white" : "bg-[var(--bg-hover)]",
              )}
            >
              <Lock
                size={14}
                className={restriction ? undefined : "text-[var(--text-secondary)]"}
              />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[14px]">Restrict to people added</div>
              <div className="text-[12px] text-[var(--text-secondary)] [text-wrap:pretty]">
                {restriction?.inherited
                  ? `Restricted on ${restriction.from?.title || "a parent page"}`
                  : restriction?.mode === "hidden"
                    ? "Nobody else can find or open it, workspace owners included"
                    : restriction?.mode === "comment"
                      ? "Everyone else can read, comment and suggest"
                      : "Teamspace and workspace access applies"}
              </div>
            </div>
            <Select
              value={restriction?.mode ?? "off"}
              onValueChange={(v) => void changeRestriction(v)}
              options={RESTRICT_OPTIONS}
              aria-label="Restrict access"
              disabled={!canShare || !!restriction?.inherited}
            />
          </div>
          <div className="-mx-1 mb-3 flex items-center gap-2 px-1 py-1">
            <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[var(--bg-hover)]">
              <PenLine size={14} className="text-[var(--text-secondary)]" />
            </span>
            <label htmlFor={`${listId}-suggest`} className="min-w-0 flex-1">
              <div className="text-[14px]">Commenters can suggest edits</div>
              <div className="text-[12px] text-[var(--text-secondary)]">
                Editors accept or reject what they suggest
              </div>
            </label>
            <Switch
              id={`${listId}-suggest`}
              checked={commenterSuggestions}
              onCheckedChange={(v) => void changeSuggestions(v)}
              disabled={!canShare}
            />
          </div>

          <div className="mb-2 text-[12px] font-medium text-[var(--text-secondary)]">
            People with access
          </div>
          {loadError ? (
            <ErrorNotice
              compact
              title="Couldn’t load who has access"
              onRetry={() => setReloadTick((n) => n + 1)}
            />
          ) : null}
          <div className="flex flex-col">
            {shares
              .filter((s) => s.subjectType !== "everyone" && s.subjectType !== "public")
              .map((s) => (
                <EntriesContextMenu
                  key={`${s.subjectType}:${s.subjectId}`}
                  entries={[
                    canShare &&
                      !s.inherited && {
                        type: "sub",
                        label: "Change access",
                        icon: <UserCog size={15} />,
                        entries: [
                          {
                            type: "radios",
                            value: s.role,
                            onChange: (role) => void changeAccess(s, role),
                            options: ROLE_OPTIONS.filter(
                              (o) => o.value !== "none" && !(s.guest && o.value === "full"),
                            ),
                          },
                        ],
                      },
                    canShare &&
                      !s.inherited && {
                        type: "item",
                        label: "Remove access",
                        icon: <UserMinus size={15} />,
                        danger: true,
                        onSelect: () => void changeAccess(s, "none"),
                      },
                  ]}
                >
                  <div className="easel-hover -mx-1 flex items-center gap-2 rounded-[6px] px-1 py-1.5 hover:bg-[var(--bg-hover)]">
                    <Avatar
                      name={s.name ?? "Unknown"}
                      src={s.avatarUrl}
                      userId={s.subjectId}
                      size={26}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px]">{s.name ?? s.subjectId}</div>
                      {s.inherited ? (
                        <div className="text-[12px] text-[var(--text-secondary)]">
                          Inherited from a parent page
                        </div>
                      ) : s.subjectType === "teamspace" && s.subjectId !== ownTeamspace ? (
                        // Left over from before the page moved: it opens nothing here.
                        <div className="text-[12px] text-[var(--text-secondary)]">
                          Doesn’t apply to this page
                        </div>
                      ) : null}
                    </div>
                    <Select
                      value={s.role}
                      onValueChange={(v) => void changeAccess(s, v)}
                      aria-label={`Access for ${s.name ?? "this person"}`}
                      options={
                        s.guest ? ROLE_OPTIONS.filter((o) => o.value !== "full") : ROLE_OPTIONS
                      }
                      disabled={!canShare || s.inherited}
                    />
                  </div>
                </EntriesContextMenu>
              ))}
            {!loadError && !shares.filter((s) => s.subjectType === "user").length ? (
              <p className="py-2 text-[13px] text-[var(--text-secondary)]">
                {isPrivate || restriction
                  ? "Not shared with anyone yet."
                  : "Only people with teamspace access can open this page."}
              </p>
            ) : null}
          </div>
          {canShare && viewer.role !== "guest" ? <GuestInvites pageId={pageId} /> : null}
        </DialogBody>
      ) : (
        <DialogBody className="easel-fade min-h-[260px] px-4 py-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[14px] font-medium">Publish to the web</div>
              <div className="text-[12px] text-[var(--text-secondary)]">
                Anyone with the link can read this page.
              </div>
            </div>
            <Switch
              checked={publish.published}
              disabled={publishing}
              onCheckedChange={async (v) => {
                const fallback = v ? "Couldn’t publish this page" : "Couldn’t turn off publishing";
                setPublishing(true);
                try {
                  if (v) {
                    const res = await apiPost<{ slug: string; path?: string }>(
                      `/api/pages/${pageId}/publish`,
                      {
                        allowSearchEngines: publish.allowSearchEngines,
                        allowDuplicate: publish.allowDuplicate,
                      },
                    );
                    savedSlug.current = res.slug;
                    setPublish((p) => ({
                      ...p,
                      published: true,
                      slug: res.slug,
                      path: res.path ?? p.path,
                    }));
                  } else {
                    await apiDelete(`/api/pages/${pageId}/publish`);
                    setPublish((p) => ({ ...p, published: false }));
                  }
                } catch (e) {
                  toast(e instanceof ApiError ? e.message : fallback, { tone: "error" });
                } finally {
                  setPublishing(false);
                }
              }}
            />
          </div>

          <div
            className="easel-collapse-rows"
            data-open={publish.published}
            inert={!publish.published}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="flex flex-col gap-3 px-0.5 pb-0.5 pt-4">
                <div className="flex items-center gap-2">
                  <Input
                    value={publish.slug}
                    onChange={(e) => setPublish((p) => ({ ...p, slug: e.target.value }))}
                    onBlur={async () => {
                      if (publish.slug === savedSlug.current) return;
                      try {
                        const res = await apiPost<{ slug: string; path?: string }>(
                          `/api/pages/${pageId}/publish`,
                          {
                            slug: publish.slug,
                            allowSearchEngines: publish.allowSearchEngines,
                            allowDuplicate: publish.allowDuplicate,
                          },
                        );
                        savedSlug.current = res.slug;
                        setPublish((p) => ({ ...p, slug: res.slug, path: res.path ?? p.path }));
                      } catch (e) {
                        // Put the last saved slug back: the link it names is still the live one.
                        setPublish((p) => ({ ...p, slug: savedSlug.current }));
                        toast(e instanceof ApiError ? e.message : "Couldn’t change the link", {
                          tone: "error",
                        });
                      }
                    }}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      if (!(await copyText(`${location.origin}${publish.path}`))) {
                        toast(COPY_FAILED, { tone: "error" });
                        return;
                      }
                      flashCopied("public");
                      toast("Public link copied");
                    }}
                  >
                    {copied === "public" ? (
                      <Check size={14} className="easel-check" />
                    ) : (
                      <Copy size={14} />
                    )}
                    {copied === "public" ? "Copied" : "Copy"}
                  </Button>
                </div>
                <label className="flex items-center justify-between text-[14px]">
                  Allow search engines
                  <Switch
                    checked={publish.allowSearchEngines}
                    onCheckedChange={async (v) => {
                      const previous = publish.allowSearchEngines;
                      setPublish((p) => ({ ...p, allowSearchEngines: v }));
                      try {
                        // The saved slug, not an unsaved edit in the field, is what this sends.
                        await apiPost(`/api/pages/${pageId}/publish`, {
                          slug: savedSlug.current,
                          allowSearchEngines: v,
                          allowDuplicate: publish.allowDuplicate,
                        });
                      } catch (e) {
                        setPublish((p) => ({ ...p, allowSearchEngines: previous }));
                        toast(e instanceof ApiError ? e.message : "Couldn’t change that setting", {
                          tone: "error",
                        });
                      }
                    }}
                  />
                </label>
                {/* No "Allow duplicate as template" switch: public pages have no Duplicate button
                  yet, so it would promise something that doesn't happen. The stored flag is kept. */}
              </div>
            </div>
          </div>
        </DialogBody>
      )}
    </ShareShell>
  );
}

type InviteRow = {
  id: string;
  role: "view" | "comment" | "edit";
  targetDiscordId: string | null;
  maxUses: number;
  uses: number;
  expiresAt: string;
};

const INVITE_ROLES = [
  { value: "view", label: "Can view" },
  { value: "comment", label: "Can comment" },
  { value: "edit", label: "Can edit" },
];

const GUEST_ROLES = ["view", "comment", "edit"] as const;

function GuestInvites({ pageId }: { pageId: string }) {
  const { toast } = useToast();
  const { user } = useWorkspace();
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [open, setOpen] = useState(false);
  // Preselects the role this person last invited a guest with (Can view the first time).
  const [role, setRole] = useState<string>(
    () => readLastChoice("guest-role", user.id, GUEST_ROLES) ?? "view",
  );
  const [discordId, setDiscordId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  const load = () =>
    apiGet<{ invites: InviteRow[] }>(`/api/pages/${pageId}/invites`)
      .then((r) => setInvites(r.invites))
      .catch(() => {});

  useEffect(() => {
    load();
  }, [pageId]);

  const revokeInvite = async (id: string) => {
    try {
      await apiDelete(`/api/pages/${pageId}/invites/${id}`);
      setInvites((prev) => prev.filter((x) => x.id !== id));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t revoke that invite", { tone: "error" });
    }
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiPost<{ link: string }>(`/api/pages/${pageId}/invites`, {
        role,
        targetDiscordId: discordId.trim() || null,
      });
      setLink(res.link);
      writeLastChoice("guest-role", user.id, role);
      setDiscordId("");
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not create the invite");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 border-t border-[var(--border)] pt-3">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-[12px] font-medium text-[var(--text-secondary)]">Guests</span>
        <Button
          size="xs"
          variant="subtle"
          onClick={() => {
            setOpen((v) => !v);
            setLink(null);
          }}
        >
          <UserPlus size={13} /> Invite a guest
        </Button>
      </div>

      {open ? (
        <div className="mt-2 flex flex-col gap-2 rounded-[8px] bg-[var(--bg-hover)] p-3">
          <p className="text-[12px] text-[var(--text-secondary)]">
            Guests sign in with Discord and only see this page. They do not need to be in your
            server.
          </p>
          <div className="flex items-center gap-2">
            <Select value={role} onValueChange={setRole} options={INVITE_ROLES} />
            <Input
              placeholder="Discord user id (optional)"
              value={discordId}
              inputMode="numeric"
              onChange={(e) => setDiscordId(e.target.value)}
            />
            <Button size="sm" variant="primary" loading={busy} onClick={create}>
              Create
            </Button>
          </div>
          {error ? <p className="text-[12px] text-[var(--danger-text)]">{error}</p> : null}
          {link ? (
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-[6px] bg-[var(--bg-primary)] px-2 py-1 font-mono text-[12px]">
                {link}
              </code>
              <Button
                size="xs"
                variant="outline"
                onClick={async () => {
                  if (await copyText(link)) toast("Invite link copied. It will not be shown again");
                  else toast(COPY_FAILED, { tone: "error" });
                }}
              >
                <Copy size={13} /> Copy
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {invites.length ? (
        <div className="mt-2 flex flex-col">
          {invites.map((i) => (
            <EntriesContextMenu
              key={i.id}
              entries={[
                {
                  type: "item",
                  label: "Revoke invite",
                  icon: <Trash2 size={15} />,
                  danger: true,
                  onSelect: () => void revokeInvite(i.id),
                },
              ]}
            >
              <div className="flex items-center gap-2 py-1.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px]">
                    {INVITE_ROLES.find((r) => r.value === i.role)?.label}
                    {i.targetDiscordId ? ` · for ${i.targetDiscordId}` : ""}
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)]">
                    Used {i.uses} of {i.maxUses} · expires {relativeTime(i.expiresAt)}
                  </div>
                </div>
                <Button size="xs" variant="danger" onClick={() => void revokeInvite(i.id)}>
                  Revoke
                </Button>
              </div>
            </EntriesContextMenu>
          ))}
        </div>
      ) : null}
    </div>
  );
}
