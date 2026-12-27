import "server-only";

import { db } from "@/lib/db";
import { getSignedReadUrl, isStorageConfigured } from "@/lib/storage";

export type LessonFile = { id: string; title: string; url: string | null };

/**
 * The files of a lesson, each with a link that works for a few minutes. The caller has checked that this person may
 * open the lesson.
 */
export async function lessonFileLinks(lessonId: string): Promise<LessonFile[]> {
  const files = await db.lessonResource.findMany({
    where: { lessonId },
    include: { mediaAsset: true },
  });
  const configured = isStorageConfigured();
  return Promise.all(
    files.map(async (f) => ({
      id: f.id,
      title: f.title ?? f.mediaAsset.filename,
      url: configured ? await getSignedReadUrl(f.mediaAssetId).catch(() => null) : null,
    })),
  );
}
