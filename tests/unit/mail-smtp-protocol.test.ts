import {
  authPlain,
  capabilities,
  dotStuff,
  stripBcc,
  takeReply,
} from "@/server/mail/imap/smtp-protocol";
import { describe, expect, it } from "vitest";

describe("takeReply", () => {
  it("joins multi-line replies and waits for the last line", () => {
    expect(takeReply("250-smtp.example.com\r\n250-SIZE 1000\r\n")).toBeNull();
    const r = takeReply("250-smtp.example.com\r\n250-STARTTLS\r\n250 AUTH PLAIN LOGIN\r\n354 go");
    expect(r?.reply).toEqual({
      code: 250,
      lines: ["smtp.example.com", "STARTTLS", "AUTH PLAIN LOGIN"],
    });
    expect(r?.rest).toBe("354 go");
    expect(capabilities(r!.reply)).toEqual(
      new Map([
        ["STARTTLS", ""],
        ["AUTH", "PLAIN LOGIN"],
      ]),
    );
  });
  it("reads a bare code", () =>
    expect(takeReply("221\r\n")?.reply).toEqual({ code: 221, lines: [""] }));
});

describe("dotStuff", () => {
  it("doubles leading dots, normalises line endings and terminates", () => {
    expect(dotStuff(".first\n..second\nmid.dle\r\n.")).toBe(
      "..first\r\n...second\r\nmid.dle\r\n..\r\n.\r\n",
    );
    expect(dotStuff("a\r\n")).toBe("a\r\n.\r\n");
  });
});

describe("auth and headers", () => {
  it("encodes AUTH PLAIN as UTF-8", () => {
    expect(atob(authPlain("u", "p"))).toBe("\u0000u\u0000p");
    expect(authPlain("u", "é")).toBe(btoa("\u0000u\u0000Ã©"));
  });
  it("strips Bcc, folded lines included, and leaves the body alone", () => {
    const raw = "From: a@b\r\nBcc: x@y,\r\n z@w\r\nSubject: s\r\n\r\nBcc: not a header\r\n";
    expect(stripBcc(raw)).toBe("From: a@b\r\nSubject: s\r\n\r\nBcc: not a header\r\n");
  });
});
