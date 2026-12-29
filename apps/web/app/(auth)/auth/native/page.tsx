import { getAuth } from "@/server/auth/current-user";
import { nativeRequest, nativeReturnUrl } from "@/server/auth/native";
import { AUTH_LINK_CLASS, AUTH_SUBMIT_CLASS, AuthNotice } from "@/ui/auth/fields";
import { AuthHeading, AuthShell } from "@/ui/auth/shell";
import { redirect } from "next/navigation";

export const metadata = { title: "Sign in to Easel Phoenix", referrer: "no-referrer" };

/**
 * Where Easel Phoenix sends the browser to sign in (server/auth/native.ts). Following the button
 * is the person's say-so: it is a link to the app itself, which is listening on their machine.
 */
export default async function NativeSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ port?: string; challenge?: string; state?: string; done?: string }>;
}) {
  const params = await searchParams;
  if (params.done !== undefined)
    return (
      <AuthShell>
        <AuthHeading title="You’re signed in" subtitle="Head back to Easel Phoenix." />
      </AuthShell>
    );

  const request = nativeRequest(params);
  if (!request)
    return (
      <AuthShell>
        <AuthNotice
          title="This sign-in link isn’t right"
          message="Go back to Easel Phoenix and choose “Sign in with your browser” again."
        />
      </AuthShell>
    );

  const here = `/auth/native?${new URLSearchParams({
    port: String(request.port),
    challenge: request.challenge,
    state: request.state,
  })}`;
  const auth = await getAuth();
  if (!auth) redirect(`/login?redirect=${encodeURIComponent(here)}`);
  // Only a person's own full session can make another: not a token, nor an admin looking around.
  if (!auth.sessionId || auth.scopes || auth.user.inspect)
    return (
      <AuthShell>
        <AuthNotice
          title="Can’t sign in from here"
          message="Leave inspect mode, then try again from Easel Phoenix."
        />
      </AuthShell>
    );

  const { user } = auth;
  return (
    <AuthShell>
      <AuthHeading
        title="Sign in to Easel Phoenix?"
        subtitle={`You’ll be signed in as ${user.globalName ?? user.username}.`}
      />
      <a href={await nativeReturnUrl(user.id, request)} className={`${AUTH_SUBMIT_CLASS} w-full`}>
        Sign in to the app
      </a>
      <p className="mt-4 text-[13px] leading-[18px] text-[var(--text-secondary)]">
        Only continue if you just asked Easel Phoenix to sign in on this computer. Not you?{" "}
        <a href="/login" className={AUTH_LINK_CLASS}>
          Go to Easel
        </a>
        , sign out, then try again.
      </p>
    </AuthShell>
  );
}
