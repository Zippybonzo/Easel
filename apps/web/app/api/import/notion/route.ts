import { badRequest } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { createImportJob, importStatus } from "@/server/import";
import { activeRoleIn, requireParentPermission } from "@/server/permissions/targets";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

const target = z.object({
  parentType: z.enum(["teamspace", "page", "workspace_private"]),
  parentId: z.string().min(1).nullable(),
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Expected a file upload");
  const parsed = target.safeParse({
    parentType: (form.get("parentType") as string | null) ?? "workspace_private",
    parentId: (form.get("parentId") as string | null) || null,
  });
  if (!parsed.success) throw badRequest("Choose where to import into");
  const { parentType, parentId } = parsed.data;
  const current = parentType === "workspace_private" ? await requireWorkspaceContext() : null;
  const { workspaceId } = await requireParentPermission(
    user,
    parentType,
    parentId,
    "edit",
    current?.workspace.id,
  );
  const kind = file.name.endsWith(".zip")
    ? "notion_zip"
    : file.name.endsWith(".csv")
      ? "csv"
      : file.name.endsWith(".html")
        ? "html"
        : "markdown";

  const id = await createImportJob({
    userId: user.id,
    kind: kind as any,
    bytes: await file.arrayBuffer(),
    target: { parentType, parentId, workspaceId },
    filename: file.name,
  });
  return json({ importJobId: id }, { status: 202 });
});

export const GET = route(async (request) => {
  const { user } = await requireAuthContext();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const job = await importStatus(id, user.id);
  if (!job || !(await activeRoleIn(user, job.workspaceId))) return json({ job: null });
  return json({ job });
});
