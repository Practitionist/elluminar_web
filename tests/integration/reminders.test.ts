import * as Sentry from "@sentry/nextjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import {
  DAILY_EMAIL_LIMIT,
  DIRECT_MAIL_RESERVE,
  purgeOutbox,
  RETRY_AFTER_MINUTES,
} from "@/lib/email/outbox";
import { formatIstDateTime } from "@/lib/ist";
import { sweepReminders } from "@/lib/reminders";
import { SWEEP_STEPS } from "@/lib/sweep";
import { runSteps } from "@/lib/timed-steps";

import { databaseMessage } from "./support/database-error";
import {
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
} from "./support/fixtures";

/** Reminder email: who gets one, that it is sent once, and when it is not sent at all. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const fromNow = (ms: number) => new Date(Date.now() + ms);
const MEETING = "https://meet.example.test/secret";

const mail = vi.mocked(sendEmail);
const recipients = () => mail.mock.calls.map(([message]) => message.to).sort();
const outbox = () => db.outboxEmail.findMany({ orderBy: { createdAt: "asc" } });

beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
  vi.mocked(Sentry.captureException).mockClear();
});

/** A class starting in 50 minutes, with `learners` people enrolled in its cohort. */
async function upcomingClass(learners = 1, startsIn = 50 * MINUTE) {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const cohort = await db.cohort.create({
    data: {
      organizationId: tenant.id,
      courseId: course.id,
      name: "Cohort",
      slug: "cohort",
      startsAt: new Date(),
      status: "RUNNING",
    },
  });
  const people = [];
  for (let i = 0; i < learners; i += 1) {
    const user = await createUser();
    const enrollment = await enrol(user, course.id, { cohortId: cohort.id });
    people.push({ ...user, enrollment });
  }
  const startsAt = fromNow(startsIn);
  const session = await db.liveSession.create({
    data: {
      organizationId: tenant.id,
      purpose: "COHORT_CLASS",
      courseId: course.id,
      cohortId: cohort.id,
      title: "Indexes",
      scheduledStartAt: startsAt,
      scheduledEndAt: new Date(startsAt.getTime() + HOUR),
      joinUrl: MEETING,
      hostId: owner.id,
    },
  });
  const move = (to: Date) =>
    db.liveSession.update({
      where: { id: session.id },
      data: { scheduledStartAt: to, scheduledEndAt: new Date(to.getTime() + HOUR) },
    });
  return { people, session, startsAt, move };
}

/** The first attempt times out, so the reminder waits in the outbox for its retry. */
async function leaveOneWaiting() {
  mail.mockRejectedValueOnce(new Error("timed out"));
  await sweepReminders();
  expect(mail).toHaveBeenCalledTimes(1);
}
const firstRetry = () => fromNow((RETRY_AFTER_MINUTES[0] + 1) * MINUTE);

describe("a live class reminder", () => {
  it("goes out once, with the time in India and our page instead of the meeting link", async () => {
    const { people, startsAt } = await upcomingClass();
    expect(await sweepReminders()).toMatchObject({ queued: 1, sent: 1 });
    expect(await sweepReminders()).toMatchObject({ queued: 0, sent: 0 });
    expect(mail).toHaveBeenCalledTimes(1);
    const [message] = mail.mock.calls[0]!;
    expect(message.to).toBe(people[0]!.email);
    expect(message.text).toContain(formatIstDateTime(startsAt));
    expect(message.text).toMatch(/\/learn$/);
    expect(message.text).not.toContain(MEETING);
    expect(await outbox()).toMatchObject([
      { status: "SENT", attempts: 1, providerRef: "resend_1", sentAt: expect.any(Date) },
    ]);
  });

  it("says why it came, has one button, and lets no typed link through", async () => {
    const { session } = await upcomingClass();
    await db.liveSession.update({
      where: { id: session.id },
      data: { title: "Free prize https://evil.example/claim" },
    });
    await sweepReminders();
    const [message] = mail.mock.calls[0]!;
    expect(`${message.subject}\n${message.text}`).not.toContain("evil.example");
    expect(message.why).toContain("enrolled in this class");
    expect(message.action).toMatchObject({ label: "Open your dashboard" });
    expect(message.action?.url).toMatch(/\/learn$/);
  });

  it("is sent when the run has time, and waits for the next run when it has none", async () => {
    await upcomingClass(2);
    // Long enough ago that neither half of the step's time is left.
    expect(await sweepReminders(new Date(), Date.now() - MINUTE)).toMatchObject({ queued: 0, sent: 0 });
    expect(await sweepReminders(new Date(), Date.now() + 45_000)).toMatchObject({ queued: 2, sent: 2 });
  });

  it("goes out in a run of the sweep whose payment provider answers nothing in time", async () => {
    const { people } = await upcomingClass();
    const asked: string[] = [];
    const slow = { ...SWEEP_STEPS.refunds!, run: async () => { asked.push(...recipients()); throw new Error("timed out"); } };
    const { failedSteps } = await runSteps({ ...SWEEP_STEPS, webhookEvents: slow, refunds: slow, unpaidOrders: slow }, "sweep");
    expect(failedSteps).toEqual(["webhookEvents", "refunds", "unpaidOrders"]);
    // Before the provider was asked for the first time.
    expect(asked[0]).toBe(people[0]!.email);
  });

  it("is sent once by two sweeps at the same time", async () => {
    const { people } = await upcomingClass(5);
    mail.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { id: "resend_1" };
    });
    await Promise.all([sweepReminders(), sweepReminders()]);
    expect(recipients()).toEqual(people.map((p) => p.email).sort());
  });

  it("is not due more than 75 minutes before, and never sent once the class has begun", async () => {
    await upcomingClass(1, 80 * MINUTE);
    await upcomingClass(1, -MINUTE);
    expect(await sweepReminders()).toMatchObject({ queued: 0, sent: 0 });
  });

  it("goes only to people whose access is live", async () => {
    const { people } = await upcomingClass(3);
    await db.enrollmentGrant.updateMany({
      where: { enrollmentId: people[0]!.enrollment.id },
      data: { revokedAt: new Date(), revokeReason: "REFUNDED" },
    });
    await db.user.update({ where: { id: people[1]!.id }, data: { banned: true } });
    await sweepReminders();
    expect(recipients()).toEqual([people[2]!.email]);
  });

  it("is dropped when access is lost after it was queued", async () => {
    const { people } = await upcomingClass();
    await leaveOneWaiting();
    await db.enrollmentGrant.updateMany({
      where: { enrollmentId: people[0]!.enrollment.id },
      data: { revokedAt: new Date(), revokeReason: "REFUNDED" },
    });
    expect(await sweepReminders(firstRetry())).toMatchObject({ sent: 0 });
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("is dropped when the class is cancelled after it was queued", async () => {
    const { session } = await upcomingClass();
    await leaveOneWaiting();
    await db.liveSession.update({ where: { id: session.id }, data: { status: "CANCELLED" } });
    expect(await sweepReminders(firstRetry())).toMatchObject({ sent: 0 });
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("for a moved class names only the new time, and works again if the class moves back", async () => {
    const { startsAt, move } = await upcomingClass();
    await leaveOneWaiting();
    const later = new Date(startsAt.getTime() + 20 * MINUTE);
    await move(later);
    expect(await sweepReminders(firstRetry())).toMatchObject({ queued: 1, sent: 1 });
    expect(mail.mock.calls[1]![0].text).toContain(formatIstDateTime(later));

    await move(startsAt);
    expect(await sweepReminders(fromNow(25 * MINUTE))).toMatchObject({ queued: 0, sent: 1 });
    expect(mail.mock.calls[2]![0].text).toContain(formatIstDateTime(startsAt));
  });
});

describe("a kickoff reminder", () => {
  const run = async (kickoffIn: number) => {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const ctx = await createProjectRun({
      organizationId: tenant.id,
      learnerId: learner.id,
      run: { mentorKickoffAt: fromNow(kickoffIn), dueAt: fromNow(kickoffIn + 14 * 24 * HOUR) },
    });
    return { ...ctx, learner };
  };

  it("goes to the learner and the mentor, each with their own page, a day before", async () => {
    await run(25 * HOUR);
    const { learner, mentor, projectRun } = await run(23 * HOUR);
    await sweepReminders();
    await sweepReminders();
    expect(recipients()).toEqual([learner.email, mentor.email].sort());
    const textFor = (email: string) => mail.mock.calls.find(([m]) => m.to === email)![0].text;
    expect(textFor(learner.email)).toContain(`/learn/projects/${projectRun.id}`);
    expect(textFor(mentor.email)).toContain(`/mentor/instances/${projectRun.id}`);
    // Only the mentor is asked for the missing link.
    expect(textFor(mentor.email)).toContain("no meeting link yet");
    expect(textFor(learner.email)).not.toContain("no meeting link yet");
  });

  it("never carries the meeting link", async () => {
    const { assignment } = await run(23 * HOUR);
    await db.mentorAssignment.update({ where: { id: assignment.id }, data: { kickoffUrl: MEETING } });
    await sweepReminders();
    expect(mail).toHaveBeenCalledTimes(2);
    for (const [message] of mail.mock.calls) {
      expect(message.text).not.toContain(MEETING);
      expect(message.text).not.toContain("no meeting link yet");
    }
  });

  it("is not sent while the project has no mentor, or once it is withdrawn", async () => {
    const vacant = await run(23 * HOUR);
    await db.mentorAssignment.update({
      where: { id: vacant.assignment.id },
      data: { unassignedAt: new Date() },
    });
    const withdrawn = await run(23 * HOUR);
    await db.projectRun.update({
      where: { id: withdrawn.projectRun.id },
      data: { status: "WITHDRAWN" },
    });
    await sweepReminders();
    expect(mail).not.toHaveBeenCalled();
  });
});

describe("sending from the outbox", () => {
  it("retries after a timeout with the same key and the same message", async () => {
    const { session } = await upcomingClass();
    await leaveOneWaiting();
    // Not before its time, and what was stored is sent even if the class was renamed.
    expect(await sweepReminders()).toMatchObject({ sent: 0 });
    await db.liveSession.update({ where: { id: session.id }, data: { title: "Renamed" } });
    expect(await sweepReminders(firstRetry())).toMatchObject({ sent: 1 });
    expect(mail).toHaveBeenCalledTimes(2);
    expect(mail.mock.calls[1]).toEqual(mail.mock.calls[0]);
    expect(mail.mock.calls[0]![1]!.key).toBe(`outbox/${(await outbox())[0]!.id}`);
  });

  it("leaves the reserve for direct mail, and tells staff once", async () => {
    const staff = await createUser({ role: "admin" });
    const { people } = await upcomingClass(2);
    const allowance = DAILY_EMAIL_LIMIT - DIRECT_MAIL_RESERVE;
    const now = new Date();
    await db.outboxEmail.createMany({
      data: Array.from({ length: allowance - 1 }, () => ({
        kind: "live-class",
        aboutId: crypto.randomUUID(),
        aboutAt: now,
        userId: people[0]!.id,
        subject: "Earlier today",
        text: "",
        dueAt: new Date(now.getTime() - HOUR),
        usefulUntil: now,
        nextAttemptAt: now,
        status: "SENT" as const,
        attempts: 1,
        lastAttemptAt: now,
        sentAt: now,
      })),
    });
    // Two runs at once cannot both take the last place.
    const runs = await Promise.all([sweepReminders(now), sweepReminders(now)]);
    expect(runs.some((r) => r.limitReached)).toBe(true);
    expect(mail).toHaveBeenCalledTimes(1);
    await sweepReminders(now);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(await db.outboxEmail.count({ where: { status: "PENDING" } })).toBe(1);
    const notices = await db.notification.findMany({ where: { userId: staff.id } });
    expect(new Set(notices.map((n) => n.title))).toEqual(new Set(["Daily email limit reached"]));
  });

  it("stops the run when the provider is down", async () => {
    await upcomingClass(5);
    mail.mockRejectedValue(new Error("timed out"));
    await sweepReminders();
    expect(mail).toHaveBeenCalledTimes(3);
  });

  it("gives up when the class begins, and reports what it tried in vain", async () => {
    const { startsAt } = await upcomingClass();
    await leaveOneWaiting();
    expect(await sweepReminders(new Date(startsAt.getTime() + MINUTE))).toMatchObject({
      sent: 0,
      notSent: 1,
    });
    expect(mail).toHaveBeenCalledTimes(1);
    expect((await outbox())[0]!.status).toBe("FAILED");
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("records mail the delivery guard kept back as held, not sent", async () => {
    await upcomingClass();
    mail.mockResolvedValue({ id: "held" });
    expect(await sweepReminders()).toMatchObject({ sent: 0, held: 1 });
    expect(await outbox()).toMatchObject([{ status: "HELD", sentAt: null, providerRef: null }]);
  });

  it("deletes rows after 30 days", async () => {
    await upcomingClass();
    await sweepReminders();
    expect(await purgeOutbox(fromNow(29 * 24 * HOUR))).toBe(0);
    expect(await purgeOutbox(fromNow(31 * 24 * HOUR))).toBe(1);
  });

  it("the database refuses an email that could be retried after Resend forgets its key", async () => {
    const user = await createUser();
    const dueAt = new Date();
    const refused = await db.outboxEmail
      .create({
        data: {
          kind: "live-class",
          aboutId: user.id,
          aboutAt: dueAt,
          userId: user.id,
          subject: "",
          text: "",
          dueAt,
          usefulUntil: new Date(dueAt.getTime() + 25 * HOUR),
          nextAttemptAt: dueAt,
        },
      })
      .catch((err: unknown) => err);
    expect(databaseMessage(refused)).toContain("outbox_emails_useful_within_a_day");
  });
});
