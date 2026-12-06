import { base64Url, buildMime, encodeHeader } from "@/server/mail/mime";
import { filterSql } from "@/server/mail/store";
import { describe, expect, it } from "vitest";

const decode = (b64: string) => Buffer.from(b64, "base64").toString("utf8");

describe("buildMime", () => {
  const raw = buildMime({
    from: { address: "me@zippee.me", name: "Thomás" },
    to: [{ address: "a@x.com", name: "Ada" }],
    cc: [{ address: "c@x.com" }],
    bcc: [{ address: "b@x.com" }],
    subject: "Héllo wörld",
    html: "<p>Hi ✓</p>",
    text: "Hi ✓",
    messageId: "abc@zippee.me",
    inReplyTo: "orig@x.com",
    references: ["root@x.com", "orig@x.com"],
    date: new Date("2026-01-02T03:04:05Z"),
  });
  it("writes threading headers and encodes non-ASCII", () => {
    expect(raw).toContain("In-Reply-To: <orig@x.com>");
    expect(raw).toContain("References: <root@x.com> <orig@x.com>");
    expect(raw).toContain("Message-ID: <abc@zippee.me>");
    expect(raw).toContain("Subject: =?UTF-8?B?");
    expect(raw).toContain("From: =?UTF-8?B?");
    expect(raw).toContain("Bcc: b@x.com");
  });
  it("sends text and html, base64, as UTF-8", () => {
    const parts = raw.split(/--=_easel_[a-f0-9]+/);
    const body = (type: string) => {
      const part = parts.find((p) => p.includes(`Content-Type: ${type}`))!;
      return decode(part.split("\r\n\r\n")[1]!.replace(/\s+/g, ""));
    };
    expect(body("text/plain")).toBe("Hi ✓");
    expect(body("text/html")).toBe("<p>Hi ✓</p>");
  });
  it("cannot be header-injected through a subject", () => {
    const evil = buildMime({
      from: { address: "me@zippee.me" },
      to: [{ address: "a@x.com" }],
      subject: "hi\r\nBcc: evil@x.com",
      html: "x",
      text: "x",
      messageId: "m@x",
    });
    expect(evil.split("\r\n\r\n")[0]).not.toMatch(/^Bcc: evil/m);
  });
});

describe("encodeHeader / base64Url", () => {
  it("leaves ASCII alone", () => expect(encodeHeader("Plain subject")).toBe("Plain subject"));
  it("is url-safe without padding", () => {
    expect(base64Url("???>>>")).not.toMatch(/[+/=]/);
  });
});

describe("filterSql", () => {
  const ctx = { workspaceId: "w", userId: "u" };
  it("scopes every query to the member", () => {
    const { where, args } = filterSql(ctx, { folder: "inbox" });
    expect(where).toContain("t.workspace_id = ?");
    expect(where).toContain("t.user_id = ?");
    expect(args.slice(0, 2)).toEqual(["w", "u"]);
  });
  it("binds values instead of splicing them", () => {
    const { where, args } = filterSql(ctx, {
      folder: "all",
      labelIds: ["l1"],
      from: "x'; DROP TABLE mail_threads;--",
      q: "50% off",
    });
    expect(where).not.toContain("DROP");
    expect(args).toContain("l1");
    // instr() matches literally: a % is just a character, nothing to escape.
    expect(args).toContain("50%");
    expect(where).not.toContain("50%");
  });
  it("makes drafts match nothing (they are not threads)", () => {
    expect(filterSql(ctx, { folder: "drafts" }).where).toContain("1 = 0");
  });
});

describe("buildMime with inline images", () => {
  it("nests the alternative body in multipart/related with a Content-ID part", () => {
    const raw = buildMime({
      from: { address: "me@zippee.me" },
      to: [{ address: "a@x.com" }],
      subject: "pic",
      html: '<img src="cid:i1@easel">',
      text: "pic",
      messageId: "m@x",
      inline: [
        {
          contentId: "i1@easel",
          filename: "a.png",
          type: "image/png",
          bytes: new Uint8Array([1, 2, 3]),
        },
      ],
    });
    expect(raw).toContain("Content-Type: multipart/related");
    expect(raw).toContain("Content-Type: multipart/alternative");
    expect(raw).toContain("Content-ID: <i1@easel>");
    expect(raw).toContain("AQID");
  });
});
