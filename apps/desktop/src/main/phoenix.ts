import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { constants, access, mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import type { DesktopPhoenix } from "@easel/desktop-bridge";
import { net, app, shell } from "electron";
import {
  type PhoenixBuild,
  type PhoenixPlace,
  phoenixBuild,
  phoenixFeedUrl,
  phoenixPlace,
  phoenixTarget,
} from "./phoenix-release";
import { configureSession } from "./session";
import { type SavedAccount, settings } from "./store";
import { releaseServer } from "./update-mode";

/**
 * Switching to Easel Phoenix, the native app in apps/phoenix. This fetches it, starts it, tells it
 * who is signed in, and quits once it has come up. Nothing here is taken away: Easel stays
 * installed and signed in, and Phoenix can start it again (`--from-phoenix`).
 *
 * EASEL_PHOENIX_APP=/path/to/easel-phoenix switches to a build of your own, for development.
 */

const run = promisify(execFile);
const FEED_TIMEOUT_MS = 8000;
const PROGRESS_EVERY_MS = 200;
/** A program that hasn't stopped by now has started. */
const STARTED_AFTER_MS = 2500;

type Hooks = {
  /** What the settings page shows has changed. */
  changed: () => void;
  /** Phoenix is up: this app should quit. */
  quit: () => void;
};

let hooks: Hooks | null = null;
let build: PhoenixBuild | null = null;
let state: DesktopPhoenix["state"] = { kind: "ready" };

const target = phoenixTarget(process.platform, process.arch);
const ownBuild = () => process.env.EASEL_PHOENIX_APP || null;

function setState(next: DesktopPhoenix["state"]) {
  state = next;
  hooks?.changed();
}

/** For the settings page, or null while there's no Phoenix to offer. */
export function currentPhoenix(): DesktopPhoenix | null {
  const installed = installedProgram();
  if (!installed && !build) return null;
  return { version: build?.version ?? null, installed: !!installed, state };
}

function installedProgram(): string | null {
  const program = ownBuild() ?? settings().get("phoenix")?.program;
  return program && existsSync(program) ? program : null;
}

/** Looks for a release. Quiet about failing: with nothing to offer, nothing is shown. */
export async function startPhoenix(next: Hooks): Promise<void> {
  hooks = next;
  if (!target || ownBuild()) return hooks.changed();
  const server = releaseServer(process.env);
  try {
    const response = await net.fetch(phoenixFeedUrl(server), {
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    });
    if (!response.ok) return;
    build = phoenixBuild(await response.json(), target, server);
    if (build) hooks.changed();
  } catch {}
}

/** Fetches Phoenix if it isn't here yet, hands `account` over to it, and quits. */
export async function switchToPhoenix(account: SavedAccount | null, path: string | null) {
  if (state.kind === "downloading" || state.kind === "starting") return;
  try {
    let program = installedProgram();
    if (!program) {
      if (!build || !target) return;
      program = (await install(build)).program;
      settings().set("phoenix", { program });
    }
    setState({ kind: "starting" });
    const handover = account && (await handoverFor(account, path));
    await start(program, handover);
    // One of the two starting at login is enough; Phoenix does now, if this did.
    if (handover?.openAtLogin) app.setLoginItemSettings({ openAtLogin: false });
    hooks?.quit();
  } catch (error) {
    console.error("[phoenix]", error);
    setState({ kind: "failed", message: messageOf(error) });
  }
}

/** Something to show the person, for the failures that were thought of. */
class Told extends Error {}

const messageOf = (error: unknown) =>
  error instanceof Told
    ? error.message
    : "Something went wrong switching over. Nothing has changed, so you can keep using Easel here.";

// ----- Handing over ---------------------------------------------------------------------------

/** What Phoenix reads: `Handover` in apps/phoenix/crates/desktop/src/handover.rs. */
type Handover = {
  server: string;
  session: string;
  user: string | null;
  path: string | null;
  command: string[];
  openAtLogin: boolean;
  notifications: boolean;
  unreadBadge: boolean;
  runInBackground: boolean;
};

async function handoverFor(account: SavedAccount, path: string | null): Promise<Handover> {
  const ses = configureSession(account.partition);
  const [cookie] = await ses.cookies.get({ url: account.server.url, name: "easel_session" });
  if (!cookie) throw new Told("Sign in to Easel here first, then switch.");
  // Whose it is, so Phoenix doesn't draw what it kept for somebody else.
  const user = await ses
    .fetch(`${account.server.url}/api/me`, { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) })
    .then((response) => response.json() as Promise<{ user?: { id?: string } }>)
    .then((me) => me.user?.id ?? null)
    .catch(() => null);
  return {
    server: account.server.url,
    session: cookie.value,
    user,
    path,
    // An AppImage runs from a mount that goes away with it; the file itself is what starts again.
    command: [
      process.env.APPIMAGE ?? process.execPath,
      // Run from source, it has to be told which app it is.
      ...(process.defaultApp ? [app.getAppPath()] : []),
    ],
    openAtLogin:
      app.isPackaged && process.platform !== "linux" && app.getLoginItemSettings().openAtLogin,
    notifications: settings().get("notifications"),
    unreadBadge: settings().get("unreadBadge"),
    runInBackground: settings().get("runInBackground"),
  };
}

/** The environment Phoenix gets: this one, without what an AppImage or Electron put in it. */
function cleanEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  const mount = env.APPDIR;
  for (const [name, value] of Object.entries(env))
    if (name.startsWith("ELECTRON_") || (mount && value?.includes(mount) && name !== "PATH"))
      delete env[name];
  if (mount) for (const name of ["APPDIR", "APPIMAGE", "ARGV0", "OWD"]) delete env[name];
  return env;
}

/** Starts Phoenix, and answers once it has stayed up (or passed the news to a copy already up). */
function start(program: string, handover: Handover | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(program, handover ? ["--handover"] : [], {
      detached: true,
      stdio: ["pipe", "ignore", "ignore"],
      env: cleanEnvironment(),
    });
    const failed = () => reject(new Told("Easel Phoenix didn’t start on this computer."));
    const timer = setTimeout(resolve, STARTED_AFTER_MS);
    child.once("error", () => {
      clearTimeout(timer);
      failed();
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else failed();
    });
    // Through a pipe, because command lines and files can be read by others.
    child.stdin?.on("error", () => {});
    child.stdin?.end(handover ? JSON.stringify(handover) : "");
    child.unref();
  });
}

// ----- Installing -----------------------------------------------------------------------------

async function install(from: PhoenixBuild): Promise<PhoenixPlace> {
  const place = phoenixPlace(target!, {
    home: app.getPath("home"),
    localAppData: process.env.LOCALAPPDATA,
    applications: await applicationsFolder(),
    dataHome: process.env.XDG_DATA_HOME,
  });
  // Beside where it's going, so that putting it there is a rename and not a copy.
  const work = join(dirname(place.root), `.easel-phoenix-${process.pid}`);
  await mkdir(work, { recursive: true });
  try {
    const archive = join(work, basename(new URL(from.url).pathname));
    await download(from, archive);
    const unpacked = join(work, "unpacked");
    await mkdir(unpacked);
    // All three systems come with something that can do this.
    if (target === "mac") await run("/usr/bin/ditto", ["-x", "-k", archive, unpacked]);
    else await run(tar(), ["-xf", archive, "-C", unpacked], { windowsHide: true });
    await put(unpacked, place);
    if (target === "win-x64")
      shell.writeShortcutLink(
        join(app.getPath("appData"), "Microsoft/Windows/Start Menu/Programs/Easel Phoenix.lnk"),
        { target: place.program, appUserModelId: "me.zippee.easel.phoenix" },
      );
    return place;
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** Windows' own, which reads zips; another tar found first might not. */
const tar = () =>
  process.platform === "win32"
    ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";

/** /Applications for someone who may write there, or their own. */
async function applicationsFolder(): Promise<string> {
  if (process.platform !== "darwin") return "";
  try {
    await access("/Applications", constants.W_OK);
    return "/Applications";
  } catch {
    return join(app.getPath("home"), "Applications");
  }
}

/** Swaps what was unpacked into place, and the old one back if that fails. */
async function put(unpacked: string, place: PhoenixPlace): Promise<void> {
  const inside = await readdir(unpacked);
  // Windows gets a bare program; the others get one folder (a Mac app is a folder too).
  const source = target === "win-x64" ? unpacked : join(unpacked, inside[0] ?? "");
  if (!existsSync(join(source, place.program.slice(place.root.length + 1))))
    throw new Error("the download doesn't have Phoenix in it");
  const old = `${place.root}.old`;
  await rm(old, { recursive: true, force: true });
  const replacing = existsSync(place.root);
  if (replacing) await rename(place.root, old);
  try {
    await rename(source, place.root);
  } catch (error) {
    if (replacing) await rename(old, place.root);
    throw error;
  }
  await rm(old, { recursive: true, force: true }).catch(() => {});
}

async function download(from: PhoenixBuild, to: string): Promise<void> {
  setState({ kind: "downloading", percent: 0 });
  const response = await net.fetch(from.url).catch(() => null);
  if (!response?.ok || !response.body)
    throw new Told("Couldn’t download Easel Phoenix. Check your connection and try again.");
  const hash = createHash("sha256");
  let had = 0;
  let said = 0;
  const watch = new Transform({
    transform(chunk: Buffer, _, done) {
      had += chunk.length;
      if (had > from.size) return done(new Error("the download is longer than it should be"));
      hash.update(chunk);
      if (Date.now() - said > PROGRESS_EVERY_MS) {
        said = Date.now();
        setState({ kind: "downloading", percent: Math.floor((had / from.size) * 100) });
      }
      done(null, chunk);
    },
  });
  const body = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
  await pipeline(body, watch, createWriteStream(to));
  if (had !== from.size || hash.digest("hex") !== from.sha256)
    throw new Told("The download didn’t arrive in one piece. Try again.");
}
