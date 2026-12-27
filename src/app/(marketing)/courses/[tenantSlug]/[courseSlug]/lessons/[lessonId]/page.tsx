import type { Metadata } from "next";
import { ChevronLeft } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { LessonArticle, LessonEmbed, LessonFiles, LessonVideo } from "@/components/learning/lesson-body";
import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth/session";
import { canPreviewItem, isPublicItem } from "@/lib/catalog-visibility";
import { db } from "@/lib/db";
import { opensAsPreview } from "@/lib/learning/lesson-fields";
import { lessonFileLinks } from "@/lib/learning/lesson-files";
import { checkRateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/request-ip";
import { parseUuidParam } from "@/lib/route-params";
import { unsharedMetadata } from "@/lib/seo/share";
import { lessonPlayback } from "@/lib/video/playback";

type Params = Promise<{ tenantSlug: string; courseSlug: string; lessonId: string }>;

/**
 * One free preview lesson, or null. It reads this lesson and nothing else of the course. Open to anyone while the course is
 * on sale; before that to its studio and staff, like the course's page.
 */
const loadPreview = cache(async (tenantSlug: string, courseSlug: string, lessonId: string) => {
  const lesson = await db.lesson.findFirst({
    where: {
      id: lessonId,
      isFreePreview: true,
      archivedAt: null,
      section: { archivedAt: null },
      course: { organization: { slug: tenantSlug }, product: { slug: courseSlug } },
    },
    select: {
      id: true,
      title: true,
      type: true,
      body: true,
      isFreePreview: true,
      videoAssetId: true,
      organizationId: true,
      course: {
        select: {
          product: { select: { title: true, status: true, visibility: true } },
          organization: { select: { status: true, sellStatus: true } },
        },
      },
    },
  });
  if (!lesson || !opensAsPreview(lesson)) return null;
  const { product, organization } = lesson.course;
  const open =
    product.status === "PUBLISHED"
      ? isPublicItem({ visibility: product.visibility, organization })
      : await canPreviewItem(lesson.organizationId);
  return open ? lesson : null;
});

async function preview(params: Params) {
  const { tenantSlug, courseSlug, lessonId } = await params;
  return loadPreview(tenantSlug, courseSlug, parseUuidParam(lessonId));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const lesson = await preview(params);
  return lesson ? unsharedMetadata(`${lesson.title}: ${lesson.course.product.title}`) : {};
}

export default async function PreviewLessonPage({ params }: { params: Params }) {
  const lesson = await preview(params);
  if (!lesson) notFound();
  const { tenantSlug, courseSlug } = await params;
  const coursePage = `/courses/${tenantSlug}/${courseSlug}`;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-12">
      <Link
        href={coursePage}
        className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="size-4" />
        {lesson.course.product.title}
      </Link>
      <div>
        <Pill tone="success">Free preview</Pill>
        <h1 className="mt-2 font-display text-2xl font-medium tracking-tight sm:text-3xl">{lesson.title}</h1>
      </div>
      <PreviewBody lesson={lesson} />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-5">
        <p className="text-sm">This lesson is part of {lesson.course.product.title}.</p>
        <Button render={<Link href={coursePage} />} className="rounded-full">
          See the course
        </Button>
      </div>
    </div>
  );
}

async function PreviewBody({ lesson }: { lesson: NonNullable<Awaited<ReturnType<typeof preview>>> }) {
  if (lesson.type === "ARTICLE") return <LessonArticle body={lesson.body} />;
  if (lesson.type === "EMBED") return <LessonEmbed title={lesson.title} body={lesson.body} />;

  // A video and a file cost money each time they are sent, and nobody has to sign in here.
  const viewer = (await getSession())?.user ?? null;
  const ip = viewer ? null : clientIp(await headers());
  const allowed = await checkRateLimit(
    "lesson-preview",
    viewer ? `user:${viewer.id}` : ip ? `ip:${ip}` : null,
  );
  if (!allowed.ok) {
    return (
      <p role="alert" className="rounded-2xl border border-border bg-card p-6 text-sm">
        Too many lessons were opened from here. Please wait {allowed.retryAfterSeconds} seconds and reload the
        page.
      </p>
    );
  }
  if (lesson.type === "RESOURCE") return <LessonFiles files={await lessonFileLinks(lesson.id)} />;
  return (
    <LessonVideo
      // Another video starts anew; new addresses for the same one don't.
      key={`${lesson.id}:${lesson.videoAssetId}`}
      lessonId={lesson.id}
      playback={await lessonPlayback(viewer, lesson.id)}
    />
  );
}
