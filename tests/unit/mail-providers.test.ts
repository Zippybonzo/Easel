import { readPushBody, verifyGoogleOidc } from "@/server/mail/google-push";
import { checkHost, moveTarget } from "@/server/mail/providers/imap";
import { outlookMoveTarget } from "@/server/mail/providers/outlook";
import { presetFor } from "@/ui/mail/connect-providers";
import { describe, expect, it } from "vitest";

const folders = {
  inbox: "INBOX",
  sent: "Sent",
  archive: "Archive",
  trash: "Trash",
  junk: "Junk",
};

describe("IMAP moves", () => {
  it("archives from the inbox and brings received mail back", () => {
    expect(moveTarget("INBOX", false, { inInbox: false }, folders)).toBe("Archive");
    expect(moveTarget("Archive", false, { inInbox: true }, folders)).toBe("INBOX");
    // Sent mail kept in Archive (Gmail's All Mail) doesn't go to the inbox.
    expect(moveTarget("Archive", true, { inInbox: true }, folders)).toBeNull();
    expect(moveTarget("Sent", true, { inInbox: false }, folders)).toBeNull();
  });
  it("trashes and restores to where it belongs", () => {
    expect(moveTarget("INBOX", false, { trashed: true }, folders)).toBe("Trash");
    expect(moveTarget("Trash", false, { trashed: true }, folders)).toBeNull();
    expect(moveTarget("Trash", false, { trashed: false }, folders)).toBe("INBOX");
    expect(moveTarget("Trash", true, { trashed: false }, folders)).toBe("Sent");
  });
  it("handles spam, and servers without the folder", () => {
    expect(moveTarget("INBOX", false, { spam: true }, folders)).toBe("Junk");
    expect(moveTarget("Junk", false, { spam: false }, folders)).toBe("INBOX");
    expect(moveTarget("INBOX", false, { inInbox: false }, { inbox: "INBOX" })).toBeNull();
    expect(moveTarget("INBOX", false, { unread: true }, folders)).toBeNull();
  });
});

describe("Outlook moves", () => {
  it("maps actions to well-known folders", () => {
    expect(outlookMoveTarget("inbox", false, { inInbox: false })).toBe("archive");
    expect(outlookMoveTarget("archive", false, { inInbox: true })).toBe("inbox");
    expect(outlookMoveTarget("inbox", false, { trashed: true })).toBe("deleteditems");
    expect(outlookMoveTarget("deleteditems", true, { trashed: false })).toBe("sentitems");
    expect(outlookMoveTarget("inbox", false, { spam: true })).toBe("junkemail");
    expect(outlookMoveTarget("junkemail", false, { spam: false })).toBe("inbox");
    expect(outlookMoveTarget("sentitems", true, { inInbox: false })).toBeNull();
  });
});

describe("IMAP server checks", () => {
  it("accepts public names on mail ports", () => {
    expect(checkHost("IMAP.Fastmail.com.", 993)).toBe("imap.fastmail.com");
    expect(checkHost("smtp.example.co.uk", 587)).toBe("smtp.example.co.uk");
  });
  it("refuses addresses, local names and odd ports", () => {
    expect(() => checkHost("127.0.0.1", 993)).toThrow();
    expect(() => checkHost("10.0.0.5", 993)).toThrow();
    expect(() => checkHost("localhost", 993)).toThrow();
    expect(() => checkHost("mail.internal", 993)).toThrow();
    expect(() => checkHost("mail.example.com", 22)).toThrow();
    expect(() => checkHost("not a host", 993)).toThrow();
  });
});

describe("presets", () => {
  it("guesses the provider from the address", () => {
    expect(presetFor("a@fastmail.com")?.id).toBe("fastmail");
    expect(presetFor("a@icloud.com")?.id).toBe("icloud");
    expect(presetFor("a@gmail.com")?.id).toBe("gmail");
    expect(presetFor("a@hotmail.co.uk")?.id).toBe("outlook");
    expect(presetFor("a@company.com")).toBeNull();
  });
});

describe("Gmail push", () => {
  it("reads the notification", () => {
    const data = btoa(JSON.stringify({ emailAddress: "Ada@Gmail.com", historyId: 1234 }));
    expect(readPushBody({ message: { data } })).toEqual({
      emailAddress: "ada@gmail.com",
      historyId: "1234",
    });
    expect(readPushBody({ message: { data: "not base64 json" } })).toBeNull();
    expect(readPushBody(null)).toBeNull();
  });
  it("rejects tokens that aren't Google-signed RS256", async () => {
    const part = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "");
    expect(await verifyGoogleOidc(`${part({ alg: "none" })}.${part({ aud: "x" })}.`, "x")).toBe(
      false,
    );
    expect(await verifyGoogleOidc("garbage", "x")).toBe(false);
  });
});
