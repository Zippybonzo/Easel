import type { DesktopArch, DesktopOS } from "@easel/desktop-bridge/releases";

/**
 * Which computer is looking at the download page. The server makes a first guess from the
 * request's headers, so the right button is there from the first byte; the browser then
 * sharpens it (refinePlatform), mostly to tell Apple silicon from Intel and Arm Windows from x64.
 */
export type Platform = {
  os: DesktopOS | "ios" | "android" | "unknown";
  arch: DesktopArch | null;
  /** A Chromebook: Linux builds run in its Linux development environment. */
  chromeos?: boolean;
};

/** The guess from a user agent string, and Sec-CH-UA-Platform when the browser sent it. */
export function platformFromUserAgent(
  userAgent: string,
  chPlatform?: string | null,
  maxTouchPoints = 0,
): Platform {
  const ua = userAgent;
  const hint = chPlatform?.replace(/"/g, "").trim().toLowerCase() ?? "";
  if (/iphone|ipod|ipad/i.test(ua)) return { os: "ios", arch: null };
  // iPadOS asks for desktop sites as a Mac; only its touch screen gives it away.
  if (/macintosh|mac os x/i.test(ua) && maxTouchPoints > 1) return { os: "ios", arch: null };
  if (hint === "android" || /android/i.test(ua)) return { os: "android", arch: null };
  if (hint === "chrome os" || hint === "chromeos" || /\bCrOS\b/.test(ua)) {
    return { os: "linux", arch: /aarch64|arm/i.test(ua) ? "arm64" : "x64", chromeos: true };
  }
  if (hint === "macos" || /macintosh|mac os x/i.test(ua)) return { os: "mac", arch: null };
  if (hint === "windows" || /windows/i.test(ua)) {
    return { os: "windows", arch: /\barm64\b|\baarch64\b/i.test(ua) ? "arm64" : null };
  }
  if (hint === "linux" || /linux|x11|freebsd/i.test(ua)) {
    return { os: "linux", arch: /aarch64|arm64/i.test(ua) ? "arm64" : null };
  }
  return { os: "unknown", arch: null };
}

/** A WebGL renderer name, as far as it tells a Mac's chip: Apple's GPUs are Apple silicon. */
export function macArchFromRenderer(renderer: string | null | undefined): DesktopArch | null {
  if (!renderer) return null;
  if (/apple m\d|apple gpu/i.test(renderer)) return "arm64";
  if (/intel|amd|radeon|nvidia|geforce/i.test(renderer)) return "x64";
  return null;
}

type UAData = {
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }>;
};

/** The browser's own answer, where it can give one (User-Agent Client Hints, then WebGL). */
export async function refinePlatform(initial: Platform): Promise<Platform> {
  if (typeof navigator === "undefined") return initial;
  const base = platformFromUserAgent(
    navigator.userAgent,
    (navigator as Navigator & { userAgentData?: UAData }).userAgentData?.platform,
    navigator.maxTouchPoints ?? 0,
  );
  if (base.os !== "mac" && base.os !== "windows" && base.os !== "linux") return base;

  const data = (navigator as Navigator & { userAgentData?: UAData }).userAgentData;
  if (data?.getHighEntropyValues) {
    try {
      const { architecture } = await data.getHighEntropyValues(["architecture", "bitness"]);
      if (architecture === "arm") return { ...base, arch: "arm64" };
      if (architecture === "x86") {
        // Chrome on Apple silicon still says x86 when it runs under Rosetta, which is rare
        // enough, and the WebGL check below would only second-guess it.
        return { ...base, arch: "x64" };
      }
    } catch {}
  }
  if (base.os === "mac") return { ...base, arch: macArchFromRenderer(webglRenderer()) ?? "arm64" };
  return base;
}

function webglRenderer(): string | null {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl") ??
      canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    if (!gl) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info
      ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return typeof name === "string" ? name : null;
  } catch {
    return null;
  }
}

export const OS_NAMES: Record<DesktopOS, string> = {
  mac: "macOS",
  windows: "Windows",
  linux: "Linux",
};

/** How a build's architecture is named to people on that OS. */
export function archName(os: DesktopOS, arch: DesktopArch): string {
  if (os === "mac") return arch === "arm64" ? "Apple silicon" : "Intel";
  if (os === "windows") return arch === "arm64" ? "Arm" : "x64";
  return arch === "arm64" ? "ARM64" : "x86-64";
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
