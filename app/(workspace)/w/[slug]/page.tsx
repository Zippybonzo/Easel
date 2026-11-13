import { changedSinceVisit, shortAgo, shortName } from "@/lib/changed-since";
import { cn } from "@/lib/cn";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { fileSrc } from "@/lib/upload";
import { unreadCount } from "@/server/db/queries/notifications";
import {
  favoritePages,
  onlyVisible,
  recentPages,
  teammateEdits,
  upcomingPages,
} from "@/server/db/queries/pages";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageLink } from "@/ui/app/page-link";
import { Screen, ScreenSection } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";
import { ArriveOnce } from "@/ui/arrive-once";
import { gradientCss } from "@/ui/gradients";
import { CalendarDays, Clock, Inbox, LayoutTemplate, Pencil, Search, Star } from "@/ui/icons";
import { StarterCard } from "@/ui/onboarding/starter-card";
import { PageIcon } from "@/ui/page-icon";
import { cookies } from "next/headers";
import Link from "next/link";
import { HomeGreeting } from "./home-greeting";
import { RecentRail } from "./recent-rail";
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

/** Y-M-D of an instant in a zone, for comparing calendar days. */
const ymd = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

/** All-day dates are stored as UTC midnight; they read as that calendar day everywhere. */
const isAllDay = (iso: string) => iso.endsWith("T00:00:00.000Z") || /^\d{4}-\d{2}-\d{2}$/.test(iso);

export default async function HomePage() {
  const auth = await requireShellContext();
  const zone = viewerZone((await cookies()).get(TZ_COOKIE)?.value);
  const now = new Date();
  const dayZone = zone ?? "UTC";
  const today = ymd(now, dayZone);
  // From the start of the viewer's day, so something due today (an all-day date is UTC
  // midnight) still shows this afternoon.
  const fromIso =
    `${today}T00:00:00.000Z` < now.toISOString() ? `${today}T00:00:00.000Z` : now.toISOString();
  const [recent, favorites, upcoming, edits, unread] = await Promise.all([
    recentPages(auth.user.id, 12, auth.workspace.id).then((rows) => onlyVisible(auth.user, rows)),
    favoritePages(auth.user.id, auth.workspace.id).then((rows) => onlyVisible(auth.user, rows)),
    upcomingPages(
      auth.user,
      fromIso,
      new Date(now.getTime() + 14 * 86400000).toISOString(),
      8,
      auth.workspace.id,
    ),
    teammateEdits(auth.user.id, auth.workspace.id, 24).then((rows) =>
      onlyVisible(auth.user, rows).then((visible) => visible.slice(0, 6)),
    ),
    unreadCount(auth.user.id, auth.workspace.id),
  ]);
  const slug = auth.workspace.slug;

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
  const dayOf = (iso: string) => ymd(new Date(iso), isAllDay(iso) ? "UTC" : dayZone);
  const relativeDay = (iso: string) => {
    const day = dayOf(iso);
    if (day === today) return "Today";
    if (day === tomorrow) return "Tomorrow";
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      timeZone: isAllDay(iso) ? "UTC" : dayZone,
    }).format(new Date(iso));
  };
  const thisWeek = upcoming.filter((page: any) => dayOf(page.value_date) <= weekEnd).length;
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
    {
      label: "Inbox",
      href: workspacePath(slug, "inbox"),
      icon: <Inbox size={16} />,
      badge: unread,
    },
    { label: "Calendar", href: workspacePath(slug, "calendar"), icon: <CalendarDays size={16} /> },
    {
      label: "Templates",
      href: workspacePath(slug, "templates"),
      icon: <LayoutTemplate size={16} />,
    },
  ];

  return (
    <>
      <PageChrome
        breadcrumbs={[{ id: "home", title: "Home", href: workspacePath(auth.workspace.slug) }]}
        meta={null}
      />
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
                className="easel-hover flex h-10 items-center gap-2 rounded-[12px] bg-[var(--bg-primary)] px-3 text-[14px] hover:bg-[var(--bg-hover)]"
                style={{ boxShadow: "var(--shadow-card)" }}
              >
                <span className="text-[var(--text-tertiary)]">{item.icon}</span>
                <span className="flex-1 truncate">{item.label}</span>
                {item.badge ? (
                  <span className="rounded-full bg-[var(--danger-fill)] px-1.5 text-[11px] font-semibold leading-[18px] tabular-nums text-white">
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                ) : null}
              </Link>
            ))}
          </nav>

          <ScreenSection title="Recently visited" icon={<Clock size={14} />}>
            {recent.length ? (
              <RecentRail count={recent.length}>
                {recent.map((page: any) => {
                  const style = coverStyle(page.cover_json);
                  const changed = changedSinceVisit(page, auth.user.id);
                  return (
                    <PageLink
                      key={page.id}
                      intent={{
                        id: page.id,
                        title: page.title ?? "",
                        icon: parse(page.icon_json),
                        kind: page.kind,
                      }}
                      className="group relative flex h-[144px] w-[144px] shrink-0 flex-col overflow-hidden rounded-[12px] bg-[var(--bg-primary)] transition-shadow hover:shadow-[var(--shadow-card-hover)]"
                      style={{ boxShadow: "var(--shadow-card)" }}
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
                        <PageIcon icon={parse(page.icon_json)} size={26} kind={page.kind} />
                      </div>
                      <div className="flex flex-1 flex-col justify-between px-4 pb-3 pt-6">
                        <span className="line-clamp-2 text-[14px] font-semibold leading-[1.3]">
                          {page.title || "Untitled"}
                        </span>
                        {changed ? (
                          // One line: "Sam edited 2h ago", and when a longer name leaves no
                          // room, the time wraps onto a clipped second line, leaving "Thomas
                          // edited". The full sentence is in the tooltip.
                          <span
                            className="flex h-[18px] min-w-0 flex-wrap overflow-hidden text-[12px] leading-[18px] text-[var(--text-secondary)]"
                            title={`${page.editor_name} edited this ${relativeTime(page.last_edited_at)}, since your last visit`}
                          >
                            <span className="max-w-full truncate">
                              {shortName(page.editor_name)} edited
                            </span>
                            <span className="whitespace-pre">{` ${shortAgo(page.last_edited_at)}`}</span>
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
            ) : (
              <StarterCard userId={auth.user.id} workspaceId={auth.workspace.id}>
                <p className="px-0.5 text-[14px] text-[var(--text-secondary)]">
                  Pages you open will show up here.
                </p>
              </StarterCard>
            )}
          </ScreenSection>

          {upcoming.length ? (
            <ScreenSection title="Upcoming" icon={<CalendarDays size={14} />}>
              <div
                className="flex flex-col rounded-[12px] bg-[var(--bg-primary)] p-1"
                style={{ boxShadow: "var(--shadow-card)" }}
              >
                {upcoming.map((page: any) => {
                  const date = new Date(page.value_date);
                  const dateZone = isAllDay(page.value_date) ? "UTC" : dayZone;
                  return (
                    <PageLink
                      key={`${page.id}-${page.value_date}`}
                      intent={{ id: page.id, title: page.title ?? "", icon: parse(page.icon_json) }}
                      className="easel-hover flex min-h-9 items-center gap-3 rounded-[8px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                    >
                      <span className="flex w-10 shrink-0 flex-col items-center leading-none">
                        <span className="text-[11px] font-medium uppercase text-[var(--text-secondary)]">
                          {new Intl.DateTimeFormat("en-GB", {
                            month: "short",
                            timeZone: dateZone,
                          }).format(date)}
                        </span>
                        <span className="mt-0.5 text-[16px] font-semibold tabular-nums">
                          {new Intl.DateTimeFormat("en-GB", {
                            day: "numeric",
                            timeZone: dateZone,
                          }).format(date)}
                        </span>
                      </span>
                      <PageIcon icon={parse(page.icon_json)} size={16} />
                      <span className="min-w-0 flex-1 truncate text-[14px]">
                        {page.title || "Untitled"}
                      </span>
                      <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
                        {relativeDay(page.value_date)}
                      </span>
                    </PageLink>
                  );
                })}
              </div>
            </ScreenSection>
          ) : null}

          {edits.length ? (
            <ScreenSection title="Edited by teammates" icon={<Pencil size={14} />}>
              <div
                className="flex flex-col rounded-[12px] bg-[var(--bg-primary)] p-1"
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
                    className="easel-hover flex min-h-9 items-center gap-3 rounded-[8px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                  >
                    <PageIcon icon={parse(page.icon_json)} size={16} kind={page.kind} />
                    <span className="min-w-0 flex-1 truncate text-[14px]">
                      {page.title || "Untitled"}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                      {page.changed_since_visit ? <ChangedDot /> : null}
                      {page.editor_name} · {relativeTime(page.last_edited_at)}
                    </span>
                  </PageLink>
                ))}
              </div>
            </ScreenSection>
          ) : null}

          {favorites.length ? (
            <ScreenSection title="Favorites" icon={<Star size={14} />} className="mb-0">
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
                    className="easel-hover flex h-10 items-center gap-2 rounded-[12px] bg-[var(--bg-primary)] px-3 hover:bg-[var(--bg-hover)]"
                    style={{ boxShadow: "var(--shadow-card)" }}
                  >
                    <PageIcon icon={parse(page.icon_json)} size={18} kind={page.kind} />
                    <span className="truncate text-[14px]">{page.title || "Untitled"}</span>
                  </PageLink>
                ))}
              </div>
            </ScreenSection>
          ) : null}
        </ArriveOnce>
      </Screen>
    </>
  );
}
