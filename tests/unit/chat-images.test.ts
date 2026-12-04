import {
  IMAGES_PER_MESSAGE,
  imageFileIds,
  imageToken,
  plainBody,
  settleImages,
  splitImages,
} from "@/lib/chat/format";
import { describe, expect, it } from "vitest";

const A = "01JABCDEFGHJKMNPQRSTVWXYZ0";
const B = "01JABCDEFGHJKMNPQRSTVWXYZ1";

describe("chat images", () => {
  it("writes and reads image tokens", () => {
    const body = `look\n${imageToken({ fileId: A, width: 1200, height: 800 })}`;
    expect(imageFileIds(body)).toEqual([A]);
    const { text, images } = splitImages(body);
    expect(text.trim()).toBe("look");
    expect(images).toEqual([{ fileId: A, width: 1200, height: 800 }]);
  });

  it("keeps only images the author may post, as the word otherwise", () => {
    const body = `${imageToken({ fileId: A, width: 10, height: 10 })} ${imageToken({ fileId: B, width: 10, height: 10 })}`;
    expect(settleImages(body, new Set([A]))).toBe(`<img:10x10:${A}> Image`);
  });

  it("clamps sizes and caps the count", () => {
    expect(settleImages(`<img:99999x0:${A}>`, new Set([A]))).toBe(`<img:2000x1:${A}>`);
    const ids = Array.from(
      { length: IMAGES_PER_MESSAGE + 2 },
      (_, i) => `${A.slice(0, -2)}${String(i).padStart(2, "0")}`,
    );
    const body = ids.map((id) => `<img:5x5:${id}>`).join("\n");
    const settled = settleImages(body, new Set(ids));
    expect(imageFileIds(settled)).toHaveLength(IMAGES_PER_MESSAGE);
  });

  it("reads as a word in previews and search", () => {
    expect(plainBody(`hi <img:5x5:${A}>`)).toBe("hi Image");
  });
});
