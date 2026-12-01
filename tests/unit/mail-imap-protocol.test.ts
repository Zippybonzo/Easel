import {
  astring,
  compressSet,
  decodeImapRef,
  encodeImapRef,
  expandSet,
  hasFlag,
  imapDate,
  isContinuation,
  isUntagged,
  parseCopyUid,
  parseFetch,
  parseInternalDate,
  parseList,
  parseSearch,
  parseSelect,
  parseTagged,
  responseCode,
  specialFolders,
  takeResponse,
  tokenize,
} from "@/server/mail/imap/protocol";
import { describe, expect, it } from "vitest";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

/** Splits a whole server transcript into responses, as the client does. */
function all(text: string) {
  let buf: Uint8Array = enc(text);
  const out = [];
  for (;;) {
    const r = takeResponse(buf);
    if (!r) break;
    out.push(r.response);
    buf = r.rest;
  }
  return { responses: out, rest: dec(buf) };
}

describe("takeResponse", () => {
  it("waits for the whole line", () => {
    expect(takeResponse(enc("* OK hello"))).toBeNull();
    expect(takeResponse(enc("* OK hello\r\n"))?.response.parts).toEqual(["* OK hello"]);
  });
  it("reads literals, including CRLF inside them, and waits for all their bytes", () => {
    const body = "Subject: hi\r\n\r\nline\r\n";
    const wire = `* 1 FETCH (UID 7 BODY[] {${enc(body).length}}\r\n${body})\r\nA1 OK done\r\n`;
    expect(takeResponse(enc(wire.slice(0, 40)))).toBeNull();
    const { responses, rest } = all(wire);
    expect(responses).toHaveLength(2);
    expect(dec(responses[0]!.parts[1] as Uint8Array)).toBe(body);
    expect(rest).toBe("");
  });
  it("counts literal sizes in bytes, not characters", () => {
    const body = "é✓";
    const wire = `* 1 FETCH (BODY[] {${enc(body).length}}\r\n${body})\r\n`;
    const { responses } = all(wire);
    expect(dec(responses[0]!.parts[1] as Uint8Array)).toBe(body);
  });
  it("leaves a partial next response in the buffer", () => {
    const { responses, rest } = all("* 3 EXISTS\r\nA2 OK");
    expect(responses).toHaveLength(1);
    expect(rest).toBe("A2 OK");
  });
});

describe("tokenize", () => {
  it("handles atoms, quoted strings, NIL, lists and bracketed atoms", () => {
    const { responses } = all(
      '* 1 FETCH (UID 5 FLAGS (\\Seen \\Flagged) X "a \\"q\\" b" Y NIL BODY[HEADER.FIELDS (DATE)] Z)\r\n',
    );
    const t = tokenize(responses[0]!);
    expect(t.slice(0, 3)).toEqual(["*", "1", "FETCH"]);
    expect(t[3]).toEqual([
      "UID",
      "5",
      "FLAGS",
      ["\\Seen", "\\Flagged"],
      "X",
      'a "q" b',
      "Y",
      null,
      "BODY[HEADER.FIELDS (DATE)]",
      "Z",
    ]);
  });
});

describe("responses", () => {
  it("tells tagged, untagged and continuation apart", () => {
    const { responses } = all("* OK hi\r\n+ go ahead\r\nA7 NO [AUTHENTICATIONFAILED] nope\r\n");
    expect(isUntagged(responses[0]!)).toBe(true);
    expect(isContinuation(responses[1]!)).toBe(true);
    expect(parseTagged(responses[2]!)).toEqual({
      tag: "A7",
      status: "NO",
      text: "[AUTHENTICATIONFAILED] nope",
    });
    expect(parseTagged(responses[0]!)).toBeNull();
  });
  it("reads SELECT data", () => {
    const { responses } = all(
      "* 172 EXISTS\r\n* OK [UIDVALIDITY 3857529045] UIDs valid\r\n* OK [UIDNEXT 4392] Predicted\r\n",
    );
    expect(parseSelect(responses)).toEqual({ exists: 172, uidValidity: 3857529045, uidNext: 4392 });
  });
  it("reads SEARCH", () => {
    const { responses } = all("* SEARCH 2 84 882\r\n* SEARCH\r\n");
    expect(parseSearch(responses)).toEqual([2, 84, 882]);
  });
  it("reads LIST and finds special-use folders", () => {
    const { responses } = all(
      [
        '* LIST (\\HasNoChildren) "/" "INBOX"',
        '* LIST (\\HasNoChildren \\Sent) "/" "Sent Items"',
        '* LIST (\\HasNoChildren \\Trash) "/" Trash',
        '* LIST (\\HasNoChildren) "/" "Junk E-mail"',
        '* LIST (\\Noselect) "/" "[Gmail]"',
        '* LIST (\\HasNoChildren \\All) "/" "[Gmail]/All Mail"',
        "",
      ].join("\r\n"),
    );
    const list = parseList(responses);
    expect(list.map((e) => e.name)).toEqual([
      "INBOX",
      "Sent Items",
      "Trash",
      "Junk E-mail",
      "[Gmail]",
      "[Gmail]/All Mail",
    ]);
    expect(specialFolders(list)).toEqual({
      inbox: "INBOX",
      sent: "Sent Items",
      archive: "[Gmail]/All Mail",
      trash: "Trash",
      junk: "Junk E-mail",
    });
  });
  it("reads FETCH with a literal body", () => {
    const body = "From: a@b.c\r\n\r\nHi";
    const { responses } = all(
      `* 12 FETCH (UID 345 FLAGS (\\Seen) INTERNALDATE "17-Jul-2026 02:44:25 -0700" BODY[] {${body.length}}\r\n${body})\r\n* 13 FETCH (UID 346 FLAGS ())\r\n`,
    );
    const [a, b] = parseFetch(responses);
    expect(a).toMatchObject({
      seq: 12,
      uid: 345,
      flags: ["\\Seen"],
      internalDate: "17-Jul-2026 02:44:25 -0700",
    });
    expect(dec(a!.body!)).toBe(body);
    expect(b).toMatchObject({ uid: 346, flags: [], body: null });
    expect(hasFlag(a!.flags, "\\seen")).toBe(true);
  });
  it("reads COPYUID", () => {
    const copy = parseCopyUid("[COPYUID 38505 304,319:320 3956:3958] Done");
    expect(copy?.uidValidity).toBe(38505);
    expect([...copy!.map]).toEqual([
      [304, 3956],
      [319, 3957],
      [320, 3958],
    ]);
    expect(parseCopyUid("Done")).toBeNull();
    expect(responseCode("[READ-WRITE] ok", "READ-WRITE")).toBe("");
  });
});

describe("helpers", () => {
  it("expands and compresses sets", () => {
    expect(expandSet("1,3:5,9")).toEqual([1, 3, 4, 5, 9]);
    expect(expandSet("1:4294967295", 5)).toHaveLength(5);
    expect(compressSet([10, 1, 2, 3, 7, 9])).toBe("1:3,7,9:10");
  });
  it("quotes safely and falls back to a literal", () => {
    expect(astring('pa"ss\\word')).toBe('"pa\\"ss\\\\word"');
    expect(astring("pässword")).toEqual({ literal: enc("pässword") });
    expect(astring("a\r\nb")).toHaveProperty("literal");
  });
  it("formats and parses dates", () => {
    expect(imapDate(new Date("2026-02-01T10:00:00Z"))).toBe("1-Feb-2026");
    expect(parseInternalDate("17-Jul-2026 02:44:25 -0700")).toBe("2026-07-17T09:44:25.000Z");
    expect(parseInternalDate(" 1-Jan-2026 00:00:00 +0100")).toBe("2025-12-31T23:00:00.000Z");
    expect(parseInternalDate("nonsense")).toBeNull();
  });
  it("encodes message refs, folders with colons included", () => {
    const ref = encodeImapRef("Work:Clients", 99, 12);
    expect(decodeImapRef(ref)).toEqual({ folder: "Work:Clients", uidValidity: 99, uid: 12 });
    expect(decodeImapRef("imap:junk")).toBeNull();
  });
});
