import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { ulid } from "ulid";
import {
  LOGIN_PATTERN,
  MAX_PASSWORD,
  MIN_PASSWORD,
  credentialUpsert,
  d1Batch,
  d1Query,
  hashPassword,
  q,
} from "./lib/cli";

const remote = process.argv.includes("--remote");
const COLORS = ["#2383e2", "#0f7b6c", "#d9730d", "#9065b0", "#c14c8a", "#448361", "#d44c47"];
const ROLES = ["member", "admin", "guest"] as const;

const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;

const interactive = !!process.stdin.isTTY;
const piped = interactive ? [] : readFileSync(0, "utf8").split(/\r?\n/);
const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;

async function line(prompt: string): Promise<string> {
  if (rl) return rl.question(prompt);
  const answer = piped.shift();
  if (answer === undefined) throw new Error("Input ended before every question was answered");
  process.stdout.write(`${prompt}\n`);
  return answer;
}

async function ask(label: string, fallback?: string): Promise<string> {
  const answer = (await line(`${label}${fallback ? dim(` (${fallback})`) : ""}: `)).trim();
  return answer || fallback || "";
}

async function askSecret(label: string): Promise<string> {
  if (!rl) return line(`${label}: `);
  process.stdout.write(`${label}: `);
  rl.pause();
  const stdin = process.stdin;
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\r" || char === "\n") {
          stdin.setRawMode(false);
          stdin.off("data", onData);
          process.stdout.write("\n");
          rl.resume();
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\n");
          reject(new Error("Cancelled"));
          return;
        }
        if (char === "\u007f" || char === "\b") {
          if (value.length) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        value += char;
        process.stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

async function askUntil<T>(
  prompt: () => Promise<T>,
  check: (value: T) => string | null,
): Promise<T> {
  for (;;) {
    const value = await prompt();
    const problem = check(value);
    if (!problem) return value;
    console.log(red(`  ${problem}`));
  }
}

async function confirm(label: string, fallback = false): Promise<boolean> {
  const answer = (await line(`${label} ${dim(fallback ? "[Y/n]" : "[y/N]")}: `))
    .trim()
    .toLowerCase();
  return answer ? answer === "y" || answer === "yes" : fallback;
}

async function main() {
  console.log(bold("\nAdd an Easel user"));
  console.log(
    remote
      ? red("Target: the REMOTE (production) database")
      : dim("Target: the local database. Pass --remote for production."),
  );
  if (remote && !(await confirm("Continue against production?"))) return;
  console.log();

  const takenLogins = new Set(
    d1Query<{ login: string }>("SELECT login FROM user_credentials", remote).map((r) => r.login),
  );
  const takenUsernames = new Set(
    d1Query<{ username: string }>("SELECT lower(username) AS username FROM users", remote).map(
      (r) => r.username,
    ),
  );

  const login = await askUntil(
    async () => (await ask("Username")).toLowerCase(),
    (value) =>
      !LOGIN_PATTERN.test(value)
        ? "3–32 characters: letters, numbers, dots, dashes, underscores"
        : takenLogins.has(value) || takenUsernames.has(value)
          ? "That username is taken"
          : null,
  );
  const displayName = await ask("Display name", login);
  const email = await askUntil(
    () => ask("Email (optional)"),
    (value) => (!value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? null : "That isn't an email"),
  );

  let password = "";
  for (;;) {
    password = await askUntil(
      () => askSecret(`Password (${MIN_PASSWORD}+ characters)`),
      (value) =>
        value.length < MIN_PASSWORD
          ? `Use at least ${MIN_PASSWORD} characters`
          : value.length > MAX_PASSWORD
            ? "That password is too long"
            : null,
    );
    if ((await askSecret("Confirm password")) === password) break;
    console.log(red("  The passwords don't match"));
  }

  const workspaces = d1Query<{ id: string; name: string; slug: string }>(
    "SELECT id, name, slug FROM workspace WHERE status = 'active' ORDER BY is_default DESC, name",
    remote,
  );
  let workspace: (typeof workspaces)[number] | null = null;
  let role: (typeof ROLES)[number] = "member";
  if (workspaces.length) {
    console.log(`\n${bold("Workspace")}`);
    console.log(dim("  0. None"));
    workspaces.forEach((w, i) => console.log(`  ${i + 1}. ${w.name} ${dim(`/w/${w.slug}`)}`));
    const pick = await askUntil(
      () => ask("Add to workspace", "1"),
      (value) =>
        /^\d+$/.test(value) && Number(value) <= workspaces.length
          ? null
          : "Pick a number from the list",
    );
    workspace = Number(pick) ? workspaces[Number(pick) - 1]! : null;
    if (workspace) {
      console.log(`\n${bold("Role")} ${dim(`in ${workspace.name}`)}`);
      ROLES.forEach((r, i) => console.log(`  ${i + 1}. ${r}`));
      const pickRole = await askUntil(
        () => ask("Role", "1"),
        (value) => (/^[1-3]$/.test(value) ? null : "Pick 1, 2 or 3"),
      );
      role = ROLES[Number(pickRole) - 1]!;
    }
  } else {
    console.log(dim("\nNo active workspaces yet, so the user won't be added to one."));
  }

  const platformAdmin = await confirm("\nGrant platform admin access (the /admin console)?");

  console.log(`\n${bold("Summary")}`);
  console.log(`  Username       ${login}`);
  console.log(`  Display name   ${displayName}`);
  console.log(`  Email          ${email || dim("none")}`);
  console.log(`  Workspace      ${workspace ? `${workspace.name} as ${role}` : dim("none")}`);
  console.log(`  Platform admin ${platformAdmin ? "yes" : "no"}`);
  if (!(await confirm("\nCreate this user?", true))) {
    console.log("Nothing was changed.");
    return;
  }

  const id = ulid();
  const now = new Date().toISOString();
  const color = COLORS[Math.floor(Math.random() * COLORS.length)]!;
  const statements = [
    `INSERT INTO users (id, discord_id, username, global_name, email, role, discord_roles_json, color, disabled, created_at, updated_at)
     VALUES (${q(id)}, ${q(`local:${id}`)}, ${q(login)}, ${q(displayName)}, ${q(email || null)}, ${q(role === "guest" ? "guest" : role)}, '[]', ${q(color)}, 0, ${q(now)}, ${q(now)});`,
    credentialUpsert(id, login, hashPassword(password), now),
  ];
  if (workspace)
    statements.push(
      `INSERT INTO workspace_members (workspace_id, user_id, role, role_source, status, source, discord_roles_json, joined_at, created_at, updated_at)
       VALUES (${q(workspace.id)}, ${q(id)}, ${q(role)}, 'manual', 'active', 'invite', '[]', ${q(now)}, ${q(now)}, ${q(now)});`,
    );
  if (platformAdmin)
    statements.push(
      `INSERT INTO platform_admins (user_id, granted_by, granted_at, note) VALUES (${q(id)}, NULL, ${q(now)}, 'Added with pnpm user:add');`,
    );
  statements.push(
    `INSERT INTO admin_audit_log (id, created_at, actor_user_id, actor_kind, action, target_type, target_id, workspace_id, reason, metadata_json, visible_to_workspace)
     VALUES (${q(ulid())}, ${q(now)}, NULL, 'system', 'user.create_local', 'user', ${q(id)}, ${q(workspace?.id ?? null)}, 'Created with pnpm user:add', ${q(JSON.stringify({ role: workspace ? role : null, platformAdmin }))}, 0);`,
  );

  d1Batch(statements, remote);
  console.log(green(`\nCreated ${login}.`));
  console.log(
    `They can sign in at /login with "Sign in with a username and password"${platformAdmin ? ", and open /admin" : ""}.`,
  );
}

main()
  .catch((error) => {
    console.error(red(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  })
  .finally(() => rl?.close());
