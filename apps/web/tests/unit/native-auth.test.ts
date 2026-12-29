import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { nativeRequest, nativeReturnUrl, redeemNativeCode } = await import("@/server/auth/native");
const { sealSecret } = await import("@/server/ai/secrets");
const { readSession } = await import("@/server/auth/session");
const { POST: token } = await import("@app/auth/native/token/route");

let env: TestEnv;
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const state = randomBytes(32).toString("base64url");
const request = { port: 49152, challenge, state };

const codeFor = async (userId: string) =>
  new URL(await nativeReturnUrl(userId, request)).searchParams.get("code")!;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ada");
});
afterEach(() => vi.useRealTimers());

describe("what the app may ask for", () => {
  it("accepts a port and two 32-byte values", () => {
    expect(nativeRequest({ port: "49152", challenge, state })).toEqual(request);
  });

  it.each([
    { port: "80" },
    { port: "70000" },
    { port: "49152@evil.example" },
    { port: undefined },
    { challenge: "short" },
    { state: `${state}&x=1` },
  ])("rejects %j", (bad) => {
    expect(nativeRequest({ port: "49152", challenge, state, ...bad })).toBeNull();
  });

  it("only ever sends the code to this computer", async () => {
    const url = new URL(await nativeReturnUrl("ada", request));
    expect(url.origin).toBe("http://127.0.0.1:49152");
    expect(url.searchParams.get("state")).toBe(state);
  });
});

describe("redeeming a code", () => {
  it("starts a session for whoever agreed", async () => {
    const response = await call(token, {
      method: "POST",
      body: { code: await codeFor("ada"), verifier },
    });
    expect(response.status).toBe(200);
    expect((await readSession(response.body.session))?.user.id).toBe("ada");
  });

  it("needs the secret the app kept", async () => {
    const other = randomBytes(32).toString("base64url");
    const response = await call(token, {
      method: "POST",
      body: { code: await codeFor("ada"), verifier: other },
    });
    expect(response.status).toBe(400);
  });

  it("refuses a code that is old, altered or for something else", async () => {
    const code = await codeFor("ada");
    expect(await redeemNativeCode(`${code.slice(0, -2)}AA`, verifier)).toBeNull();
    const other = await sealSecret(
      JSON.stringify({ kind: "gmail-desktop", userId: "ada", challenge, exp: Date.now() + 1000 }),
    );
    expect(await redeemNativeCode(other, verifier)).toBeNull();
    vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000, toFake: ["Date"] });
    expect(await redeemNativeCode(code, verifier)).toBeNull();
  });

  it("refuses someone banned since", async () => {
    const code = await codeFor("ada");
    await env.DB.prepare("UPDATE users SET banned_at = ? WHERE id = 'ada'")
      .bind(new Date().toISOString())
      .run();
    const response = await call(token, { method: "POST", body: { code, verifier } });
    expect(response.status).toBe(403);
  });
});
