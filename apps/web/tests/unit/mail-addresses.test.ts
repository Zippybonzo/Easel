import {
  decodeMimeWords,
  formatRecipient,
  htmlToText,
  isEmail,
  isValidLocalPart,
  parseAddressList,
  parseMailDomains,
  subjectKey,
  withPrefix,
} from "@/lib/mail/addresses";
import { describe, expect, it } from "vitest";

describe("parseAddressList", () => {
  it("reads names, bare addresses and quoted commas", () => {
    expect(parseAddressList('Ada Lovelace <ADA@x.com>, bob@y.com, "Smith, Jo" <jo@z.org>')).toEqual(
      [
        { address: "ada@x.com", name: "Ada Lovelace" },
        { address: "bob@y.com", name: null },
        { address: "jo@z.org", name: "Smith, Jo" },
      ],
    );
  });
  it("drops what isn't an address and handles empty input", () => {
    expect(parseAddressList("undisclosed-recipients:;")).toEqual([]);
    expect(parseAddressList(null)).toEqual([]);
    expect(parseAddressList("")).toEqual([]);
  });
  it("decodes encoded-word names", () => {
    expect(parseAddressList("=?UTF-8?B?w4lsw6g=?= <e@x.com>")[0]?.name).toBe("Élè");
  });
});

describe("decodeMimeWords", () => {
  it("decodes Q and B words and joins adjacent ones", () => {
    expect(decodeMimeWords("=?UTF-8?Q?caf=C3=A9_menu?=")).toBe("café menu");
    expect(decodeMimeWords("=?UTF-8?B?SGVsbG8g?= =?UTF-8?B?d29ybGQ=?=")).toBe("Hello world");
  });
  it("leaves plain text alone", () => expect(decodeMimeWords("Re: hi")).toBe("Re: hi"));
});

describe("subjects", () => {
  it("keys ignore reply and forward prefixes and case", () => {
    expect(subjectKey("RE: Re: FWD: Lunch  plans")).toBe("lunch plans");
    expect(subjectKey("Aw: Re[2]: x")).toBe("x");
  });
  it("never stacks prefixes", () => {
    expect(withPrefix("Re", "Re: Re: Hello")).toBe("Re: Hello");
    expect(withPrefix("Fwd", "Re: Hello")).toBe("Fwd: Hello");
  });
});

describe("addresses", () => {
  it("validates", () => {
    expect(isEmail("a@b.co")).toBe(true);
    expect(isEmail("a@b")).toBe(false);
    expect(isEmail("a b@c.com")).toBe(false);
  });
  it("formats names, quoting when needed", () => {
    expect(formatRecipient({ address: "a@b.com" })).toBe("a@b.com");
    expect(formatRecipient({ address: "a@b.com", name: "Ada" })).toBe("Ada <a@b.com>");
    expect(formatRecipient({ address: "a@b.com", name: 'Smith, "J"' })).toBe(
      '"Smith, \\"J\\"" <a@b.com>',
    );
  });
  it("validates local parts", () => {
    expect(isValidLocalPart("thomas")).toBe(true);
    expect(isValidLocalPart("a.b-c_d+tag")).toBe(true);
    expect(isValidLocalPart("-a")).toBe(false);
    expect(isValidLocalPart("a..b")).toBe(false);
    expect(isValidLocalPart("A")).toBe(false);
  });
  it("reads the domain setting", () => {
    expect(parseMailDomains("zippee.me, Example.org  bad_domain")).toEqual([
      "zippee.me",
      "example.org",
    ]);
    expect(parseMailDomains(undefined)).toEqual([]);
  });
});

describe("htmlToText", () => {
  it("keeps paragraphs, drops tags, styles and scripts", () => {
    expect(
      htmlToText("<style>p{}</style><p>Hi&nbsp;there</p><script>x()</script><p>a &amp; b</p>"),
    ).toBe("Hi there\na & b");
  });
});
