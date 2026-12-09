import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DESKTOP_BRIDGE_VERSION, DESKTOP_USER_AGENT_TOKEN } from "@easel/desktop-bridge";
import { net, type NativeImage, Notification, app, protocol, session, shell } from "electron";

/** Every tab, the spare tab and the sign-in window share one persistent session. */
export const PARTITION = "persist:easel";
export const easelSession = () => session.fromPartition(PARTITION);

/** Pictures of tabs, served to the chrome as easel-snapshot://tab/<id>.jpg. */
export const SNAPSHOT_SCHEME = "easel-snapshot";

/**
 * Must run before `app` is ready. Chromium's HTTP cache keeps Easel's immutable build assets
 * (`/_next/static/…`) between launches; it's sized well past the default so a few weeks of
 * deploys don't push the current build's chunks out. The V8 code cache beside it keeps
 * compiled JavaScript, so the second launch skips parsing and compiling the app's bundles.
 */
export function beforeReady(): void {
  app.commandLine.appendSwitch("disk-cache-size", String(512 * 1024 * 1024));
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SNAPSHOT_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ]);
}

const snapshotDir = () => join(app.getPath("userData"), "snapshots");
const snapshotFile = (id: string) => join(snapshotDir(), `${id.replace(/[^\w-]/g, "")}.jpg`);

export function snapshotUrl(id: string): string | null {
  const file = snapshotFile(id);
  if (!existsSync(file)) return null;
  // The version busts the chrome's image cache when the picture changes.
  return `${SNAPSHOT_SCHEME}://tab/${encodeURIComponent(id)}.jpg?v=${Math.round(statSync(file).mtimeMs)}`;
}

export function saveSnapshot(id: string, image: NativeImage): string | null {
  if (image.isEmpty()) return null;
  try {
    mkdirSync(snapshotDir(), { recursive: true });
    const { width } = image.getSize();
    const small = width > 1600 ? image.resize({ width: 1600, quality: "good" }) : image;
    writeFileSync(snapshotFile(id), small.toJPEG(72));
    return snapshotUrl(id);
  } catch {
    return null;
  }
}

export function dropSnapshot(id: string): void {
  rmSync(snapshotFile(id), { force: true });
}

/** Removes pictures of tabs that no longer exist. */
export function pruneSnapshots(keep: readonly string[]): void {
  const wanted = new Set(keep.map((id) => `${id}.jpg`));
  try {
    for (const file of readdirSync(snapshotDir()))
      if (!wanted.has(file)) rmSync(join(snapshotDir(), file), { force: true });
  } catch {}
}

/** After ready: the snapshot scheme, permissions and the user agent. */
export function setupSessions(): void {
  protocol.handle(SNAPSHOT_SCHEME, (request) => {
    const name = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ""));
    const file = snapshotFile(name.replace(/\.jpg$/, ""));
    if (!existsSync(file)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  const ses = easelSession();
  // Easel can tell it's inside Desktop; sign-in providers that refuse "Electron" don't see it.
  const agent = ses
    .getUserAgent()
    .replace(/\sElectron\/\S+/, "")
    .replace(/\s@easel\/desktop\/\S+/, "")
    .replace(/\sEasel\/\S+/, "");
  // EaselBridge tells the server which contract this app speaks (packages/desktop-bridge): from 2,
  // it draws tabs without a sidebar, as the window has a shared one.
  ses.setUserAgent(
    `${agent} EaselDesktop/${app.getVersion()} ${DESKTOP_USER_AGENT_TOKEN}/${DESKTOP_BRIDGE_VERSION}`,
  );

  const allowed = new Set([
    "notifications",
    "clipboard-sanitized-write",
    "clipboard-read",
    "fullscreen",
    "pointerLock",
  ]);
  ses.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(allowed.has(permission)),
  );
  ses.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));

  // Downloads save where Electron puts them (no save path is set here). When one finishes, say
  // so, and a click shows it in its folder.
  ses.on("will-download", (_event, item) => {
    item.once("done", (_e, state) => {
      if (state !== "completed" || !Notification.isSupported()) return;
      const file = item.getSavePath();
      const notification = new Notification({ title: `Downloaded ${item.getFilename()}` });
      notification.on("click", () => shell.showItemInFolder(file));
      notification.show();
    });
  });
}

/** Opens sockets to the server while the window is still drawing. */
export function warmConnection(origin: string): void {
  try {
    easelSession().preconnect({ url: origin, numSockets: 4 });
  } catch {}
}
