import { requireAuthContext, route } from "@/server/api/handler";
import { trackUnsplashDownload } from "@/server/unsplash";
import { z } from "zod";

const bodySchema = z.object({ ixid: z.string().max(200).nullish() }).catch({});

export const POST = route(async (request, { params }) => {
  const { id } = await params;
  await requireAuthContext();
  const raw = await request.json().catch(() => ({}));
  const { ixid } = bodySchema.parse(raw);
  await trackUnsplashDownload(id, ixid);
  return new Response(null, { status: 204 });
});
