import {
  EMBED_PROVIDERS,
  EMBED_PROVIDER_IDS,
  canEmbed,
  embedHeight,
  embedSource,
  gistId,
  linkHost,
  matchesProvider,
  providerName,
  providerOf,
} from "@/editor/embed-url";
import { describe, expect, it } from "vitest";

describe("named embed providers", () => {
  const cases: [string, string, string | null][] = [
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s",
      "youtube",
      "https://www.youtube.com/embed/dQw4w9WgXcQ?start=90",
    ],
    [
      "https://www.youtube.com/playlist?list=PL123",
      "youtube",
      "https://www.youtube.com/embed/videoseries?list=PL123",
    ],
    ["https://youtube.com/shorts/abc_DEF", "youtube", "https://www.youtube.com/embed/abc_DEF"],
    [
      "https://vimeo.com/76979871/8272103f6e",
      "vimeo",
      "https://player.vimeo.com/video/76979871?h=8272103f6e",
    ],
    [
      "https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184",
      "loom",
      "https://www.loom.com/embed/0281766fa2d04bb788eaf19e65135184",
    ],
    [
      "https://www.figma.com/design/abc/Thing?node-id=1-2",
      "figma",
      "https://www.figma.com/embed?embed_host=easel&url=https%3A%2F%2Fwww.figma.com%2Fdesign%2Fabc%2FThing%3Fnode-id%3D1-2",
    ],
    ["https://miro.com/app/board/uXjVOabc=/", "miro", "https://miro.com/app/live-embed/uXjVOabc=/"],
    [
      "https://drive.google.com/file/d/1AbC/view?usp=sharing",
      "google",
      "https://drive.google.com/file/d/1AbC/preview",
    ],
    [
      "https://drive.google.com/drive/folders/1Folder",
      "google",
      "https://drive.google.com/embeddedfolderview?id=1Folder#grid",
    ],
    [
      "https://docs.google.com/document/d/1Doc/edit?usp=sharing",
      "googleDocs",
      "https://docs.google.com/document/d/1Doc/preview",
    ],
    [
      "https://docs.google.com/spreadsheets/d/1Sheet/edit#gid=0",
      "googleSheets",
      "https://docs.google.com/spreadsheets/d/1Sheet/preview",
    ],
    [
      "https://docs.google.com/presentation/d/1Deck/edit",
      "googleSlides",
      "https://docs.google.com/presentation/d/1Deck/embed?start=false&loop=false",
    ],
    [
      "https://docs.google.com/forms/d/e/1Form/viewform",
      "google",
      "https://docs.google.com/forms/d/e/1Form/viewform?embedded=true",
    ],
    [
      "https://calendar.google.com/calendar/u/0?cid=dGVhbUBleGFtcGxlLmNvbQ",
      "googleCalendar",
      "https://calendar.google.com/calendar/embed?src=team%40example.com",
    ],
    [
      "https://www.google.com/maps/place/Eiffel+Tower/@48.85,2.29,17z",
      "maps",
      "https://www.google.com/maps?q=Eiffel+Tower&z=17&output=embed",
    ],
    [
      "https://whimsical.com/roadmap-Kp3QW9xYz",
      "whimsical",
      "https://whimsical.com/embed/Kp3QW9xYz",
    ],
    ["https://acme.framer.website/", "framer", "https://acme.framer.website/"],
    [
      "https://projects.invisionapp.com/share/AB123",
      "invision",
      "https://projects.invisionapp.com/share/AB123",
    ],
    [
      "https://app.abstract.com/share/abc-123",
      "abstract",
      "https://app.abstract.com/embed/abc-123",
    ],
    [
      "https://acme.typeform.com/to/AbCdEf",
      "typeform",
      "https://acme.typeform.com/to/AbCdEf?typeform-embed=embed-widget",
    ],
    [
      "https://tally.so/r/w4Ab1",
      "tally",
      "https://tally.so/embed/w4Ab1?alignLeft=1&hideTitle=0&transparentBackground=1&dynamicHeight=1",
    ],
    ["https://codepen.io/team/pen/xyz", "codepen", "https://codepen.io/team/embed/xyz"],
    ["https://replit.com/@me/project", "replit", "https://replit.com/@me/project?embed=true"],
    ["https://gist.github.com/octocat/6cad326836d38bd3a7ae", "gist", null],
    [
      "https://x.com/someone/status/1234567890",
      "twitter",
      "https://platform.twitter.com/embed/Tweet.html?id=1234567890",
    ],
    [
      "https://twitter.com/someone/status/42?s=20",
      "twitter",
      "https://platform.twitter.com/embed/Tweet.html?id=42",
    ],
    [
      "https://open.spotify.com/intl-de/track/4uLU6hMCjMI75M1A2tKUQC?si=x",
      "spotify",
      "https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC",
    ],
    [
      "https://soundcloud.com/artist/song",
      "soundcloud",
      "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fartist%2Fsong",
    ],
    [
      "https://music.apple.com/us/album/abc/123?i=456",
      "appleMusic",
      "https://embed.music.apple.com/us/album/abc/123?i=456",
    ],
    ["https://excalidraw.com/#json=abc,def", "excalidraw", "https://excalidraw.com/#json=abc,def"],
    [
      "https://lucid.app/lucidchart/0bd7-4c3a/edit?page=0_0",
      "lucidchart",
      "https://lucid.app/documents/embedded/0bd7-4c3a",
    ],
    ["https://airtable.com/appX/shrY", "airtable", "https://airtable.com/embed/appX/shrY"],
    [
      "https://calendly.com/someone/30min",
      "calendly",
      "https://calendly.com/someone/30min?embed_type=Inline&hide_gdpr_banner=1",
    ],
    [
      "https://indify.co/widgets/live/clock/AbC123",
      "widget",
      "https://indify.co/widgets/live/clock/AbC123",
    ],
    ["https://apption.co/embeds/weather123", "widget", "https://apption.co/embeds/weather123"],
  ];

  it.each(cases)("%s is %s", (url, provider, src) => {
    expect(providerOf(url)).toBe(provider);
    expect(embedSource(url)).toBe(src);
    expect(canEmbed(url, "https://easel.test")).toBe(true);
  });

  it("covers every provider in the registry", () => {
    const covered = new Set(cases.map(([, provider]) => provider));
    for (const id of EMBED_PROVIDER_IDS) expect(covered, id).toContain(id);
  });

  it("gives every provider a name, a hint and a sensible default height", () => {
    for (const id of EMBED_PROVIDER_IDS) {
      const spec = EMBED_PROVIDERS[id];
      expect(spec.name).toBeTruthy();
      expect(spec.hint.endsWith(".")).toBe(true);
      expect(spec.height).toBeGreaterThanOrEqual(150);
    }
    expect(embedHeight("https://open.spotify.com/track/1")).toBe(152);
    expect(embedHeight("https://open.spotify.com/playlist/1")).toBe(352);
    expect(embedHeight("https://soundcloud.com/a/sets/b")).toBe(450);
    expect(embedHeight("https://example.com")).toBe(420);
    expect(embedHeight("https://indify.co/widgets/live/clock/x")).toBe(200);
  });
});

describe("generic embeds", () => {
  it("frames any public https page, upgrading plain http", () => {
    expect(embedSource("https://example.com/widget?x=1")).toBe("https://example.com/widget?x=1");
    expect(embedSource("http://example.com/w")).toBe("https://example.com/w");
    expect(providerName(providerOf("https://example.com"))).toBe("Embed");
    expect(linkHost("https://www.example.com/a")).toBe("example.com");
  });

  it("refuses anything that is not a public web page", () => {
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "file:///etc/passwd",
      "https://localhost:3000/",
      "https://10.0.0.1/",
      "https://user:pass@example.com/",
      "nonsense",
      "",
    ]) {
      expect(embedSource(bad)).toBeNull();
      expect(canEmbed(bad)).toBe(false);
    }
  });

  it("never frames the workspace's own origin", () => {
    expect(canEmbed("https://easel.test/p/abc", "https://easel.test")).toBe(false);
    expect(canEmbed("https://other.test/p/abc", "https://easel.test")).toBe(true);
  });

  it("does not treat a lookalike host as a provider", () => {
    expect(providerOf("https://youtube.com.evil.test/watch?v=x")).toBeNull();
    expect(providerOf("https://notyoutube.com/watch?v=x")).toBeNull();
    expect(providerOf("https://evil.test/?u=docs.google.com")).toBeNull();
    expect(providerOf("https://www.google.com/search?q=x")).toBeNull();
  });

  it("checks provider-specific slash items against the link", () => {
    expect(matchesProvider("https://youtu.be/x", "youtube")).toBe(true);
    expect(matchesProvider("https://vimeo.com/1", "youtube")).toBe(false);
    expect(matchesProvider("https://any-widget.example/clock", "widget")).toBe(true);
  });

  it("reads gist ids with and without a user", () => {
    expect(gistId("https://gist.github.com/octocat/6cad326836d38bd3a7ae")).toBe(
      "octocat/6cad326836d38bd3a7ae",
    );
    expect(gistId("https://gist.github.com/6cad326836d38bd3a7ae")).toBe("6cad326836d38bd3a7ae");
    expect(gistId("https://gist.github.com/octocat/6cad326836d38bd3a7ae.js")).toBe(
      "octocat/6cad326836d38bd3a7ae",
    );
    expect(gistId("https://gist.github.com/octocat/not-a-gist")).toBeNull();
    expect(gistId("https://github.com/octocat/6cad326836d38bd3a7ae")).toBeNull();
  });
});
