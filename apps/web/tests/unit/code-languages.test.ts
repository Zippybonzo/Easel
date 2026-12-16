import { SUPPORTED_LANGUAGES } from "@/editor/code-languages";
import { codeBlockOptions } from "@blocknote/code-block";
import { describe, expect, it } from "vitest";

describe("code block languages", () => {
  it("match the languages @blocknote/code-block highlights", () => {
    const upstream = (
      codeBlockOptions as unknown as {
        supportedLanguages: Record<string, { name: string; aliases?: string[] }>;
      }
    ).supportedLanguages;
    expect(SUPPORTED_LANGUAGES).toEqual(upstream);
  });
});
