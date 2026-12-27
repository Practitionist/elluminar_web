import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/auth/block-account", () => ({ findAccount: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { lookupKind, orderNoOf } from "@/lib/auth/find-person";
import { errorWords, messageKind } from "@/lib/commerce/message-words";
import { certificateWords } from "@/lib/credentials/certificate-reasons";
import { NOTICE_KINDS } from "@/lib/notices/kinds";
import { asSentence, mayDecide, MENTOR_DECISION_CODES, mentorDecisionNotice } from "@/lib/learning/mentor-decisions";

describe("what staff typed to find a person", () => {
  it.each([
    ["#1042", "order"],
    [" 1042 ", "order"],
    ["ABCD-2345-WXYZ", "certificate"],
    ["abcd-2345-wxyz", "certificate"],
    ["0190b2c4-1111-7000-8000-000000000000", "id"],
    ["asha@example.test", "email"],
    ["1042a", "email"],
  ])("%s is an %s", (typed, kind) => expect(lookupKind(typed)).toBe(kind));

  it("takes no number that the database can't hold", () => {
    expect(orderNoOf("#7")).toBe(7);
    expect(orderNoOf("99999999999")).toBeNull();
    expect(orderNoOf("-7")).toBeNull();
  });
});

describe("the error of a payment message", () => {
  it("leaves out addresses, phone numbers and quoted values, and keeps what went wrong", () => {
    const text = errorWords(
      'Invalid call { name: "Asha Mehta", email: "asha@example.test" } for asha@example.test, +91 98765 43210 and 9876543210: unique constraint failed',
    );
    expect(text).not.toMatch(/Asha|asha|98765|43210/);
    expect(text).toContain("unique constraint failed");
  });
  it("keeps our own ids and amounts, and says when there is none", () => {
    const own = "captured amount does not match order 0190b2c4-1111-7000-8000-000000000000: paid 99901 INR, expected 99900 INR";
    expect(errorWords(`PERMANENT: ${own}`)).toBe(own);
    expect(errorWords(null)).toBe("No error was stored.");
    expect(errorWords(`${"x ".repeat(400)}the end`)).toMatch(/^….*the end$/);
  });
  it("has a word for every kind", () => {
    expect(messageKind("payment.dispute.created")).toContain("disputes");
    expect(messageKind("something.new")).toBe("Another message");
  });
});

describe("decisions about a mentor", () => {
  it("fit the state the mentor is in", () => {
    const from = (status: Parameters<typeof mayDecide>[0]) => MENTOR_DECISION_CODES.filter((d) => mayDecide(status, d));
    expect(from("APPLIED")).toEqual(["ACTIVE", "REFUSED"]);
    expect(from("ACTIVE")).toEqual(["PAUSED", "SUSPENDED"]);
    expect(from("PAUSED")).toEqual(["ACTIVE", "SUSPENDED"]);
    expect(from("SUSPENDED")).toEqual(["ACTIVE"]);
    expect(from("REFUSED")).toEqual(["IN_REVIEW"]);
    expect(from("EXITED")).toEqual([]);
  });
  it("say the reason, and that a pause ends no project", () => {
    expect(mentorDecisionNotice("APPLIED", "REFUSED", "Too little experience.").body).toContain("The reason: Too little experience. If");
    expect(mentorDecisionNotice("ACTIVE", "PAUSED", null).body).toContain("You keep the students you have");
    expect(mentorDecisionNotice("PAUSED", "ACTIVE", null).title).not.toContain("approved");
    expect(asSentence("Too little experience")).toBe("Too little experience.");
    expect(asSentence("Really?")).toBe("Really?");
  });
});

it("a certificate that was taken back is told at once, never in a browser message", () => {
  expect(NOTICE_KINDS.case).toMatchObject({ app: "always", email: "always", browser: null, quiet: "now" });
});

it("a certificate is taken back in exactly the words staff saw", () => {
  expect(certificateWords("PLAGIARISM", "Step 2 is a public repository.")).toBe(
    "The work, or a large part of it, was copied from somebody else. Step 2 is a public repository.",
  );
});
