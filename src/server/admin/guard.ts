import { notFound } from "next/navigation";
import { type PlatformAdminContext, requirePlatformAdmin } from "../tenancy/platform";

export async function adminOrNotFound(): Promise<PlatformAdminContext> {
  try {
    return await requirePlatformAdmin();
  } catch {
    notFound();
  }
}
