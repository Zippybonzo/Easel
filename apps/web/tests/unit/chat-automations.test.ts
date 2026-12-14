import {
  AUTOMATION_LIMITS,
  automationProblem,
  botBody,
  fillTemplate,
  matchKeyword,
  normaliseKeywords,
  readableText,
} from "@/lib/chat/automations";
import { describe, expect, it } from "vitest";

const rule = (keywords: string[], match: "word" | "contains" | "exact" = "word") => ({
  keywords,
  match,
});

describe("keyword matching", () => {
  it("matches whole words, ignoring case and punctuation", () => {
    expect(matchKeyword(rule(["wifi"]), "What's the WiFi password?")).toBe("wifi");
    expect(matchKeyword(rule(["wifi"]), "wifi")).toBe("wifi");
    expect(matchKeyword(rule(["wifi"]), "(wifi)")).toBe("wifi");
  });

  it("doesn't match inside longer words in word mode", () => {
    expect(matchKeyword(rule(["price"]), "that's priceless")).toBeNull();
    expect(matchKeyword(rule(["cat"]), "a category")).toBeNull();
  });

  it("matches inside words in contains mode", () => {
    expect(matchKeyword(rule(["price"], "contains"), "that's priceless")).toBe("price");
  });

  it("matches phrases across extra spaces", () => {
    expect(matchKeyword(rule(["day off"]), "can I take a day   off?")).toBe("day off");
  });

  it("treats regex characters in keywords literally", () => {
    expect(matchKeyword(rule(["c++"]), "I love c++ a lot")).toBe("c++");
    expect(matchKeyword(rule(["a.b"]), "axb")).toBeNull();
    expect(matchKeyword(rule(["(.*)"]), "anything at all")).toBeNull();
  });

  it("works with non-Latin words", () => {
    expect(matchKeyword(rule(["пароль"]), "Какой пароль?")).toBe("пароль");
    expect(matchKeyword(rule(["пароль"]), "паролька")).toBeNull();
  });

  it("exact mode needs the whole message", () => {
    expect(matchKeyword(rule(["help"], "exact"), "Help!")).toBe("help");
    expect(matchKeyword(rule(["help"], "exact"), "help me")).toBeNull();
  });

  it("returns the first keyword that matches", () => {
    expect(matchKeyword(rule(["lunch", "pizza"]), "pizza for lunch")).toBe("lunch");
  });

  it("ignores quotes, code, mentions, pictures and GIFs", () => {
    expect(matchKeyword(rule(["wifi"]), "> what about wifi\nnothing")).toBeNull();
    expect(matchKeyword(rule(["wifi"]), "`wifi` and ```wifi```")).toBeNull();
    expect(matchKeyword(rule(["ada"]), "hey <@01M7GTD51R7T4965PY4VBMAFPG>")).toBeNull();
    expect(
      matchKeyword(rule(["image", "gif"]), "<img:10x10:01M7GTD51R7T4965PY4VBMAFPG>"),
    ).toBeNull();
    expect(readableText("**wifi** please")).toBe("wifi please");
  });

  it("never matches an empty keyword", () => {
    expect(matchKeyword(rule(["", "  "]), "anything")).toBeNull();
  });
});

describe("keywords and templates", () => {
  it("normalises: trims, drops blanks and duplicates, and caps the list", () => {
    expect(normaliseKeywords([" Wifi ", "wifi", "", "pass  word"])).toEqual(["Wifi", "pass word"]);
    const many = Array.from({ length: 40 }, (_, i) => `k${i}`);
    expect(normaliseKeywords(many)).toHaveLength(AUTOMATION_LIMITS.keywords);
  });

  it("fills placeholders without letting a name become a mention", () => {
    expect(
      fillTemplate("Hi {user} in {channel}, re {keyword}", {
        user: "Ada <@01M7GTD51R7T4965PY4VBMAFPG>",
        channel: "#general",
        keyword: "wifi",
      }),
    ).toBe("Hi Ada @01M7GTD51R7T4965PY4VBMAFPG in #general, re wifi");
  });

  it("keeps bot replies from pinging anyone", () => {
    expect(botBody("<!channel> hello <@01M7GTD51R7T4965PY4VBMAFPG> <!here>")).toBe(
      "hello @someone",
    );
    expect(botBody("x".repeat(9000))).toHaveLength(4000);
  });
});

describe("validating a rule", () => {
  const ok = {
    name: "Wifi",
    keywords: ["wifi"],
    match: "word" as const,
    reply: "text" as const,
    visibility: "public" as const,
    text: "It's on the fridge",
    prompt: "",
    cooldownSeconds: 60,
  };

  it("accepts a good rule", () => expect(automationProblem(ok)).toBeNull());
  it("needs a name, keywords and a reply", () => {
    expect(automationProblem({ ...ok, name: " " })).toMatch(/name/);
    expect(automationProblem({ ...ok, keywords: [] })).toMatch(/keyword/);
    expect(automationProblem({ ...ok, text: "" })).toMatch(/say/);
    expect(automationProblem({ ...ok, reply: "ai", prompt: "" })).toMatch(/AI/);
  });
  it("makes AI rules wait longer between answers", () => {
    expect(automationProblem({ ...ok, reply: "ai", prompt: "Help", cooldownSeconds: 10 })).toMatch(
      /30 seconds/,
    );
    expect(
      automationProblem({ ...ok, reply: "ai", prompt: "Help", cooldownSeconds: 60 }),
    ).toBeNull();
  });
  it("keeps AI replies out of DMs", () => {
    expect(automationProblem({ ...ok, reply: "ai", prompt: "Help", includeDms: true })).toMatch(
      /DMs/,
    );
    expect(automationProblem({ ...ok, includeDms: true })).toBeNull();
  });
  it("rejects silly cooldowns", () => {
    expect(automationProblem({ ...ok, cooldownSeconds: 1 })).not.toBeNull();
    expect(automationProblem({ ...ok, cooldownSeconds: 1.5 })).not.toBeNull();
    expect(automationProblem({ ...ok, cooldownSeconds: 10 ** 7 })).not.toBeNull();
  });
});
