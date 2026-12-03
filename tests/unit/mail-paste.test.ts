import { MAX_INLINE_IMAGES } from "@/lib/mail/inline-images";
import { htmlHasText, namePasted, routeFiles, transferFiles } from "@/ui/mail/compose/paste";
import { describe, expect, it } from "vitest";

const file = (name: string, type: string, size = 1000) =>
  new File([new Uint8Array(size)], name, { type });
const png = file("shot.png", "image/png");
const pdf = file("report.pdf", "application/pdf");

describe("routing pasted and dropped files in a compose window", () => {
  it("puts a pasted screenshot in the body", () => {
    expect(routeFiles({ files: [png], html: "", inBody: true, inlineCount: 0 })).toEqual({
      inline: [png],
      strip: [],
      passThrough: false,
    });
  });

  it("takes the image, not its file name, when copied from Finder or Explorer", () => {
    // Those clipboards carry the name as text/plain and no HTML; the editor would paste the name.
    const route = routeFiles({ files: [png], html: "", inBody: true, inlineCount: 0 });
    expect(route.passThrough).toBe(false);
  });

  it("takes the image, not a link to it, when copied from a web page", () => {
    const html = '<meta charset="utf-8"><img src="https://example.com/cat.png" alt="">';
    expect(routeFiles({ files: [png], html, inBody: true, inlineCount: 0 }).inline).toEqual([png]);
  });

  it("leaves text copied from Office alone, though it comes with a picture of itself", () => {
    const html = "<html><body><p>Q3 numbers</p><table><tr><td>12</td></tr></table></body></html>";
    expect(routeFiles({ files: [png], html, inBody: true, inlineCount: 0 }).passThrough).toBe(true);
  });

  it("attaches images that sending couldn't carry in the body", () => {
    const heic = file("photo.heic", "image/heic");
    const svg = file("diagram.svg", "image/svg+xml");
    const huge = file("huge.png", "image/png", 7 * 1024 * 1024);
    const route = routeFiles({ files: [heic, svg, huge], html: "", inBody: true, inlineCount: 0 });
    expect(route.inline).toEqual([]);
    expect(route.strip).toEqual([heic, svg, huge]);
  });

  it("attaches images past the body's limit", () => {
    const route = routeFiles({
      files: [png, png],
      html: "",
      inBody: true,
      inlineCount: MAX_INLINE_IMAGES - 1,
    });
    expect(route.inline).toHaveLength(1);
    expect(route.strip).toHaveLength(1);
  });

  it("attaches an image pasted into a field rather than losing it", () => {
    expect(routeFiles({ files: [png], html: "", inBody: false, inlineCount: 0 }).strip).toEqual([
      png,
    ]);
  });

  it("splits a mixed paste instead of dropping the images", () => {
    const route = routeFiles({ files: [png, pdf], html: "", inBody: true, inlineCount: 0 });
    expect(route.inline).toEqual([png]);
    expect(route.strip).toEqual([pdf]);
  });

  it("leaves plain text pastes to the editor", () => {
    expect(routeFiles({ files: [], html: "<b>hi</b>", inBody: true, inlineCount: 0 })).toEqual({
      inline: [],
      strip: [],
      passThrough: true,
    });
  });

  it("reads files from items when the list is empty", () => {
    const items = [
      { kind: "string", getAsFile: () => null },
      { kind: "file", getAsFile: () => png },
    ];
    const data = {
      files: [] as unknown as FileList,
      items: items as unknown as DataTransferItemList,
    };
    expect(transferFiles(data)).toEqual([png]);
  });

  it("tells markup from words", () => {
    expect(htmlHasText('<img src="a.png"><br>&nbsp;')).toBe(false);
    expect(htmlHasText("<style>p{}</style><p>Hello</p>")).toBe(true);
  });

  it("names pasted screenshots for when they were pasted", () => {
    const at = new Date(2026, 11, 3, 9, 5, 7);
    const [a, b, c] = namePasted(
      [file("image.png", "image/png"), file("image.png", "image/png"), pdf],
      at,
    );
    expect(a!.name).toBe("Pasted image 2026-12-03 at 09.05.07.png");
    expect(b!.name).toBe("Pasted image 2026-12-03 at 09.05.07 (2).png");
    expect(b!.type).toBe("image/png");
    expect(c).toBe(pdf);
  });
});
