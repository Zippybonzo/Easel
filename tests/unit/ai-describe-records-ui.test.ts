import type { DraftRecord } from "@/ai/describe-records";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const { DescribeRecords, RecordRow, defaultSelection } = await import("@/ui/ai/describe-records");

const record = (over: Partial<DraftRecord> = {}): DraftRecord => ({
  values: { Name: "Design review" },
  title: "Design review",
  cells: [],
  problems: [],
  ...over,
});

const row = (r: DraftRecord, checked = true) =>
  renderToStaticMarkup(
    createElement(RecordRow, { record: r, primary: "Name", checked, onChange: () => {} }),
  );

describe("which proposed records start ticked", () => {
  it("ticks clean records with a title and leaves the rest for the person to decide", () => {
    const selected = defaultSelection([
      record(),
      record({ problems: ["Status: “Blocked” isn’t one of its options"] }),
      record({ title: "", problems: ["No “Name” given."] }),
      record({ title: "Copy edit" }),
    ]);
    expect([...selected]).toEqual([0, 3]);
  });
});

describe("a proposed record in the list", () => {
  it("shows the title first, then up to four fields as chips and how many more", () => {
    const cells = ["Status", "Priority", "Due", "Owner", "Notes", "Link"].map((field, i) => ({
      field,
      text: `value ${i}`,
    }));
    const html = row(record({ cells }));
    expect(html.indexOf("Design review")).toBeLessThan(html.indexOf("Status"));
    for (const shown of ["Status", "Priority", "Due", "Owner"]) expect(html).toContain(shown);
    expect(html).not.toContain(">Notes<");
    expect(html).toContain("+2 more");
    // The rest is still reachable on hover.
    expect(html).toContain("Notes: value 4");
  });

  it("puts what didn't fit in a quiet line, with the count of the rest", () => {
    const html = row(record({ problems: ["Due: couldn’t read “soon” as a date", "b", "c"] }));
    expect(html).toContain("Due: couldn’t read “soon” as a date");
    expect(html).toContain("(and 2 more)");
  });

  it("cannot be ticked without a title, and says what is missing", () => {
    const html = row(record({ title: "", problems: ["No “Name” given."] }), true);
    expect(html).toContain("No name yet");
    expect(html).toContain("disabled");
    expect(html).toContain('aria-checked="false"');
  });

  it("is ticked when asked to be", () => {
    expect(row(record(), true)).toContain('aria-checked="true"');
    expect(row(record(), false)).toContain('aria-checked="false"');
  });
});

describe("the panel before anything is drafted", () => {
  it("offers a prompt and says nothing is created until it is confirmed", () => {
    const html = renderToStaticMarkup(
      createElement(DescribeRecords, {
        target: { databaseId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" },
        placeholder: "Describe what to add",
        onClose: () => {},
        onCreated: () => {},
      }),
    );
    expect(html).toContain("Describe what to add");
    expect(html).toContain("You’ll see what it would add before anything is created.");
    expect(html).not.toContain("Create ");
  });
});
