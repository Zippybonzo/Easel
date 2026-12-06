import { changedSinceVisit, shortAgoBare, shortName } from "@/lib/changed-since";
import { cn } from "@/lib/cn";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { fileSrc } from "@/lib/upload";
import { jumpBackIn, needsYou } from "@/server/db/queries/home";
import { unreadCount } from "@/server/db/queries/notifications";
import {
  favoritePages,
  onlyVisible,
  teammateEdits,
  upcomingPages,
} from "@/server/db/queries/pages";
import { startPageRedirect } from "@/server/start-page";
import { requireShellContext } from "@/server/tenancy/shell";
import { viewerFormat } from "@/server/user-format";
import { HomeStarter } from "@/ui/app/home/home-starter";
import { NeedsYou } from "@/ui/app/home/needs-you";
import {
  type HomeSection,
  dayOf as dayOfIn,
  isAllDay,
  nextDay,
  orderHomeSections,
  selectNeedsYou,
  ymd,
  zoneMidnight,
} from "@/ui/app/home/rank";
import { needsRow } from "@/ui/app/home/wording";
import { PageLink } from "@/ui/app/page-link";
import { Screen, ScreenSection } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";
import { ArriveOnce } from "@/ui/arrive-once";
import { gradientCss } from "@/ui/gradients";
import { CalendarDays, History, Inbox, LayoutTemplate, Pencil, Search, Star } from "@/ui/icons";
import { StarterCard } from "@/ui/onboarding/starter-card";
import { PageIcon } from "@/ui/page-icon";
import { PageTitle } from "@/ui/page-title";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Fragment } from "react";
import { HomeGreeting } from "./home-greeting";
import { RecentRail } from "./recent-rail";
import { RefreshOnTrash } from "./refresh-on-trash";
import { TZ_COOKIE } from "./tz";

const parse = (value: string | null) => {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

function coverStyle(raw: string | null): React.CSSProperties | undefined {
  const cover = parse(raw);
  if (!cover) return undefined;
  if (cover.type === "gradient") return { background: gradientCss(cover.id) };
  const url =
    cover.type === "file"
      ? fileSrc(cover.fileId, "thumb")
      : cover.type === "external"
        ? cover.url
        : null;
  return url
    ? {
        backgroundImage: `url(${url})`,
        backgroundSize: "cover",
        backgroundPosition: `center ${cover.position ?? 50}%`,
      }
    : undefined;
}

export const metadata = { title: "Home" };

/** Someone else edited the page after your last visit. The words with it say who and when. */
function ChangedDot({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Changed since your last visit"
      className={cn("h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]", className)}
    />
  );
}

/** A zone the runtime knows, from the viewer's cookie, or null so the client decides. */
function viewerZone(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const zone = decodeURIComponent(raw);
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

const UPCOMING_LIMIT = 8;

export default async function HomePage() {
  const auth = await requireShellContext();
  // Opening the workspace lands on whatever they chose as their start page (Home by default).
  const start = await startPageRedirect(auth, auth.workspace);
  if (start) redirect(start);
  // The person's own time zone, or (Automatic) the one their browser reported.
  const viewer = await viewerFormat(auth.user.id);
  const zone = viewer.zoneKnown
    ? viewer.format.timeZone
    : viewerZone((await cookies()).get(TZ_COOKIE)?.value);
  const now = new Date();
  const dayZone = zone ?? "UTC";
  const today = ymd(now, dayZone);
  const slug = auth.workspace.slug;
  const inboxHref = workspacePath(slug, "inbox");
  // From the start of the viewer's day, so something due today (an all-day date is UTC
  // midnight) still shows this afternoon.
  const fromIso =
    `${today}T00:00:00.000Z` < now.toISOString() ? `${today}T00:00:00.000Z` : now.toISOString();
  // Every read at once: Home is the most-loaded screen.
  const [jump, favorites, upcomingAll, edits, unread, needsAll] = await Promise.all([
    jumpBackIn(auth.user, auth.workspace.id, now, 12),
    favoritePages(auth.user.id, auth.workspace.id).then((rows) => onlyVisible(auth.user, rows)),
    upcomingPages(
      auth.user,
      fromIso,
      new Date(now.getTime() + 14 * 86400000).toISOString(),
      UPCOMING_LIMIT + 4,
      auth.workspace.id,
    ),
    teammateEdits(auth.user.id, auth.workspace.id, 24).then((rows) =>
      onlyVisible(auth.user, rows).then((visible) => visible.slice(0, 6)),
    ),
    unreadCount(auth.user.id, auth.workspace.id),
    needsYou(auth.user, auth.workspace.id, {
      now,
      today,
      zone: dayZone,
      dayEnd: zoneMidnight(nextDay(today), dayZone),
      inboxHref,
      home: workspacePath(slug),
    }),
  ]);

  const needs = selectNeedsYou(needsAll);
  const needsRows = needs.shown.map((item) =>
    needsRow(item, { now: now.getTime(), zone: dayZone, today }),
  );
  // A row already under Needs you (due today) isn't repeated under Upcoming.
  const dueIds = new Set(needsAll.filter((i) => i.group === "due").map((i) => i.pageId));
  const upcoming = upcomingAll.filter((p) => !dueIds.has(p.id)).slice(0, UPCOMING_LIMIT);

  const serverHour = zone
    ? Number(
        new Intl.DateTimeFormat("en-GB", {
          hour: "numeric",
          hourCycle: "h23",
          timeZone: zone,
        }).format(now),
      )
    : null;
  const tomorrow = ymd(new Date(now.getTime() + 86400000), dayZone);
  const weekEnd = ymd(new Date(now.getTime() + 7 * 86400000), dayZone);
  const dayOf = (iso: string) => dayOfIn(iso, dayZone);
  const relativeDay = (iso: string) => {
    const day = dayOf(iso);
    if (day === today) return "Today";
    if (day === tomorrow) return "Tomorrow";
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      timeZone: isAllDay(iso) ? "UTC" : dayZone,
    }).format(new Date(iso));
  };
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: dayZone }).format(
    now,
  );
  const thisWeek = upcoming.filter((page) => dayOf(page.value_date) <= weekEnd).length;
  const subline = zone ? (
    <>
      {new Intl.DateTimeFormat("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: zone,
      }).format(now)}
      {thisWeek ? ` · ${thisWeek} coming up this week` : null}
    </>
  ) : null;
  const shortcuts = [
    { label: "Search", href: workspacePath(slug, "search"), icon: <Search size={16} /> },
    { label: "Inbox", href: inboxHref, icon: <Inbox size={16} />, badge: unread },
    { label: "Calendar", href: workspacePath(slug, "calendar"), icon: <CalendarDays size={16} /> },
    {
      label: "Templates",
      href: workspacePath(slug, "templates"),
      icon: <LayoutTemplate size={16} />,
    },
  ];

  const order = orderHomeSections({
    needs: needsRows.length,
    jump: jump.length,
    upcoming: upcoming.length,
    upcomingToday: upcoming.filter((page) => dayOf(page.value_date) === today).length,
    edits: edits.length,
    changedEdits: edits.filter((page: any) => page.changed_since_visit).length,
    favorites: favorites.length,
  });

  const sections: Record<HomeSection, () => React.ReactNode> = {
    needs: () => <NeedsYou rows={needsRows} hidden={needs.hidden} inboxHref={inboxHref} />,
    starter: () => (
      <HomeStarter
        starter={<StarterCard userId={auth.user.id} workspaceId={auth.workspace.id} />}
        templatesHref={workspacePath(slug, "templates")}
        importHref={workspacePath(slug, "settings/import")}
        canCreate={auth.role !== "guest"}
      />
    ),
    jump: () => (
      <ScreenSection title="Jump back in" icon={<History size={14} />}>
        <RecentRail count={jump.length}>
          {jump.map((page) => {
            const style = coverStyle(page.cover_json);
            const changed = changedSinceVisit(page, auth.user.id);
            return (
              <PageLink
                key={page.id}
                intent={{
                  id: page.id,
                  title: page.title ?? "",
                  icon: parse(page.icon_json),
                  kind: page.kind as never,
                  cover: parse(page.cover_json),
                }}
                // Lifts 2px under the pointer. The shadow is a class, not a style, so hover can
                // change it.
                className="group relative flex h-[144px] w-[144px] shrink-0 flex-col overflow-hidden rounded-[8px] bg-[var(--bg-primary)] shadow-[var(--shadow-card)] transition-[box-shadow,translate] duration-(--dur-fade) ease-(--ease-out) hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)] active:translate-y-0"
              >
                <div
                  className="h-[44px] shrink-0 bg-[var(--bg-secondary)]"
                  style={style}
                  aria-hidden
                />
                {/* On the cover strip, ringed so it reads on any cover, which leaves the
                    whole footer for who edited and when. */}
                {changed ? (
                  <ChangedDot className="absolute right-3 top-3 h-2 w-2 ring-2 ring-[var(--bg-primary)]" />
                ) : null}
                <div className="absolute left-4 top-[28px]">
                  <PageIcon icon={parse(page.icon_json)} size={26} kind={page.kind as never} />
                </div>
                <div className="flex flex-1 flex-col justify-between px-4 pb-3 pt-6">
                  <PageTitle
                    title={page.title}
                    firstLine={page.first_line}
                    className="line-clamp-2 text-[14px] font-semibold leading-[1.3]"
                  />
                  {changed ? (
                    // One line: "Sam edited 2h". A long name gives way (ellipsis) before the
                    // time does; the full sentence is in the tooltip.
                    <span
                      className="flex h-[18px] min-w-0 text-[12px] leading-[18px] text-[var(--text-secondary)]"
                      title={`${page.editor_name} edited this ${relativeTime(page.last_edited_at!)}, since your last visit`}
                    >
                      <span className="min-w-0 truncate">{shortName(page.editor_name)} edited</span>
                      <span className="shrink-0 whitespace-pre">{` ${shortAgoBare(page.last_edited_at!)}`}</span>
                    </span>
                  ) : page.weekdayHabit ? (
                    // Why it is up front today: the quiet "it decided" note.
                    <span
                      className="truncate text-[12px] text-[var(--text-secondary)]"
                      title={`You often open this on ${weekday}s`}
                    >
                      Most {weekday}s
                    </span>
                  ) : (
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      {relativeTime(page.visited_at)}
                    </span>
                  )}
                </div>
              </PageLink>
            );
          })}
        </RecentRail>
      </ScreenSection>
    ),
    upcoming: () => (
      <ScreenSection title="Upcoming" icon={<CalendarDays size={14} />}>
        <div
          className="flex flex-col rounded-[8px] bg-[var(--bg-primary)] p-1"
          style={{ boxShadow: "var(--shadow-card)" }}
        >
          {upcoming.map((page) => {
            const date = new Date(page.value_date);
            const dateZone = isAllDay(page.value_date) ? "UTC" : dayZone;
            return (
              <PageLink
                key={`${page.id}-${page.value_date}`}
                intent={{ id: page.id, title: page.title ?? "", icon: parse(page.icon_json) }}
                className="easel-hover flex min-h-9 items-center gap-3 rounded-[6px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
              >
                <span className="w-12 shrink-0 text-[13px] tabular-nums text-[var(--text-secondary)]">
                  {new Intl.DateTimeFormat("en-GB", {
                    day: "numeric",
                    month: "short",
                    timeZone: dateZone,
                  }).format(date)}
                </span>
                <PageIcon icon={parse(page.icon_json)} size={16} />
                <PageTitle
                  title={page.title}
                  firstLine={page.first_line}
                  className="min-w-0 flex-1 truncate text-[14px]"
                />
                <span
                  className={cn(
                    "shrink-0 text-[12px]",
                    dayOf(page.value_date) === today
                      ? "font-medium text-[var(--accent-text)]"
                      : "text-[var(--text-secondary)]",
                  )}
                >
                  {relativeDay(page.value_date)}
                </span>
              </PageLink>
            );
          })}
        </div>
      </ScreenSection>
    ),
    edits: () => (
      <ScreenSection title="Edited by teammates" icon={<Pencil size={14} />}>
        <div
          className="flex flex-col rounded-[8px] bg-[var(--bg-primary)] p-1"
          style={{ boxShadow: "var(--shadow-card)" }}
        >
          {edits.map((page: any) => (
            <PageLink
              key={page.id}
              intent={{
                id: page.id,
                title: page.title ?? "",
                icon: parse(page.icon_json),
                kind: page.kind,
              }}
              className="easel-hover flex min-h-9 items-center gap-3 rounded-[6px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
            >
              <PageIcon icon={parse(page.icon_json)} size={16} kind={page.kind} />
              <PageTitle
                title={page.title}
                firstLine={page.first_line}
                className="min-w-0 flex-1 truncate text-[14px]"
              />
              <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                {page.changed_since_visit ? <ChangedDot /> : null}
                {page.editor_name} · {relativeTime(page.last_edited_at)}
              </span>
            </PageLink>
          ))}
        </div>
      </ScreenSection>
    ),
    favorites: () => (
      <ScreenSection title="Favourites" icon={<Star size={14} />} className="mb-0">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
          {favorites.map((page: any) => (
            <PageLink
              key={page.id}
              intent={{
                id: page.id,
                title: page.title ?? "",
                icon: parse(page.icon_json),
                kind: page.kind,
              }}
              className="easel-hover flex h-10 items-center gap-2 rounded-[8px] bg-[var(--bg-primary)] px-3 hover:bg-[var(--bg-hover)]"
              style={{ boxShadow: "var(--shadow-card)" }}
            >
              <PageIcon icon={parse(page.icon_json)} size={18} kind={page.kind} />
              <PageTitle
                title={page.title}
                firstLine={page.first_line}
                className="truncate text-[14px]"
              />
            </PageLink>
          ))}
        </div>
      </ScreenSection>
    ),
  };

  return (
    <>
      <PageChrome
        breadcrumbs={[{ id: "home", title: "Home", href: workspacePath(auth.workspace.slug) }]}
        meta={null}
      />
      <RefreshOnTrash />
      <Screen width="wide" className="sm:pt-16">
        <ArriveOnce id="home">
          <HomeGreeting
            name={auth.user.globalName || auth.user.username}
            serverHour={serverHour}
            subline={subline}
          />

          {/* On a phone the sidebar is behind the menu button, so its main places sit here too. */}
          <nav aria-label="Shortcuts" className="mb-10 grid grid-cols-2 gap-2 md:hidden">
            {shortcuts.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className="easel-hover flex h-10 items-center gap-2 rounded-[8px] bg-[var(--bg-primary)] px-3 text-[14px] hover:bg-[var(--bg-hover)]"
                style={{ boxShadow: "var(--shadow-card)" }}
              >
                <span className="text-[var(--text-tertiary)]">{item.icon}</span>
                <span className="flex-1 truncate">{item.label}</span>
                {item.badge ? (
                  <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--danger-fill)] px-1 text-[11px] font-semibold leading-none tabular-nums text-white">
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                ) : null}
              </Link>
            ))}
          </nav>

          {order.map((section) => (
            <Fragment key={section}>{sections[section]()}</Fragment>
          ))}
        </ArriveOnce>
      </Screen>
    </>
  );
}
