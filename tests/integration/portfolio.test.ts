import { beforeEach, describe, expect, it } from "vitest";

import { allowPortfolio, hidePortfolio, savePortfolio, sharePortfolio } from "@/actions/portfolio";
import AdminPortfoliosPage from "@/app/(admin)/admin/portfolios/page";
import OwnPortfolioPage from "@/app/(learn)/learn/portfolio/page";
import PortfolioPage, { generateMetadata } from "@/app/(marketing)/p/[slug]/page";
import sitemap from "@/app/sitemap";
import type { PortfolioVisibility } from "@/generated/prisma/enums";
import { hasConsent } from "@/lib/consent";
import { issueProjectCredential } from "@/lib/credentials/issue";
import { db } from "@/lib/db";
import { addressHash, purgeHeldAddresses } from "@/lib/portfolio/address";
import { loadOwnPortfolio } from "@/lib/portfolio/own";

import { renderPage, textOf } from "../support/render";
import { databaseMessage } from "./support/database-error";
import { createProjectRun, createTenant, createUser, type TestUser } from "./support/fixtures";
import { actAs, runAs } from "./support/session";

/** The portfolio page: who sees it, what is on it, and whose address it is (issue #46). */

const DAY = 86_400_000;

beforeEach(async () => {
  await db.featureFlag.create({ data: { key: "portfolio", enabled: true } });
});
const switchOff = () => db.featureFlag.update({ where: { key: "portfolio" }, data: { enabled: false } });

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

    const held = await db.portfolioHeldAddress.findUniqueOrThrow({ where: { addressHash: addressHash("asha-mehta") } });
    // Nobody can read which address it was.
    expect(JSON.stringify(held)).not.toContain("asha");
    const days = (held.heldUntil.getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(365);
    expect(days).toBeLessThanOrEqual(366);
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

describe("the switch", () => {
  it("off: no page, no editor, nothing saved or shared, but a page can be taken back", async () => {
    const { user } = await graduate();
    await save(user);
    await share(user, "PUBLIC", true);
    await switchOff();
    await isGone();
    expect(await inSitemap()).toBe(false);
    await expect(runAs(user, () => OwnPortfolioPage())).rejects.toThrow("NOT_FOUND");
    expect(await errorOf(save(user, { headline: "New" }))).toMatch(/not available yet/);
    expect(await errorOf(share(user))).toMatch(/not available yet/);
    expect(await errorOf(share(user, "PRIVATE"))).toBeUndefined();
  });
});

describe("a page that staff hide", () => {
  const about = async (user: TestUser) => {
    const { id, updatedAt } = await db.portfolioProfile.findUniqueOrThrow({ where: { userId: user.id } });
    return { portfolioId: id, seen: updatedAt };
  };
  async function hidden() {
    const [{ user }, staff] = [await graduate(), await createUser({ role: "admin" })];
    await save(user, { headline: "Buy my course" });
    await share(user);
    const page = await about(user);
    const hide = () => runAs(staff, () => hidePortfolio({ portfolioId: page.portfolioId, reason: "ADVERTISING" }));
    const allow = async () => {
      const now = await about(user);
      return runAs(staff, () => allowPortfolio(now));
    };
    return { user, staff, hide, allow };
  }

  it("is gone, its person is told why, and it comes back only with a yes of staff, who are asked after a change", async () => {
    const { user, staff, hide, allow } = await hidden();
    expect(await errorOf(hide())).toBeUndefined();
    await isGone();
    expect(await db.notification.findFirstOrThrow({ where: { userId: user.id, title: { contains: "hid" } } })).toMatchObject({
      body: expect.stringContaining("It advertises something"),
    });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: "portfolio.hidden" }, include: { changes: true } })).toMatchObject({
      actorId: staff.id,
      changes: [{ field: "reason", after: "ADVERTISING" }],
    });
    expect(textOf(await runAs(user, async () => renderPage(await OwnPortfolioPage())))).toContain("It advertises something");

    const asked = () => db.notification.count({ where: { userId: staff.id, title: { contains: "was changed" } } });
    // Not by the person alone, and saving it as it was asks nobody.
    for (const visibility of ["PUBLIC", "UNLISTED"] as const) {
      expect(await errorOf(share(user, visibility))).toMatch(/staff hid this page/);
    }
    expect(await errorOf(save(user, { headline: "Buy my course" }))).toBeUndefined();
    expect(await asked()).toBe(0);

    expect(await errorOf(save(user, { headline: "Backend developer" }))).toBeUndefined();
    await isGone();
    expect(await asked()).toBe(1);
    expect(await errorOf(share(user))).toMatch(/staff hid this page/);
    expect(await errorOf(allow())).toBeUndefined();
    expect(await read()).toContain("Backend developer");
    expect(await db.auditLog.count({ where: { action: "portfolio.allowed" } })).toBe(1);
  });

  it.each([["PUBLIC", true], ["UNLISTED", false]] as const)("comes back as it was, %s, when staff were wrong", async (visibility, inSearch) => {
    const { user, staff, hide, allow } = await hidden();
    await share(user, visibility, inSearch);
    expect(await errorOf(hide())).toBeUndefined();
    await isGone();
    expect(await errorOf(allow())).toBeUndefined();
    expect(await read()).toContain("Buy my course");
    expect(await db.portfolioProfile.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({
      visibility, inSearch, hiddenAt: null, hiddenReason: null, hiddenById: null,
    });
    expect(await db.auditLog.findFirstOrThrow({ where: { action: "portfolio.allowed" } })).toMatchObject({ actorId: staff.id });
    expect(await db.notification.count({ where: { userId: user.id, title: { contains: "allowed again" } } })).toBe(1);
    expect(await errorOf(allow()), "twice").toMatch(/has changed/);
  });

  it("stays hidden when its person took it back meanwhile", async () => {
    const { user, hide, allow } = await hidden();
    await hide();
    expect(await errorOf(share(user, "PRIVATE"))).toBeUndefined();
    await save(user, { headline: "Backend developer" });
    expect(await errorOf(allow())).toBeUndefined();
    await isGone();
    expect(await errorOf(share(user))).toBeUndefined();
    expect(await read()).toContain("Backend developer");
  });

  it("is decided by staff only, hidden whatever its person does meanwhile, and allowed only as they saw it", async () => {
    const { user, staff, hide } = await hidden();
    const { portfolioId } = await about(user);
    expect(await errorOf(runAs(user, () => hidePortfolio({ portfolioId, reason: "INSULT" })))).toMatch(/Admin access/);
    await save(user, { headline: "Changed meanwhile" });
    await share(user, "PRIVATE");
    expect(await errorOf(hide())).toBeUndefined();
    expect(await errorOf(share(user))).toMatch(/staff hid this page/);
    await isGone();
    const seen = await about(user);
    await save(user, { headline: "Changed again" });
    expect(await errorOf(runAs(staff, () => allowPortfolio(seen)))).toMatch(/has changed/);
    await isGone();
  });

  it("is hidden while its person changes it over and over", async () => {
    const { user, hide } = await hidden();
    await Promise.all([hide(), ...Array.from({ length: 5 }, () => share(user))]);
    await isGone();
    expect(await errorOf(share(user))).toMatch(/staff hid this page/);
  });

  it("is found by the link of a report, and one that is private is not", async () => {
    const { user, staff } = await hidden();
    const find = async () => {
      actAs(staff);
      const q = "https://app.test/p/asha-mehta";
      return textOf(await renderPage(await AdminPortfoliosPage({ searchParams: Promise.resolve({ q }) })));
    };
    expect(await find()).toContain("Buy my course");
    await share(user, "PRIVATE");
    expect(await find()).not.toContain("Buy my course");
  });

  it("the database wants the whole story and a reason that fits a page", async () => {
    const { user, staff } = await hidden();
    const whole = { hiddenReason: "NOT_ABOUT_ITEM", hiddenById: staff.id, hiddenAt: new Date() } as const;
    for (const data of [whole, { hiddenAt: new Date() }, { reworkedAt: new Date() }]) {
      await expect(db.portfolioProfile.update({ where: { userId: user.id }, data })).rejects.toSatisfy((e) =>
        /portfolio_profiles_hidden_complete/.test(databaseMessage(e)),
      );
    }
  });
});
