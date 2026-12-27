"use server";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { lockBuyer } from "@/lib/commerce/reservations";
import { answerNamePublic, nameNotice } from "@/lib/consent";
import { db } from "@/lib/db";
import { claimAddress, holdAddress } from "@/lib/portfolio/address";
import { savePortfolioSchema, sharePortfolioSchema } from "@/lib/portfolio/rules";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, ownerActionClient, rateLimit } from "@/lib/safe-action";

const TAKEN = "This address is not free. Choose another one.";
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
    const words = { slug, headline: parsedInput.headline || null, about: parsedInput.about || null };
    try {
      await db.$transaction(async (tx) => {
        await lockBuyer(tx, userId);
        const old = await tx.portfolioProfile.findUnique({ where: { userId } });
        if (old?.updatedAt.getTime() !== seen?.getTime()) throw new ActionError(CHANGED);
        const moved = old !== null && old.slug !== slug;
        if (!old) {
          await tx.portfolioProfile.create({ data: { userId, ...words } });
        } else {
          const { count } = await tx.portfolioProfile.updateMany({
            where: { userId, updatedAt: old.updatedAt },
            data: {
              ...words,
              ...(moved ? { sharedAt: old.visibility === "PRIVATE" ? null : new Date() } : {}),
            },
          });
          if (count !== 1) throw new ActionError(CHANGED);
        }
        if ((!old || moved) && !(await claimAddress(tx, userId, slug))) throw new ActionError(TAKEN);
        // One that nobody could open is free at once.
        const wasOpen = old !== null && (old.sharedAt !== null || old.visibility !== "PRIVATE");
        if (moved && wasOpen && !(await holdAddress(tx, userId, old.slug))) {
          throw new ActionError("You changed your address too often. Keep this one, or take back an earlier one.");
        }
        await tx.portfolioLink.deleteMany({ where: { userId } });
        await tx.portfolioLink.createMany({
          data: links.map((link, i) => ({ userId, position: i + 1, ...link })),
        });
        await writeItems(tx, userId, items);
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
    const notice = shared ? await nameNotice("PORTFOLIO_PUBLIC") : null;
    await db.$transaction(async (tx) => {
      await lockBuyer(tx, userId);
      const { count } = await tx.portfolioProfile.updateMany({
        where: { userId },
        data: { visibility, inSearch: visibility === "PUBLIC" && inSearch },
      });
      if (count !== 1) throw new ActionError("Save your portfolio first.");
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
