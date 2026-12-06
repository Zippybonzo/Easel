import { LAST_WORKSPACE_COOKIE, readLastWorkspaceName } from "@/lib/last-workspace";
import { getAuth } from "@/server/auth/current-user";
import { safeRedirect } from "@/server/auth/sign-in";
import { defaultWorkspace } from "@/server/tenancy/workspaces";
import {
  AUTH_INPUT_CLASS,
  AUTH_LINK_CLASS,
  AuthDivider,
  AuthField,
  AuthNotice,
} from "@/ui/auth/fields";
import { AuthForm, AuthSubmit, DiscordButton, PasswordInput } from "@/ui/auth/form";
import { LoginIdentity } from "@/ui/auth/last-workspace";
import { AuthShell } from "@/ui/auth/shell";
import { Disclosure } from "@/ui/auth/trouble";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

const ERRORS: Record<string, { title: string; message: string }> = {
  guild: {
    title: "You are not in this workspace yet",
    message:
      "Join the workspace’s Discord server and sign in again, or ask an admin for an invite link.",
  },
  state: { title: "Sign-in expired", message: "That sign-in attempt expired. Try again." },
  token: {
    title: "Sign-in failed",
    message: "Discord didn’t accept the sign-in. Try again.",
  },
  role: {
    title: "You need a server role",
    message:
      "Your Discord server hasn’t given you a role that grants access to Easel yet. Ask a server admin for one.",
  },
  banned: {
    title: "Access removed",
    message:
      "This account can no longer sign in to Easel. If you think this is a mistake, ask a workspace admin.",
  },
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
    message: "Wait a few minutes, then try again.",
  },
  guilds: {
    title: "Couldn’t read your servers",
    message: "Discord didn’t return your server list. Try again.",
  },
  profile: {
    title: "Couldn’t read your Discord profile",
    message: "Discord didn’t return your profile. Try again.",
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
  const problem = error ? ERRORS[error] : null;
  const inviteUrl = defaultWs?.settingsJson?.discordInviteUrl;
  const viaPassword = method === "password";
  // A failed password attempt marks the fields and opens the help below the form.
  const passwordFailed = viaPassword && (error === "password" || error === "locked");

  // The notice sits directly above whichever sign-in method produced it.
  const notice = problem ? (
    <AuthNotice id="auth-error" title={problem.title} message={problem.message}>
      {error === "guild" && inviteUrl ? (
        <a href={inviteUrl} className={`${AUTH_LINK_CLASS} mt-2 inline-block text-[13px]`}>
          Open the Discord invite →
        </a>
      ) : null}
    </AuthNotice>
  ) : null;

  return (
    <AuthShell arrive={!problem}>
      <LoginIdentity
        initialName={readLastWorkspaceName((await cookies()).get(LAST_WORKSPACE_COOKIE)?.value)}
      />

      {viaPassword ? null : notice}
      <DiscordButton
        href={`/auth/discord${redirectTo ? `?redirect=${encodeURIComponent(redirectTo)}` : ""}`}
      />

      <AuthDivider />

      {viaPassword ? notice : null}
      <AuthForm method="post" action="/auth/password" className="flex flex-col gap-3">
        <input type="hidden" name="redirect" value={redirectTo ?? "/"} />
        <AuthField label="Username" htmlFor="login-username">
          <input
            id="login-username"
            name="login"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            maxLength={32}
            defaultValue={login ?? ""}
            autoFocus={viaPassword && !login}
            aria-invalid={passwordFailed || undefined}
            aria-describedby={passwordFailed ? "auth-error" : undefined}
            className={AUTH_INPUT_CLASS}
          />
        </AuthField>
        <AuthField label="Password" htmlFor="login-password">
          <PasswordInput
            id="login-password"
            name="password"
            autoComplete="current-password"
            required
            maxLength={256}
            autoFocus={viaPassword && Boolean(login)}
            aria-invalid={passwordFailed || undefined}
            aria-describedby={passwordFailed ? "auth-error" : undefined}
          />
        </AuthField>
        <AuthSubmit pendingLabel="Signing in…">Sign in with password</AuthSubmit>
      </AuthForm>

      <Disclosure label="Trouble signing in?" defaultOpen={passwordFailed}>
        <ul className="flex list-disc flex-col gap-1.5 pl-4">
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
            need to be in the workspace’s Discord server with a role that grants access.
          </li>
        </ul>
      </Disclosure>

      <p className="mt-6 border-t border-[var(--border)] pt-4 text-[12px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
        By signing in you agree to the workspace rules. When you use Discord, Easel stores your
        Discord username, avatar and roles so that access can be kept in sync.
      </p>
    </AuthShell>
  );
}
