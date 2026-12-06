import { workspacePath } from "@/lib/paths";
import { getAuth } from "@/server/auth/current-user";
import { type JoinLinkFailure, findJoinTarget } from "@/server/tenancy/join-links";
import { getMembership } from "@/server/tenancy/workspaces";
import { policyOf } from "@/server/workspace-policy";
import {
  AUTH_INPUT_CLASS,
  AUTH_LINK_CLASS,
  AuthDivider,
  AuthField,
  AuthNotice,
  AuthProblem,
  WorkspaceBadge,
} from "@/ui/auth/fields";
import { AuthForm, AuthSubmit, DiscordButton, PasswordInput } from "@/ui/auth/form";
import { JoinButton } from "@/ui/auth/join-button";
import { AuthHeading, AuthShell } from "@/ui/auth/shell";
import { Button } from "@/ui/button";
import { SwitchAccount } from "@/ui/onboarding/switch-account";
import Link from "next/link";
import { redirect } from "next/navigation";

export const metadata = { title: "Join workspace", robots: { index: false, follow: false } };

const LINK_PROBLEMS: Record<JoinLinkFailure, { title: string; message: string }> = {
  not_found: {
    title: "This invite link doesn’t work",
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
    title: "You don’t have access to this workspace",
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
  password_signup_off: {
    title: "Sign up with Discord",
    message: "This workspace only lets new people join with Discord.",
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
      <AuthShell>
        <WorkspaceBadge name="Easel" brand />
        <AuthProblem title={problem.title} message={problem.message}>
          <Button asChild variant="outline">
            <Link href="/login">Go to sign in</Link>
          </Button>
        </AuthProblem>
      </AuthShell>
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
      <AuthShell>
        <WorkspaceBadge name={workspace.name} />
        <AuthHeading title="You’re invited." subtitle={`Join ${workspace.name} as a member`} />
        <JoinButton token={token} workspaceName={workspace.name} />
        <div className="mt-5 flex min-w-0 items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
          <span className="min-w-0 truncate">
            Signed in as {auth.user.globalName || auth.user.username}
          </span>
          <span aria-hidden>·</span>
          <span className="shrink-0">
            <SwitchAccount redirectTo={here} />
          </span>
        </div>
      </AuthShell>
    );
  }

  const problem = error ? SIGN_UP_PROBLEMS[error] : null;
  const passwordSignup = policyOf(workspace.settingsJson).allowPasswordSignup;

  return (
    <AuthShell>
      <WorkspaceBadge name={workspace.name} />
      <AuthHeading title="You’re invited." subtitle={`Join ${workspace.name}`} />

      {problem ? <AuthNotice title={problem.title} message={problem.message} /> : null}

      <DiscordButton href={`/auth/discord?redirect=${encodeURIComponent(here)}`} />

      {passwordSignup ? <AuthDivider /> : null}

      {passwordSignup ? (
        <AuthForm id="signup" method="post" action="/auth/join" className="flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          <AuthField label="Name" htmlFor="join-name">
            <input
              id="join-name"
              name="name"
              autoComplete="name"
              required
              maxLength={64}
              defaultValue={name ?? ""}
              className={AUTH_INPUT_CLASS}
            />
          </AuthField>
          <AuthField
            label="Username"
            htmlFor="join-username"
            hint="3–32 letters, numbers, dots, dashes or underscores."
          >
            <input
              id="join-username"
              name="login"
              aria-describedby="join-username-hint"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              minLength={3}
              maxLength={32}
              pattern="[A-Za-z0-9._-]{3,32}"
              title="3–32 characters: letters, numbers, dots, dashes and underscores"
              defaultValue={login ?? ""}
              className={AUTH_INPUT_CLASS}
            />
          </AuthField>
          <AuthField label="Password" htmlFor="join-password" hint="At least 12 characters.">
            <PasswordInput
              id="join-password"
              name="password"
              aria-describedby="join-password-hint"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={256}
            />
          </AuthField>
          <AuthSubmit pendingLabel="Creating account…">Create account and join</AuthSubmit>
        </AuthForm>
      ) : null}

      <p className="mt-5 text-[13px] text-[var(--text-secondary)]">
        Already have an account?{" "}
        <Link
          href={`/login?method=password&redirect=${encodeURIComponent(here)}`}
          className={AUTH_LINK_CLASS}
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
