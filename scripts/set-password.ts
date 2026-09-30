import { readFileSync } from "node:fs";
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

const args = process.argv.slice(2);
const remote = args.includes("--remote");
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const who = flag("--user");
const login = (flag("--login") ?? "").trim().toLowerCase();
const password = process.env.EASEL_PASSWORD ?? readFileSync(0, "utf8").replace(/\r?\n$/, "");

if (!who || !login) {
  console.error(
    "Usage: EASEL_PASSWORD=… pnpm admin:set-password -- --user <discord id or username> --login <username> [--remote]",
  );
  process.exit(1);
}
if (!LOGIN_PATTERN.test(login)) {
  console.error("Usernames are 3–32 characters: letters, numbers, dots, dashes, underscores.");
  process.exit(1);
}
if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
  console.error(`Passwords need ${MIN_PASSWORD}–${MAX_PASSWORD} characters.`);
  process.exit(1);
}

const found = d1Query<{ id: string; username: string }>(
  `SELECT id, username FROM users WHERE discord_id = ${q(who)} OR lower(username) = lower(${q(who)}) LIMIT 2`,
  remote,
);
if (!found.length) {
  console.error(`No user matches ${who}.`);
  process.exit(1);
}
if (found.length > 1) {
  console.error(`${who} matches more than one user. Pass the Discord id instead.`);
  process.exit(1);
}
const user = found[0]!;
const taken = d1Query<{ user_id: string }>(
  `SELECT user_id FROM user_credentials WHERE login = ${q(login)}`,
  remote,
);
if (taken[0] && taken[0].user_id !== user.id) {
  console.error(`The username "${login}" is already taken.`);
  process.exit(1);
}
d1Batch(
  [credentialUpsert(user.id, login, hashPassword(password), new Date().toISOString())],
  remote,
);
console.log(
  `Password sign-in set for ${user.username} as "${login}"${remote ? " (remote)" : " (local)"}.`,
);
