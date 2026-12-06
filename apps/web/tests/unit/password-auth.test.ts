import { pbkdf2Sync, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, seedUser, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const {
  LOCKOUT_MS,
  MAX_FAILED_ATTEMPTS,
  authenticatePassword,
  hashPassword,
  setPassword,
  validateLogin,
  validatePassword,
  verifyPassword,
} = await import("@/server/auth/password");
const { safeRedirect } = await import("@/server/auth/sign-in");
const { POST: signInWithPassword } = await import("@app/auth/password/route");
const passwordRoute = await import("@app/api/me/password/route");
const { POST: adminUserAction } = await import("@app/api/admin/users/[id]/route");
const headers = await import("./support/next-headers");

let env: TestEnv;
const PASSWORD = "correct horse battery";

async function credential(userId: string) {
  return env.DB.prepare("SELECT * FROM user_credentials WHERE user_id = ?")
    .bind(userId)
    .first<any>();
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ada");
  await seedUser(env, "kit");
  await seedUser(env, "root", "member", { workspaceId: null });
});

describe("hashing", () => {
  it("round-trips and rejects the wrong password", async () => {
    const stored = await hashPassword(PASSWORD, 1000);
    expect(stored.startsWith("pbkdf2-sha256$1000$")).toBe(true);
    expect(await verifyPassword(PASSWORD, stored)).toBe(true);
    expect(await verifyPassword("wrong password here", stored)).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword(PASSWORD, 1000)).not.toBe(await hashPassword(PASSWORD, 1000));
  });

  it("rejects malformed hashes and iteration counts above the cap", async () => {
    expect(await verifyPassword(PASSWORD, "plain")).toBe(false);
    expect(await verifyPassword(PASSWORD, "bcrypt$10$a$b")).toBe(false);
    const inflated = (await hashPassword(PASSWORD, 1000)).replace("$1000$", "$999999999$");
    expect(await verifyPassword(PASSWORD, inflated)).toBe(false);
  });

  it("verifies hashes written by the break-glass script", async () => {
    const salt = randomBytes(16);
    const hash = pbkdf2Sync(PASSWORD, salt, 1000, 32, "sha256");
    const stored = `pbkdf2-sha256$1000$${salt.toString("base64")}$${hash.toString("base64")}`;
    expect(await verifyPassword(PASSWORD, stored)).toBe(true);
  });
});

describe("validation", () => {
  it("normalises and checks usernames", () => {
    expect(validateLogin("  Ada.Lovelace ")).toBe("ada.lovelace");
    expect(() => validateLogin("ab")).toThrow();
    expect(() => validateLogin("has space")).toThrow();
  });

  it("requires 12 to 256 characters", () => {
    expect(() => validatePassword("short")).toThrow();
    expect(() => validatePassword("x".repeat(257))).toThrow();
    expect(validatePassword(PASSWORD)).toBe(PASSWORD);
  });

  it("only allows same-site redirects", () => {
    expect(safeRedirect("/w/easel")).toBe("/w/easel");
    expect(safeRedirect("//evil.test")).toBe("/");
    expect(safeRedirect("https://evil.test")).toBe("/");
    expect(safeRedirect("/\\evil.test")).toBe("/");
  });
});

describe("setting a password", () => {
  it("keeps usernames unique", async () => {
    await setPassword({ userId: "ada", login: "ada", password: PASSWORD });
    await expect(setPassword({ userId: "kit", login: "ADA", password: PASSWORD })).rejects.toThrow(
      /taken/,
    );
  });

  it("needs the current password to change it", async () => {
    await setPassword({ userId: "ada", login: "ada", password: PASSWORD });
    await expect(
      setPassword({ userId: "ada", login: "ada", password: "another long password" }),
    ).rejects.toThrow(/current password/);
    await setPassword({
      userId: "ada",
      login: "ada",
      password: "another long password",
      currentPassword: PASSWORD,
    });
    expect((await authenticatePassword("ada", "another long password", "ip")).ok).toBe(true);
  });
});

describe("signing in", () => {
  beforeEach(async () => {
    await setPassword({ userId: "ada", login: "ada", password: PASSWORD });
  });

  it("accepts the right password and records the sign-in", async () => {
    expect(await authenticatePassword("Ada", PASSWORD, "ip")).toEqual({ ok: true, userId: "ada" });
    expect((await credential("ada")).last_login_at).not.toBeNull();
  });

  it("treats unknown usernames like a wrong password", async () => {
    expect(await authenticatePassword("nobody", PASSWORD, "ip")).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("locks the account after repeated failures, even for the right password", async () => {
    const now = Date.now();
    for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++)
      expect((await authenticatePassword("ada", "nope nope nope", `ip${i}`, now)).ok).toBe(false);
    expect(await authenticatePassword("ada", "nope nope nope", "ip-last", now)).toEqual({
      ok: false,
      reason: "locked",
    });
    expect(await authenticatePassword("ada", PASSWORD, "ip-x", now + 1000)).toEqual({
      ok: false,
      reason: "locked",
    });
    expect((await authenticatePassword("ada", PASSWORD, "ip-y", now + LOCKOUT_MS + 1)).ok).toBe(
      true,
    );
  });

  it("rate limits by address", async () => {
    let last: any;
    for (let i = 0; i < 21; i++)
      last = await authenticatePassword(`guess${i}`, PASSWORD, "same-ip");
    expect(last).toEqual({ ok: false, reason: "rate" });
  });

  it("refuses banned users", async () => {
    await env.DB.prepare("UPDATE users SET banned_at = '2026' WHERE id = 'ada'").run();
    expect(await authenticatePassword("ada", PASSWORD, "ip")).toEqual({
      ok: false,
      reason: "banned",
    });
  });
});

describe("the sign-in route", () => {
  beforeEach(async () => {
    await setPassword({ userId: "kit", login: "kit", password: PASSWORD });
    await setPassword({ userId: "root", login: "root", password: PASSWORD });
  });

  it("starts a session and redirects to a same-site path", async () => {
    const { status, response } = await call(signInWithPassword as any, {
      form: form({ login: "kit", password: PASSWORD, redirect: "/w/easel" }),
    });
    expect(status).toBe(303);
    expect(response.headers.get("location")).toBe("/w/easel");
    const store = await headers.cookies();
    expect(store.get("easel_session")?.value).toBeTruthy();
    expect(store.get("easel_ws")?.value).toBe("ws-default");
  });

  it("sends failures back to the login form without a session", async () => {
    const { status, response } = await call(signInWithPassword as any, {
      form: form({ login: "kit", password: "wrong wrong wrong" }),
    });
    expect(status).toBe(303);
    expect(response.headers.get("location")).toContain("/login?error=password&method=password");
    expect((await headers.cookies()).get("easel_session")).toBeUndefined();
  });

  it("refuses a cross-site form post", async () => {
    const request = new Request("http://localhost/auth/password", {
      method: "POST",
      body: form({ login: "kit", password: PASSWORD }),
      headers: { origin: "https://evil.test" },
    });
    expect((await signInWithPassword(request)).status).toBe(403);
  });

  it("keeps people with no workspace out, except platform admins", async () => {
    const outsider = await call(signInWithPassword as any, {
      form: form({ login: "root", password: PASSWORD }),
    });
    expect(outsider.response.headers.get("location")).toContain("error=guild");

    (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
    signIn(null);
    const admin = await call(signInWithPassword as any, {
      form: form({ login: "root", password: PASSWORD, redirect: "/admin" }),
    });
    expect(admin.response.headers.get("location")).toBe("/admin");
  });
});

describe("account and admin routes", () => {
  it("lets a signed-in user turn password sign-in on and off", async () => {
    signIn("ada");
    const set = await call(passwordRoute.PUT as any, {
      method: "PUT",
      body: { login: "ada", password: PASSWORD },
    });
    expect(set.status).toBe(200);
    expect(set.body.credential.login).toBe("ada");
    const wrong = await call(passwordRoute.DELETE as any, {
      method: "DELETE",
      body: { currentPassword: "not the password" },
    });
    expect(wrong.status).toBe(403);
    const off = await call(passwordRoute.DELETE as any, {
      method: "DELETE",
      body: { currentPassword: PASSWORD },
    });
    expect(off.status).toBe(200);
    expect(await credential("ada")).toBeNull();
  });

  it("requires a signed-in user", async () => {
    signIn(null);
    const { status } = await call(passwordRoute.GET as any);
    expect(status).toBe(401);
  });

  it("lets a platform admin remove someone's password and signs them out", async () => {
    await setPassword({ userId: "ada", login: "ada", password: PASSWORD });
    (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
    signIn("root");
    const { status } = await call(adminUserAction as any, {
      body: { action: "remove_password", reason: "Lost laptop" },
      params: { id: "ada" },
    });
    expect(status).toBe(200);
    expect(await credential("ada")).toBeNull();
    const audit = await env.DB.prepare(
      "SELECT action FROM admin_audit_log WHERE target_id = 'ada'",
    ).first<any>();
    expect(audit.action).toBe("user.remove_password");
  });

  it("does not let ordinary members remove passwords", async () => {
    await setPassword({ userId: "ada", login: "ada", password: PASSWORD });
    signIn("kit");
    const { status } = await call(adminUserAction as any, {
      body: { action: "remove_password" },
      params: { id: "ada" },
    });
    expect(status).toBe(404);
    expect(await credential("ada")).not.toBeNull();
  });
});
