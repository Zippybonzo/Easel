function store(kind: "local" | "session"): Storage | null {
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readStorage(key: string, kind: "local" | "session" = "local"): string | null {
  try {
    return store(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string, kind: "local" | "session" = "local") {
  try {
    store(kind)?.setItem(key, value);
  } catch {}
}

export function removeStorage(key: string, kind: "local" | "session" = "local") {
  try {
    store(kind)?.removeItem(key);
  } catch {}
}
