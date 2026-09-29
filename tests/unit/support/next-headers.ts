const state: { headers: Record<string, string>; cookies: Record<string, string> } = {
  headers: {},
  cookies: {},
};

export function setRequestHeaders(next: Record<string, string>): void {
  state.headers = Object.fromEntries(Object.entries(next).map(([k, v]) => [k.toLowerCase(), v]));
}

export function setRequestCookies(next: Record<string, string>): void {
  state.cookies = { ...next };
}

export async function headers() {
  const cookieHeader = Object.entries(state.cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new Headers(cookieHeader ? { ...state.headers, cookie: cookieHeader } : state.headers);
}

export async function cookies() {
  return {
    get: (name: string) =>
      name in state.cookies ? { value: state.cookies[name] as string } : undefined,
    set: (name: string, value: string) => {
      state.cookies[name] = value;
    },
    delete: (name: string) => {
      delete state.cookies[name];
    },
  };
}
