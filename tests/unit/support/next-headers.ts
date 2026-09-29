const state: { headers: Record<string, string> } = { headers: {} };

export function setRequestHeaders(next: Record<string, string>): void {
  state.headers = Object.fromEntries(Object.entries(next).map(([k, v]) => [k.toLowerCase(), v]));
}

export async function headers() {
  return new Headers(state.headers);
}

export async function cookies() {
  return {
    get: (_name: string) => undefined as { value: string } | undefined,
    set: () => {},
    delete: () => {},
  };
}
