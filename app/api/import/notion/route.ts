import { badRequest } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { createImportJob, importStatus } from "@/server/import";

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Expected a file upload");
  const parentType = (form.get("parentType") as string) ?? "workspace_private";
  const parentId = (form.get("parentId") as string) || null;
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
    target: { parentType: parentType as any, parentId },
    filename: file.name,
  });
  return json({ importJobId: id }, { status: 202 });
});

export const GET = route(async (request) => {
  await requireAuthContext();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  return json({ job: await importStatus(id) });
});
