/*
 * Easel's service worker. It only does notifications: Web Push for chat while Easel is closed
 * (src/server/push), and the notifications an open tab shows through it (some browsers, Android
 * Chrome among them, only allow those from a service worker). It caches nothing and never
 * touches requests.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {}
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Someone is looking at Easel right now: the page has already told them.
      if (windows.some((w) => w.focused && w.visibilityState === "visible")) return;
      await self.registration.showNotification(data.title || "Easel", {
        body: data.body || "",
        tag: data.tag || undefined,
        icon: "/logo.svg",
        badge: "/logo.svg",
        data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = event.notification.data?.url || "/";
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Bring an open Easel tab forward and take it to the conversation; else open one.
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        if ("navigate" in open) await open.navigate(target).catch(() => {});
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
