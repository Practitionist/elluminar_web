import { describe, expect, it } from "vitest";

import { MENTOR_FEE_VARIABLES, readSeedCommercials } from "../../prisma/seeds/commercial";
import { isLocalHost, planSeed } from "../../prisma/seeds/guard";

const LOCAL = "postgresql://postgres:postgres@localhost:5432/elluminar_dev";
const REMOTE = "postgresql://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres";
const REMOTE_HOST = "aws-0-ap-south-1.pooler.supabase.com";
const REMOTE_TARGET = `postgres.ref@${REMOTE_HOST}:5432/postgres`;

describe("planSeed", () => {
  it("seeds demo data into a local database by default", () => {
    expect(planSeed({ DIRECT_URL: LOCAL })).toEqual({
      ok: true,
      scope: "demo",
      host: "localhost",
      target: "postgres@localhost:5432/elluminar_dev",
      remote: false,
    });
  });

  it("refuses a remote database without the override, naming the target to confirm", () => {
    const plan = planSeed({ DIRECT_URL: REMOTE });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toContain(`SEED_ALLOW_REMOTE_TARGET=${REMOTE_TARGET}`);
    expect(plan.reason).not.toContain("pw");
  });

  it("refuses an override that names only the shared pooler host, or a bare yes", () => {
    for (const override of [REMOTE_HOST, "other.example", "1"]) {
      expect(planSeed({ DIRECT_URL: REMOTE, SEED_ALLOW_REMOTE_TARGET: override }).ok).toBe(false);
    }
  });

  it("refuses an override for another project on the same pooler, port or database", () => {
    for (const override of [
      `postgres.other@${REMOTE_HOST}:5432/postgres`,
      `postgres.ref@${REMOTE_HOST}:6543/postgres`,
      `postgres.ref@${REMOTE_HOST}:5432/other`,
    ]) {
      expect(planSeed({ DIRECT_URL: REMOTE, SEED_ALLOW_REMOTE_TARGET: override }).ok).toBe(false);
    }
  });

  it("allows a remote database when the override names it, with reference data by default", () => {
    expect(planSeed({ DIRECT_URL: REMOTE, SEED_ALLOW_REMOTE_TARGET: REMOTE_TARGET })).toEqual({
      ok: true,
      scope: "reference",
      host: REMOTE_HOST,
      target: REMOTE_TARGET,
      remote: true,
    });
  });

  it("loads demo data into a remote database only when SEED_SCOPE=demo says so", () => {
    const plan = planSeed({
      DIRECT_URL: REMOTE,
      SEED_ALLOW_REMOTE_TARGET: REMOTE_TARGET,
      SEED_SCOPE: "demo",
    });
    expect(plan.ok && plan.scope).toBe("demo");
  });

  it("defaults the port and database the way Postgres does", () => {
    const plan = planSeed({
      DIRECT_URL: "postgresql://postgres.ref:pw@db.example.test",
      SEED_ALLOW_REMOTE_TARGET: "postgres.ref@db.example.test:5432/postgres.ref",
    });
    expect(plan.ok).toBe(true);
  });

  it("forces reference data when NODE_ENV is production", () => {
    const plan = planSeed({ DIRECT_URL: LOCAL, SEED_SCOPE: "demo", NODE_ENV: "production" });
    expect(plan.ok && plan.scope).toBe("reference");
  });

  it("refuses an unknown scope and a missing URL", () => {
    expect(planSeed({ DIRECT_URL: LOCAL, SEED_SCOPE: "everything" }).ok).toBe(false);
    expect(planSeed({}).ok).toBe(false);
    expect(planSeed({ DIRECT_URL: "not a url" }).ok).toBe(false);
  });
});

describe("isLocalHost", () => {
  it("knows loopback names and nothing that merely contains them", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]", "db.localhost"]) {
      expect(isLocalHost(host)).toBe(true);
    }
    for (const host of ["localhost.evil.test", "127.0.0.1.nip.io", REMOTE_HOST]) {
      expect(isLocalHost(host)).toBe(false);
    }
  });
});

describe("readSeedCommercials", () => {
  // Illustrative values only, not commercial terms.
  const ENV = {
    SEED_COMMISSION_BPS: "1111",
    SEED_PRO_COMMISSION_BPS: "777",
    ...Object.fromEntries(MENTOR_FEE_VARIABLES.map(({ name }, i) => [name, String(100 + i)])),
  };

  it("reads commissions as basis points and mentor fees as paise", () => {
    expect(readSeedCommercials(ENV)).toEqual({
      ok: true,
      values: {
        commissionBps: 1111,
        proCommissionBps: 777,
        mentorFees: MENTOR_FEE_VARIABLES.map(({ tier, reviewKind }, i) => ({
          tier,
          reviewKind,
          amountMinor: BigInt(100 + i),
        })),
        seller: null,
        gst: null,
      },
    });
  });

  it("asks for a defense fee on every tier but Sprint", () => {
    const withDefense = MENTOR_FEE_VARIABLES.filter((v) => v.reviewKind === "DEFENSE");
    expect(withDefense.map((v) => v.tier)).toEqual(["CAPSTONE", "FLAGSHIP"]);
  });

  const seller = {
    SEED_SELLER_LEGAL_NAME: "Test Supplier",
    SEED_SELLER_ADDRESS: "1 Test Street",
    SEED_SELLER_CIN: "U00000XX0000XXX000000",
    SEED_SELLER_EMAIL: "billing@example.test",
    SEED_SELLER_PHONE: "+91 00000 00000",
    SEED_SELLER_WEBSITE: "example.test",
  };

  it("takes the supplier's details whole or not at all, and leaves GST alone without a GSTIN", () => {
    const result = readSeedCommercials({ ...ENV, ...seller });
    expect(result.ok && result.values).toMatchObject({
      seller: { sellerLegalName: "Test Supplier", sellerCin: "U00000XX0000XXX000000" },
      gst: null,
    });
    const partial = readSeedCommercials({ ...ENV, ...seller, SEED_SELLER_ADDRESS: "" });
    expect(!partial.ok && partial.reason).toContain("SEED_SELLER_ADDRESS");
    expect(readSeedCommercials({ ...ENV, ...seller, SEED_SELLER_CIN: "123" }).ok).toBe(false);
  });

  it("switches GST on only with the details, a GSTIN and a service code; the GSTIN gives the state", () => {
    const gst = { SEED_SELLER_GSTIN: "29AAAAA0000A1Z5", SEED_SELLER_SAC_CODE: "999293" };
    const result = readSeedCommercials({ ...ENV, ...seller, ...gst });
    expect(result.ok && result.values.gst).toEqual({
      gstRegistered: true,
      sellerGstin: "29AAAAA0000A1Z5",
      sellerStateCode: "29",
      sellerSacCode: "999293",
    });
    expect(readSeedCommercials({ ...ENV, ...gst }).ok).toBe(false);
    for (const bad of [{ SEED_SELLER_GSTIN: "29" }, { SEED_SELLER_SAC_CODE: "" }]) {
      expect(readSeedCommercials({ ...ENV, ...seller, ...gst, ...bad }).ok).toBe(false);
    }
  });

  it("refuses a fee that is zero, negative or not whole paise", () => {
    for (const bad of ["0", "-5", "10.5", "1e3", "abc"]) {
      const result = readSeedCommercials({ ...ENV, SEED_MENTOR_FEE_SPRINT_FINAL_MINOR: bad });
      expect(result.ok, bad).toBe(false);
    }
  });

  it("fails fast, naming each missing variable and pointing at Notion", () => {
    const result = readSeedCommercials({
      ...ENV,
      SEED_COMMISSION_BPS: undefined,
      SEED_MENTOR_FEE_SPRINT_FINAL_MINOR: " ",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain("SEED_COMMISSION_BPS is not set");
    expect(result.reason).toContain("SEED_MENTOR_FEE_SPRINT_FINAL_MINOR is not set");
    expect(result.reason).toContain("Elluminar / Business Model & Pricing");
  });

  it("refuses values that are not whole basis points in range", () => {
    for (const bad of ["12.5", "-1", "10001", "ten", "1e3"]) {
      expect(readSeedCommercials({ ...ENV, SEED_COMMISSION_BPS: bad }).ok, bad).toBe(false);
    }
  });
});
