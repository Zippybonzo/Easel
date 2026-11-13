import {
  matchQuality,
  personBoost,
  pushRecentPerson,
  rankPeople,
  readRecentPeople,
  rememberPickedPerson,
} from "@/lib/rank-people";
import { afterEach, describe, expect, it, vi } from "vitest";

const p = (id: string, name: string, username = id) => ({ id, name, username });

const ada = p("ada", "Ada Lovelace");
const kit = p("kit", "Kit Marlowe");
const nikita = p("nik", "Nikita Rao");
const thomas = p("tho", "Thomas Kent", "tkent");
const zoe = p("zoe", "Zoë Ångström");
const everyone = [ada, kit, nikita, thomas, zoe];
const ids = (list: { id: string }[]) => list.map((x) => x.id);

describe("matchQuality", () => {
  it("prefers a word that starts with the query over a match inside a word", () => {
    expect(matchQuality(kit, "ki")).toBe("word");
    expect(matchQuality(nikita, "ki")).toBe("substring");
    expect(matchQuality(ada, "ki")).toBeNull();
  });

  it("matches later words, usernames, several words and accents", () => {
    expect(matchQuality(ada, "love")).toBe("word");
    expect(matchQuality(thomas, "tke")).toBe("word");
    expect(matchQuality(ada, "ada lo")).toBe("word");
    expect(matchQuality(zoe, "zoe ang")).toBe("word");
    expect(matchQuality(kit, "@kit")).toBe("word");
  });

  it("treats an empty query as matching everyone", () => {
    expect(matchQuality(ada, "  ")).toBe("word");
  });
});

describe("rankPeople", () => {
  it("puts word-prefix matches before substring matches whatever the boosts", () => {
    expect(ids(rankPeople([nikita, kit], "ki", { present: ["nik"], thread: ["nik"] }))).toEqual([
      "kit",
      "nik",
    ]);
  });

  it("drops people who don't match", () => {
    expect(ids(rankPeople(everyone, "zzz"))).toEqual([]);
  });

  it("orders by thread, then presence, page involvement, recent picks and sharing", () => {
    const signals = {
      thread: ["zoe"],
      present: ["tho"],
      involved: ["nik"],
      sharedWith: ["kit"],
      recent: ["ada"],
    };
    expect(ids(rankPeople(everyone, "", signals))).toEqual(["zoe", "tho", "nik", "ada", "kit"]);
  });

  it("weights recent picks by how recent they are", () => {
    expect(personBoost("a", { recent: ["a", "b"] })).toBeGreaterThan(
      personBoost("b", { recent: ["a", "b"] }),
    );
    expect(ids(rankPeople(everyone, "", { recent: ["kit", "zoe"] })).slice(0, 2)).toEqual([
      "kit",
      "zoe",
    ]);
  });

  it("adds signals together", () => {
    expect(
      ids(rankPeople([ada, kit], "", { present: ["ada"], involved: ["kit"], recent: ["kit"] })),
    ).toEqual(["kit", "ada"]);
  });

  it("lists you last, even when you are the best match", () => {
    expect(ids(rankPeople([kit, nikita], "ki", { me: "kit" }))).toEqual(["nik", "kit"]);
    expect(ids(rankPeople(everyone, "", { me: "ada", recent: ["ada"] })).at(-1)).toBe("ada");
  });

  it("keeps the input order between equals, so typing doesn't reshuffle the list", () => {
    const team = [p("a", "Sam Adams"), p("b", "Sam Brown"), p("c", "Sam Cole")];
    expect(ids(rankPeople(team, "s"))).toEqual(["a", "b", "c"]);
    expect(ids(rankPeople(team, "sa"))).toEqual(["a", "b", "c"]);
    expect(ids(rankPeople(team, "sam"))).toEqual(["a", "b", "c"]);
  });

  it("is pure", () => {
    const input = [...everyone];
    rankPeople(input, "a", { me: "ada" });
    expect(input).toEqual(everyone);
  });
});

describe("recent picks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("moves a pick to the front without repeats and keeps five", () => {
    expect(pushRecentPerson(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(pushRecentPerson(["a", "b", "c", "d", "e"], "f")).toEqual(["f", "a", "b", "c", "d"]);
  });

  it("are remembered per workspace", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    rememberPickedPerson("ws-a", "kit");
    rememberPickedPerson("ws-a", "ada");
    rememberPickedPerson("ws-b", "zoe");
    expect(readRecentPeople("ws-a")).toEqual(["ada", "kit"]);
    expect(readRecentPeople("ws-b")).toEqual(["zoe"]);
    expect(readRecentPeople(null)).toEqual([]);
  });

  it("survive storage that throws or holds junk", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readRecentPeople("ws-a")).toEqual([]);
    expect(() => rememberPickedPerson("ws-a", "kit")).not.toThrow();
    vi.stubGlobal("localStorage", { getItem: () => '{"nope":1}', setItem: () => {} });
    expect(readRecentPeople("ws-a")).toEqual([]);
  });
});
