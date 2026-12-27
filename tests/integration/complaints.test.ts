import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  acknowledgeComplaint,
  closeAsSpam,
  closeComplaint,
  findComplaint,
  submitComplaint,
} from "@/actions/complaints";
import { followUpComplaints, purgeComplaints } from "@/lib/complaints/daily";
import { COPIES_PER_ADDRESS, COPIES_PER_DAY, URGENT_PER_DAY } from "@/lib/complaints/mail";
import { removeUnconfirmedAccount } from "@/lib/consent/remove-unconfirmed";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { tellStaffWhatWaits } from "@/lib/staff-work";

import { createUser } from "./support/fixtures";
import { actAs } from "./support/session";

const mail = vi.mocked(sendEmail);
const DAY = 86_400_000;

const form = {
  kind: "PURCHASE" as const,
  name: "Asha Rao",
  email: "Asha@Example.test",
  reference: "1042",
  text: "I paid twice for the same course.",
};

async function send(input: Partial<Parameters<typeof submitComplaint>[0]> = {}) {
  const result = await submitComplaint({ ...form, ...input });
  expect(result?.serverError).toBeUndefined();
  const { number } = result!.data!;
  return { ...result!.data!, row: await db.complaint.findUniqueOrThrow({ where: { number } }) };
}

const staff = async () => {
  const admin = await createUser({ role: "admin" });
  actAs(admin);
  return admin;
};

beforeEach(() => {
  mail.mockReset().mockResolvedValue({ id: "test" });
});

describe("sending a complaint", () => {
  it("gives a visitor a number and a copy at once, and tells staff", async () => {
    const admin = await createUser({ role: "admin" });
    const { number, copy, mailed, row } = await send();
    expect(number).toMatch(/^C-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    expect(mailed).toBe(true);
    expect(row).toMatchObject({ userId: null, email: "asha@example.test", status: "OPEN" });
    expect(row.copySentAt).not.toBeNull();
    expect(row.acknowledgeBy.getTime() - row.createdAt.getTime()).toBe(2 * DAY);
    expect(mail).toHaveBeenCalledTimes(1);
    const [message] = mail.mock.calls[0]!;
    expect(message.to).toBe("asha@example.test");
    // Nobody has proven this address, so it gets the number and nothing that was typed.
    expect(message.text).toContain(number);
    expect(JSON.stringify(message)).not.toMatch(/Asha Rao|1042|paid twice/);
    expect(copy).toContain(form.text);
    expect(await db.notification.count({ where: { userId: admin.id, category: "COMPLAINT" } })).toBe(1);
  });

  it("uses the proven address of someone signed in, whatever was typed", async () => {
    const user = await createUser();
    actAs(user);
    const { row, copy } = await send({ email: "victim@example.test" });
    expect(mail.mock.calls[0]![0]).toMatchObject({ to: user.email.toLowerCase() });
    expect(mail.mock.calls[0]![0].text).toContain(copy);
    expect(row).toMatchObject({ userId: user.id, email: user.email.toLowerCase() });
  });

  it("works before a person has confirmed their age, and does not keep their account", async () => {
    const user = await createUser();
    await db.user.update({ where: { id: user.id }, data: { adultConfirmedAt: null } });
    actAs({ ...user, adultConfirmedAt: null });
    const { row } = await send();
    await expect(removeUnconfirmedAccount(user.id)).resolves.toBe(true);
    expect(await db.complaint.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      userId: null,
    });
  });

  it("refuses a program that fills in the hidden field", async () => {
    const result = await submitComplaint({ ...form, leaveEmpty: "https://spam.test" });
    expect(result?.serverError).toBeTruthy();
    expect(await db.complaint.count()).toBe(0);
  });

  it("records every complaint, but cannot be used to flood somebody's mailbox", async () => {
    for (let i = 0; i < COPIES_PER_ADDRESS; i++) expect((await send()).mailed).toBe(true);
    const over = await send();
    expect(over.mailed).toBe(false);
    expect(over.copy).toContain(form.text);
    expect(mail).toHaveBeenCalledTimes(COPIES_PER_ADDRESS);
    expect(await db.complaint.count()).toBe(COPIES_PER_ADDRESS + 1);
  });

  it("keeps the limit when requests come together", async () => {
    const all = await Promise.all(Array.from({ length: COPIES_PER_ADDRESS + 4 }, () => send()));
    expect(all.filter((c) => c.mailed)).toHaveLength(COPIES_PER_ADDRESS);
    expect(mail).toHaveBeenCalledTimes(COPIES_PER_ADDRESS);
  });

  it("still gives the number when the email fails, and the daily job sends the copy", async () => {
    mail.mockRejectedValueOnce(new Error("provider down"));
    const { mailed, row } = await send();
    expect(mailed).toBe(false);
    expect(row.copySentAt).toBeNull();
    await expect(followUpComplaints(new Date())).resolves.toMatchObject({ complaintMailSent: 1 });
    await expect(followUpComplaints(new Date())).resolves.toMatchObject({ complaintMailSent: 0 });
  });

  it("emails the grievance officer at once when hours count, without what was written", async () => {
    await db.platformSettings.update({
      where: { id: 1 },
      data: { grievanceEmail: "officer@supplier.test" },
    });
    await send({ kind: "INTIMATE_OR_IMPERSONATION" });
    const urgent = mail.mock.calls.map(([m]) => m).find((m) => m.to === "officer@supplier.test");
    expect(urgent?.subject).toContain("Urgent");
    expect(urgent?.text).not.toContain(form.text);
    expect(urgent?.text).not.toContain("Asha");

    // The day's copies are used up; the urgent mail has places of its own, and its own end.
    const row = await db.complaint.findFirstOrThrow();
    const fill = (column: string, count: number) =>
      db.complaint.createMany({
        data: Array.from({ length: count }, (_, i) => ({
          number: `${column}-${i}`,
          kind: "OTHER" as const,
          name: "x",
          email: `x${i}@example.test`,
          text: "x",
          acknowledgeBy: row.acknowledgeBy,
          resolveBy: row.resolveBy,
          copySentAt: new Date(),
          [column]: new Date(),
        })),
      });
    await fill("copyClaimedAt", COPIES_PER_DAY);
    mail.mockClear();
    expect((await send({ kind: "LEGAL_ORDER" })).mailed).toBe(false);
    expect(mail.mock.calls.map(([m]) => m.to)).toEqual(["officer@supplier.test"]);
    await fill("urgentClaimedAt", URGENT_PER_DAY);
    mail.mockClear();
    await send({ kind: "LEGAL_ORDER" });
    expect(mail).not.toHaveBeenCalled();
  });

  it("tries an unproven address again for a day only, and answers before copies", async () => {
    mail.mockRejectedValue(new Error("provider down"));
    const [open, answered] = [await send(), await send()];
    await staff();
    await closeComplaint({ complaintId: answered.row.id, answer: "It is settled now." });
    mail.mockReset().mockResolvedValue({ id: "test" });
    await expect(followUpComplaints(new Date(Date.now() + 25 * 3_600_000))).resolves.toMatchObject({
      complaintMailSent: 1,
    });
    expect(mail.mock.calls[0]![0].subject).toContain(answered.number);
    expect(
      (await db.complaint.findUniqueOrThrow({ where: { id: open.row.id } })).copySentAt,
    ).toBeNull();
  });
});

describe("looking one up", () => {
  it("needs the number and the address", async () => {
    const { number } = await send();
    const found = await findComplaint({ number: number.toLowerCase(), email: "ASHA@example.test" });
    expect(found?.data).toMatchObject({ number, answer: null });
    expect(found?.data?.copy).toContain(form.text);
    const other = await findComplaint({ number, email: "someone@example.test" });
    expect(other?.data).toBeUndefined();
    expect(other?.serverError).toBeTruthy();
  });
});

describe("staff", () => {
  it("confirm, answer and close it once, each with an audit row that quotes nobody", async () => {
    const { row, number } = await send();
    const admin = await staff();
    expect((await acknowledgeComplaint({ complaintId: row.id }))?.data).toEqual({ mailed: true });
    expect((await acknowledgeComplaint({ complaintId: row.id }))?.serverError).toBeTruthy();
    const answer = "We have returned the second payment today.";
    const close = () => closeComplaint({ complaintId: row.id, answer });
    expect((await close())?.data).toEqual({ mailed: true });
    expect((await close())?.serverError).toBeTruthy();

    expect(await db.complaint.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: "CLOSED",
      answer,
      closedById: admin.id,
    });
    expect(mail.mock.calls.at(-1)![0].text).toContain(answer);
    const audit = await db.auditLog.findMany({
      where: { entityType: "Complaint", entityId: row.id },
      orderBy: { createdAt: "asc" },
      include: { changes: true },
    });
    expect(audit.map((a) => a.action)).toEqual(["complaint.acknowledged", "complaint.answered"]);
    expect(JSON.stringify(audit)).not.toMatch(/Asha|example\.test|second payment/);
    actAs(null);
    expect((await findComplaint({ number, email: form.email }))?.data).toMatchObject({ answer });
  });

  it("close what is no complaint without writing to anyone", async () => {
    const rows = [(await send()).row, (await send()).row];
    mail.mockClear();
    await staff();
    const close = () => closeAsSpam({ complaintIds: rows.map((r) => r.id) });
    expect((await close())?.data).toEqual({ closed: 2 });
    expect((await close())?.data).toEqual({ closed: 0 });
    expect(mail).not.toHaveBeenCalled();
    expect(await db.complaint.count({ where: { status: "SPAM" } })).toBe(2);
    expect(await db.auditLog.count({ where: { action: "complaint.closed_as_spam" } })).toBe(2);
  });

  it("are the only ones who can", async () => {
    const { row } = await send();
    actAs(await createUser());
    expect((await acknowledgeComplaint({ complaintId: row.id }))?.serverError).toBeTruthy();
    expect(
      (await closeAsSpam({ complaintIds: [row.id] }))?.serverError,
    ).toBeTruthy();
    expect((await db.complaint.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("OPEN");
  });
});

describe("the daily job", () => {
  it("reminds staff once a day while one waits, with its deadline", async () => {
    const admin = await createUser({ role: "admin" });
    await send();
    const now = new Date();
    await tellStaffWhatWaits(now);
    await tellStaffWhatWaits(now);
    const reminders = await db.notification.findMany({
      where: { userId: admin.id, title: { startsWith: "Waiting for our team" } },
    });
    expect(reminders.map((n) => n.body)).toEqual([expect.stringMatching(/^Complaints: 1, new: 1.*next deadline/)]);
  });

  it("deletes an answered complaint after 2 years and spam after 90 days, and nothing open", async () => {
    const [open, answered, spam] = [await send(), await send(), await send()];
    await staff();
    await closeComplaint({
      complaintId: answered.row.id,
      answer: "It is settled now.",
    });
    await closeAsSpam({ complaintIds: [spam.row.id] });
    const later = (days: number) => new Date(Date.now() + days * DAY);
    await expect(purgeComplaints(later(89))).resolves.toBe(0);
    await expect(purgeComplaints(later(91))).resolves.toBe(1);
    await expect(purgeComplaints(later(729))).resolves.toBe(0);
    await expect(purgeComplaints(later(731))).resolves.toBe(1);
    expect(await db.complaint.findMany({ select: { id: true } })).toEqual([{ id: open.row.id }]);
  });
});

describe("the database", () => {
  it("refuses a complaint whose status and facts disagree", async () => {
    const { row } = await send();
    const change = (data: object) => db.complaint.update({ where: { id: row.id }, data });
    await expect(change({ status: "CLOSED" })).rejects.toThrow();
    await expect(change({ status: "ACKNOWLEDGED" })).rejects.toThrow();
    await expect(change({ closedAt: new Date() })).rejects.toThrow();
    await expect(change({ email: "Asha@example.test" })).rejects.toThrow();
  });
});
