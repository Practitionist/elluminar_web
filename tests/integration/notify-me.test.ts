import { beforeEach, describe, expect, it, vi } from "vitest";

import { notifyMe, stopNotifyMe } from "@/actions/interests";
import { chooseNotice } from "@/actions/notifications";
import CoursePage from "@/app/(marketing)/courses/[tenantSlug]/[courseSlug]/page";
import { POST as confirm } from "@/app/api/notify-me/confirm/route";
import { POST as stop } from "@/app/api/notify-me/stop/route";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { countWaiting, openQuestions, purgeInterests } from "@/lib/interests/entries";
import { interestToken } from "@/lib/interests/links";
import { askWaitingAddresses, QUESTIONS_PER_DAY, TOLD_PER_SEAT_A_DAY } from "@/lib/interests/mail";
import { sweepReminders } from "@/lib/reminders";

import { renderPage, textOf } from "../support/render";
import { databaseMessage } from "./support/database-error";
import {
  createCohort,
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
  type TestUser,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** "Notify me": one question to a typed address, one message when the item opens (issue #134, part 2). */

/** What an action does after it has answered. `settled` waits for it. */
const background = vi.hoisted(() => [] as unknown[]);
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (work: () => unknown) => void background.push(work()),
}));
const settled = () => Promise.all(background.splice(0));

const DAY = 86_400_000;
const ADDRESS = "asha@example.test";
const mail = vi.mocked(sendEmail);
const recipients = () => mail.mock.calls.map(([message]) => message.to).sort();
const fromNow = (ms: number) => new Date(Date.now() + ms);

beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});

/** A course that is only taught in cohorts and has none yet. */
async function plannedCourse() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id);
  await db.course.update({ where: { id: course.id }, data: { selfPacedEnabled: false } });
  const open = () => db.course.update({ where: { id: course.id }, data: { selfPacedEnabled: true } });
  return { tenant, course, open };
}

/** A cohort whose only seat is taken, and a way to give the seat back. */
async function fullCohort() {
  const planned = await plannedCourse();
  const cohort = await createCohort(planned.course, { capacity: 1 });
  const seat = await enrol(await createUser(), planned.course.id, { cohortId: cohort.id });
  const free = () =>
    db.enrollmentGrant.updateMany({
      where: { enrollmentId: seat.id },
      data: { revokedAt: new Date(), revokeReason: "LEFT" },
    });
  return { ...planned, cohort, free };
}

const type = async (email: string, productId: string, cohortId: string | null = null) => {
  actAs(null);
  const answer = await notifyMe({ productId, cohortId, email });
  await settled();
  return answer;
};
const click = async (user: TestUser, productId: string, cohortId: string | null = null) => {
  actAs(user);
  return notifyMe({ productId, cohortId });
};
const post = (route: typeof confirm, token: string, entries: string[] = []) =>
  route(
    new Request("http://localhost/api/notify-me", {
      method: "POST",
      body: new URLSearchParams([["token", token], ...entries.map((id) => ["entry", id])]),
    }),
  );
const entryOf = (email: string) => db.productInterest.findFirstOrThrow({ where: { email } });
async function sayYes(email: string) {
  const token = interestToken("confirm", (await entryOf(email)).id);
  const open = await openQuestions(token);
  return post(confirm, token, open!.map((q) => q.id));
}

describe("someone signed in", () => {
  it("clicks once and gets one message when it opens, although two jobs run at once", async () => {
    const { course, open } = await plannedCourse();
    const user = await createUser();
    expect((await click(user, course.id))?.data).toEqual({ state: "waiting" });
    await click(user, course.id);
    expect(await db.productInterest.count()).toBe(1);
    await sweepReminders();
    expect(mail).not.toHaveBeenCalled();

    await open();
    mail.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { id: "resend_1" };
    });
    await Promise.all([sweepReminders(), sweepReminders()]);
    await sweepReminders();
    await sweepReminders(fromNow(DAY));
    expect(recipients()).toEqual([user.email]);
    const [message] = mail.mock.calls[0]!;
    expect(message.text).toContain(`/courses/`);
    expect(message.stop?.page).toContain("/notify-me/stop/");

    await purgeInterests(fromNow(2 * DAY));
    expect(await db.productInterest.count()).toBe(0);
    expect(await db.outboxEmail.count()).toBe(0);
  });

  it("can take it back, and is not told about what they have by now", async () => {
    const { course, open } = await plannedCourse();
    const [gone, has] = [await createUser(), await createUser()];
    await click(gone, course.id);
    await click(has, course.id);
    actAs(gone);
    await stopNotifyMe({ productId: course.id, cohortId: null });
    await enrol(has, course.id);
    await open();
    await sweepReminders();
    expect(mail).not.toHaveBeenCalled();
  });

  it("gets nothing after switching the kind off, and asking again switches it on", async () => {
    const { course, open } = await plannedCourse();
    const user = await createUser();
    await click(user, course.id);
    await chooseNotice({ kind: "notify-me", channel: "EMAIL", on: false });
    await open();
    await sweepReminders();
    expect(mail).not.toHaveBeenCalled();
    const { course: another } = await plannedCourse();
    await click(user, another.id);
    expect(await db.noticePreference.count()).toBe(0);
  });
});

describe("a typed address", () => {
  it("gets nothing but one question until its owner says yes, then one message", async () => {
    const { course, open } = await plannedCourse();
    expect((await type("Asha@Example.test", course.id))?.data).toEqual({ state: "asked" });
    await type(ADDRESS, course.id);
    expect(recipients()).toEqual([ADDRESS]);
    const [question] = mail.mock.calls[0]!;
    expect(question.action?.url).toContain("/notify-me/");
    await open();
    await sweepReminders();
    expect(mail).toHaveBeenCalledTimes(1);

    expect((await sayYes(ADDRESS)).status).toBe(303);
    await sweepReminders();
    await sweepReminders();
    expect(recipients()).toEqual([ADDRESS, ADDRESS]);
    expect(mail.mock.calls[1]![0].text).toContain("only message");
  });

  it("is asked once a day at most, about everything that waits, also when requests come together", async () => {
    const [one, two] = [await plannedCourse(), await plannedCourse()];
    await Promise.all([type(ADDRESS, one.course.id), type(ADDRESS, two.course.id)]);
    expect(await db.productInterest.count()).toBe(2);
    await askWaitingAddresses();
    expect(mail).toHaveBeenCalledTimes(1);
    const token = interestToken("confirm", (await entryOf(ADDRESS)).id);
    expect(await openQuestions(token)).toHaveLength(2);
    // The next day the second question goes out, if nobody answered.
    expect(await askWaitingAddresses(fromNow(DAY + 60_000))).toEqual({ questionsSent: 1 });
    expect(mail).toHaveBeenCalledTimes(2);
  });

  it("answers the same for an account and for a stranger, and says nothing to a banned one", async () => {
    const { course } = await plannedCourse();
    const [known, banned] = [await createUser(), await createUser()];
    await db.user.update({ where: { id: banned.id }, data: { banned: true } });
    const answers = [];
    for (const email of [known.email, "stranger@example.test", banned.email]) answers.push(await type(email, course.id));
    expect(answers.map((a) => a?.data)).toEqual(Array(3).fill({ state: "asked" }));
    expect(recipients()).toEqual([known.email, "stranger@example.test"].sort());
  });

  it("is left alone after a no, whoever types it again", async () => {
    const [one, two] = [await plannedCourse(), await plannedCourse()];
    await type(ADDRESS, one.course.id);
    const { id } = await entryOf(ADDRESS);
    expect((await post(stop, interestToken("stop", id))).status).toBe(303);
    await type(ADDRESS, one.course.id);
    await type(ADDRESS, two.course.id);
    await askWaitingAddresses(fromNow(DAY + 60_000));
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("can be confirmed only with its own link, and never for another address", async () => {
    const { course } = await plannedCourse();
    await type(ADDRESS, course.id);
    await type("other@example.test", course.id);
    const [mine, other] = [await entryOf(ADDRESS), await entryOf("other@example.test")];
    // The link that says no does not say yes, and an id in the form is not a proof.
    expect((await post(confirm, interestToken("stop", mine.id), [mine.id])).status).toBe(400);
    expect((await post(confirm, `${mine.id}.forged`, [mine.id])).status).toBe(400);
    await post(confirm, interestToken("confirm", mine.id), [mine.id, other.id]);
    expect((await entryOf(ADDRESS)).confirmedAt).not.toBeNull();
    expect((await entryOf("other@example.test")).confirmedAt).toBeNull();
  });

  it("of somebody who also waits with their account brings one message", async () => {
    const { course, open } = await plannedCourse();
    const user = await createUser();
    await type(user.email, course.id);
    await click(user, course.id);
    await sayYes(user.email);
    mail.mockClear();
    await open();
    await sweepReminders();
    expect(recipients()).toEqual([user.email]);
  });

  it("is deleted after 3 days without an answer, and every entry after 12 months", async () => {
    const { course } = await plannedCourse();
    await type(ADDRESS, course.id);
    await click(await createUser(), course.id);
    await purgeInterests(fromNow(2 * DAY));
    expect(await db.productInterest.count()).toBe(2);
    await purgeInterests(fromNow(4 * DAY));
    expect(await db.productInterest.count({ where: { email: { not: null } } })).toBe(0);
    expect(await db.productInterest.count()).toBe(1);
    await purgeInterests(fromNow(366 * DAY));
    expect(await db.productInterest.count()).toBe(0);
  });

  it("is written to again after the provider failed, and never beyond the day's share", async () => {
    const { course } = await plannedCourse();
    mail.mockRejectedValueOnce(new Error("timed out"));
    await type(ADDRESS, course.id);
    expect((await entryOf(ADDRESS)).mailedAt).toBeNull();
    expect(await askWaitingAddresses()).toEqual({ questionsSent: 1 });
    const keys = mail.mock.calls.map(([, retry]) => retry!.key);
    expect(new Set(keys).size).toBe(1);

    const now = new Date();
    await db.productInterest.createMany({
      data: Array.from({ length: QUESTIONS_PER_DAY }, (_, i) => ({
        productId: course.id,
        email: `person${i}@example.test`,
        mailedAt: now,
      })),
    });
    mail.mockClear();
    await type("late@example.test", course.id);
    expect(mail).not.toHaveBeenCalled();
  });
});

describe("a full cohort", () => {
  it("tells the first ten in line about a free seat, and ten more after a day", async () => {
    const { tenant, course, cohort, free } = await fullCohort();
    actAs(null);
    const page = await renderPage(
      CoursePage({ params: Promise.resolve({ tenantSlug: tenant.slug, courseSlug: course.slug }) }),
    );
    expect(textOf(page)).toContain("Notify me");
    expect(textOf(page)).not.toContain("Reserve seat");

    const people: TestUser[] = [];
    for (let i = 0; i < TOLD_PER_SEAT_A_DAY + 2; i += 1) {
      const user = await createUser();
      await click(user, course.id, cohort.id);
      people.push(user);
    }
    expect(await countWaiting(course.id)).toEqual([{ cohort: cohort.name, people: people.length }]);
    await sweepReminders();
    expect(mail).not.toHaveBeenCalled();

    await free();
    await Promise.all([sweepReminders(), sweepReminders()]);
    await sweepReminders(fromNow(3_600_000));
    expect(recipients()).toEqual(people.slice(0, TOLD_PER_SEAT_A_DAY).map((p) => p.email).sort());
    expect(mail.mock.calls[0]![0].text).toContain("not held for you");
    mail.mockClear();
    await sweepReminders(fromNow(DAY + 60_000));
    expect(recipients()).toEqual(people.slice(TOLD_PER_SEAT_A_DAY).map((p) => p.email).sort());
  });

  it("is refused while it has a seat, and so is a cohort of another course", async () => {
    const { course, cohort, free } = await fullCohort();
    const other = await fullCohort();
    const user = await createUser();
    expect((await click(user, course.id, other.cohort.id))?.serverError).toMatch(/not offered/);
    await free();
    expect((await click(user, course.id, cohort.id))?.serverError).toMatch(/get it now/);
    expect(await db.productInterest.count()).toBe(0);
  });
});

describe("what can be waited for", () => {
  it("a project that is coming soon, and nothing that is private or a draft", async () => {
    const { tenant } = await createTenant();
    const user = await createUser();
    const soon = await createProjectRun({
      organizationId: tenant.id,
      learnerId: user.id,
      tier: "CAPSTONE",
      defenseRequired: true,
    });
    expect((await click(user, soon.project.id))?.data).toEqual({ state: "waiting" });
    for (const opts of [{ status: "DRAFT" }, { visibility: "PRIVATE" }] as const) {
      const { course } = await createCourse(tenant.id, opts);
      expect((await click(user, course.id))?.serverError).toMatch(/not offered/);
    }
  });
});

describe("the database", () => {
  it("keeps one entry per address and item, with a missing cohort counted, and one person per entry", async () => {
    const { course } = await plannedCourse();
    const user = await createUser();
    const add = (data: { userId?: string; email?: string; confirmedAt?: Date }) =>
      db.productInterest.create({ data: { productId: course.id, ...data } });
    await add({ email: ADDRESS });
    await expect(add({ email: ADDRESS })).rejects.toThrow();
    for (const [rule, data] of [
      ["exactly_one_person", {}],
      ["exactly_one_person", { email: "b@example.test", userId: user.id, confirmedAt: new Date() }],
      ["email_lower_case", { email: "B@example.test" }],
      ["only_addresses_are_asked", { userId: user.id }],
    ] as const) {
      await expect(add(data), rule).rejects.toSatisfy((e) =>
        databaseMessage(e).includes(`product_interests_${rule}`),
      );
    }
  });
});
