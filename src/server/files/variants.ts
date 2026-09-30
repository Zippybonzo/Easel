import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { env } from "../cf";
import { db } from "../db/client";
import { files } from "../db/schema";
import { isImage, isPdf, workspaceKeyPrefix } from "./index";
import { getObject, putObject } from "./r2";

const SIZES: { name: "thumb" | "medium" | "large"; width: number }[] = [
  { name: "thumb", width: 320 },
  { name: "medium", width: 960 },
  { name: "large", width: 1920 },
];

export async function processFile(fileId: string): Promise<void> {
  const file = await db().query.files.findFirst({ where: eq(files.id, fileId) });
  if (!file || file.status !== "ready") return;

  if (isImage(file.mime))
    return processImage(fileId, file.r2Key, file.workspaceId ? variantPrefix(file) : file.r2Key);
  if (isPdf(file.mime)) return processPdf(fileId, file.r2Key);
  await db()
    .update(files)
    .set({ variantsJson: file.variantsJson ?? {}, updatedAt: nowIso() })
    .where(eq(files.id, fileId));
}

const variantPrefix = (file: { id: string; workspaceId: string | null }) =>
  `${workspaceKeyPrefix(file.workspaceId!)}variants/${file.id}`;

async function processImage(fileId: string, key: string, variantBase: string): Promise<void> {
  const object = await getObject(key);
  if (!object) return;
  const bytes = new Uint8Array(await object.arrayBuffer());

  const variants: Record<string, string> = {};
  let width: number | undefined;
  let height: number | undefined;
  let blurhash: string | undefined;

  try {
    const photon = await import("@cf-wasm/photon");
    const image = photon.PhotonImage.new_from_byteslice(bytes);
    width = image.get_width();
    height = image.get_height();

    for (const size of SIZES) {
      if (width <= size.width && size.name !== "thumb") continue;
      const scale = Math.min(1, size.width / width);
      const resized = photon.resize(
        image,
        Math.max(1, Math.round(width * scale)),
        Math.max(1, Math.round(height * scale)),
        photon.SamplingFilter.Lanczos3,
      );
      const out = resized.get_bytes_webp();
      const variantKey = `${variantBase}.${size.name}.webp`;
      await putObject(variantKey, out.buffer as ArrayBuffer, "image/webp");
      variants[size.name] = variantKey;
      resized.free();
    }

    blurhash = await tinyPlaceholder(photon, image);
    image.free();
  } catch (e) {
    console.warn("image processing unavailable", e);
  }

  await db()
    .update(files)
    .set({
      width: width ?? null,
      height: height ?? null,
      variantsJson: { ...variants, blurhash },
      updatedAt: nowIso(),
    })
    .where(eq(files.id, fileId));
}

async function tinyPlaceholder(photon: any, image: any): Promise<string | undefined> {
  try {
    const tiny = photon.resize(image, 16, 16, photon.SamplingFilter.Nearest);
    const bytes = tiny.get_bytes_webp();
    tiny.free();
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return `data:image/webp;base64,${btoa(binary)}`;
  } catch {
    return undefined;
  }
}

async function processPdf(fileId: string, key: string): Promise<void> {
  try {
    const object = await getObject(key);
    if (!object) return;
    const data = new Uint8Array(await object.arrayBuffer());
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjs.getDocument({ data, useWorkerFetch: false, isEvalSupported: false })
      .promise;
    await db()
      .update(files)
      .set({ variantsJson: { pages: doc.numPages }, updatedAt: nowIso() })
      .where(eq(files.id, fileId));
  } catch (e) {
    console.warn("pdf processing unavailable", e);
  }
}

export function cloudflareImagesEnabled(): boolean {
  return env().CF_IMAGES_ENABLED === "true";
}
