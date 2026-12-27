/** What this browser remembers of an unfinished upload, so that it can go on after a reload. No server code here. */

export type FileFacts = { name: string; size: number; lastModified: number };
type Remembered = FileFacts & { videoId: string; uploadUrl: string };

const key = (targetId: string) => `video-upload:${targetId}`;

export function rememberUpload(
  storage: Pick<Storage, "setItem">,
  targetId: string,
  upload: { videoId: string; uploadUrl: string },
  file: FileFacts,
) {
  const value: Remembered = {
    ...upload,
    name: file.name,
    size: file.size,
    lastModified: file.lastModified,
  };
  try {
    storage.setItem(key(targetId), JSON.stringify(value));
  } catch {
    // A full or blocked storage only means that a reload starts from the beginning.
  }
}

export function forgetUpload(storage: Pick<Storage, "removeItem">, targetId: string) {
  try {
    storage.removeItem(key(targetId));
  } catch {
    // Nothing was remembered then either.
  }
}

/**
 * Where to go on sending, or null when this must start again. Only for the same upload the server knows and the same
 * file: the rest of another file would make one that nobody can play.
 */
export function rememberedUpload(
  storage: Pick<Storage, "getItem">,
  targetId: string,
  videoId: string | null,
  file: FileFacts,
): { videoId: string; uploadUrl: string } | null {
  if (!videoId) return null;
  try {
    const saved = JSON.parse(storage.getItem(key(targetId)) ?? "null") as Remembered | null;
    const same =
      saved?.videoId === videoId &&
      saved.name === file.name &&
      saved.size === file.size &&
      saved.lastModified === file.lastModified &&
      typeof saved.uploadUrl === "string";
    return same ? { videoId, uploadUrl: saved.uploadUrl } : null;
  } catch {
    return null;
  }
}
