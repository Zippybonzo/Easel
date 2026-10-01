import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, rows, seedUser, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { GET: readFile } = await import("@app/api/files/[fileId]/route");
const { PUT: putUpload } = await import("@app/api/files/[fileId]/upload/route");
const { POST: complete } = await import("@app/api/files/[fileId]/complete/route");
const { POST: presign } = await import("@app/api/files/presign/route");
const { uploadFile } = await import("@/lib/upload");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;
let afterPresign: (() => Promise<void>) | null;
let bucketDirect: "refused" | "lost";

const context = (fileId?: string) => ({ params: Promise.resolve(fileId ? { fileId } : {}) });

/** Hands the browser's requests to the real route handlers. */
async function serve(
  url: string,
  init: { method?: string; headers?: HeadersInit; body?: BodyInit | null },
): Promise<Response> {
  const path = new URL(url, "http://localhost").pathname;
  const request = new Request(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers: init.headers,
    body: init.body ?? undefined,
  });
  if (path === "/api/files/presign") {
    const response = await presign(request, context());
    await afterPresign?.();
    return response;
  }
  const [, fileId, action] = path.match(/^\/api\/files\/([^/]+)\/(upload|complete)$/) ?? [];
  if (action === "upload") return putUpload(request, context(fileId));
  if (action === "complete") return complete(request, context(fileId));
  return new Response(null, { status: 404 });
}

class FakeXhr {
  static sent: string[] = [];
  status = 0;
  responseText = "";
  upload: { onprogress?: (e: ProgressEvent) => void } = {};
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private method = "GET";
  private url = "";
  private headers: Record<string, string> = {};

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }

  send(body: File) {
    FakeXhr.sent.push(this.url);
    if (this.url.startsWith("https://")) {
      // A bucket with no CORS rule fails the preflight; a "lost" one says yes but keeps nothing.
      queueMicrotask(() => {
        if (bucketDirect === "refused") return this.onerror?.();
        this.status = 200;
        this.onload?.();
      });
      return;
    }
    void serve(this.url, { method: this.method, headers: this.headers, body }).then(async (res) => {
      this.status = res.status;
      this.responseText = await res.text();
      this.onload?.();
    });
  }
}

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => i);
const fileOf = (n: number, name = "clip.mp4", type = "video/mp4") =>
  new File([bytes(n)], name, { type });

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  signIn("alice");
  afterPresign = null;
  bucketDirect = "refused";
  FakeXhr.sent = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) =>
    serve(url, init as Parameters<typeof serve>[1]),
  );
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const withR2Keys = () => {
  Object.assign(env, {
    R2_ACCOUNT_ID: "acct",
    R2_ACCESS_KEY_ID: "key",
    R2_SECRET_ACCESS_KEY: "secret",
  });
};

describe("uploading without R2 keys", () => {
  it("stores the file through the Worker and marks it ready", async () => {
    const fileId = await uploadFile(fileOf(10));
    expect(FakeXhr.sent).toEqual([`/api/files/${fileId}/upload`]);
    const [row] = await rows<{ status: string; r2_key: string; size: number }>(
      env,
      "SELECT status, r2_key, size FROM files WHERE id = ?",
      [fileId],
    );
    expect(row).toMatchObject({ status: "ready", size: 10 });
    expect([...(env.objects.get(row!.r2_key) ?? [])]).toEqual([...bytes(10)]);
  });

  it("reports a refused upload instead of handing back a file that never arrived", async () => {
    afterPresign = async () => {
      await env.DB.prepare("UPDATE workspace_quotas SET per_file_bytes = 4").run();
      localClear();
    };
    await expect(uploadFile(fileOf(10))).rejects.toThrow(
      "This file is larger than the workspace allows",
    );
    expect(await rows(env, "SELECT status FROM files")).toEqual([{ status: "pending" }]);
  });

  it("measures the body rather than trusting a missing content-length", async () => {
    const { body } = await call(presign, {
      body: { name: "a.bin", mime: "application/octet-stream", size: 1, sha256: "b".repeat(64) },
    });
    await env.DB.prepare("UPDATE workspace_quotas SET per_file_bytes = 4").run();
    localClear();
    const response = await putUpload(
      new Request(`http://localhost/api/files/${body.fileId}/upload`, {
        method: "PUT",
        body: bytes(10),
      }),
      context(body.fileId),
    );
    expect(response.status).toBe(413);
  });
});

describe("uploading with R2 keys", () => {
  it("falls back to the Worker when the bucket refuses the direct upload", async () => {
    withR2Keys();
    const fileId = await uploadFile(fileOf(6));
    expect(FakeXhr.sent).toHaveLength(2);
    expect(FakeXhr.sent[0]).toMatch(
      /^https:\/\/acct\.r2\.cloudflarestorage\.com\/easel-files\/ws\//,
    );
    expect(FakeXhr.sent[1]).toBe(`/api/files/${fileId}/upload`);
    expect(await rows(env, "SELECT status FROM files WHERE id = ?", [fileId])).toEqual([
      { status: "ready" },
    ]);
  });

  it("does not hand back a file the bucket never received", async () => {
    withR2Keys();
    bucketDirect = "lost";
    await expect(uploadFile(fileOf(6))).rejects.toThrow("That upload failed");
    expect(await rows(env, "SELECT status FROM files")).toEqual([{ status: "failed" }]);
  });
});

describe("serving through the Worker", () => {
  const get = (fileId: string, range?: string) =>
    readFile(
      new Request(`http://localhost/api/files/${fileId}`, {
        headers: range ? { range } : undefined,
      }),
      context(fileId),
    );

  it("answers range requests so media can seek", async () => {
    const fileId = await uploadFile(fileOf(10));

    const whole = await get(fileId);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect([...new Uint8Array(await whole.arrayBuffer())]).toEqual([...bytes(10)]);

    const part = await get(fileId, "bytes=2-4");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
    expect(part.headers.get("content-length")).toBe("3");
    expect(part.headers.get("content-security-policy")).toBe("sandbox");
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([2, 3, 4]);

    const tail = await get(fileId, "bytes=-3");
    expect(tail.headers.get("content-range")).toBe("bytes 7-9/10");
    expect([...new Uint8Array(await tail.arrayBuffer())]).toEqual([7, 8, 9]);

    const open = await get(fileId, "bytes=8-");
    expect(open.headers.get("content-range")).toBe("bytes 8-9/10");
  });
});
