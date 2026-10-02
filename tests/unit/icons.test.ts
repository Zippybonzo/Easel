import { layoutIcons, propertyIcons } from "@/database/ui/layout-meta";
import { DATABASE_TEMPLATES } from "@/templates/databases";
import { appIcon, uiIconNames } from "@/ui/icon";
import * as icons from "@/ui/icons";
import { frame } from "@/ui/icons/glyph";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const exported = Object.entries(icons).filter(([name]) => /^[A-Z]/.test(name)) as [
  string,
  ComponentType<Record<string, unknown>>,
][];
const render = (name: keyof typeof icons, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(icons[name] as ComponentType<Record<string, unknown>>, { size: 16, ...props }),
  );

describe("ui icons", () => {
  it("renders every export as an svg that paints with currentColor", () => {
    expect(exported.length).toBeGreaterThan(160);
    for (const [name, Component] of exported) {
      const html = renderToStaticMarkup(createElement(Component, { size: 15, className: "x" }));
      expect(html, name).toMatch(/^<svg[^>]* width="15" height="15"/);
      expect(html, name).toMatch(/class="[^"]*\bx\b/);
      if (html.includes("easel-icon")) expect(html, name).toMatch(/currentColor/);
    }
  });

  it("draws 14-16px icons at the 16px design scale, offset by whole pixels", () => {
    expect(frame(256, 16)).toBe("0 0 256 256");
    expect(frame(256, 14)).toBe("16 16 224 224");
    expect(frame(256, 15)).toBe("0 0 240 240");
    expect(frame(16, 14)).toBe("1 1 14 14");
    for (const size of [14, 15, 16]) {
      const [, , view] = frame(256, size).split(" ").map(Number);
      expect(view! / size).toBe(16);
    }
    expect(frame(256, 15, true)).toBe("8 8 240 240");
  });

  it("applies a glyph's pixel hint only at the 16px design scale", () => {
    expect(frame(256, 16, false, [0.5, 0])).toBe("-8 0 256 256");
    expect(frame(256, 14, false, [0.5, 0.5])).toBe("8 8 224 224");
    expect(frame(256, 24, false, [0.5, 0.5])).toBe(frame(256, 24));
    expect(render("Plus")).toContain('data-snap="xy"');
    expect(render("Square")).toContain('data-snap=""');
    expect(render("Plus", { size: 24 })).not.toContain("data-snap");
  });

  it("scales other sizes freely around the centre", () => {
    const [origin, , view] = frame(256, 24).split(" ").map(Number);
    expect(origin! + view! / 2).toBeCloseTo(128);
    expect(view!).toBeLessThan(256);
  });

  it("keeps line glyphs at least 1px wide and marks them for the 2x weight", () => {
    const plus = render("Plus");
    expect(plus).toContain('data-weight="line"');
    expect(plus).not.toContain("stroke-width");
    expect(render("Plus", { size: 12 })).toMatch(/stroke-width="3\.\d+"/);
    expect(plus).not.toContain("--easel-icon-2x");
    expect(render("Plus", { size: 18 })).toMatch(/--easel-icon-2x:\s*3\.938/);
    expect(render("Plus", { size: 18, style: { color: "red" } })).toMatch(
      /style="--easel-icon-2x:[^"]*color:\s*red/,
    );
    expect(render("Check")).toContain('data-weight="bold"');
    expect(render("Home")).not.toContain("data-weight");
  });

  it("maps strokeWidth onto line glyphs and ignores it on solid ones", () => {
    const thick = render("Plus", { strokeWidth: 3 });
    expect(thick).toContain('stroke-width="8"');
    expect(thick).not.toContain("data-weight");
    expect(render("Plus", { strokeWidth: 1.6 })).not.toContain("stroke-width");
    expect(render("Check", { strokeWidth: 3 })).toContain('stroke-width="12"');
    expect(render("Home", { strokeWidth: 3 })).not.toContain("stroke-width");
  });

  it("lets a fill class fill the favourite star", () => {
    const html = render("Star", { className: "fill-[#f5c518]" });
    expect(html).toContain('fill="none"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain("fill-[#f5c518]");
  });

  it("hides decorative icons from assistive tech unless labelled", () => {
    expect(render("X")).toContain('aria-hidden="true"');
    expect(render("X", { "aria-label": "Close" })).not.toContain("aria-hidden");
  });

  it("gives each striking-through glyph its own mask", () => {
    const html = renderToStaticMarkup(
      createElement("div", null, createElement(icons.StarOff), createElement(icons.StarOff)),
    );
    const ids = [...html.matchAll(/<mask id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(html).toContain(`mask="url(#${id})"`);
  });
});

describe("Icon by name", () => {
  it("has a glyph for every view layout and property type", () => {
    for (const name of [...Object.values(layoutIcons), ...Object.values(propertyIcons)])
      expect(uiIconNames).toContain(name);
  });

  it("draws every icon a template names from the UI set", () => {
    const viewIcons = new Set<string>();
    const featureIcons = new Set<string>();
    for (const template of DATABASE_TEMPLATES) {
      for (const source of template.sources)
        for (const view of source.views) if (view.icon) viewIcons.add(view.icon);
      for (const feature of template.features ?? []) featureIcons.add(feature.icon);
    }
    expect(viewIcons.size).toBeGreaterThan(10);
    for (const name of viewIcons) expect(appIcon(name, "solid"), name).toBeDefined();
    for (const name of featureIcons) expect(appIcon(name, "line"), name).toBeDefined();
    expect(appIcon("Star", "solid")).not.toBe(icons.Star);
    expect(appIcon("LucideStar", "solid")).toBe(appIcon("Star", "solid"));
    expect(appIcon("Star", "line")).toBe(icons.Star);
    expect(appIcon("Accessibility")).toBeUndefined();
  });

  it("never shadows a name the icon picker can store", () => {
    expect(uiIconNames.length).toBeGreaterThan(30);
    for (const name of uiIconNames) expect(name).toMatch(/^(view|prop)\.[a-z_]+$/);
  });
});
