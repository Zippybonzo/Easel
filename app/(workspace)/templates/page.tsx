import { getAuth } from "@/server/auth/current-user";
import { all } from "@/server/db/client";
import { filterVisiblePageIds } from "@/server/permissions";
import { PageChrome } from "@/ui/app/shell";
import { PageIcon } from "@/ui/page-icon";
import Link from "next/link";

export const metadata = { title: "Templates" };

export default async function TemplatesPage() {
  const auth = await getAuth();
  if (!auth) return null;
  const templates = await all<any>(
    `SELECT p.id, p.title, p.icon_json, p.database_id, d.page_id AS db_page, dp.title AS database_title
     FROM pages p
     LEFT JOIN databases d ON d.page_id = p.database_id
     LEFT JOIN pages dp ON dp.id = p.database_id
     WHERE json_extract(p.properties_cache_json, '$.__is_template') = 1 AND p.archived = 0
     ORDER BY p.created_at DESC LIMIT 200`,
  );
  const visible = await filterVisiblePageIds(
    auth.user,
    templates.map((t: any) => t.id),
  );

  return (
    <>
      <PageChrome breadcrumbs={[{ id: "templates", title: "Templates" }]} meta={null} />
      <div className="mx-auto w-full max-w-[760px] px-12 py-12">
        <h1 className="mb-1 text-[28px] font-bold">Templates</h1>
        <p className="mb-6 text-[14px] text-[var(--text-secondary)]">
          Templates live inside databases. Use the New button in any database to start from one.
        </p>
        <div className="flex flex-col">
          {templates
            .filter((t: any) => visible.has(t.id))
            .map((t: any) => (
              <Link
                key={t.id}
                href={`/${t.id}`}
                className="flex items-center gap-2 rounded-[4px] px-2 py-2.5 hover:bg-[var(--bg-hover)]"
              >
                <PageIcon icon={t.icon_json ? JSON.parse(t.icon_json) : null} size={18} />
                <span className="min-w-0 flex-1 truncate text-[14px]">{t.title || "Untitled"}</span>
                {t.database_title ? (
                  <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                    in {t.database_title}
                  </span>
                ) : null}
              </Link>
            ))}
          {!templates.length ? (
            <p className="py-12 text-center text-[14px] text-[var(--text-tertiary)]">
              No templates yet
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}
