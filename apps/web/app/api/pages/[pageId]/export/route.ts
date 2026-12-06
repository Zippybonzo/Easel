import { requireAuthContext, route } from "@/server/api/handler";
import { exportPageHtml, exportPageMarkdown, exportPageZip } from "@/server/export";
import { requirePermission } from "@/server/permissions";
import { requireExportAllowed } from "@/server/workspace-policy-guards";

export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  await requireExportAllowed(user, pageId);
  const url = new URL(request.url);
  const format = (url.searchParams.get("format") ?? "markdown") as "markdown" | "html";

  if (url.searchParams.get("zip") === "1") {
    const bytes = await exportPageZip(pageId, { withSubpages: true, format, viewer: user });
    return new Response(bytes as unknown as BodyInit, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="easel-page-${pageId}.zip"`,
      },
    });
  }

  const file =
    format === "html" ? await exportPageHtml(pageId, user) : await exportPageMarkdown(pageId, user);
  return new Response(file.content, {
    headers: {
      "content-type":
        format === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="${file.name}"`,
      "x-content-type-options": "nosniff",
    },
  });
});
