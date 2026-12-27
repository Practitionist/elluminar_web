import Link from "next/link";

import { CourseCard } from "@/components/learning/course-card";
import { requireUser } from "@/lib/auth/session";
import { takeUpWaitingSeats } from "@/lib/enterprise/roster";
import { listMyCourses } from "@/lib/learning/my-courses";

export const metadata = { title: "My courses" };

export default async function MyCoursesPage() {
  const session = await requireUser("/learn/courses");
  await takeUpWaitingSeats(session.user);
  const courses = await listMyCourses(session.user.id);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">My courses</h1>
      {courses.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
          No courses yet —{" "}
          <Link href="/courses" className="font-bold text-primary hover:underline">
            find your first course
          </Link>
          .
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {courses.map((item) => (
            <CourseCard key={item.enrollment.id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}
