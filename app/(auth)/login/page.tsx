import { getAuth } from "@/server/auth/current-user";
import { safeRedirect } from "@/server/auth/sign-in";
import { defaultWorkspace } from "@/server/tenancy/workspaces";
import {
  AUTH_INPUT_CLASS,
  AuthDivider,
  AuthField,
  AuthNotice,
  WorkspaceBadge,
} from "@/ui/auth/fields";
import { AuthForm, AuthSubmit, DiscordButton, PasswordInput } from "@/ui/auth/form";
import { AuthHeading, AuthShell } from "@/ui/auth/shell";
import { redirect } from "next/navigation";

const ERRORS: Record<string, { title: string; message: string }> = {
  guild: {
    title: "You are not in this workspace yet",
    message:
      "Join the workspace's Discord server and sign in again, or ask an admin for an invite link.",
  },
  state: { title: "Sign-in expired", message: "That sign-in link expired. Please try again." },
  token: {
    title: "Sign-in failed",
    message: "Discord did not accept the sign-in. Please try again.",
  },
  role: {
    title: "You need a server role",
    message: "Your Discord server hasn't given you a role that grants access to Easel yet.",
  },
  banned: { title: "Access removed", message: "This account can no longer sign in to Easel." },
  password: {
    title: "Wrong username or password",
    message: "Check both and try again. Accounts lock for 15 minutes after five failed attempts.",
  },
  locked: {
    title: "Account temporarily locked",
    message: "Too many failed attempts. Wait 15 minutes, or sign in with Discord.",
  },
  rate: {
    title: "Too many attempts",
    message: "Please wait a few minutes before trying again.",
  },
  guilds: {
    title: "Could not read your servers",
    message: "Discord did not return your server list. Please try again.",
  },
  profile: {
    title: "Could not read your Discord profile",
    message: "Discord did not return your profile. Please try again.",
  },
};

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; redirect?: string; method?: string; login?: string }>;
}) {
  const { error, redirect: redirectTo, method, login } = await searchParams;
  const auth = await getAuth();
  if (auth) redirect(safeRedirect(redirectTo));
  const defaultWs = await defaultWorkspace();
  const workspace = { name: defaultWs?.name ?? "Easel" };
  const problem = error ? ERRORS[error] : null;
  const inviteUrl = defaultWs?.settingsJson?.discordInviteUrl;
  const viaPassword = method === "password";

  // The notice sits directly above whichever sign-in method produced it.
  const notice = problem ? (
    <AuthNotice title={problem.title} message={problem.message}>
      {error === "guild" && inviteUrl ? (
        <a
          href={inviteUrl}
          className="mt-2 inline-block text-[13px] font-medium text-[var(--accent)]"
        >
          Open the Discord invite →
        </a>
      ) : null}
    </AuthNotice>
  ) : null;

  return (
    <AuthShell>
      <WorkspaceBadge name={workspace.name} />
      <AuthHeading title="Welcome back." subtitle={`Sign in to ${workspace.name}`} />

      {viaPassword ? null : notice}
      <DiscordButton
        href={`/auth/discord${redirectTo ? `?redirect=${encodeURIComponent(redirectTo)}` : ""}`}
      />

      <AuthDivider />

      {viaPassword ? notice : null}
      <AuthForm method="post" action="/auth/password" className="flex flex-col gap-3">
        <input type="hidden" name="redirect" value={redirectTo ?? "/"} />
        <AuthField label="Username">
          <input
            name="login"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            maxLength={32}
            defaultValue={login ?? ""}
            autoFocus={viaPassword && !login}
            className={AUTH_INPUT_CLASS}
          />
        </AuthField>
        <AuthField label="Password">
          <PasswordInput
            name="password"
            autoComplete="current-password"
            required
            maxLength={256}
            autoFocus={viaPassword && Boolean(login)}
          />
        </AuthField>
        <AuthSubmit pendingLabel="Signing in…">Sign in with password</AuthSubmit>
      </AuthForm>

      <details className="mt-5 text-[13px] text-[var(--text-secondary)]">
        <summary className="cursor-pointer select-none hover:text-[var(--text-primary)]">
          Trouble signing in?
        </summary>
        <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-4">
          <li>
            <strong className="font-medium text-[var(--text-primary)]">New here?</strong> Open the
            invite link you were sent to create your account.
          </li>
          <li>
            <strong className="font-medium text-[var(--text-primary)]">
              Forgot your password?
            </strong>{" "}
            Sign in with Discord and set a new one in Settings → My account, or ask a workspace
            admin to reset it.
          </li>
          <li>
            <strong className="font-medium text-[var(--text-primary)]">Use Discord?</strong> You
            need to be in the workspace's Discord server with a role that grants access.
          </li>
        </ul>
      </details>

      <p className="mt-6 border-t border-[var(--border)] pt-4 text-[12px] text-[var(--text-tertiary)]">
        By signing in you agree to the workspace rules. When you use Discord, Easel stores your
        Discord username, avatar and roles so that access can be kept in sync.
      </p>
    </AuthShell>
  );
}
