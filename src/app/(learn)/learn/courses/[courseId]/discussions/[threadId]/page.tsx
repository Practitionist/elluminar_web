import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { Pill } from "@/components/shared";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { requireUser } from "@/lib/auth/session";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { teachesCourse } from "@/lib/learning/course-news";
import { parseUuidParam } from "@/lib/route-params";

import { RemoveDiscussionDialog } from "./remove-discussion-dialog";
import { ReplyForm } from "./reply-form";

export const metadata = { title: "Discussion" };

export default async function ThreadPage({
  params,
}: {
  params: Promise<{ courseId: string; threadId: string }>;
}) {
  const { courseId: rawCourseId, threadId: rawThreadId } = await params;
  const courseId = parseUuidParam(rawCourseId);
  const threadId = parseUuidParam(rawThreadId);
  const session = await requireUser(`/learn/courses/${courseId}/discussions/${threadId}`);

  // Threads are course content: same access resolution as the course player.
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { product: { select: { slug: true } }, organization: { select: { slug: true } } },
  });
  if (!course) notFound();
  // Staff read it to decide what has to be removed, and its teachers to answer, without joining the course.
  const staff = isPlatformAdmin(session.user.role);
  const { access } = await resolveCourseAccess(session.user.id, courseId);
  if (!access && !staff && !(await teachesCourse(session.user.id, courseId)))
    redirect(`/courses/${course.organization.slug}/${course.product.slug}`);

  // A removed thread is gone for readers too, not only from the list.
  const thread = await db.discussionThread.findFirst({
    where: { id: threadId, courseId, status: { not: "REMOVED" } },
    include: {
      author: { select: { id: true, name: true } },
      posts: {
        where: { status: "VISIBLE" },
        orderBy: { createdAt: "asc" },
        include: { author: { select: { name: true } } },
      },
    },
  });
  if (!thread) notFound();

  const isAuthor = thread.author.id === session.user.id;
  // The accepted answer reads first; the rest stay in posting order.
  const posts = [...thread.posts].sort(
    (a, b) => Number(b.id === thread.acceptedPostId) - Number(a.id === thread.acceptedPostId),
  );

  return (
    <div className="space-y-6">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <Link
          href={`/learn/courses/${courseId}/discussions`}
          className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          All discussions
        </Link>

        <div>
          <div className="flex flex-wrap items-center gap-2">
            {thread.status === "RESOLVED" && <Pill tone="success">resolved</Pill>}
            <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
              {thread.title}
            </h1>
          </div>
          <p className="mt-1 text-xs font-semibold text-muted-foreground">
            {thread.author.name} ·{" "}
            {formatIstDate(thread.createdAt)}
          </p>
          <p className="mt-3 text-sm whitespace-pre-line">{thread.body}</p>
          {staff ? (
            <div className="mt-3">
              <RemoveDiscussionDialog what="THREAD" id={thread.id} courseId={courseId} />
            </div>
          ) : null}
        </div>

        <div className="space-y-3">
          {posts.map((post) => (
            <div
              key={post.id}
              className={`rounded-2xl border bg-card p-4 ${
                post.id === thread.acceptedPostId ? "border-success/50" : "border-border"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-muted-foreground">
                  {post.author.name} ·{" "}
                  {formatIstDate(post.createdAt)}
                </p>
                {post.id === thread.acceptedPostId && <Pill tone="success">accepted answer ✓</Pill>}
              </div>
              <p className="mt-2 text-sm whitespace-pre-line">{post.body}</p>
              {staff ? (
                <div className="mt-3">
                  <RemoveDiscussionDialog what="POST" id={post.id} courseId={courseId} />
                </div>
              ) : null}
            </div>
          ))}
        </div>

        {access ? (
          <ReplyForm
            threadId={thread.id}
            canAccept={isAuthor && thread.status !== "RESOLVED"}
            posts={posts.map((p) => ({ id: p.id, author: p.author.name }))}
          />
        ) : null}
      </div>
    </div>
  );
}
