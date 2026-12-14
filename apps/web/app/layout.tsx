import { CHRISTMAS_ENDS_MS } from "@/lib/themes";
import { AppProviders } from "@/ui/app/providers";
import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Easel", template: "%s · Easel" },
  description: "A self-hosted workspace for pages, databases and forms.",
  icons: { icon: "/logo.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#191919" },
  ],
};

const themeScript = `
(function(){
  try {
    var stored = localStorage.getItem('easel-theme');
    var root = document.documentElement;
    var theme = stored === 'light' || stored === 'dark' || stored === 'amoled' ? stored
      : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    var color = null, skin = null;
    // The Christmas theme ends at the start of 6 January 2027 (UTC); keep in step with src/lib/themes.ts.
    if (stored === 'christmas' && Date.now() < ${CHRISTMAS_ENDS_MS}) {
      theme = 'dark'; skin = 'christmas'; color = '#10231a';
    } else if (stored && stored.indexOf('custom:') === 0) {
      var saved = JSON.parse(localStorage.getItem('easel-theme-vars') || 'null');
      if (saved && (saved.base === 'light' || saved.base === 'dark') && saved.vars) {
        theme = saved.base; skin = 'custom'; color = saved.color;
        var names = [];
        for (var k in saved.vars) {
          if (!/^--[a-z-]+$/.test(k) || !/^[a-z0-9#(),.% -]+$/i.test(saved.vars[k])) continue;
          root.style.setProperty(k, saved.vars[k]); names.push(k);
        }
        root.dataset.themeVars = names.join(',');
      }
    }
    root.dataset.theme = theme;
    if (skin) root.dataset.skin = skin;
    root.style.colorScheme = theme === 'light' ? 'light' : 'dark';
    if (!color) color = theme === 'amoled' ? '#000000' : theme === 'dark' ? '#191919' : '#ffffff';
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', color);
    // Screens that stage their arrival do it once per tab session (see ArriveOnce).
    var arrived = sessionStorage.getItem('easel-arrived');
    if (arrived) root.dataset.arrived = arrived;
    // Inside Easel Desktop (packages/desktop-bridge): the title bar takes over some controls.
    if (window.easelDesktop) {
      root.dataset.desktop = window.easelDesktop.platform;
      // The tab or the window's shared sidebar (packages/desktop-bridge).
      if (window.easelDesktop.role) root.dataset.desktopRole = window.easelDesktop.role;
    }
  } catch (e) {}
})();
`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: themeScript }}
        />
      </head>
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
