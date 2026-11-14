import { getAuth } from "@/server/auth/current-user";
import { listUserWorkspaces } from "@/server/tenancy/workspaces";
import { Button } from "@/ui/button";
import { StatusScreen } from "@/ui/status-screen";
import Link from "next/link";

/**
 * Outside any workspace. Someone signed in who belongs to no workspace has nowhere "home" to go,
 * so they are pointed at joining or asking for one instead.
 */
export default async function NotFound() {
  const auth = await getAuth().catch(() => null);
  const homeless = auth
    ? (await listUserWorkspaces(auth.user.id).catch(() => [])).every(
        (m) => m.membership.status !== "active" || m.workspace.status !== "active",
      )
    : false;
  return (
    <>
      <title>Page not found · Easel</title>
      <StatusScreen
        title="Page not found"
        description={
          homeless
            ? "It may have been moved or deleted, or you may not have access to it. You aren’t in a workspace yet: join one with an invite, or ask for one."
            : "It may have been moved or deleted, or you may not have access to it. Check the link, or ask the person who shared it."
        }
        actions={
          homeless ? (
            <Button asChild variant="primary">
              <Link href="/welcome">Find a workspace</Link>
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link href="/">Go home</Link>
            </Button>
          )
        }
      />
    </>
  );
}
