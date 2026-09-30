import { getAuth } from "@/server/auth/current-user";
import { defaultWorkspace } from "@/server/tenancy/workspaces";
import Link from "next/link";
import { redirect } from "next/navigation";

const ERRORS: Record<string, { title: string; message: string }> = {
  guild: {
    title: "Join the server first",
    message: "Easel is only open to members of the Discord server. Join, then sign in again.",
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
  const auth = await getAuth();
  if (auth) redirect("/");
  const { error, redirect: redirectTo, method } = await searchParams;
  const defaultWs = await defaultWorkspace();
  const workspace = { name: defaultWs?.name ?? "Easel" };
  const problem = error ? ERRORS[error] : null;
  const inviteUrl = defaultWs?.settingsJson?.discordInviteUrl;

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-[360px]">
        <div className="mb-8 flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-[var(--accent)] text-[15px] font-bold text-white">
            {workspace.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="text-[20px] font-semibold">{workspace.name}</span>
        </div>

        <h1 className="mb-2 text-[28px] font-bold leading-tight">Sign in to your workspace</h1>
        <p className="mb-6 text-[15px] text-[var(--text-secondary)]">
          Easel uses Discord for sign-in. You will need to be a member of the server.
        </p>

        {problem ? (
          <div className="mb-5 rounded-[6px] border border-[var(--border)] bg-[var(--color-bg-red)] p-3">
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

        <Link
          href={`/auth/discord${redirectTo ? `?redirect=${encodeURIComponent(redirectTo)}` : ""}`}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-[6px] bg-[#5865F2] text-[15px] font-medium text-white transition-colors hover:bg-[#4752c4]"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <path d="M20.317 4.369A19.79 19.79 0 0 0 15.885 3c-.2.36-.43.84-.59 1.22a18.27 18.27 0 0 0-5.48 0A12.6 12.6 0 0 0 9.21 3a19.74 19.74 0 0 0-4.43 1.37C1.98 8.57 1.22 12.66 1.6 16.69a19.9 19.9 0 0 0 6.06 3.07c.49-.67.92-1.38 1.3-2.12-.71-.27-1.39-.6-2.03-.99.17-.12.34-.25.5-.38a14.2 14.2 0 0 0 12.14 0c.16.14.33.26.5.38-.64.39-1.32.72-2.03.99.37.74.81 1.45 1.3 2.12a19.87 19.87 0 0 0 6.06-3.07c.45-4.67-.77-8.72-3.18-12.32ZM8.68 14.23c-1.18 0-2.16-1.09-2.16-2.42 0-1.34.95-2.43 2.16-2.43 1.21 0 2.19 1.1 2.17 2.43 0 1.33-.96 2.42-2.17 2.42Zm6.64 0c-1.18 0-2.16-1.09-2.16-2.42 0-1.34.95-2.43 2.16-2.43 1.22 0 2.19 1.1 2.17 2.43 0 1.33-.95 2.42-2.17 2.42Z" />
          </svg>
          Continue with Discord
        </Link>

        <details className="group mt-4" open={method === "password"}>
          <summary className="cursor-pointer list-none text-center text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
            Sign in with a username and password
          </summary>
          <form method="post" action="/auth/password" className="mt-4 flex flex-col gap-2.5">
            <input type="hidden" name="redirect" value={redirectTo ?? "/"} />
            <label className="flex flex-col gap-1 text-[13px] text-[var(--text-secondary)]">
              Username
              <input
                name="login"
                autoComplete="username"
                required
                maxLength={32}
                className="h-9 rounded-[6px] bg-[var(--bg-input)] px-2.5 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-strong)] outline-none focus:shadow-[var(--shadow-focus)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[13px] text-[var(--text-secondary)]">
              Password
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={256}
                className="h-9 rounded-[6px] bg-[var(--bg-input)] px-2.5 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-strong)] outline-none focus:shadow-[var(--shadow-focus)]"
              />
            </label>
            <button
              type="submit"
              className="mt-1 h-10 rounded-[6px] bg-[var(--accent)] text-[14px] font-medium text-white transition-colors hover:bg-[var(--accent-hover)]"
            >
              Sign in
            </button>
            <p className="text-[12px] text-[var(--text-tertiary)]">
              Set one in Settings → My account after signing in with Discord, or ask an admin for an
              account.
            </p>
          </form>
        </details>

        <p className="mt-6 text-[12px] text-[var(--text-tertiary)]">
          By signing in you agree to the workspace rules. Easel stores your Discord username, avatar
          and roles so that access can be kept in sync.
        </p>
      </div>
    </main>
  );
}
