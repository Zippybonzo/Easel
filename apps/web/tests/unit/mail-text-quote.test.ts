import { describe, expect, it } from "vitest";
import { quoteStart, textToHtml } from "../../src/ui/mail/sanitize";

const at = (text: string) => quoteStart(text.split("\n"));

describe("folding quoted text in plain-text mail", () => {
  it("folds a trailing quote with its attribution", () => {
    expect(at("Sounds good.\n\nOn Tue, Ada wrote:\n> lunch?\n>\n> Ada")).toBe(2);
  });

  it("takes both lines of a wrapped attribution", () => {
    expect(at("Yes.\nOn Tue, 16 Dec 2026 at 09:00, Ada Lovelace\n<ada@x.com> wrote:\n> hi")).toBe(
      1,
    );
  });

  it("leaves replies written between quoted lines alone", () => {
    expect(at("> one?\nYes.\n> two?\nNo.")).toBe(-1);
  });

  it("leaves a message that is nothing but quote alone", () => {
    expect(at("On Tue, Ada wrote:\n> hi")).toBe(-1);
    expect(at("> hi")).toBe(-1);
  });

  it("escapes both halves", () => {
    expect(textToHtml("<b>\n> <i>")).toBe('&lt;b&gt;<div class="easel-quote">&gt; &lt;i&gt;</div>');
  });
});
