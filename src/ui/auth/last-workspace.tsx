"use client";

import { LAST_WORKSPACE_COOKIE } from "@/lib/last-workspace";
import { useEffect, useState } from "react";
import { WorkspaceBadge } from "./fields";
import { AuthHeading } from "./shell";

const KEY = "easel:last-workspace";

/** Records the workspace the user is in so the sign-in page can welcome them back to it. */
export function RememberWorkspace({ name }: { name: string }) {
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ name }));
      // The cookie lets the server render the welcome-back heading; localStorage stays as the
      // fallback for sign-ins from before it existed.
      document.cookie = `${LAST_WORKSPACE_COOKIE}=${encodeURIComponent(name.slice(0, 100))}; path=/; max-age=31536000; samesite=lax`;
    } catch {}
  }, [name]);
  return null;
}

function readLastWorkspace(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    const name = raw ? (JSON.parse(raw) as { name?: unknown }).name : null;
    return typeof name === "string" && name.trim() && name.length <= 100 ? name.trim() : null;
  } catch {
    return null;
  }
}

/** Badge and heading for the sign-in page; falls back to plain Easel branding. */
export function LoginIdentity({ initialName = null }: { initialName?: string | null }) {
  const [name, setName] = useState<string | null>(initialName);
  useEffect(() => {
    if (!initialName) setName(readLastWorkspace());
  }, [initialName]);
  return (
    <>
      <WorkspaceBadge name={name ?? "Easel"} brand={!name} />
      <AuthHeading
        title="Welcome back."
        subtitle={name ? `Sign in to ${name}` : "Sign in to Easel"}
      />
    </>
  );
}
