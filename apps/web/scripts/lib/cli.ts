import { execFileSync } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const LOGIN_PATTERN = /^[a-z0-9._-]{3,32}$/;
export const MIN_PASSWORD = 12;
export const MAX_PASSWORD = 256;

export const q = (value: string | number | null | undefined): string =>
  value === null || value === undefined
    ? "NULL"
    : typeof value === "number"
      ? String(value)
      : `'${value.replace(/'/g, "''")}'`;

export function d1Query<T = Record<string, unknown>>(sql: string, remote: boolean): T[] {
  const out = execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      "easel",
      remote ? "--remote" : "--local",
      "--json",
      "--command",
      sql,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, CI: "1" } },
  );
  return (JSON.parse(out)[0]?.results ?? []) as T[];
}

export function d1Batch(statements: string[], remote: boolean): void {
  const dir = mkdtempSync(join(tmpdir(), "easel-cli-"));
  const file = join(dir, "batch.sql");
  writeFileSync(file, statements.join("\n"));
  try {
    execFileSync(
      "npx",
      ["wrangler", "d1", "execute", "easel", remote ? "--remote" : "--local", `--file=${file}`],
      { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, CI: "1" } },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function hashPassword(password: string): string {
  const iterations = 100_000;
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  return `pbkdf2-sha256$${iterations}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function credentialUpsert(userId: string, login: string, passwordHash: string, now: string) {
  return `INSERT INTO user_credentials (user_id, login, password_hash, failed_count, locked_until, created_at, updated_at)
  VALUES (${q(userId)}, ${q(login)}, ${q(passwordHash)}, 0, NULL, ${q(now)}, ${q(now)})
  ON CONFLICT(user_id) DO UPDATE SET login = excluded.login, password_hash = excluded.password_hash,
    failed_count = 0, locked_until = NULL, updated_at = excluded.updated_at;`;
}
