import { relativeTime } from "@/lib/time";
import { getAuth } from "@/server/auth/current-user";
import { all } from "@/server/db/client";
import { favoritePages, recentPages } from "@/server/db/queries/pages";
import { PageChrome } from "@/ui/app/shell";
import { PageIcon } from "@/ui/page-icon";
import Link from "next/link";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default async function HomePage() {
  const auth = await getAuth();
  if (!auth) return null;
  const [recent, favorites, upcoming] = await Promise.all([
    recentPages(auth.user.id, 12),
    favoritePages(auth.user.id),
    all<any>(
      `SELECT p.id, p.title, p.icon_json, pv.value_date
       FROM property_values pv
       JOIN properties pr ON pr.id = pv.property_id AND pr.type = 'date'
       JOIN pages p ON p.id = pv.page_id
       WHERE p.archived = 0 AND pv.value_date >= ? AND pv.value_date <= ?
       ORDER BY pv.value_date LIMIT 8`,
      [new Date().toISOString(), new Date(Date.now() + 14 * 86400000).toISOString()],
    ),
  ]);

  return (
    <>
      <PageChrome breadcrumbs={[{ id: "home", title: "Home" }]} meta={null} />
      <div className="mx-auto w-full max-w-[900px] px-12 py-16">
        <h1 className="mb-10 text-center text-[28px] font-bold">
          {greeting()}, {auth.user.globalName || auth.user.username}
        </h1>

        <section className="mb-10">
          <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
            Recently visited
          </h2>
          {recent.length ? (
            <div className="flex gap-3 overflow-x-auto easel-scroll pb-2">
              {recent.map((page: any) => (
                <Link
                  key={page.id}
                  href={`/${page.id}`}
                  className="flex h-[120px] w-[160px] shrink-0 flex-col justify-between rounded-[6px] border border-[var(--border)] p-3 transition-shadow hover:shadow-[var(--shadow-card-hover)]"
                  style={{ boxShadow: "var(--shadow-card)" }}
                >
                  <PageIcon icon={page.icon_json ? JSON.parse(page.icon_json) : null} size={22} />
                  <span className="line-clamp-2 text-[14px] font-medium">
                    {page.title || "Untitled"}
                  </span>
                  <span className="text-[11px] text-[var(--text-tertiary)]">
                    {relativeTime(page.visited_at)}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-[14px] text-[var(--text-tertiary)]">
              Pages you open will show up here.
            </p>
          )}
        </section>

        {upcoming.length ? (
          <section className="mb-10">
            <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
              Upcoming
            </h2>
            <div className="flex flex-col">
              {upcoming.map((page: any) => (
                <Link
                  key={`${page.id}-${page.value_date}`}
                  href={`/${page.id}`}
                  className="flex items-center gap-2 rounded-[4px] px-2 py-2 hover:bg-[var(--bg-hover)]"
                >
                  <PageIcon icon={page.icon_json ? JSON.parse(page.icon_json) : null} size={16} />
                  <span className="min-w-0 flex-1 truncate text-[14px]">
                    {page.title || "Untitled"}
                  </span>
                  <span className="text-[12px] text-[var(--text-tertiary)]">
                    {new Date(page.value_date).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                    })}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        {favorites.length ? (
          <section>
            <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
              Favorites
            </h2>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
              {favorites.map((page: any) => (
                <Link
                  key={page.id}
                  href={`/${page.id}`}
                  className="flex items-center gap-2 rounded-[6px] border border-[var(--border)] px-3 py-2.5 hover:bg-[var(--bg-hover)]"
                >
                  <PageIcon
                    icon={page.icon_json ? JSON.parse(page.icon_json) : null}
                    size={18}
                    kind={page.kind}
                  />
                  <span className="truncate text-[14px]">{page.title || "Untitled"}</span>
                </Link>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
