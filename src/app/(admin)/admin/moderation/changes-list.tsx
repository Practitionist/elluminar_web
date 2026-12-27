import Link from "next/link";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ContentChangeKind } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";

import { MarkSeenButton } from "./mark-seen-button";
import { TakeOfflineDialog } from "./take-offline-dialog";

const KIND: Record<ContentChangeKind, string> = {
  TITLE: "title",
  PAGE_TEXT: "text on its page",
  NAMES: "instructor or author",
  LESSONS: "lessons",
  ORGANIZATION_NAME: "the organisation's name",
  PARTNER_NAME: "the partner's name on its certificates",
  PICTURE: "picture",
};

const PAGE_SIZE = 50;

/** What changed online without an approval, the longest wait first. One row per item, whatever the number of edits. */
export async function ChangesList() {
  const page = { select: { id: true, product: { select: { title: true, slug: true } } } } as const;
  const changes = await db.contentChange.findMany({
    where: {
      seenAt: null,
      // Off sale there is nothing to look at: the next approval covers it.
      OR: [
        { courseId: null, projectId: null },
        { course: { product: { status: "PUBLISHED" } } },
        { project: { product: { status: "PUBLISHED" } } },
      ],
    },
    orderBy: { firstChangedAt: "asc" },
    take: PAGE_SIZE,
    include: {
      organization: { select: { displayName: true, slug: true } },
      course: page,
      project: page,
      lastChangedBy: { select: { name: true } },
    },
  });

  return (
    <section>
      <h2 className="text-base font-extrabold">Changed after approval</h2>
      <p className="mt-1 mb-3 text-sm text-muted-foreground">
        Lessons, titles, names and pictures go online at once. Look at each, then mark it as seen or take it off sale.
      </p>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing new.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                {["What", "Changed", "Last change", "Decision"].map((head) => (
                  <TableHead key={head} className="text-xs font-bold uppercase text-muted-foreground">
                    {head}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {changes.map((c) => {
                const item = c.course ?? c.project;
                const href = c.course
                  ? `/admin/moderation/courses/${c.course.id}`
                  : c.project
                    ? `/projects/${c.organization.slug}/${c.project.product.slug}`
                    : "/admin/tenants";
                return (
                  <TableRow key={c.id} className="border-t border-border">
                    <TableCell>
                      <Link href={href} className="font-medium underline underline-offset-4">
                        {item?.product.title ?? c.organization.displayName}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {item
                          ? `${c.course ? "Course" : "Project"} of ${c.organization.displayName}`
                          : `Organisation ${c.organization.slug}. It is suspended on this page.`}
                      </div>
                    </TableCell>
                    <TableCell>{c.kinds.map((kind) => KIND[kind]).join(", ")}</TableCell>
                    <TableCell>
                      <div>{formatIstDate(c.lastChangedAt)}</div>
                      <div className="text-xs text-muted-foreground">{c.lastChangedBy.name}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <MarkSeenButton changeId={c.id} lastChangedAt={c.lastChangedAt} />
                        {item ? (
                          <TakeOfflineDialog
                            itemType={c.course ? "COURSE" : "PROJECT"}
                            itemId={item.id}
                            title={item.product.title}
                          />
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {changes.length === PAGE_SIZE ? (
        <p className="mt-2 text-sm text-muted-foreground">
          These are the first {PAGE_SIZE}. More appear when you have decided about some.
        </p>
      ) : null}
    </section>
  );
}
