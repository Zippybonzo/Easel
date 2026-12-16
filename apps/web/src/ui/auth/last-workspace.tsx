"use client";

import { useEffect, useState } from "react";
import { WorkspaceBadge } from "./fields";
import { LAST_WORKSPACE_KEY as KEY } from "./remember-workspace";
import { AuthHeading } from "./shell";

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
