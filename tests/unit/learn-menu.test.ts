import { beforeEach, describe, expect, it, vi } from "vitest";

import { learnMenuFacts } from "@/lib/nav/learn-menu";

const found = vi.hoisted(() => ({ membership: null as object | null, program: null as object | null, thread: null as object | null }));

vi.mock("@/lib/db", () => ({
  db: {
    membership: { findFirst: async () => found.membership },
    programEnrollment: { findFirst: async () => found.program },
    discussionThread: { findFirst: async () => found.thread },
  },
}));

describe("the learning menu", () => {
  beforeEach(() => Object.assign(found, { membership: null, program: null, thread: null }));

  it("has no organisation entries and no community for someone who buys alone", async () => {
    expect(await learnMenuFacts("u1")).toEqual({ orgBenefits: false, programs: false, community: false });
  });

  it("has them for a member of an organisation, and the community once something is in it", async () => {
    Object.assign(found, { membership: {}, thread: {} });
    expect(await learnMenuFacts("u1")).toEqual({ orgBenefits: true, programs: true, community: true });
  });

  it("keeps the programs of someone who has left", async () => {
    found.program = {};
    expect(await learnMenuFacts("u1")).toMatchObject({ orgBenefits: false, programs: true });
  });
});
