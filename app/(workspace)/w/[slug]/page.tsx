import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { fileSrc } from "@/lib/upload";
import { favoritePages, onlyVisible, recentPages, upcomingPages } from "@/server/db/queries/pages";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageLink } from "@/ui/app/page-link";
import { PageChrome } from "@/ui/app/shell";
import { gradientCss } from "@/ui/gradients";
import { PageIcon } from "@/ui/page-icon";
import { CalendarDays, Clock, Star } from "lucide-react";
import type { ReactNode } from "react";
import { HomeGreeting } from "./home-greeting";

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

function SectionTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h2 className="mb-2.5 flex items-center gap-1.5 px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
      <span className="flex h-4 w-4 items-center justify-center text-[var(--text-tertiary)]">
        {icon}
      </span>
      {children}
    </h2>
  );
}

export default async function HomePage() {
  const auth = await requireShellContext();
  const [recent, favorites, upcoming] = await Promise.all([
    recentPages(auth.user.id, 12, auth.workspace.id).then((rows) => onlyVisible(auth.user, rows)),
    favoritePages(auth.user.id, auth.workspace.id).then((rows) => onlyVisible(auth.user, rows)),
    upcomingPages(
      auth.user,
      new Date().toISOString(),
      new Date(Date.now() + 14 * 86400000).toISOString(),
      8,
      auth.workspace.id,
    ),
  ]);

  return (
    <>
      <PageChrome
        breadcrumbs={[{ id: "home", title: "Home", href: workspacePath(auth.workspace.slug) }]}
        meta={null}
      />
      <div className="mx-auto w-full max-w-[900px] px-6 py-12 sm:px-12 sm:py-16">
        <HomeGreeting name={auth.user.globalName || auth.user.username} />

        <section className="mb-10">
          <SectionTitle icon={<Clock size={13} />}>Recently visited</SectionTitle>
          {recent.length ? (
            <div className="easel-scroll easel-touch-scroll -mx-1 flex gap-4 overflow-x-auto px-1 pb-3 pt-1">
              {recent.map((page: any) => {
                const style = coverStyle(page.cover_json);
                return (
                  <PageLink
                    key={page.id}
                    intent={{
                      id: page.id,
                      title: page.title ?? "",
                      icon: parse(page.icon_json),
                      kind: page.kind,
                    }}
                    className="group relative flex h-[144px] w-[144px] shrink-0 flex-col overflow-hidden rounded-[16px] bg-[var(--bg-primary)] transition-[box-shadow,transform] duration-150 hover:shadow-[var(--shadow-card-hover)]"
                    style={{ boxShadow: "var(--shadow-card)" }}
                  >
                    <div
                      className="h-[44px] shrink-0 bg-[var(--bg-secondary)]"
                      style={style}
                      aria-hidden
                    />
                    <div className="absolute left-4 top-[28px]">
                      <PageIcon icon={parse(page.icon_json)} size={26} kind={page.kind} />
                    </div>
                    <div className="flex flex-1 flex-col justify-between px-4 pb-3 pt-6">
                      <span className="line-clamp-2 text-[14px] font-semibold leading-[1.3]">
                        {page.title || "Untitled"}
                      </span>
                      <span className="text-[12px] text-[var(--text-tertiary)]">
                        {relativeTime(page.visited_at)}
                      </span>
                    </div>
                  </PageLink>
                );
              })}
            </div>
          ) : (
            <p className="px-0.5 text-[14px] text-[var(--text-tertiary)]">
              Pages you open will show up here.
            </p>
          )}
        </section>

        {upcoming.length ? (
          <section className="mb-10">
            <SectionTitle icon={<CalendarDays size={13} />}>Upcoming</SectionTitle>
            <div
              className="flex flex-col rounded-[16px] bg-[var(--bg-primary)] p-2"
              style={{ boxShadow: "var(--shadow-card)" }}
            >
              {upcoming.map((page: any) => {
                const date = new Date(page.value_date);
                return (
                  <PageLink
                    key={`${page.id}-${page.value_date}`}
                    intent={{ id: page.id, title: page.title ?? "", icon: parse(page.icon_json) }}
                    className="easel-hover flex items-center gap-3 rounded-[10px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex w-10 shrink-0 flex-col items-center leading-none">
                      <span className="text-[11px] font-medium uppercase text-[var(--danger)]">
                        {date.toLocaleDateString("en-GB", { month: "short" })}
                      </span>
                      <span className="mt-0.5 text-[16px] font-semibold">{date.getDate()}</span>
                    </span>
                    <PageIcon icon={parse(page.icon_json)} size={16} />
                    <span className="min-w-0 flex-1 truncate text-[14px]">
                      {page.title || "Untitled"}
                    </span>
                    <span className="text-[12px] text-[var(--text-tertiary)]">
                      {date.toLocaleDateString("en-GB", { weekday: "short" })}
                    </span>
                  </PageLink>
                );
              })}
            </div>
          </section>
        ) : null}

        {favorites.length ? (
          <section>
            <SectionTitle icon={<Star size={13} />}>Favorites</SectionTitle>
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
          </section>
        ) : null}
      </div>
    </>
  );
}
