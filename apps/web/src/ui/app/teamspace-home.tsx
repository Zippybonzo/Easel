"use client";

import { apiPost } from "@/lib/fetcher";
import type { TeamspaceSettings } from "@/lib/teamspace-settings";
import { relativeTime } from "@/lib/time";
import type { SidebarNode, TeamspaceEdit } from "@/server/db/queries/sidebar";
import type { JoinOutcome } from "@/server/permissions/teamspace-rules";
import { Clock, FileText, Pin, Plus, Settings, UserPlus } from "@/ui/icons";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AvatarStack } from "../avatar";
import { Button } from "../button";
import { gradientCss } from "../gradients";
import { PageIcon } from "../page-icon";
import { PageTitle } from "../page-title";
import { useToast } from "../toast";
import { announceNavigation, announceNewPage } from "./nav-intent";
import { PageLink } from "./page-link";
import { openTeamspaceSettings, refreshSidebar } from "./teamspace-dialogs";
import { ACCESS_OPTIONS, type TeamspaceAccess } from "./teamspace-fields";
import { TeamspaceTile, teamspaceColorVars } from "./teamspace-tile";

type Member = { id: string; name: string; avatarUrl: string | null; role: string };

function bannerStyle(settings: TeamspaceSettings): React.CSSProperties | null {
  if (!settings.cover) return null;
  if (settings.cover === "accent") return teamspaceColorVars(settings.color ?? "gray");
  return { background: gradientCss(settings.cover) };
}

function Heading({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <h2 className="mb-2 flex items-center gap-1.5 px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
      <span className="flex h-4 w-4 items-center justify-center text-[var(--text-tertiary)]">
        {icon}
      </span>
      {children}
    </h2>
  );
}

const intent = (node: SidebarNode) => ({
  id: node.id,
  title: node.title,
  icon: node.icon,
  kind: node.kind,
});

export function TeamspaceHome({
  teamspace,
  members,
  pages,
  recent,
  canManage,
  join,
}: {
  teamspace: {
    id: string;
    name: string;
    icon: string | null;
    description: string | null;
    access: TeamspaceAccess;
    settings: TeamspaceSettings;
  };
  members: Member[];
  pages: SidebarNode[];
  recent: TeamspaceEdit[];
  canManage: boolean;
  join: JoinOutcome;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const [joining, setJoining] = useState(false);
  const [creating, setCreating] = useState(false);
  const banner = bannerStyle(teamspace.settings);
  const access = ACCESS_OPTIONS.find((a) => a.value === teamspace.access);
  const pinned = new Set(teamspace.settings.pinnedPageIds);
  const pinnedPages = pages.filter((p) => pinned.has(p.id));
  const otherPages = pages.filter((p) => !pinned.has(p.id));

  const requestJoin = async () => {
    setJoining(true);
    try {
      const res = await apiPost<{ status: string }>(`/api/teamspaces/${teamspace.id}/join`);
      toast(
        res.status === "requested"
          ? "Asked the teamspace owners to add you"
          : `You joined ${teamspace.name}`,
      );
      refreshSidebar();
      router.refresh();
    } catch (e) {
      toast((e as Error).message || "Couldn’t join the teamspace", { tone: "error" });
    } finally {
      setJoining(false);
    }
  };

  const newPage = async () => {
    setCreating(true);
    // The empty page is on screen, its title taking keys, while the server makes it.
    const made = announceNewPage();
    try {
      const page = await apiPost<{ id: string }>("/api/pages", {
        parentType: "teamspace",
        parentId: teamspace.id,
      });
      refreshSidebar();
      made(page.id);
      announceNavigation({
        id: page.id,
        title: "",
        icon: null,
        kind: "page",
        cover: null,
        fresh: true,
      });
      router.push(`/${page.id}`);
    } catch (e) {
      made(null);
      toast((e as Error).message || "Could not create the page", { tone: "error" });
      setCreating(false);
    }
  };

  const canEdit = join === "member" || canManage;

  return (
    <div className="pb-16">
      {banner ? (
        <div className="easel-ts-banner" style={banner} aria-hidden />
      ) : (
        <div className="h-12 sm:h-20" aria-hidden />
      )}
      <div className="mx-auto w-full max-w-[960px] px-4 sm:px-12">
        <div className={banner ? "-mt-9" : ""}>
          <div className="inline-flex rounded-[12px] bg-[var(--bg-primary)] p-1">
            <TeamspaceTile
              name={teamspace.name}
              icon={teamspace.icon}
              color={teamspace.settings.color}
              size={64}
            />
          </div>
        </div>
        <h1 className="mt-3 text-[32px] font-semibold leading-tight tracking-[-0.01em] [text-wrap:balance]">
          {teamspace.name}
        </h1>
        {teamspace.description ? (
          <p className="mt-2 max-w-[640px] whitespace-pre-line text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {teamspace.description}
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          <button
            type="button"
            onClick={() => openTeamspaceSettings(teamspace.id, "members")}
            className="easel-hover -ml-1 flex items-center gap-2 rounded-[6px] px-1 py-0.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <AvatarStack users={members} max={5} size={22} />
            <span>
              {members.length} member{members.length === 1 ? "" : "s"}
            </span>
          </button>
          <span className="flex items-center gap-1 text-[13px] text-[var(--text-secondary)]">
            <span className="flex text-[var(--text-tertiary)] [&_svg]:h-3.5 [&_svg]:w-3.5">
              {access?.icon}
            </span>
            {access?.label}
          </span>
          <span className="flex-1" />
          <div className="flex items-center gap-1.5">
            {join === "join" ? (
              <Button size="sm" variant="primary" loading={joining} onClick={requestJoin}>
                Join teamspace
              </Button>
            ) : join === "request" ? (
              <Button size="sm" variant="outline" loading={joining} onClick={requestJoin}>
                Request to join
              </Button>
            ) : null}
            {canManage ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => openTeamspaceSettings(teamspace.id, "members")}
              >
                <UserPlus size={14} /> Add members
              </Button>
            ) : null}
            {/* Someone still deciding whether to join has one thing to do here; the member
                count above already shows who is in it. */}
            {join === "member" || canManage ? (
              <Button
                size="sm"
                variant="subtle"
                onClick={() => openTeamspaceSettings(teamspace.id)}
                aria-label="Teamspace settings"
              >
                <Settings size={14} />
                <span className="max-sm:hidden">Settings</span>
              </Button>
            ) : null}
          </div>
        </div>

        {pinnedPages.length ? (
          <section className="mt-10">
            <Heading icon={<Pin size={14} />}>Pinned</Heading>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {pinnedPages.map((p) => (
                <PageLink
                  key={p.id}
                  intent={intent(p)}
                  // Lifts like Home's Jump back in cards; the shadow is a class so hover can change it.
                  className="flex h-[84px] flex-col justify-between rounded-[8px] bg-[var(--bg-primary)] p-3 shadow-[var(--shadow-card)] transition-[box-shadow,translate] duration-(--dur-fade) ease-(--ease-out) hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)] active:translate-y-0"
                >
                  <PageIcon icon={p.icon} size={22} kind={p.kind} />
                  <PageTitle
                    title={p.title}
                    firstLine={p.firstLine}
                    className="truncate text-[14px] font-medium"
                  />
                </PageLink>
              ))}
            </div>
          </section>
        ) : null}

        <div className="mt-10 grid gap-10 md:grid-cols-2">
          <section>
            <Heading icon={<FileText size={14} />}>Pages</Heading>
            {otherPages.length ? (
              <ul className="-mx-2 flex flex-col">
                {otherPages.map((p) => (
                  <li key={p.id}>
                    <PageLink
                      intent={intent(p)}
                      className="easel-hover flex h-8 items-center gap-2 rounded-[6px] px-2 text-[14px] hover:bg-[var(--bg-hover)]"
                    >
                      <span className="flex h-5 w-5 items-center justify-center text-[var(--text-tertiary)]">
                        <PageIcon icon={p.icon} size={16} kind={p.kind} />
                      </span>
                      <PageTitle
                        title={p.title}
                        firstLine={p.firstLine}
                        className="min-w-0 flex-1 truncate"
                      />
                    </PageLink>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-0.5 text-[14px] text-[var(--text-tertiary)]">No pages yet.</p>
            )}
            {canEdit ? (
              <button
                type="button"
                disabled={creating}
                onClick={newPage}
                className="easel-hover -mx-2 mt-1 flex h-8 w-[calc(100%+16px)] items-center gap-2 rounded-[6px] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] disabled:opacity-60"
              >
                <span className="flex h-5 w-5 items-center justify-center">
                  <Plus size={16} />
                </span>
                New page
              </button>
            ) : null}
          </section>
          <section>
            <Heading icon={<Clock size={14} />}>Recently edited</Heading>
            {recent.length ? (
              <ul className="-mx-2 flex flex-col">
                {recent.map((p) => (
                  <li key={p.id}>
                    <PageLink
                      intent={intent(p)}
                      className="easel-hover flex h-8 items-center gap-2 rounded-[6px] px-2 text-[14px] hover:bg-[var(--bg-hover)]"
                    >
                      <span className="flex h-5 w-5 items-center justify-center text-[var(--text-tertiary)]">
                        <PageIcon icon={p.icon} size={16} kind={p.kind} />
                      </span>
                      <PageTitle
                        title={p.title}
                        firstLine={p.firstLine}
                        className="min-w-0 flex-1 truncate"
                      />
                      <span className="shrink-0 truncate text-[12px] text-[var(--text-tertiary)]">
                        {p.editorName ? `${p.editorName} · ` : ""}
                        {relativeTime(p.editedAt)}
                      </span>
                    </PageLink>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-0.5 text-[14px] text-[var(--text-tertiary)]">
                Edits in this teamspace show up here.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
