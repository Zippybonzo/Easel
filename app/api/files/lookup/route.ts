import { json, requireAuthContext, route } from "@/server/api/handler";
import { fetchFiles } from "@/server/db/queries/lookup";

export const GET = route(async (request) => {
  const { user } = await requireAuthContext();
  const ids = (new URL(request.url).searchParams.get("ids") ?? "")
    .split(",")
    .filter(Boolean)
    .slice(0, 200);
  const map = await fetchFiles(ids, user);
  return json({ files: [...map.values()] });
});
