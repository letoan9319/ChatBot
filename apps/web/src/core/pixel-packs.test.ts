import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  avatarIds,
  avatarLabels,
  getStickerSrc,
  isStickerId,
  stickerCatalog,
  stickerIds,
  stickerLabels,
  stickerPackIds,
  stickerPackLabels,
  stickersByPack,
} from "./pixel-packs";

const publicDir = fileURLToPath(new URL("../../public", import.meta.url));
const manifestPath = path.join(publicDir, "stickers", "steppy", "manifest.json");

type ManifestEntry = {
  still: string;
  animated?: string;
};

describe("pixel-packs Steppy catalog", () => {
  it("includes Steppy in avatars and backs every avatar ID with an image and label", () => {
    expect(avatarIds).toContain("steppy");
    for (const id of avatarIds) {
      expect(avatarLabels[id]).toBeTruthy();
      expect(existsSync(path.join(publicDir, "avatars", `${id}.webp`))).toBe(true);
    }
  });

  it("matches all 38 Steppy manifest entries 1-to-1 and verifies every asset file exists", () => {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, ManifestEntry>;
    const manifestKeys = Object.keys(manifest).sort();
    const catalogKeys = [...stickerIds].sort();

    expect(stickerIds.length).toBe(38);
    expect(catalogKeys).toEqual(manifestKeys);

    const packedIds = stickerPackIds.flatMap((pack) => [...stickersByPack[pack]]);
    expect(packedIds.length).toBe(stickerIds.length);
    expect([...packedIds].sort()).toEqual(catalogKeys);

    for (const pack of stickerPackIds) {
      expect(stickerPackLabels[pack]).toBeTruthy();
    }

    for (const id of stickerIds) {
      expect(isStickerId(id)).toBe(true);
      expect(stickerLabels[id]).toBeTruthy();
      const entry = manifest[id];
      const asset = stickerCatalog[id];
      expect(asset.still).toBe(entry.still);
      expect(asset.animated).toBe(entry.animated);
      expect(existsSync(path.join(publicDir, asset.still.replace(/^\/+/, "")))).toBe(true);
      if (asset.animated) {
        expect(existsSync(path.join(publicDir, asset.animated.replace(/^\/+/, "")))).toBe(true);
      }
    }

    expect(isStickerId("unknown-sticker")).toBe(false);
  });

  it("resolves animated vs still paths cleanly via getStickerSrc", () => {
    expect(getStickerSrc("wave", true)).toBe("/stickers/steppy/wave.gif");
    expect(getStickerSrc("wave", false)).toBe("/stickers/steppy/static/wave.webp");
    expect(getStickerSrc("deadline", true)).toBe("/stickers/steppy/memes/deadline.gif");
    expect(getStickerSrc("deadline", false)).toBe("/stickers/steppy/static/deadline.webp");
    expect(getStickerSrc("teach", true)).toBe("/stickers/steppy/static/teach.webp");
    expect(getStickerSrc("teach", false)).toBe("/stickers/steppy/static/teach.webp");
  });
});
