import { getAuth } from "@/server/auth/current-user";
import { type InviteFailure, acceptInvite } from "@/server/tenancy/invites";
import { WorkspaceBadge } from "@/ui/auth/fields";
import { AuthShell } from "@/ui/auth/shell";
import { SwitchAccount } from "@/ui/onboarding/switch-account";
import Link from "next/link";
import { redirect } from "next/navigation";

export const metadata = { title: "Invitation", robots: { index: false, follow: false } };

const PROBLEMS: Record<InviteFailure, { title: string; message: string }> = {
  not_found: {
    title: "This invitation does not exist",
    message:
      "The link may have been copied incorrectly. Ask the person who invited you for a new one.",
  },
  revoked: {
    title: "This invitation was withdrawn",
    message: "Ask the person who invited you for a new link.",
  },
  expired: {
    title: "This invitation has expired",
    message: "Ask the person who invited you for a new link.",
  },
  used: {
    title: "This invitation has already been used",
    message: "Every link works a limited number of times. Ask for a new one.",
  },
  wrong_account: {
    title: "This invitation is for a different Discord account",
    message: "Sign out and sign in with the Discord account the invitation was sent to.",
  },
  paused: {
    title: "This workspace is paused",
    message: "It is not accepting anyone right now. Try again later.",
  },
  workspace_full: {
    title: "This workspace has no room for more guests",
    message: "Ask a workspace admin to make room, then use the link again.",
  },
  membership_inactive: {
    title: "You do not have access to this workspace",
    message: "Your access was paused or removed. Ask a workspace admin for help.",
  },
};

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const auth = await getAuth();
  if (!auth) redirect(`/login?redirect=${encodeURIComponent(`/invite/${token}`)}`);

  const result = await acceptInvite(auth.user, token);
  if (result.ok) redirect(`/${result.pageId}`);

  const problem = PROBLEMS[result.reason];
  return (
    <AuthShell>
      <WorkspaceBadge name="Easel" />
      <h1 className="text-balance text-[26px] font-bold leading-[1.2]">{problem.title}</h1>
      <p className="mt-2 text-[15px] text-[var(--text-secondary)]">{problem.message}</p>
      <div className="mt-6 flex items-center gap-4 text-[14px]">
        <Link href="/welcome" className="font-medium text-[var(--accent)]">
          Go to your workspaces
        </Link>
        {result.reason === "wrong_account" ? (
          <SwitchAccount redirectTo={`/invite/${token}`} />
        ) : null}
      </div>
    </AuthShell>
  );
}
