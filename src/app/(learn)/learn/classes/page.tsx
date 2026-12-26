import { ClassList } from "@/components/learning/class-list";
import { requireUser } from "@/lib/auth/session";
import { listStudentClasses } from "@/lib/learning/live-access";

export const metadata = { title: "Live classes" };

export default async function LearnClassesPage() {
  const { user } = await requireUser("/learn/classes");
  const [upcoming, past] = await Promise.all([
    listStudentClasses(user.id),
    listStudentClasses(user.id, { past: true }),
  ]);

  return (
    <div className="max-w-xl space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Live classes</h1>
      {(
        [
          ["Upcoming", upcoming, "No upcoming classes."],
          ["Past", past, "No past classes."],
        ] as const
      ).map(([title, classes, empty]) => (
        <section key={title}>
          <h2 className="mb-3 text-base font-extrabold">{title}</h2>
          {classes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{empty}</p>
          ) : (
            <ClassList classes={classes} />
          )}
        </section>
      ))}
    </div>
  );
}
