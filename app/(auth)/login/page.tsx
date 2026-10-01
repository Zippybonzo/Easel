import { getAuth } from "@/server/auth/current-user";
import { safeRedirect } from "@/server/auth/sign-in";
import { defaultWorkspace } from "@/server/tenancy/workspaces";
import {
  AUTH_INPUT_CLASS,
  AUTH_SUBMIT_CLASS,
  AuthField,
  DiscordButton,
  WorkspaceBadge,
} from "@/ui/auth/fields";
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

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; redirect?: string; method?: string }>;
}) {
  const { error, redirect: redirectTo, method } = await searchParams;
  const auth = await getAuth();
  if (auth) redirect(safeRedirect(redirectTo));
  const defaultWs = await defaultWorkspace();
  const workspace = { name: defaultWs?.name ?? "Easel" };
  const problem = error ? ERRORS[error] : null;
  const inviteUrl = defaultWs?.settingsJson?.discordInviteUrl;

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-[360px]">
        <WorkspaceBadge name={workspace.name} />

        <h1 className="mb-2 text-[28px] font-bold leading-tight">Sign in to your workspace</h1>
        <p className="mb-6 text-[15px] text-[var(--text-secondary)]">
          Continue with Discord, or use the username and password you set up.
        </p>

        {problem ? (
          <div className="mb-5 rounded-[8px] border border-[var(--border)] bg-[var(--color-bg-red)] p-3">
            <p className="text-[14px] font-medium">{problem.title}</p>
            <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{problem.message}</p>
            {error === "guild" && inviteUrl ? (
              <a
                href={inviteUrl}
                className="mt-2 inline-block text-[13px] font-medium text-[var(--accent)]"
              >
                Open the Discord invite →
              </a>
            ) : null}
          </div>
        ) : null}

        <DiscordButton
          href={`/auth/discord${redirectTo ? `?redirect=${encodeURIComponent(redirectTo)}` : ""}`}
        />

        <details className="group mt-4" open={method === "password"}>
          <summary className="cursor-pointer list-none text-center text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
            Sign in with a username and password
          </summary>
          <form method="post" action="/auth/password" className="mt-4 flex flex-col gap-2.5">
            <input type="hidden" name="redirect" value={redirectTo ?? "/"} />
            <AuthField label="Username">
              <input
                name="login"
                autoComplete="username"
                required
                maxLength={32}
                className={AUTH_INPUT_CLASS}
              />
            </AuthField>
            <AuthField label="Password">
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={256}
                className={AUTH_INPUT_CLASS}
              />
            </AuthField>
            <button type="submit" className={AUTH_SUBMIT_CLASS}>
              Sign in
            </button>
            <p className="text-[12px] text-[var(--text-tertiary)]">
              Got an invite link? Open it to create an account. Discord users can add a password in
              Settings → My account.
            </p>
          </form>
        </details>

        <p className="mt-6 text-[12px] text-[var(--text-tertiary)]">
          By signing in you agree to the workspace rules. When you use Discord, Easel stores your
          Discord username, avatar and roles so that access can be kept in sync.
        </p>
      </div>
    </main>
  );
}
