import { workspacePath } from "@/lib/paths";
import { getAuth } from "@/server/auth/current-user";
import { type JoinLinkFailure, findJoinTarget } from "@/server/tenancy/join-links";
import { getMembership } from "@/server/tenancy/workspaces";
import {
  AUTH_INPUT_CLASS,
  AUTH_SUBMIT_CLASS,
  AuthField,
  AuthNotice,
  DiscordButton,
  WorkspaceBadge,
} from "@/ui/auth/fields";
import { JoinButton } from "@/ui/auth/join-button";
import { SwitchAccount } from "@/ui/onboarding/switch-account";
import Link from "next/link";
import { redirect } from "next/navigation";

export const metadata = { title: "Join workspace", robots: { index: false, follow: false } };

const LINK_PROBLEMS: Record<JoinLinkFailure, { title: string; message: string }> = {
  not_found: {
    title: "This invite link does not work",
    message: "It may have been copied incorrectly. Ask the person who shared it for a new one.",
  },
  revoked: {
    title: "This invite link was turned off",
    message: "Ask a workspace admin for a new link.",
  },
  expired: {
    title: "This invite link has expired",
    message: "Ask a workspace admin for a new link.",
  },
  used: {
    title: "This invite link has been used up",
    message: "It only works a limited number of times. Ask a workspace admin for a new one.",
  },
  paused: {
    title: "This workspace is paused",
    message: "It is not accepting new members right now. Try again later.",
  },
  workspace_full: {
    title: "This workspace is full",
    message: "There are no free member seats. Ask a workspace admin to make room.",
  },
  membership_inactive: {
    title: "You do not have access to this workspace",
    message: "Your access was paused or removed. Ask a workspace admin for help.",
  },
};

const SIGN_UP_PROBLEMS: Record<string, { title: string; message: string }> = {
  ...LINK_PROBLEMS,
  taken: { title: "That username is taken", message: "Pick a different username." },
  name: { title: "Add your name", message: "Your name can be up to 64 characters." },
  login: {
    title: "Pick a different username",
    message: "Usernames are 3–32 characters: letters, numbers, dots, dashes and underscores.",
  },
  password: {
    title: "Choose a longer password",
    message: "Passwords need at least 12 characters.",
  },
  rate: {
    title: "Too many sign-ups",
    message: "Too many accounts were created from your network recently. Try again later.",
  },
};

export default async function JoinPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string; name?: string; login?: string }>;
}) {
  const { token } = await params;
  const { error, name, login } = await searchParams;
  const found = await findJoinTarget(token);

  if (!found.ok) {
    const problem = LINK_PROBLEMS[found.reason];
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <div className="w-full max-w-[380px]">
          <h1 className="text-[24px] font-bold leading-tight">{problem.title}</h1>
          <p className="mt-2 text-[15px] text-[var(--text-secondary)]">{problem.message}</p>
          <Link
            href="/login"
            className="mt-6 inline-block text-[14px] font-medium text-[var(--accent)]"
          >
            Go to sign in
          </Link>
        </div>
      </main>
    );
  }

  const { workspace } = found.target;
  const here = `/join/${token}`;
  const auth = await getAuth();

  if (auth) {
    const membership = await getMembership(workspace.id, auth.user.id);
    if (membership?.status === "active" && membership.role !== "guest")
      redirect(workspacePath(workspace.slug));
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <div className="w-full max-w-[360px]">
          <WorkspaceBadge name={workspace.name} />
          <h1 className="mb-2 text-[28px] font-bold leading-tight">Join {workspace.name}</h1>
          <p className="mb-6 text-[15px] text-[var(--text-secondary)]">
            You have been invited to join this workspace as a member.
          </p>
          <JoinButton token={token} workspaceName={workspace.name} />
          <div className="mt-5 flex items-center gap-1.5 text-[13px] text-[var(--text-tertiary)]">
            Signed in as {auth.user.globalName || auth.user.username} ·
            <SwitchAccount redirectTo={here} />
          </div>
        </div>
      </main>
    );
  }

  const problem = error ? SIGN_UP_PROBLEMS[error] : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-12">
      <div className="w-full max-w-[360px]">
        <WorkspaceBadge name={workspace.name} />
        <h1 className="mb-2 text-[28px] font-bold leading-tight">Join {workspace.name}</h1>
        <p className="mb-6 text-[15px] text-[var(--text-secondary)]">
          You have been invited to this workspace. Continue with Discord, or create an account with
          a username and password.
        </p>

        {problem ? <AuthNotice title={problem.title} message={problem.message} /> : null}

        <DiscordButton href={`/auth/discord?redirect=${encodeURIComponent(here)}`} />

        <div className="my-5 flex items-center gap-3 text-[12px] text-[var(--text-tertiary)]">
          <span className="h-px flex-1 bg-[var(--border)]" />
          or
          <span className="h-px flex-1 bg-[var(--border)]" />
        </div>

        <form id="signup" method="post" action="/auth/join" className="flex flex-col gap-2.5">
          <input type="hidden" name="token" value={token} />
          <AuthField label="Name">
            <input
              name="name"
              autoComplete="name"
              required
              maxLength={64}
              defaultValue={name ?? ""}
              className={AUTH_INPUT_CLASS}
            />
          </AuthField>
          <AuthField label="Username">
            <input
              name="login"
              autoComplete="username"
              required
              minLength={3}
              maxLength={32}
              pattern="[A-Za-z0-9._-]{3,32}"
              title="3–32 characters: letters, numbers, dots, dashes and underscores"
              defaultValue={login ?? ""}
              className={AUTH_INPUT_CLASS}
            />
          </AuthField>
          <AuthField label="Password">
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={256}
              className={AUTH_INPUT_CLASS}
            />
          </AuthField>
          <p className="text-[12px] text-[var(--text-tertiary)]">At least 12 characters.</p>
          <button type="submit" className={AUTH_SUBMIT_CLASS}>
            Create account and join
          </button>
        </form>

        <p className="mt-5 text-[13px] text-[var(--text-secondary)]">
          Already have an account?{" "}
          <Link
            href={`/login?method=password&redirect=${encodeURIComponent(here)}`}
            className="font-medium text-[var(--accent)]"
          >
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
