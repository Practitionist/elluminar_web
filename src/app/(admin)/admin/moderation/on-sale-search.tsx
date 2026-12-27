import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { db } from "@/lib/db";
import { searchTerm } from "@/lib/validation/moderation";

import { TakeOfflineDialog } from "./take-offline-dialog";

const LIMIT = 20;

/** Finds something on sale by its title or by the link in a complaint, to take it off sale. */
export async function OnSaleSearch({ q }: { q: string }) {
  const term = searchTerm(q);
  const where = {
    status: "PUBLISHED" as const,
    OR: [{ title: { contains: term, mode: "insensitive" as const } }, { slug: term.toLowerCase() }],
  };
  const query = {
    orderBy: { title: "asc" as const },
    take: LIMIT,
    select: {
      id: true,
      title: true,
      slug: true,
      organization: { select: { displayName: true, slug: true } },
    },
  };
  const [courses, projects] = term
    ? await Promise.all([
        db.product.findMany({ ...query, where: { ...where, type: "COURSE" } }),
        db.product.findMany({ ...query, where: { ...where, type: "PROJECT" } }),
      ])
    : [[], []];
  const found = [
    ...courses.map((c) => ({ ...c, itemType: "COURSE" as const, href: `/admin/moderation/courses/${c.id}` })),
    ...projects.map((p) => ({
      ...p,
      itemType: "PROJECT" as const,
      href: `/projects/${p.organization?.slug}/${p.slug}`,
    })),
  ];

  return (
    <section>
      <h2 className="text-base font-extrabold">Take something off sale</h2>
      <p className="mt-1 mb-3 text-sm text-muted-foreground">
        For a question or a reply in a discussion, open its link instead: every post there has a button to remove it.
      </p>
      <form className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="on-sale-q">Title or link of a course or project</Label>
          <Input id="on-sale-q" name="q" defaultValue={q} className="w-80 max-w-full" />
        </div>
        <Button type="submit" variant="outline">
          Find
        </Button>
      </form>
      {term && found.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">Nothing on sale matches that.</p>
      ) : null}
      {found.length > 0 ? (
        <ul className="mt-3 divide-y divide-border rounded-2xl border border-border">
          {found.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <span>
                <Link href={item.href} className="font-medium underline underline-offset-4">
                  {item.title}
                </Link>{" "}
                <span className="text-muted-foreground">
                  {item.itemType.toLowerCase()} of {item.organization?.displayName}
                </span>
              </span>
              <TakeOfflineDialog itemType={item.itemType} itemId={item.id} title={item.title} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
