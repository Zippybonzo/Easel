import { defaultRowLayout, normalizeRowLayout, withKnownProperties } from "@/database/row-layout";
import { describe, expect, it } from "vitest";

const props = [
  { id: "t", type: "title" },
  { id: "a", type: "text" },
  { id: "b", type: "date" },
  { id: "c", type: "select", hiddenByDefault: true },
];

describe("row layout", () => {
  it("defaults to one group of visible properties plus the content", () => {
    const layout = defaultRowLayout(props);
    expect(layout.sections).toEqual([
      { id: "properties", type: "properties", propertyIds: ["a", "b"] },
      { id: "content", type: "content" },
    ]);
  });

  it("drops deleted and duplicated properties and guarantees one content section", () => {
    const layout = normalizeRowLayout(
      {
        sections: [
          { id: "g", type: "properties", propertyIds: ["a", "gone", "a"] },
          { id: "x", type: "content" },
          { id: "y", type: "content" },
        ],
        panel: ["a", "b"],
        options: { propertyIcons: false },
      },
      props,
    );
    expect(layout.sections).toEqual([
      { id: "g", type: "properties", title: undefined, propertyIds: ["a"] },
      { id: "content", type: "content" },
    ]);
    expect(layout.panel).toEqual(["b"]);
    expect(layout.options.propertyIcons).toBe(false);
  });

  it("appends properties created after the layout was saved, but not ones the author hid", () => {
    const saved = withKnownProperties(
      {
        sections: [
          { id: "g", type: "properties", propertyIds: ["a"] },
          { id: "content", type: "content" },
        ],
        panel: [],
        options: { propertyIcons: true },
      },
      props,
    );
    const later = [...props, { id: "d", type: "number" }];
    const layout = normalizeRowLayout(saved, later);
    const group = layout.sections[0];
    expect(group?.type === "properties" && group.propertyIds).toEqual(["a", "d"]);
  });

  it("falls back to the default for missing or malformed layouts", () => {
    expect(normalizeRowLayout(null, props)).toEqual(defaultRowLayout(props));
    expect(normalizeRowLayout({ sections: "nope" } as never, props)).toEqual(
      defaultRowLayout(props),
    );
  });
});
