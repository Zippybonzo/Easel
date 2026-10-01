import { requireAuthContext, route } from "@/server/api/handler";
import { trackUnsplashDownload } from "@/server/unsplash";

export const POST = route(async (_request, { params }) => {
  const { id } = await params;
  await requireAuthContext();
  await trackUnsplashDownload(id);
  return new Response(null, { status: 204 });
});
