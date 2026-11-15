import { AppError } from "@/lib/errors";
import { getAuth } from "@/server/auth/current-user";
import { type WorkspaceContext, requireWorkspaceContext } from "@/server/tenancy/context";
import { memberOfUnavailable } from "@/server/tenancy/onboarding";
import { notFound, redirect } from "next/navigation";

export async function ensureWorkspaceAccess(slug: string): Promise<WorkspaceContext> {
  try {
    return await requireWorkspaceContext({ slug });
  } catch (error) {
    if (error instanceof AppError && error.code === "unauthorized") redirect("/login");
    // Its own people (a suspended workspace, paused access) are told why, not "not found".
    const auth = await getAuth();
    if (auth && !auth.tokenWorkspaceId && (await memberOfUnavailable(slug, auth.user.id)))
      redirect(`/welcome?unavailable=${encodeURIComponent(slug)}`);
    notFound();
  }
}
