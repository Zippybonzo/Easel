import { workspacePath } from "@/lib/paths";
import { workspaceTemplates } from "@/server/db/queries/pages";
import { filterVisiblePageIds } from "@/server/permissions";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageLink } from "@/ui/app/page-link";
import { Screen, ScreenHeader, ScreenSection } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";
import { Dialog } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { LayoutTemplate } from "@/ui/icons";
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
      <Screen width="wide">
        <ScreenHeader
          title="Templates"
          description="Start a page or a database from something that already has a shape."
        />
        <Dialog open={false}>
          {/* The gallery's headings are Radix dialog titles, which throw outside a dialog. */}
          <TemplateGallery
            target={{ parentType: "workspace_private", parentId: null }}
            hideTitle
            className="mb-10 h-[min(680px,80vh)] overflow-hidden rounded-[12px] border border-[var(--border)]"
          />
        </Dialog>
        <ScreenSection title="Database templates">
          <p className="-mt-1 mb-2 px-0.5 text-[13px] text-[var(--text-tertiary)]">
            These live inside their database. Open one to edit it.
          </p>
          {shown.length ? (
            <ul className="flex flex-col">
              {shown.map((t: any) => {
                const icon = t.icon_json ? JSON.parse(t.icon_json) : null;
                return (
                  <li key={t.id}>
                    <PageLink
                      intent={{ id: t.id, title: t.title ?? "", icon }}
                      className="easel-hover -mx-1.5 flex min-h-9 items-center gap-2.5 rounded-[8px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                    >
                      <PageIcon icon={icon} size={18} />
                      <span className="min-w-0 flex-1 truncate text-[14px]">
                        {t.title || "Untitled"}
                      </span>
                      {t.database_title ? (
                        <span className="max-w-[40%] shrink-0 truncate text-[12px] text-[var(--text-tertiary)]">
                          in {t.database_title}
                        </span>
                      ) : null}
                    </PageLink>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState
              compact
              icon={<LayoutTemplate size={16} />}
              title="No database templates yet"
              description="Open a database, choose the arrow next to New, then New template."
            />
          )}
        </ScreenSection>
      </Screen>
    </>
  );
}
