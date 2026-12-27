import { describe, expect, it } from "vitest";

import { savePortfolio, sharePortfolio } from "@/actions/portfolio";
import PortfolioPage, { generateMetadata } from "@/app/(marketing)/p/[slug]/page";
import sitemap from "@/app/sitemap";
import type { PortfolioVisibility } from "@/generated/prisma/enums";
import { hasConsent } from "@/lib/consent";
import { issueProjectCredential } from "@/lib/credentials/issue";
import { db } from "@/lib/db";
import { purgeHeldAddresses } from "@/lib/portfolio/address";
import { loadOwnPortfolio } from "@/lib/portfolio/own";

import { renderPage, textOf } from "../support/render";
import { databaseMessage } from "./support/database-error";
import { createProjectRun, createTenant, createUser, type TestUser } from "./support/fixtures";
import { runAs } from "./support/session";

/** The portfolio page: who sees it, what is on it, and whose address it is (issue #46). */

const DAY = 86_400_000;
type Form = Parameters<typeof savePortfolio>[0];

const save = async (user: TestUser, change: Partial<Form> = {}) => {
  const old = await db.portfolioProfile.findUnique({ where: { userId: user.id } });
  return runAs(user, () =>
    savePortfolio({
      slug: old?.slug ?? "asha-mehta",
      headline: "",
      about: "",
      links: [],
      items: [],
      seen: old?.updatedAt ?? null,
      ...change,
    }),
  );
};
const share = (user: TestUser, visibility: PortfolioVisibility = "PUBLIC", inSearch = false) =>
  runAs(user, () => sharePortfolio({ visibility, inSearch }));
const errorOf = async (result: Promise<{ serverError?: string } | undefined>) => (await result)?.serverError;

/** All that somebody without an account gets: the answer, the words and what the page says about itself. */
async function visit(slug: string) {
  const props = () => ({ params: Promise.resolve({ slug }) });
  const html = await Promise.resolve()
    .then(() => renderPage(PortfolioPage(props())))
    .catch((err: Error) => err.message);
  return { html, metadata: await generateMetadata(props()) };
}
const read = async (slug = "asha-mehta") => textOf((await visit(slug)).html);
const isGone = async (slug = "asha-mehta") => {
  expect(await visit(slug)).toEqual(await visit("never-was-there"));
  expect((await visit(slug)).html).toBe("NOT_FOUND");
};
const inSitemap = async () => (await sitemap()).some((entry) => entry.url.endsWith("/p/asha-mehta"));

/** Someone with a passed project and its certificate. */
async function graduate() {
  const user = await createUser();
  const { tenant } = await createTenant();
  const run = await createProjectRun({
    organizationId: tenant.id,
    learnerId: user.id,
    run: { status: "PASSED" },
  });
  const credential = (await issueProjectCredential(run.projectRun.id))!;
  return { user, tenant, run, credential, items: [{ credentialId: credential.id, workUrl: "https://code.example.com/work" }] };
}

describe("who sees a portfolio", () => {
  it("nobody until it is shared; hidden again it answers like an address that never was", async () => {
    const { user } = await graduate();
    expect(await errorOf(save(user))).toBeUndefined();
    await isGone();
    expect(await hasConsent({ userId: user.id, purpose: "PORTFOLIO_PUBLIC" })).toBe(false);

    expect(await errorOf(share(user, "UNLISTED"))).toBeUndefined();
    expect(await read()).toContain(user.name);
    expect(await hasConsent({ userId: user.id, purpose: "PORTFOLIO_PUBLIC" })).toBe(true);

    expect(await errorOf(share(user, "PRIVATE"))).toBeUndefined();
    await isGone();
    expect(await hasConsent({ userId: user.id, purpose: "PORTFOLIO_PUBLIC" })).toBe(false);
  });

  it("search engines are asked in only when that was switched on for a public page", async () => {
    const { user } = await graduate();
    await save(user);
    const robots = async () => (await visit("asha-mehta")).metadata.robots;
    for (const [visibility, asked] of [["PUBLIC", false], ["UNLISTED", true]] as const) {
      await share(user, visibility, asked);
      expect(await robots()).toEqual({ index: false });
      expect(await inSitemap()).toBe(false);
    }
    await share(user, "PUBLIC", true);
    expect(await robots()).toEqual({ index: true });
    expect(await inSitemap()).toBe(true);
    await share(user, "PRIVATE");
    expect(await inSitemap()).toBe(false);
  });

  it.each([{ banned: true }, { erasedAt: new Date() }])("not the page of a person who is %o", async (state) => {
    const { user } = await graduate();
    await save(user);
    await share(user, "PUBLIC", true);
    await db.user.update({ where: { id: user.id }, data: state });
    await isGone();
    expect(await inSitemap()).toBe(false);
  });

  it("no page without a yes on record", async () => {
    const user = await createUser();
    await db.portfolioProfile.create({
      data: { userId: user.id, slug: "asha-mehta", visibility: "PUBLIC", inSearch: true },
    });
    await isGone();
    expect(await inSitemap()).toBe(false);
    expect((await loadOwnPortfolio(user.id)).profile?.visibility).toBe("PRIVATE");
  });

  it("nothing can be shared before it was saved", async () => {
    expect(await errorOf(share(await createUser()))).toMatch(/Save your portfolio first/);
    expect(await db.consentRecord.count()).toBe(0);
  });
});

describe("what is on it", () => {
  it("shows the chosen work with its link, and none of what must stay private", async () => {
    const { user, tenant, run, credential, items } = await graduate();
    await db.user.update({ where: { id: user.id }, data: { phone: "+919000000000" } });
    expect(await errorOf(save(user, { items, headline: "Backend developer", about: "I write services." }))).toBeUndefined();
    await share(user);
    const { html } = await visit("asha-mehta");
    const text = textOf(html);
    for (const shown of ["Backend developer", "I write services.", credential.title, "Result 80%"]) {
      expect(text).toContain(shown);
    }
    expect(html).toContain('href="https://code.example.com/work"');
    for (const secret of [user.email, "9000000000", run.mentor.name, tenant.displayName]) {
      expect(html).not.toContain(secret);
    }

    await db.credential.update({ where: { id: credential.id }, data: { showScores: false } });
    const hidden = await read();
    expect(hidden).toContain(credential.title);
    expect(hidden).not.toMatch(/80%|score|hidden/i);
  });

  it("a certificate that is revoked leaves the page by itself, without a word", async () => {
    const { user, credential, items } = await graduate();
    await save(user);
    await share(user);
    const before = (await visit("asha-mehta")).html;
    await save(user, { items });
    expect(await read()).toContain(credential.title);
    await db.credential.update({ where: { id: credential.id }, data: { revokedAt: new Date(), revokeReason: "Copied" } });
    expect((await visit("asha-mehta")).html).toBe(before);
    expect((await loadOwnPortfolio(user.id)).credentials).toEqual([]);
    expect(await errorOf(save(user, { items }))).toMatch(/can't be shown any more/);
  });

  it("keeps the chosen order", async () => {
    const { user, tenant, items } = await graduate();
    const run = await createProjectRun({ organizationId: tenant.id, learnerId: user.id, run: { status: "PASSED" } });
    const second = (await issueProjectCredential(run.projectRun.id))!;
    const both = [{ credentialId: second.id, workUrl: "" }, ...items];
    await share(user);
    for (const order of [both, both.toReversed()]) {
      expect(await errorOf(save(user, { items: order }))).toBeUndefined();
      const rows = await db.portfolioItem.findMany({ where: { userId: user.id }, orderBy: { position: "asc" } });
      expect(rows.map((r) => [r.credentialId, r.position])).toEqual(order.map((o, i) => [o.credentialId, i + 1]));
    }
  });

  it("another person's certificate is refused, and nothing of the form is saved", async () => {
    const [mine, theirs] = [await graduate(), await graduate()];
    await save(mine.user, { items: mine.items });
    expect(await errorOf(save(mine.user, { headline: "New", items: [...mine.items, ...theirs.items] }))).toMatch(
      /can't be shown any more/,
    );
    expect(await db.portfolioProfile.findUnique({ where: { userId: mine.user.id } })).toMatchObject({ headline: null });
    expect(await db.portfolioItem.count()).toBe(1);
    const key = /portfolio_items_user_id_credential_id_fkey/;
    await expect(
      db.portfolioItem.create({ data: { userId: mine.user.id, credentialId: theirs.credential.id, position: 2 } }),
    ).rejects.toSatisfy((e) => key.test(databaseMessage(e)));
  });

  it("a project that did not pass is not offered, not accepted and not shown", async () => {
    const { user, run, credential, items } = await graduate();
    await save(user, { items });
    await share(user);
    await db.projectRun.update({ where: { id: run.projectRun.id }, data: { status: "FAILED" } });
    expect(await read()).not.toContain(credential.title);
    expect((await loadOwnPortfolio(user.id)).credentials).toEqual([]);
    expect(await errorOf(save(user, { items }))).toMatch(/can't be shown any more/);
  });

  it("the database keeps the limits too", async () => {
    const user = await createUser();
    await save(user);
    const link = { userId: user.id, position: 1, label: "Code", url: "https://example.com" };
    for (const wrong of [{ position: 6 }, { url: "javascript:alert(1)" }]) {
      await expect(db.portfolioLink.create({ data: { ...link, ...wrong } })).rejects.toSatisfy((e) =>
        /portfolio_links_values_valid/.test(databaseMessage(e)),
      );
    }
    await expect(
      db.portfolioProfile.update({ where: { userId: user.id }, data: { visibility: "UNLISTED", inSearch: true } }),
    ).rejects.toSatisfy((e) => /portfolio_profiles_in_search_only_public/.test(databaseMessage(e)));
  });

  it("a form that was opened before the last change does not overwrite it", async () => {
    const user = await createUser();
    await save(user, { headline: "First" });
    expect(await errorOf(save(user, { headline: "Second", seen: null }))).toMatch(/another window/);
    expect(await errorOf(save(user, { headline: "Second", seen: new Date(0) }))).toMatch(/another window/);
    expect(await db.portfolioProfile.findFirst()).toMatchObject({ headline: "First" });
  });
});

describe("an address", () => {
  it("that others could open waits a year after it was given up; its owner can take it back", async () => {
    const [owner, other] = [await createUser(), await createUser()];
    await save(owner);
    await share(owner);
    await share(owner, "PRIVATE");
    expect(await errorOf(save(owner, { slug: "asha-new" }))).toBeUndefined();
    await isGone();
    expect(await errorOf(save(other, { slug: "asha-mehta" }))).toMatch(/not free/);

    expect(await errorOf(save(owner, { slug: "asha-mehta" }))).toBeUndefined();
    // Nobody could open the one in between.
    expect(await db.portfolioHeldAddress.count()).toBe(0);
    await share(owner);
    await save(owner, { slug: "asha-new" });

    const held = await db.portfolioHeldAddress.findUniqueOrThrow({ where: { slug: "asha-mehta" } });
    expect(Math.round((held.heldUntil.getTime() - Date.now()) / DAY)).toBe(365);
    expect(await purgeHeldAddresses(new Date(held.heldUntil.getTime() - 1))).toBe(0);
    await db.portfolioHeldAddress.updateMany({ data: { heldUntil: new Date() } });
    expect(await errorOf(save(other, { slug: "asha-mehta" }))).toBeUndefined();
    expect(await db.portfolioHeldAddress.count()).toBe(0);
  });

  it("in use is refused with the same words, and two people who want one at once get it once", async () => {
    const people = [await createUser(), await createUser()];
    const answers = await Promise.all(people.map((p) => errorOf(save(p))));
    expect(answers.filter((a) => a === undefined)).toHaveLength(1);
    expect(answers.find(Boolean)).toMatch(/not free/);
  });

  it("nobody slips in while it is being given up", async () => {
    const [owner, other] = [await createUser(), await createUser()];
    await save(owner);
    await share(owner);
    const [moved, taken] = await Promise.all([
      errorOf(save(owner, { slug: "asha-new" })),
      errorOf(save(other, { slug: "asha-mehta" })),
    ]);
    expect(moved).toBeUndefined();
    expect(taken).toMatch(/not free/);
  });

  it("nobody collects more than three", async () => {
    const user = await createUser();
    await save(user, { slug: "asha-0" });
    await share(user);
    for (const n of [1, 2, 3]) expect(await errorOf(save(user, { slug: `asha-${n}` }))).toBeUndefined();
    expect(await errorOf(save(user, { slug: "asha-4" }))).toMatch(/too often/);
    expect(await errorOf(save(user, { slug: "asha-0" }))).toBeUndefined();
  });
});
