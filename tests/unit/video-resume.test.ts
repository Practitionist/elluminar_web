import { beforeEach, describe, expect, it } from "vitest";

import { forgetUpload, rememberedUpload, rememberUpload } from "@/lib/video/resume";

const values = new Map<string, string>();
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
  removeItem: (key: string) => void values.delete(key),
};
const FILE = { name: "lesson.mp4", size: 1000, lastModified: 5 };
const UPLOAD = { videoId: "v1", uploadUrl: "https://upload.example.test/1" };

describe("continuing an upload after a reload", () => {
  beforeEach(() => {
    values.clear();
    rememberUpload(storage, "lesson1", UPLOAD, FILE);
  });

  it("goes on with the same file and the upload the server still has", () => {
    expect(rememberedUpload(storage, "lesson1", "v1", { ...FILE })).toEqual(UPLOAD);
  });

  it("starts again with another file, another upload or another lesson", () => {
    expect(rememberedUpload(storage, "lesson1", "v1", { ...FILE, size: 1001 })).toBeNull();
    expect(rememberedUpload(storage, "lesson1", "v1", { ...FILE, lastModified: 6 })).toBeNull();
    expect(rememberedUpload(storage, "lesson1", "v1", { ...FILE, name: "b.mp4" })).toBeNull();
    expect(rememberedUpload(storage, "lesson1", "v2", FILE)).toBeNull();
    expect(rememberedUpload(storage, "lesson1", null, FILE)).toBeNull();
    expect(rememberedUpload(storage, "lesson2", "v1", FILE)).toBeNull();
  });

  it("starts again when it was forgotten, or when what is stored can't be read", () => {
    forgetUpload(storage, "lesson1");
    expect(rememberedUpload(storage, "lesson1", "v1", FILE)).toBeNull();
    values.set("video-upload:lesson1", "{broken");
    expect(rememberedUpload(storage, "lesson1", "v1", FILE)).toBeNull();
  });

  it("works without storage", () => {
    const blocked = {
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => rememberUpload(blocked, "lesson1", UPLOAD, FILE)).not.toThrow();
  });
});
