import { blockMenuAnchor, unionBox } from "@/editor/menu-anchor";
import { describe, expect, it } from "vitest";

const vp = { width: 1440, height: 900 };

describe("blockMenuAnchor", () => {
  it("opens left of the block when there is room", () => {
    const a = blockMenuAnchor({ left: 500, top: 200, right: 1100, bottom: 230 }, null, vp);
    expect(a).toEqual({ x: 500 - 10 - 240, y: 200 });
  });

  it("doesn't open over the sidebar: a short line gets it on its right instead", () => {
    const a = blockMenuAnchor(
      { left: 406, top: 300, right: 1114, bottom: 330 },
      { left: 406, top: 300, right: 446, bottom: 330 },
      { width: 1280, height: 800, left: 240 },
    );
    expect(a).toEqual({ x: 456, y: 300 });
  });

  it("opens right of a short line when the left is cramped", () => {
    const a = blockMenuAnchor(
      { left: 100, top: 200, right: 700, bottom: 230 },
      { left: 100, top: 200, right: 260, bottom: 230 },
      vp,
    );
    expect(a).toEqual({ x: 270, y: 200 });
  });

  it("goes below a full-width block on a phone", () => {
    const a = blockMenuAnchor({ left: 16, top: 100, right: 374, bottom: 160 }, null, {
      width: 390,
      height: 800,
    });
    expect(a).toEqual({ x: 16, y: 164 });
  });

  it("goes above near the bottom of the screen", () => {
    const a = blockMenuAnchor({ left: 16, top: 700, right: 374, bottom: 760 }, null, {
      width: 390,
      height: 800,
    });
    expect(a).toEqual({ x: 16, y: 696 });
  });

  it("stays on screen when nothing fits", () => {
    const a = blockMenuAnchor({ left: 0, top: 0, right: 300, bottom: 400 }, null, {
      width: 320,
      height: 420,
    });
    expect(a.x).toBeGreaterThanOrEqual(8);
    expect(a.y).toBeGreaterThanOrEqual(8);
  });
});

describe("unionBox", () => {
  it("spans every box", () => {
    expect(
      unionBox([
        { left: 10, top: 20, right: 30, bottom: 40 },
        { left: 5, top: 25, right: 50, bottom: 35 },
      ]),
    ).toEqual({ left: 5, top: 20, right: 50, bottom: 40 });
    expect(unionBox([])).toBeNull();
  });
});
