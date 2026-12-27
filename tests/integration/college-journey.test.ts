import { afterEach, expect, it, vi } from "vitest";

// The environment is read when it is first imported. Same value as JOURNEY_CRON_SECRET.
vi.hoisted(() => {
  process.env.CRON_SECRET = "rehearsal-cron-secret";
});

import { updateProfile } from "@/actions/account";
import { decideAppeal, requestAppeal } from "@/actions/appeals";
import { saveBankDetails, saveBillingDetails, savePurchaseOrder } from "@/actions/billing";
import { adminCreateEnterpriseTenant } from "@/actions/enterprise-tenant";
import { recordKickoffOutcome, setKickoffLink } from "@/actions/kickoff";
import { markLessonProgress } from "@/actions/learning";
import { confirmLicenseValue, createLicense, recordLicensePayment } from "@/actions/license";
import { assignMentorToRun, rescheduleKickoff } from "@/actions/mentor";
import {
  addProgramItem,
  bulkEnrollSeats,
  setProgramStatus,
  upsertProgram,
  upsertProgramGroup,
} from "@/actions/program";
import { submitStep } from "@/actions/project-work";
import { issueContractProforma, sendContractProforma } from "@/actions/proforma";
import { requestReport } from "@/actions/reports";
import { importRoster, revokeSeat } from "@/actions/roster";
import { acceptInvitation, declineInvitation } from "@/actions/tenant";
import AcceptInvitationPage from "@/app/(auth)/accept-invitation/[id]/page";
import LearnOrgPage from "@/app/(learn)/learn/org/page";
import VerifyCodePage from "@/app/(marketing)/verify/[code]/page";
import LicensePage from "@/app/(org)/org/[tenantSlug]/licenses/[licenseId]/page";
import OverviewPage from "@/app/(org)/org/[tenantSlug]/page";
import ReportsPage from "@/app/(org)/org/[tenantSlug]/reports/page";
import RosterPage from "@/app/(org)/org/[tenantSlug]/roster/page";
import JoinKickoffPage from "@/app/join/kickoff/[id]/page";
import ProformaPage from "@/app/proformas/[proformaId]/page";
import { formatInvoiceNumber, indianFinancialYear } from "@/lib/commerce/invoice-number";
import { ORGANIZATION_NOTICE, ORGANIZATION_NOTICE_KEY } from "@/lib/consent/organization-notice";
import { db } from "@/lib/db";
import { activityLabel, type ProjectResult } from "@/lib/enterprise/organization-view";
import { formatIstDate } from "@/lib/ist";

import { unregisterSupplier, type TestUser } from "./support/fixtures";
import {
  assignMentor,
  checkBooks,
  COURSE_TITLE,
  dayAt,
  does,
  endJourney,
  eventually,
  giveFinalMarking,
  handIn,
  hireMentor,
  hireStaff,
  invitationToken,
  isRefused,
  join,
  JOURNEY_TIMEOUT_MS,
  liveUntil,
  mailTo,
  MEETING_LINK,
  openShop,
  PROJECT_TITLE,
  review,
  startJourney,
} from "./support/journey";
import { renderPage, tableRows, textOf } from "../support/render";
import { actAs } from "./support/session";

/**
 * A college from its contract to the end of its licence, over six weeks: 25 lines of a roster, two groups
 * of students (one with mentors, one still waiting for them), and what its administrators see of it all.
 * Everyone here is invented. The company is not registered for GST, as today.
 */

const SLUG = "riverside-college";
const AT = "@riverside.test";
/** The first ten get a mentor; the next ten wait for one; then who declines and who never answers. */
const NAMES = [
  "Aarav Shah", "Bhavna Pillai", "Chetan Kulkarni", "Diya Fernandes", "Eshan Gupta",
  "Farida Khan", "Gopal Reddy", "Harini Iyer", "Imran Sheikh", "Jaya Bose",
  "Kavya Menon", "Lokesh Yadav", "Madhuri Joshi", "Naveen Das", "Ojas Patil",
  "Pallavi Nair", "Qasim Ali", "Ritu Chawla", "Suresh Babu", "Asha Rao",
  "Uma Desai", "Vivek Jain",
];
const emailOf = (name: string) =>
  name === "Asha Rao" ? `asha_rao${AT}` : `${name.toLowerCase().replace(" ", ".")}${AT}`;
const ROSTER = [
  "email,name",
  ...NAMES.map((name) => `${emailOf(name)},${name}`),
  "not-an-address,Wrong One",
  "nikhil@riverside,Wrong Two",
  `KAVYA.MENON${AT.toUpperCase()},Kavya Menon`,
].join("\n");

/** Rows of a CSV file without its header. Only double quotes are special. */
const parseCsv = (csv: string) =>
  csv
    .split("\n")
    .slice(1)
    .map((line) =>
      [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(
        ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain ?? "",
      ),
    );

/** What no administrator may ever read: a fail, an appeal, a mark, or a time of day. */
const PRIVATE = /fail|did not pass|appeal|withdrawn|83%|71%|37%|\d{1,2}:\d{2}/i;

afterEach(endJourney);

it("a college, from the contract to the end of its licence", { timeout: JOURNEY_TIMEOUT_MS }, async () => {
  startJourney();
  await unregisterSupplier();
  const staff = await hireStaff();
  // Until a studio is paid for its part of a contract, a college buys only what is the platform's own.
  const shop = await openShop({ ofThePlatform: true });
  const mentors = [
    await hireMentor(staff, "Tanvi Mentor", "tanvi@mentors.test"),
    await hireMentor(staff, "Yusuf Mentor", "yusuf@mentors.test"),
  ] as const;
  const secondMarker = await hireMentor(staff, "Zara Mentor", "zara@mentors.test");
  const params = Promise.resolve({ tenantSlug: SLUG });

  // ── Day 1: the college, its programme and its licence ──────────
  await does(staff, "create the college", () =>
    adminCreateEnterpriseTenant({
      name: "Riverside College",
      slug: SLUG,
      type: "COLLEGE",
      primaryAdminEmail: `principal${AT}`,
    }),
  );
  const admin = await join("Meera Principal", `principal${AT}`);
  const entered = await does(admin, "take over the college", () =>
    acceptInvitation({ token: invitationToken(admin.email), notice: ORGANIZATION_NOTICE_KEY }),
  );
  expect(entered.destination).toBe(`/org/${SLUG}`);

  const { programId } = await does(admin, "create a programme", () =>
    upsertProgram({ tenantSlug: SLUG, title: "Backend Foundations", slug: "backend-foundations" }),
  );
  const addItem = (item: { itemType: "COURSE"; courseId: string } | { itemType: "PROJECT"; projectId: string }) => () =>
    addProgramItem({ tenantSlug: SLUG, programId, ...item });
  await does(admin, "add the course", addItem({ itemType: "COURSE", courseId: shop.course.id }));
  await does(admin, "add the project", addItem({ itemType: "PROJECT", projectId: shop.projectId }));
  await does(admin, "open the programme", () =>
    setProgramStatus({ tenantSlug: SLUG, programId, status: "ACTIVE" }),
  );
  await does(admin, "make a group", () =>
    upsertProgramGroup({ tenantSlug: SLUG, programId, name: "January group", capacity: 25 }),
  );
  const { licenseId } = await does(admin, "ask for a licence", () =>
    createLicense({
      tenantSlug: SLUG,
      kind: "PROGRAM",
      programId,
      seats: 25,
      startsAt: dayAt(1, 0),
      endsAt: dayAt(40, 23, 59),
      contractValueRupees: 50_000,
    }),
  );
  const importIt = () => importRoster({ tenantSlug: SLUG, licenseId, csv: ROSTER, allAdults: true });
  expect(await isRefused(admin, "a roster before the licence is paid", importIt)).toContain("isn't active yet");

  const confirmed = await does(staff, "confirm the value", () =>
    confirmLicenseValue({ licenseId, valueRupees: 50_000 }),
  );
  expect(confirmed.activated).toBe(false);

  // The college cannot pay without a paper to pay against. Nothing on it is guessed.
  const payBy = dayAt(20, 23, 59);
  const issue = (replacesId: string | null) => () => issueContractProforma({ licenseId, dueAt: payBy, replacesId });
  expect(await isRefused(staff, "a proforma without our bank account", issue(null))).toContain("bank details are not set");
  await does(staff, "enter our bank account", () =>
    saveBankDetails({
      bankAccountName: "Test Supplier",
      bankName: "Test Bank, Test City",
      bankAccountNumber: "000000000000",
      bankIfsc: "TEST0000000",
    }),
  );
  // Nobody can change the account and ask for money in one go.
  expect(await isRefused(staff, "a proforma on the day of the new account", issue(null))).toContain("For safety");
  expect(mailTo(staff.email).at(-1)!.text).toContain("ending in …0000");

  // ── Day 2: the request for payment and the money ─────────────────
  await liveUntil(2);
  expect(await isRefused(staff, "a proforma to nobody in particular", issue(null))).toContain("legal name and address");
  await does(admin, "enter the college's billing details", () =>
    saveBillingDetails({
      tenantSlug: SLUG,
      legalName: "Riverside Education Trust",
      billingAddress: "2 College Road\nRiverside 000000",
      stateCode: "27",
      gstin: "",
      billingEmail: `accounts${AT}`,
    }),
  );
  const first = await does(staff, "issue the proforma", issue(null));
  await does(admin, "add the college's order number", () =>
    savePurchaseOrder({ tenantSlug: SLUG, licenseId, purchaseOrderRef: "RET/26/118" }),
  );
  const second = await does(staff, "issue it again with the order number", issue(first.proformaId));
  const proNumber = (n: number) => formatInvoiceNumber("PRO", indianFinancialYear(new Date()), n);
  expect([first.number, second.number]).toEqual([proNumber(1), proNumber(2)]);
  await does(staff, "email it", () => sendContractProforma({ proformaId: second.proformaId }));
  expect(mailTo(`accounts${AT}`).map((m) => m.subject)).toEqual([
    `Proforma invoice ${second.number} from Test Supplier`,
  ]);
  const paper = async (proformaId: string) =>
    textOf(await renderPage(ProformaPage({ params: Promise.resolve({ proformaId }) })));
  actAs(admin);
  const proforma = await paper(second.proformaId);
  for (const line of [
    "Not a tax invoice. This is not a receipt.",
    "Riverside Education Trust",
    "RET/26/118",
    "Programme “Backend Foundations” for 25 students",
    "₹50,000",
    "000000000000",
  ]) {
    expect(proforma).toContain(line);
  }
  expect(await paper(first.proformaId)).toContain(`replaced by ${second.number}`);
  // Asking for money is no sale, and opens nothing.
  expect(await db.invoice.count()).toBe(0);
  expect(await db.ledgerTransaction.count()).toBe(0);
  expect(await isRefused(admin, "a roster on the strength of a proforma", importIt)).toContain("isn't active yet");

  const pay = (amountRupees: number, reference: string, taxDeductedRupees = 0) => () =>
    recordLicensePayment({ licenseId, amountRupees, taxDeductedRupees, reference });
  expect((await does(staff, "record a part payment", pay(20_000, "UTR-0001"))).activated).toBe(false);
  expect(await isRefused(staff, "the same transfer twice", pay(20_000, "UTR-0001"))).toContain("already been recorded");
  // The college keeps back 3,000 as income tax and transfers the rest.
  expect(await (actAs(admin), paper(second.proformaId))).toContain("Left to pay today: ₹30,000");
  expect((await does(staff, "record the rest", pay(27_000, "UTR-0002", 3_000))).activated).toBe(true);
  const settledPaper = await (actAs(admin), paper(second.proformaId));
  expect(settledPaper).toContain("Paid in full");
  expect(settledPaper).not.toContain("000000000000");
  expect(await checkBooks("the contract is paid")).toEqual({ captured: 4_700_000n, refunded: 0n, fees: 0 });
  expect(await db.invoice.findMany({ orderBy: { number: "asc" } })).toMatchObject(
    [2_000_000n, 3_000_000n].map((totalMinor) => ({
      kind: "INVOICE",
      totalMinor,
      buyerName: "Riverside Education Trust",
      buyerAddress: "2 College Road\nRiverside 000000\nMaharashtra",
      purchaseOrderRef: "RET/26/118",
    })),
  );

  actAs(admin);
  const licencePage = textOf(
    await renderPage(LicensePage({ params: Promise.resolve({ tenantSlug: SLUG, licenseId }) })),
  );
  for (const { number } of await db.invoice.findMany()) expect(licencePage).toContain(number);
  expect(
    await isRefused(admin, "one more course after the deal", addItem({ itemType: "COURSE", courseId: shop.freeCourse.id })),
  ).toContain("licensed");

  // ── Still day 2: the roster ──────────────────────────────────────
  // One student has an account already. A stranger's address differs from Asha's by one sign, and an
  // underscore matches any sign in a careless database query.
  const early = await join("Bhavna Pillai", emailOf("Bhavna Pillai"));
  const stranger = await join("Asha X Rao", `ashaxrao${AT}`);

  const imported = await does(admin, "import the roster", importIt);
  expect({ ...imported, rejected: imported.rejected.map((r) => r.reason) }).toEqual({
    invited: 22,
    alreadySeated: 0,
    rejected: ["Invalid email", "Invalid email", "Duplicate in file"],
  });
  await eventually("every invitation is mailed", () =>
    NAMES.every((name) => mailTo(emailOf(name)).some((m) => m.text?.includes("/accept-invitation/"))),
  );
  const again = await does(admin, "import the same file again", importIt);
  expect(again).toMatchObject({ invited: 0, alreadySeated: 22 });
  // The account that was there before got a seat to accept, not access.
  expect(await db.licenseSeat.count({ where: { userId: early.id } })).toBe(0);

  // ── That evening: they read, and answer ─────────────────────────────────
  await liveUntil(2, 18);
  const answer = (email: string) => ({ token: invitationToken(email), notice: ORGANIZATION_NOTICE_KEY });
  expect(
    await isRefused(stranger, "Asha's invitation", () => acceptInvitation(answer(emailOf("Asha Rao")))),
  ).toContain("different email address");

  actAs(early);
  const invitationPage = textOf(
    await renderPage(
      AcceptInvitationPage({
        params: Promise.resolve({ id: invitationToken(early.email) }),
        searchParams: Promise.resolve({}),
      }),
    ),
  );
  for (const line of [...ORGANIZATION_NOTICE.sees, ...ORGANIZATION_NOTICE.hidden]) {
    expect(invitationPage).toContain(line);
  }

  const students: TestUser[] = [];
  for (const name of NAMES.slice(0, 20)) {
    const student = name === early.name ? early : await join(name, emailOf(name));
    const { destination } = await does(student, "accept", () => acceptInvitation(answer(student.email)));
    expect(destination).toBe("/learn/org");
    students.push(student);
  }
  const decliner = await join("Uma Desai", emailOf("Uma Desai"));
  await does(decliner, "decline", () => declineInvitation(answer(decliner.email)));
  const silent = emailOf("Vivek Jain");

  expect(await db.licenseSeat.count({ where: { licenseId, status: "ACTIVATED" } })).toBe(20);
  expect(await db.licenseSeat.count({ where: { userId: stranger.id } })).toBe(0);
  expect(
    await db.consentRecord.groupBy({
      by: ["decision"],
      where: { purpose: "ORGANIZATION_ACCESS" },
      orderBy: { decision: "asc" },
      _count: true,
    }),
  ).toEqual(expect.arrayContaining([
    { decision: "GRANTED", _count: 21 }, // with the principal
    { decision: "DECLINED", _count: 1 },
  ]));
  actAs(students[0]!);
  expect(textOf(await renderPage(LearnOrgPage()))).toContain("Riverside College — Backend Foundations your seat is active");

  const group = await db.programGroup.findFirstOrThrow({ where: { programId } });
  const seats = await db.licenseSeat.findMany({ where: { licenseId, status: "ACTIVATED" } });
  const enrolled = await does(admin, "enrol everyone with a seat", () =>
    bulkEnrollSeats({ tenantSlug: SLUG, programGroupId: group.id, seatIds: seats.map((s) => s.id) }),
  );
  expect(enrolled).toEqual({ enrolled: 20, comingSoon: [], runsUsedUp: [] });

  // ── The ten with a mentor ────────────────────────────────────────
  const [passA, passB, passC, wins, loses, fails, lateMentor, lateStudent, leaver, unfinished] = students as [
    TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser,
  ];
  const withMentor = students.slice(0, 10);
  const runs = new Map(
    (await db.projectRun.findMany()).map((run) => [run.userId, run.id] as const),
  );
  expect(runs.size).toBe(20);
  const runOf = (student: TestUser) => runs.get(student.id)!;
  const mentorOf = (student: TestUser) => mentors[withMentor.indexOf(student) % 2]!;
  /** Half an hour apart on day 5, from eleven o'clock. */
  const kickoffOf = (student: TestUser) => dayAt(5, 11, withMentor.indexOf(student) * 30);

  for (const [i, student] of withMentor.entries()) {
    await assignMentor(staff, runOf(student), mentorOf(student), kickoffOf(student), i < 5 ? MEETING_LINK : undefined);
    if (i < 5) continue;
    await does(mentorOf(student).user, "add a meeting link", () =>
      setKickoffLink({ projectRunId: runOf(student), joinUrl: MEETING_LINK }),
    );
  }
  expect(
    await isRefused(staff, "a sixth project for one mentor", () =>
      assignMentorToRun({
        projectRunId: runOf(students[10]!),
        mentorProfileId: mentors[0].profileId,
        kickoffAt: dayAt(5),
      }),
    ),
  ).toContain("at capacity");

  // ── Day 5: the kickoffs ──────────────────────────────────────────
  await liveUntil(5, 11);
  const reminder = mailTo(passA.email).at(-1)!;
  expect(reminder.subject).toContain("Project kickoff");
  expect(reminder.text).toContain(`/learn/projects/${runOf(passA)}`);
  expect(reminder.text).not.toContain(MEETING_LINK);
  actAs(passA);
  await expect(JoinKickoffPage({ params: Promise.resolve({ id: runOf(passA) }) })).rejects.toThrow(
    `REDIRECT:${MEETING_LINK}`,
  );

  await liveUntil(5, 17);
  const report = (by: TestUser, student: TestUser, outcome: "HELD" | "MENTOR_ABSENT" | "STUDENT_ABSENT") =>
    does(by, `report the kickoff: ${outcome}`, () =>
      recordKickoffOutcome({ projectRunId: runOf(student), outcome }),
    );
  const dueAt = async (student: TestUser) =>
    (await db.projectRun.findUniqueOrThrow({ where: { id: runOf(student) } })).dueAt!.getTime();
  const dueBefore = { lateMentor: await dueAt(lateMentor), lateStudent: await dueAt(lateStudent) };
  for (const student of withMentor) {
    if (student === lateMentor) await report(staff, student, "MENTOR_ABSENT");
    else await report(mentorOf(student).user, student, student === lateStudent ? "STUDENT_ABSENT" : "HELD");
  }
  expect(
    await isRefused(lateMentor, "work before the new kickoff", () =>
      submitStep({ projectRunId: runOf(lateMentor), projectStepId: shop.reviewedStepId, notes: "Early." }),
    ),
  ).toContain("once a new kickoff has been held");
  const twoDaysLater = new Date(kickoffOf(lateMentor).getTime() + 2 * 86_400_000);
  await does(staff, "set the kickoff that the mentor missed again", () =>
    rescheduleKickoff({ projectRunId: runOf(lateMentor), kickoffAt: twoDaysLater }),
  );
  await does(mentorOf(lateStudent).user, "give the student a second call", () =>
    rescheduleKickoff({ projectRunId: runOf(lateStudent), kickoffAt: dayAt(6, 16) }),
  );
  // The student who waited gets the two days back; the one who did not come gets none.
  expect(await dueAt(lateMentor)).toBe(dueBefore.lateMentor + 2 * 86_400_000);
  expect(await dueAt(lateStudent)).toBe(dueBefore.lateStudent);

  // ── Days 6 to 10: the work, a first review, changes, and the final marking ──
  await liveUntil(6);
  const onTime = withMentor.filter((s) => s !== lateMentor && s !== lateStudent);
  for (const student of onTime) {
    expect((await handIn(student, runOf(student), shop.reviewedStepId)).inReview).toBe(true);
  }
  await liveUntil(7);
  for (const student of onTime) await review(mentorOf(student), runOf(student), "CHANGES_REQUESTED");
  await report(mentorOf(lateStudent).user, lateStudent, "HELD");
  await liveUntil(7, 18);
  await report(mentorOf(lateMentor).user, lateMentor, "HELD");

  await liveUntil(8);
  const finished = [passA, passB, passC, wins, loses, fails];
  for (const student of finished) {
    // The second review of the two is kept for the final marking, so this opens none.
    expect((await handIn(student, runOf(student), shop.reviewedStepId)).inReview).toBe(false);
    await handIn(student, runOf(student), shop.selfCheckStepId);
  }
  for (const student of [lateMentor, lateStudent]) {
    await handIn(student, runOf(student), shop.reviewedStepId);
    await review(mentorOf(student), runOf(student), "APPROVED");
    await handIn(student, runOf(student), shop.selfCheckStepId);
  }
  const finishLesson = (student: TestUser, lessonId: string) => () =>
    markLessonProgress({ courseId: shop.course.id, lessonId, status: "COMPLETED" });
  const [firstLesson, secondLesson] = shop.course.lessonIds as [string, string];
  const wholeCourse = [passA, passB, lateMentor, students[10]!];
  for (const student of [...wholeCourse, passC]) {
    await does(student, "finish a lesson", finishLesson(student, firstLesson));
  }
  for (const student of wholeCourse) {
    await does(student, "finish the course", finishLesson(student, secondLesson));
  }

  await liveUntil(9);
  for (const student of [passA, passB, passC, lateMentor, lateStudent]) {
    await giveFinalMarking(mentorOf(student), runOf(student), "PASS", 83);
  }
  for (const student of [wins, loses, fails]) {
    await giveFinalMarking(mentorOf(student), runOf(student), "FAIL", 37);
  }
  await checkBooks("the final markings");

  // ── What the administrators see, compared with what happened ─────
  const names = new Map(students.map((s) => [s.email, s.name]));
  /** Requests a file as the page does, waits for it and returns its rows. */
  const download = async (kind: "COMPLETION" | "ENGAGEMENT") => {
    const { reportId } = await does(admin, `request the ${kind} file`, () =>
      requestReport({ tenantSlug: SLUG, kind }),
    );
    const file = () => db.reportExport.findUniqueOrThrow({ where: { id: reportId } });
    await eventually("the file is ready", async () => (await file()).status === "READY");
    const csv = (await file()).inlineCsv!;
    expect(csv).not.toMatch(PRIVATE);
    return parseCsv(csv);
  };
  const percentOf = (student: TestUser) =>
    wholeCourse.includes(student) ? 100 : student === passC ? 50 : 0;

  /** Every project result must be the one given, and `rest` for everyone else, in the file and on the page. */
  const checkReports = async (given: Array<[ProjectResult, TestUser[]]>, rest: ProjectResult) => {
    const expected = new Map(students.map((s) => [s.email, rest]));
    for (const [result, people] of given) for (const { email } of people) expected.set(email, result);

    const completion = await download("COMPLETION");
    const records = await db.programEnrollment.findMany({ include: { user: true } });
    const wanted = students.map((student) => {
      const record = records.find((r) => r.userId === student.id)!;
      const percent = percentOf(student);
      return [
        student.name,
        student.email,
        "Backend Foundations",
        "January group",
        [passA, passB, lateMentor].includes(student) ? "COMPLETED" : "IN_PROGRESS",
        record.completedAt ? formatIstDate(record.completedAt) : "",
        `${COURSE_TITLE}: ${percent === 100 ? "completed" : `${percent}%`} | ${PROJECT_TITLE}: ${expected.get(student.email)}`,
      ];
    });
    const byEmail = (a: string[], b: string[]) => a[1]!.localeCompare(b[1]!);
    expect(completion.sort(byEmail)).toEqual(wanted.sort(byEmail));
    expect(records.filter((r) => r.completedAt)).toHaveLength(3);

    actAs(admin);
    const seated = await db.licenseSeat.findMany({ where: { licenseId, status: "ACTIVATED" } });
    const rows = tableRows(await renderPage(ReportsPage({ params })));
    expect(rows.flat().join(" ")).not.toMatch(PRIVATE);
    expect(rows.map(([name, , project]) => `${name}: ${project!.replace(/^\S+ /, "")}`).sort()).toEqual(
      students
        .filter((s) => seated.some((seat) => seat.userId === s.id))
        .map((s) => `${names.get(s.email)}: ${expected.get(s.email)}`)
        .sort(),
    );
  };

  await liveUntil(10);
  const passed = [passA, passB, passC, lateMentor, lateStudent];
  const open: ProjectResult = "in progress";
  // While a fail can be appealed it looks like any other project in progress.
  await checkReports([["passed", passed], [open, [wins, loses, fails, leaver, unfinished]]], "not started");

  // ── Days 10 to 12: two appeals ───────────────────────────────────
  for (const student of [wins, loses]) {
    await does(student, "appeal", () =>
      requestAppeal({
        projectRunId: runOf(student),
        reason: "The load test is in the repository; it was not looked at.",
      }),
    );
  }
  await liveUntil(11);
  const appealOf = async (student: TestUser) =>
    (
      await db.verdictAppeal.findFirstOrThrow({
        where: { projectReview: { projectRunId: runOf(student) } },
      })
    ).id;
  const accept = async (mentorProfileId: string) => {
    const appealId = await appealOf(wins);
    return () => decideAppeal({ appealId, decision: "ACCEPTED", mentorProfileId });
  };
  expect(
    await isRefused(staff, "the same mentor again", await accept(mentorOf(wins).profileId)),
  ).toContain("under appeal");
  await does(staff, "accept an appeal", await accept(secondMarker.profileId));
  const declined = await appealOf(loses);
  await does(staff, "decline an appeal", () =>
    decideAppeal({
      appealId: declined,
      decision: "DECLINED",
      note: "We ran the load test again and the service stopped answering.",
    }),
  );
  await liveUntil(12);
  await giveFinalMarking(secondMarker, runOf(wins), "PASS", 71);
  passed.push(wins);

  // ── Day 13: one leaves, and the seat of the one who declined is given up ──
  await liveUntil(13);
  const seatOf = (email: string) =>
    db.licenseSeat.findFirstOrThrow({ where: { licenseId, inviteEmail: email } });
  for (const email of [leaver.email, decliner.email]) {
    const { id } = await seatOf(email);
    await does(admin, "end a seat", () => revokeSeat({ tenantSlug: SLUG, seatId: id }));
  }
  await does(leaver, "change their name afterwards", () =>
    updateProfile({ name: "Imran S Qureshi", phone: "" }),
  );
  actAs(admin);
  expect(textOf(await renderPage(OverviewPage({ params })))).toContain("20 / 25");
  const roster = textOf(await renderPage(RosterPage({ params })));
  expect(roster).toContain("20 / 25 seats");
  expect(roster).not.toMatch(/Qureshi|fail/i);

  // Two reminders to the one who never answered, none to the one who declined.
  const reminders = (email: string) => mailTo(email).filter((m) => m.subject.startsWith("Reminder:"));
  expect(reminders(silent)).toHaveLength(2);
  expect(reminders(decliner.email)).toHaveLength(0);

  // ── Day 14: the leaver keeps the old name in the file and is off the page ──
  await liveUntil(14);
  await checkReports(
    [["passed", passed], [open, [fails, unfinished]], ["not completed", [loses, leaver]]],
    "not started",
  );
  const engagement = await download("ENGAGEMENT");
  const activity = await db.enrollment.findMany({
    where: { courseId: shop.course.id },
    include: { user: true },
  });
  expect(engagement.map((row) => row.join(";")).sort()).toEqual(
    students
      .map((student) => {
        const left = student === leaver;
        const { lastActivityAt } = activity.find((e) => e.userId === student.id)!;
        const percent = percentOf(student);
        return [
          student.name,
          student.email,
          COURSE_TITLE,
          "PROGRAM",
          percent,
          left ? "not active" : activityLabel(lastActivityAt),
          left ? "ENDED" : percent === 100 ? "COMPLETED" : "ACTIVE",
        ].join(";");
      })
      .sort(),
  );
  expect(engagement.filter((row) => row[5] === "active this week")).toHaveLength(5);

  // ── Day 25: the time to appeal is over ───────────────────────────
  await liveUntil(25);
  await checkReports(
    [["passed", passed], [open, [unfinished]], ["not completed", [loses, leaver, fails]]],
    "not started",
  );
  // The deadline was day 19. The student was told before it and after it.
  const told = await db.notification.findMany({ where: { userId: unfinished.id, category: "PROJECT" } });
  expect(told.map((n) => n.title)).toEqual(
    expect.arrayContaining([
      "Your project is due soon",
      "Your project is due tomorrow",
      "Your project is past its due date",
    ]),
  );

  // ── Day 41: the licence ended last night ─────────────────────────
  await liveUntil(41);
  expect((await db.license.findUniqueOrThrow({ where: { id: licenseId } })).status).toBe("EXPIRED");
  // Everything that was not passed reads the same, so nobody stands out as having failed.
  await checkReports([["passed", passed]], "not completed");
  expect(
    await isRefused(unfinished, "work after the licence", () =>
      submitStep({ projectRunId: runOf(unfinished), projectStepId: shop.reviewedStepId, notes: "Late." }),
    ),
  ).toContain("isn't accepting");
  expect(await isRefused(passC, "a lesson after the licence", finishLesson(passC, secondLesson))).toContain(
    "not enrolled",
  );

  // What was earned stays, and anyone can check it.
  const credentials = await db.credential.findMany({ where: { revokedAt: null } });
  const count = (kind: string) => credentials.filter((c) => c.kind === kind).length;
  expect({ PROJECT: count("PROJECT"), PROGRAM: count("PROGRAM"), COURSE: count("COURSE") }).toEqual({
    PROJECT: 6,
    PROGRAM: 3,
    COURSE: 4,
  });
  actAs(null);
  for (const { verificationCode, holderName } of credentials) {
    const page = textOf(
      await renderPage(VerifyCodePage({ params: Promise.resolve({ code: verificationCode }) })),
    );
    expect(page).toContain("Valid credential");
    expect(page).toContain(holderName);
    expect(page).not.toMatch(/fail|appeal/i);
  }

  // Two for each of the eight who were marked, one more for the appeal, one each for the two who stopped.
  expect(await checkBooks("the licence has ended")).toEqual({
    captured: 4_700_000n,
    refunded: 0n,
    fees: 19,
  });
});
