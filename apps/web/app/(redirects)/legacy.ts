import { decideLegacyRedirect } from "@/lib/paths";
import { getAuth } from "@/server/auth/current-user";
import { fallbackWorkspaceId } from "@/server/tenancy/context";
import { resolveShellWorkspace } from "@/server/tenancy/shell";
import { getWorkspaceById } from "@/server/tenancy/workspaces";

export async function currentSlug(): Promise<{ signedIn: boolean; slug: string | null }> {
  const auth = await getAuth();
  if (!auth) return { signedIn: false, slug: null };
  const ctx = await resolveShellWorkspace(auth);
  if (ctx) return { signedIn: true, slug: ctx.workspace.slug };
  const id = await fallbackWorkspaceId(auth.user.id);
  const ws = id ? await getWorkspaceById(id) : null;
  return { signedIn: true, slug: ws?.slug ?? null };
}

export async function legacyRedirect(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { signedIn, slug } = await currentSlug();
  const decision = decideLegacyRedirect({
    signedIn,
    slug,
    pathname: url.pathname,
    search: url.search,
  });
  const location = decision.kind === "landing" ? "/" : decision.location;
  return new Response(null, {
    status: 307,
    headers: { location, "cache-control": "no-store" },
  });
}
