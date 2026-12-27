import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { isPublicItem } from "@/lib/catalog-visibility";
import { CONTENT_TEAM_ROLES, hasOrgRole, type OrgRole } from "@/lib/auth/roles";
import { SELLER } from "@/lib/auth/tenant-access";
import { consentedUserIds, hasConsent } from "@/lib/consent";
import { db } from "@/lib/db";

/**
 * Who teaches a course and who wrote a project. Being named is credit only: no right and no payment
 * may ever be derived from it.
 *
 * - The studio's owner or admin chooses, among its active members who may teach (`nameableWhere`).
 * - A page shows a name only while that person agrees to it (`CONTENT_NAME_PUBLIC`), and never for a
 *   banned or an erased account. They agree to pages that anyone can open, so a PRIVATE item, or one of a
 *   studio that is not approved, names nobody, whoever is looking (`isPublicItem`).
 * - An instructor is shown while they are on the studio's team: they teach the course today. An author
 *   stays after leaving, because they still wrote it, and can take their consent back at any time.
 */

const PURPOSE = "CONTENT_NAME_PUBLIC";

/** The members an owner or admin may name. */
export const nameableWhere = (organizationId: string) =>
  ({
    organizationId,
    status: "ACTIVE",
    role: { in: [...CONTENT_TEAM_ROLES] },
    user: { banned: false, erasedAt: null },
  }) satisfies Prisma.MembershipWhereInput;

/**
 * Whether all of these people may be named, holding their memberships until the transaction ends. Someone who is
 * being removed from the team at the same moment has either left already, or leaves after they were named.
 */
export async function lockNameable(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userIds: string[],
): Promise<boolean> {
  if (userIds.length === 0) return true;
  await tx.$queryRaw`
    SELECT "id" FROM "memberships"
     WHERE "organization_id" = ${organizationId}::uuid AND "user_id" = ANY(${userIds}::uuid[])
     ORDER BY "id" FOR SHARE`;
  // Its own statement, so it reads what the lock waited for.
  const allowed = await tx.membership.count({
    where: { ...nameableWhere(organizationId), userId: { in: userIds } },
  });
  return allowed === userIds.length;
}

/** What the rules below need of a named person's membership. */
export const NAMED_MEMBER = {
  select: {
    status: true,
    role: true,
    user: { select: { id: true, name: true, banned: true, erasedAt: true } },
  },
} satisfies { select: Prisma.MembershipSelect };

export type NamedMember = Prisma.MembershipGetPayload<typeof NAMED_MEMBER>;

const reachable = ({ user }: NamedMember) => !user.banned && !user.erasedAt;

export const mayShowInstructor = (m: NamedMember) =>
  reachable(m) && m.status === "ACTIVE" && hasOrgRole(m.role, CONTENT_TEAM_ROLES);

export const mayShowAuthor = (m: NamedMember) => reachable(m) && m.status !== "SUSPENDED";

type Item = Parameters<typeof isPublicItem>[0];

/** The names a course's page shows, in the studio's order. */
export async function publicInstructorNames(
  course: Item & { instructors: Array<{ membership: NamedMember }> },
): Promise<string[]> {
  if (!isPublicItem(course)) return [];
  const people = course.instructors.map((i) => i.membership).filter(mayShowInstructor);
  const agreed = await consentedUserIds(people.map((p) => p.user.id), PURPOSE);
  return people.filter((p) => agreed.has(p.user.id)).map((p) => p.user.name);
}

/** The name a project's page shows, or null. */
export async function publicAuthorName(
  project: Item & { author: NamedMember | null },
): Promise<string | null> {
  const { author } = project;
  if (!isPublicItem(project) || !author || !mayShowAuthor(author)) return null;
  return (await hasConsent({ userId: author.user.id, purpose: PURPOSE })) ? author.user.name : null;
}

const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });
export const joinNames = (names: string[]) => LIST.format(names);

/** Only an owner or an admin of the studio, or platform staff, chooses who is named. */
export const NAMING_ROLES = ["OWNER", "ADMIN"] as const satisfies readonly OrgRole[];

export type NameChoice = { userId: string; name: string; agreed: boolean };

/** Everyone a studio's owner or admin may name, and whether their name would be shown. */
export async function loadNameChoices(organizationId: string): Promise<NameChoice[]> {
  const members = await db.membership.findMany({
    where: nameableWhere(organizationId),
    orderBy: { createdAt: "asc" },
    select: { user: { select: { id: true, name: true } } },
  });
  const agreed = await consentedUserIds(members.map((m) => m.user.id), PURPOSE);
  return members.map(({ user }) => ({
    userId: user.id,
    name: user.name,
    agreed: agreed.has(user.id),
  }));
}

/**
 * What a person needs to choose about their own name: whether it is shown, and the public pages they are
 * named on. A page that is not public is left out: it shows no name, and someone who left the studio may no
 * longer read its title. Null when it does not concern them.
 */
export async function loadOwnNaming(userId: string) {
  const published = { status: "PUBLISHED" } as const;
  const studio = { select: { displayName: true, status: true, sellStatus: true } };
  const [shown, onTeam, taught, written] = await Promise.all([
    hasConsent({ userId, purpose: PURPOSE }),
    mayAgreeToNaming(userId),
    db.courseInstructor.findMany({
      where: { userId, course: published },
      select: {
        membership: NAMED_MEMBER,
        course: {
          select: {
            id: true,
            product: { select: { title: true, visibility: true } },
            organization: studio,
          },
        },
      },
    }),
    db.project.findMany({
      where: { authorId: userId, ...published },
      select: {
        id: true,
        product: { select: { title: true, visibility: true } },
        author: NAMED_MEMBER,
        organization: studio,
      },
    }),
  ]);
  if (!shown && !onTeam) return null;
  return {
    shown,
    pages: [
      ...taught.filter((t) => mayShowInstructor(t.membership)).map((t) => t.course),
      ...written.filter((p) => p.author && mayShowAuthor(p.author)),
    ]
      .filter((p) => isPublicItem({ ...p, visibility: p.product.visibility }))
      .map((p) => ({ id: p.id, title: p.product.title, studio: p.organization.displayName })),
  };
}

/** Someone who may teach in a studio, or who is named already, can agree. Anyone can take it back. */
export async function mayAgreeToNaming(userId: string): Promise<boolean> {
  const count = await db.membership.count({
    where: {
      userId,
      organization: SELLER,
      OR: [
        { status: "ACTIVE", role: { in: [...CONTENT_TEAM_ROLES] } },
        { coursesTaught: { some: {} } },
        { projectsWritten: { some: {} } },
      ],
    },
  });
  return count > 0;
}

/** What someone reads when a studio names them. `shown` is whether they had already agreed to it. */
export function namedNotice(input: {
  as: "instructor" | "author";
  studio: string;
  title: string;
  /** Anyone can open the page: published, and public by `isPublicItem`. */
  published: boolean;
  shown: boolean;
}) {
  const kind = input.as === "instructor" ? "course" : "project";
  const visibility = !input.shown
    ? "The public page shows your name only if you agree, in your account under Consent."
    : input.published
      ? "You agreed to this before, so your name is now shown on its public page. You can turn that off in your account under Consent."
      : "You agreed to this before, so your name will be shown once the page is public. You can turn that off in your account under Consent.";
  const object =
    input.as === "instructor" ? "If you don't teach this course" : "If you didn't write this project";
  return {
    category: "CONTENT" as const,
    title: `${input.studio} named you as ${input.as} of a ${kind}`,
    body: `${input.title}: ${visibility}\n${object}, ask the studio to take your name off, or write to us on the complaints page (/complaints).`,
    actionUrl: "/account/consent",
  };
}

/** Tells the people who were just named. Whoever named themselves knows already. */
export async function notifyNamed(
  tx: Prisma.TransactionClient,
  input: {
    userIds: string[];
    actorId: string;
    as: "instructor" | "author";
    studio: string;
    title: string;
    /** As in `namedNotice`. */
    published: boolean;
  },
) {
  const { userIds, actorId, ...what } = input;
  const told = userIds.filter((id) => id !== actorId);
  if (told.length === 0) return;
  const agreed = await consentedUserIds(told, PURPOSE, tx);
  await tx.notification.createMany({
    data: told.map((userId) => ({
      userId,
      ...namedNotice({ ...what, shown: agreed.has(userId) }),
    })),
  });
}
