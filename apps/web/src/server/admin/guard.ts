import type { AdminScope } from "@/lib/admin-rbac";
import { notFound } from "next/navigation";
import { type PlatformAdminContext, requireAdmin, requirePlatformAdmin } from "../tenancy/platform";

/**
 * For console pages: the administrator, or a 404. With a scope, an administrator whose role
 * lacks it gets the 404 too, so a page they may not use reads as not being there.
 */
export async function adminOrNotFound(scope?: AdminScope): Promise<PlatformAdminContext> {
  try {
    return scope ? await requireAdmin(scope) : await requirePlatformAdmin();
  } catch {
    notFound();
  }
}
