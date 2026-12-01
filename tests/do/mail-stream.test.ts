import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const stub = (key: string) => env.MAIL_STREAM.get(env.MAIL_STREAM.idFromName(key));

async function open(key: string) {
  const controller = new AbortController();
  const res = await stub(key).fetch("https://mail-stream/stream", { signal: controller.signal });
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const pump = (async () => {
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done) return;
      text += decoder.decode(value);
    }
  })();
  return { res, read: () => text, close: () => controller.abort(), pump };
}

const until = async (fn: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};

const publish = (key: string, event: unknown) =>
  stub(key).fetch("https://mail-stream/publish", { method: "POST", body: JSON.stringify(event) });

describe("MailStream", () => {
  it("streams published events to every open tab of that member", async () => {
    const a = await open("w:u1");
    const b = await open("w:u1");
    expect(a.res.headers.get("content-type")).toContain("text/event-stream");
    await publish("w:u1", { kind: "new", threadId: "t1", subject: "Hi" });
    await until(() => a.read().includes('"t1"') && b.read().includes('"t1"'));
    expect(a.read()).toContain("data: ");
    a.close();
    b.close();
  });

  it("does not leak events to another member", async () => {
    const mine = await open("w:u2");
    const theirs = await open("w:u3");
    await publish("w:u2", { kind: "changed" });
    await until(() => mine.read().includes("changed"));
    expect(theirs.read()).not.toContain("changed");
    mine.close();
    theirs.close();
  });

  it("keeps a published event on one SSE line", async () => {
    const tab = await open("w:u4");
    await publish("w:u4", { kind: "new", subject: "a\nb" });
    await until(() => tab.read().includes("data:"));
    const frame = tab
      .read()
      .split("\n\n")
      .find((f) => f.startsWith("data:"))!;
    expect(frame.split("\n")).toHaveLength(1);
    tab.close();
  });
});
