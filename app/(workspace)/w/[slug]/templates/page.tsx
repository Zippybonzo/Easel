import { workspacePath } from "@/lib/paths";
import { workspaceTemplates } from "@/server/db/queries/pages";
import { filterVisiblePageIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageLink } from "@/ui/app/page-link";
import { PageChrome } from "@/ui/app/shell";
import { Dialog } from "@/ui/dialog";
import { PageIcon } from "@/ui/page-icon";
import { TemplateGallery } from "@/ui/templates/gallery";

export const metadata = { title: "Templates" };

export default async function TemplatesPage() {
  const ctx = await requireShellContext();
  const templates = await workspaceTemplates(ctx.workspace.id);
  const visible = await filterVisiblePageIds(
    ctx.user,
    templates.map((t: any) => t.id),
  );
  const shown = templates.filter((t: any) => visible.has(t.id));

  return (
    <>
      <PageChrome
        breadcrumbs={[
          {
            id: "templates",
            title: "Templates",
            href: workspacePath(ctx.workspace.slug, "templates"),
          },
        ]}
        meta={null}
      />
      <div className="mx-auto w-full max-w-[1080px] px-6 py-12 sm:px-12">
        <h1 className="mb-1 text-[28px] font-bold">Templates</h1>
        <p className="mb-6 text-[14px] text-[var(--text-secondary)]">
          Start a new page from a template. Database templates live inside their database.
        </p>
        <Dialog open={false}>
          {/* The gallery's headings are Radix dialog titles, which throw outside a dialog. */}
          <TemplateGallery
            target={{ parentType: "workspace_private", parentId: null }}
            className="mb-10 h-[min(680px,80vh)] overflow-hidden rounded-[12px] border border-[var(--border)]"
          />
        </Dialog>
        <h2 className="mb-2 text-[14px] font-medium text-[var(--text-secondary)]">
          Database templates
        </h2>
        <div className="flex flex-col">
          {shown.map((t: any) => (
            <PageLink
              key={t.id}
              intent={{
                id: t.id,
                title: t.title ?? "",
                icon: t.icon_json ? JSON.parse(t.icon_json) : null,
              }}
              className="flex items-center gap-2 rounded-[4px] px-2 py-2.5 hover:bg-[var(--bg-hover)]"
            >
              <PageIcon icon={t.icon_json ? JSON.parse(t.icon_json) : null} size={18} />
              <span className="min-w-0 flex-1 truncate text-[14px]">{t.title || "Untitled"}</span>
              {t.database_title ? (
                <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                  in {t.database_title}
                </span>
              ) : null}
            </PageLink>
          ))}
          {!shown.length ? (
            <p className="py-12 text-center text-[14px] text-[var(--text-tertiary)]">
              No database templates yet
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}
