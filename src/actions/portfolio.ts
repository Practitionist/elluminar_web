"use server";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { lockBuyer } from "@/lib/commerce/reservations";
import { answerNamePublic, nameNotice } from "@/lib/consent";
import { db } from "@/lib/db";
import { notify } from "@/lib/notices";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { claimAddress, holdAddress, wasOpen } from "@/lib/portfolio/address";
import {
  hidePortfolioSchema,
  hidingReason,
  savePortfolioSchema,
  seenPortfolioSchema,
  sharePortfolioSchema,
} from "@/lib/portfolio/rules";
import { portfoliosOn } from "@/lib/portfolio/switch";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient, ownerActionClient, rateLimit } from "@/lib/safe-action";

const TAKEN = "This address is not free. Choose another one.";
const SWITCHED_OFF = "Portfolios are not available yet.";
const CHANGED = "Your portfolio was changed in another window. Reload the page.";

/**
 * Puts the chosen certificates on the page, in this order. The statement that writes them also proves each one: it is this
 * person's, it holds today, and a project behind it has passed. The rules are those of `showableWhere`. A foreign key holds
 * every row to its person as well.
 */
async function writeItems(
  tx: Prisma.TransactionClient,
  userId: string,
  items: Array<{ credentialId: string; workUrl: string }>,
) {
  await tx.portfolioItem.deleteMany({ where: { userId } });
  if (items.length === 0) return;
  const written = await tx.$executeRaw`
    INSERT INTO "portfolio_items" ("id", "user_id", "credential_id", "position", "work_url")
    SELECT gen_random_uuid(), c."user_id", c."id", chosen.position,
           CASE WHEN c."kind" = 'PROJECT' THEN NULLIF(chosen.work_url, '') END
      FROM unnest(${items.map((i) => i.credentialId)}::uuid[], ${items.map((i) => i.workUrl)}::text[])
           WITH ORDINALITY AS chosen(credential_id, work_url, position)
      JOIN "credentials" c ON c."id" = chosen.credential_id
      LEFT JOIN "project_runs" r ON r."id" = c."project_run_id"
     WHERE c."user_id" = ${userId}::uuid
       AND c."revoked_at" IS NULL
       AND (c."expires_at" IS NULL OR c."expires_at" > now())
       AND (c."kind" <> 'PROJECT' OR r."status" = 'PASSED')`;
  if (written !== items.length) {
    throw new ActionError("One of the certificates can't be shown any more. Reload the page.");
  }
}

/** Creates the person's portfolio, or changes it. Whether others can open it is `sharePortfolio`'s business. */
export const savePortfolio = ownerActionClient
  .use(rateLimit("portfolio-save"))
  .inputSchema(savePortfolioSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { slug, links, items, seen } = parsedInput;
    const userId = ctx.session.user.id;
    if (!(await portfoliosOn())) throw new ActionError(SWITCHED_OFF);
    const words = { slug, headline: parsedInput.headline || null, about: parsedInput.about || null };
    try {
      await db.$transaction(async (tx) => {
        await lockBuyer(tx, userId);
        const old = await tx.portfolioProfile.findUnique({
          where: { userId },
          include: {
            links: { orderBy: { position: "asc" }, select: { label: true, url: true } },
            items: { orderBy: { position: "asc" }, select: { credentialId: true, workUrl: true } },
          },
        });
        if (old?.updatedAt.getTime() !== seen?.getTime()) throw new ActionError(CHANGED);
        const moved = old !== null && old.slug !== slug;
        const reworked =
          old?.hiddenAt &&
          JSON.stringify([old.slug, old.headline, old.about, old.links, old.items]) !==
            JSON.stringify([
              slug, words.headline, words.about, links,
              items.map((i) => ({ credentialId: i.credentialId, workUrl: i.workUrl || null })),
            ]);
        if (!old) {
          await tx.portfolioProfile.create({ data: { userId, ...words } });
        } else {
          const { count } = await tx.portfolioProfile.updateMany({
            where: { userId, updatedAt: old.updatedAt },
            data: {
              ...words,
              ...(moved ? { sharedAt: old.visibility === "PRIVATE" ? null : new Date() } : {}),
              ...(reworked ? { reworkedAt: old.reworkedAt ?? new Date() } : {}),
            },
          });
          if (count !== 1) throw new ActionError(CHANGED);
        }
        if ((!old || moved) && !(await claimAddress(tx, userId, slug))) throw new ActionError(TAKEN);
        // One that nobody could open is free at once.
        if (moved && wasOpen(old) && !(await holdAddress(tx, userId, old.slug))) {
          throw new ActionError("You changed your address too often. Keep this one, or take back an earlier one.");
        }
        await tx.portfolioLink.deleteMany({ where: { userId } });
        await tx.portfolioLink.createMany({
          data: links.map((link, i) => ({ userId, position: i + 1, ...link })),
        });
        await writeItems(tx, userId, items);
        if (reworked && !old.reworkedAt) {
          await notifyStaff(tx, {
            category: "CONTENT",
            title: "A portfolio that you hid was changed",
            body: "Look at it, and allow it again if what was wrong is gone.",
            actionUrl: "/admin/portfolios",
          });
        }
      });
    } catch (err) {
      if (isUniqueViolationOn(err, "slug")) throw new ActionError(TAKEN);
      throw err;
    }
    revalidatePath("/learn/portfolio");
    return { ok: true };
  });

/**
 * Shares the page, or hides it, together with the yes or the no to that. The yes is to the words beside the button. Search
 * engines are asked in only for a public page, and only when the person switched it on. No limit on how often: hiding must
 * always work.
 */
export const sharePortfolio = ownerActionClient
  .inputSchema(sharePortfolioSchema)
  .action(async ({ parsedInput: { visibility, inSearch }, ctx }) => {
    const userId = ctx.session.user.id;
    const shared = visibility !== "PRIVATE";
    // Taking the page back always works.
    if (shared && !(await portfoliosOn())) throw new ActionError(SWITCHED_OFF);
    const notice = shared ? await nameNotice("PORTFOLIO_PUBLIC") : null;
    await db.$transaction(async (tx) => {
      await lockBuyer(tx, userId);
      const { count } = await tx.portfolioProfile.updateMany({
        where: { userId, ...(shared ? { hiddenAt: null } : {}) },
        data: { visibility, inSearch: visibility === "PUBLIC" && inSearch },
      });
      if (count !== 1) {
        const hidden = await tx.portfolioProfile.count({ where: { userId } });
        throw new ActionError(
          hidden ? "Our staff hid this page. You can share it once they have allowed it again." : "Save your portfolio first.",
        );
      }
      if (shared) {
        await tx.portfolioProfile.updateMany({
          where: { userId, sharedAt: null },
          data: { sharedAt: new Date() },
        });
      }
      await answerNamePublic(tx, userId, "PORTFOLIO_PUBLIC", notice);
    });
    revalidatePath("/learn/portfolio");
    return { ok: true };
  });

const CHANGED_FOR_STAFF = "This page has changed since you opened it. Reload it.";

/** One decision of staff about a page that is still as they saw it, with its audit row and the notice to its person. */
async function decide(
  staffId: string,
  { portfolioId: id, seen }: { portfolioId: string; seen: Date },
  where: Prisma.PortfolioProfileWhereInput,
  data: Prisma.PortfolioProfileUncheckedUpdateManyInput,
  audit: { action: string; changes?: Array<{ field: string; before?: string; after?: string }> },
  words: { title: string; body: string },
) {
  await db.$transaction(async (tx) => {
    const [page] = await tx.portfolioProfile.updateManyAndReturn({
      where: { id, updatedAt: seen, ...where },
      data,
      select: { userId: true },
    });
    if (!page) throw new ActionError(CHANGED_FOR_STAFF);
    await writeAudit(tx, { actorId: staffId, actorKind: "ADMIN", entityType: "PortfolioProfile", entityId: id, ...audit });
    await notify(tx, {
      userId: page.userId,
      kind: "case",
      category: "CONTENT",
      ...words,
      actionUrl: "/learn/portfolio",
    });
  });
  revalidatePath("/admin/portfolios");
}

/** Staff hide one page for a reason from the list. Its person reads the reason, and can change the page. */
export const hidePortfolio = adminActionClient
  .inputSchema(hidePortfolioSchema)
  .action(async ({ parsedInput: { reason, ...page }, ctx }) => {
    const staffId = ctx.session.user.id;
    await decide(
      staffId,
      page,
      { hiddenAt: null, visibility: { not: "PRIVATE" } },
      { hiddenReason: reason, hiddenById: staffId, hiddenAt: new Date(), reworkedAt: null },
      { action: "portfolio.hidden", changes: [{ field: "reason", after: reason }] },
      {
        title: "We hid your portfolio page",
        body: `${hidingReason(reason)}. Change it and save it, and our staff look at it again. If you don't agree, write to us on the complaints page (/complaints).`,
      },
    );
    return { ok: true };
  });

/**
 * Staff allow a page again, at any time: after its person changed it, or because hiding it was wrong. Who can open it is then
 * what the person had chosen.
 */
export const allowPortfolio = adminActionClient
  .inputSchema(seenPortfolioSchema)
  .action(async ({ parsedInput, ctx }) => {
    await decide(
      ctx.session.user.id,
      parsedInput,
      { hiddenAt: { not: null } },
      { hiddenReason: null, hiddenById: null, hiddenAt: null, reworkedAt: null },
      { action: "portfolio.allowed" },
      { title: "Your portfolio page is allowed again", body: "It can be opened again, unless you chose to hide it yourself." },
    );
    return { ok: true };
  });
