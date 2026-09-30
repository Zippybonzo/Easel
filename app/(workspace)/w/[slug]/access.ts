import { AppError } from "@/lib/errors";
import { type WorkspaceContext, requireWorkspaceContext } from "@/server/tenancy/context";
import { notFound, redirect } from "next/navigation";

export async function ensureWorkspaceAccess(slug: string): Promise<WorkspaceContext> {
  try {
    return await requireWorkspaceContext({ slug });
  } catch (error) {
    if (error instanceof AppError && error.code === "unauthorized") redirect("/login");
    notFound();
  }
}
