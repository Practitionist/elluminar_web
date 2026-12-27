import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createMany: vi.fn(async ({ data }: { data: unknown[] }) => data.map(() => ({ id: "n" }))),
  /** Everybody asked about, staff or not, and nobody has switched anything off. */
  findPeople: vi.fn(async (query: { where: { id?: { in: string[] } } }) =>
    (query.where.id?.in ?? ["s1", "s2"]).map((id) => ({ id, noticePreferences: [] })),
  ),
}));
vi.mock("@/lib/db", () => ({
  db: { notification: { createManyAndReturn: mocks.createMany }, user: { findMany: mocks.findPeople } },
}));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));

import { db } from "@/lib/db";
import { DAILY_EMAIL_LIMIT, REMINDER_EMAILS, SHARES, SUMMARY_KIND } from "@/lib/email/outbox";
import { sharesOf } from "@/lib/email/shares";
import { noticeKey, notify, notifyOnce } from "@/lib/notices";
import { isOn, NOTICE_KINDS, type NoticeKind, patienceOf, reachesBanned, ruleOf } from "@/lib/notices/kinds";
import { unreadLabel } from "@/lib/notices/unread";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";

beforeEach(() => vi.clearAllMocks());

describe("a notice that is sent once", () => {
  it("has a key of its kind, its row, the Indian day and the stage, and none of its words", () => {
    const due = new Date("2027-01-10T00:30:00+05:30");
    expect(noticeKey("project-due", "run", due, "soon")).toBe("project-due:run:2027-01-10:soon");
  });

  it("leaves the check to the database", async () => {
    const row = { userId: "u", category: "PROJECT" as const, title: "T", dedupeKey: "k" };
    const notice = { ...row, kind: "due-soon" as const };
    expect(await notifyOnce([notice])).toBe(1);
    expect(mocks.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [row], skipDuplicates: true }));
    expect(await notifyOnce([])).toBe(0);
    expect(mocks.createMany).toHaveBeenCalledOnce();
  });

  it("goes to staff by kind and day, whatever it says", async () => {
    const now = new Date("2027-01-10T12:00:00Z");
    const say = (title: string) =>
      notifyStaffDaily("staff-waiting", { category: "MENTOR", title, body: "", actionUrl: "/admin" }, now);
    expect(await say("Old words")).toBe(2);
    await say("New words");
    const keys = mocks.createMany.mock.calls.map(([{ data }]) =>
      (data as Array<{ dedupeKey: string }>).map((n) => n.dedupeKey),
    );
    expect(keys).toEqual([Array(2).fill("staff-waiting:2027-01-10"), Array(2).fill("staff-waiting:2027-01-10")]);
    expect(JSON.stringify(mocks.findPeople.mock.calls)).not.toContain("words");
  });
});

const KINDS = Object.keys(NOTICE_KINDS) as NoticeKind[];

describe("the kinds of notice", () => {
  it("cannot all be switched off: changing this list needs the owner's yes", () => {
    const always = (channel: "APP" | "EMAIL") => KINDS.filter((kind) => ruleOf(kind, channel) === "always");
    expect(always("EMAIL")).toEqual([
      "sign-in",
      "payment",
      "result",
      "project-change",
      "cohort-change",
      "application",
      "invitation",
      "case",
      "staff",
    ]);
    expect(always("APP")).toEqual([
      "payment",
      "result",
      "review",
      "project-change",
      "class-change",
      "cohort-change",
      "due-soon",
      "application",
      "case",
      "mentor-work",
      "studio",
      "staff",
    ]);
  });

  it("reach a banned person only about their money and their complaints", () => {
    expect(KINDS.filter(reachesBanned)).toEqual(["payment", "case"]);
  });

  it.each(KINDS)("%s says why, wherever it cannot be switched off", (kind) => {
    const { why } = { why: undefined, ...NOTICE_KINDS[kind] };
    if ([ruleOf(kind, "APP"), ruleOf(kind, "EMAIL")].includes("always")) expect(why).toBeTruthy();
  });

  it.each([
    // rule, stored choice, agreed to marketing email, arrives
    ["always", undefined, false, true],
    ["always", false, false, true],
    ["choice", undefined, false, true],
    ["choice", true, false, true],
    ["choice", false, true, false],
    ["consent", undefined, false, false],
    ["consent", true, false, false],
    ["consent", undefined, true, true],
    ["opt-in", undefined, true, false],
    ["opt-in", true, false, true],
    [null, true, true, false],
  ] as const)("rule %s, stored %s, agreed %s: arrives %s", (rule, stored, agreed, arrives) => {
    expect(isOn(rule, { stored, agreed })).toBe(arrives);
  });

  it("are given to every reminder, and a project that is past its date cannot be switched off", () => {
    expect(Object.values(REMINDER_EMAILS).every(({ notice }) => ruleOf(notice, "EMAIL") !== null)).toBe(true);
    expect(ruleOf(REMINDER_EMAILS["project-past-due"].notice, "EMAIL")).toBe("always");
  });

  it("are required by the compiler", () => {
    const notice = { userId: "u", category: "PROJECT" as const, title: "T" };
    // Never run: `tsc` fails when one of these begins to compile.
    const wrong = () => [
      // @ts-expect-error a notice needs a kind
      notify(db, notice),
      // @ts-expect-error codes are sent by email only
      notify(db, { ...notice, kind: "sign-in" }),
      // @ts-expect-error a class that moved says when, because a near one does not wait at night
      notify(db, { ...notice, kind: "class-change" }),
    ];
    expect(wrong).toBeTypeOf("function");
  });

  it("cannot be passed by: one file writes notices, one sends email and one queues it", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
      (file) => /\.tsx?$/.test(file) && !file.startsWith("generated"),
    );
    const using = (pattern: RegExp) =>
      files.filter((file) => pattern.test(readFileSync(join("src", file), "utf8")));
    expect(using(/\bnotification\s*\.\s*(create|upsert)|\bnotifications:\s*\{\s*create/)).toEqual([
      "lib/notices/index.ts",
    ]);
    expect(using(/\bemails\s*\.\s*send\b|\bbatch\s*\.\s*send\b/)).toEqual(["lib/email/index.ts"]);
    expect(using(/\boutboxEmail\s*\.\s*(create|upsert)|\boutboxEmails:\s*\{\s*create/)).toEqual([
      "lib/email/outbox.ts",
    ]);
    expect(using(/\bbrowserMessage\s*\.\s*(create|upsert)/)).toEqual(["lib/browser-messages/outbox.ts"]);
    expect(using(/\bbrowserSubscription\s*\.\s*(create|upsert)/)).toEqual(["lib/browser-messages/devices.ts"]);
    expect(using(/from "web-push"/)).toEqual(["lib/browser-messages/push.ts"]);
    expect(using(/requestPermission/)).toEqual(["app/(learn)/account/notifications/browser-messages.tsx"]);
    expect(using(/\bnoticeSettings\s*\.\s*(create|upsert|update)/)).toEqual(["lib/notices/settings.ts"]);
    expect(using(/\bnoticePreference\s*\.\s*(create|upsert|update|delete)/)).toEqual([
      "lib/notices/choices.ts",
    ]);
  });
});

describe("the shares of the day's email", () => {
  it("leave room for mail that goes out at once, whatever kinds there are", () => {
    const [events, others, refunds, ...parts] = SHARES;
    for (const kind of [...Object.keys(REMINDER_EMAILS), SUMMARY_KIND]) {
      expect([events!, others!].filter((s) => s.kinds.includes(kind)), kind).toHaveLength(1);
    }
    expect(events!.limit + others!.limit).toBeLessThan(DAILY_EMAIL_LIMIT);
    // Refunds never take the last place of a result.
    expect(refunds!.limit).toBeLessThan(events!.limit);
    expect(refunds!.kinds.every((kind) => events!.kinds.includes(kind))).toBe(true);
    for (const part of parts) {
      expect(part.limit).toBeLessThan(others!.limit);
      expect(part.kinds.every((kind) => others!.kinds.includes(kind))).toBe(true);
    }
  });
});

describe("the shares for another email plan", () => {
  it("are today's for 100 a day", () => {
    expect(sharesOf(100)).toEqual({
      total: 100, reminders: 60, reserve: 40, events: 20, refunds: 15, cohort: 40, patient: 30,
      invitation: 15, chat: 15, review: 10, interest: 20, question: 10, courseNews: 10,
    });
  });

  it.each([20, 33, 101, 1_667, 50_000])("keep their proportions and leave no share empty: %i a day", (total) => {
    const today = sharesOf(100);
    const shares = sharesOf(total);
    expect(shares.reminders + shares.events).toBeLessThan(total);
    for (const [name, limit] of Object.entries(shares)) {
      expect(limit, name).toBeGreaterThan(0);
      expect(Math.abs(limit - (today[name as keyof typeof today] * total) / 100), name).toBeLessThan(1);
    }
  });
});

describe("email that is sent at once instead of through the outbox", () => {
  it("is of a kind that does not wait at night, or that its reader has just asked for", () => {
    const kinds = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.startsWith("generated") && file !== "lib/email/outbox.ts")
      .flatMap((file) => [
        ...readFileSync(join("src", file), "utf8").matchAll(/\bsendEmail\(\s*\{\s*(?:kind: "([\w-]+)"|kind\b)/g),
      ])
      .map(([, kind]) => kind);
    // `undefined` is the mail about a complaint, which passes its kind on.
    expect(new Set(kinds)).toEqual(new Set(["sign-in", "invitation", "payment", "case", "staff", undefined]));
    for (const kind of kinds) if (kind) expect(patienceOf(kind as NoticeKind, true), kind).toBe("now");
  });
});

describe("the number on the bell", () => {
  it.each([
    [1, "1"],
    [9, "9"],
    [10, "9+"],
  ])("%i reads %s", (count, label) => expect(unreadLabel(count)).toBe(label));
});
