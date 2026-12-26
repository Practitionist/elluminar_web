/**
 * Commercial and legal values the seed writes to `PlatformSettings` and `MentorFeeRate`.
 *
 * They come from the environment, never from git: the numbers live in Notion
 * (Elluminar / Business Model & Pricing). A missing or malformed value stops the
 * seed before it connects. Pure, so it is unit-tested (`tests/unit/seed-guard.test.ts`).
 */

type FeeRate = {
  tier: "SPRINT" | "CAPSTONE" | "FLAGSHIP";
  reviewKind: "MENTOR_CHECKPOINT" | "MENTOR_FINAL" | "DEFENSE";
  amountMinor: bigint;
};

export type SeedCommercials = {
  commissionBps: number;
  proCommissionBps: number;
  /** What a mentor earns per completed review, in paise. */
  mentorFees: FeeRate[];
  /** The platform's GST registration. Null leaves what the database has; without one no tax invoice is issued. */
  seller: { sellerLegalName: string; sellerGstin: string; sellerStateCode: string } | null;
};

export type SeedCommercialsResult =
  { ok: true; values: SeedCommercials } | { ok: false; reason: string };

const BPS_VARIABLES = {
  commissionBps: "SEED_COMMISSION_BPS",
  proCommissionBps: "SEED_PRO_COMMISSION_BPS",
} as const;

/** One per review a tier can have. A Sprint has no live defense, so it has no defense fee. */
export const MENTOR_FEE_VARIABLES = [
  {
    name: "SEED_MENTOR_FEE_SPRINT_CHECKPOINT_MINOR",
    tier: "SPRINT",
    reviewKind: "MENTOR_CHECKPOINT",
  },
  { name: "SEED_MENTOR_FEE_SPRINT_FINAL_MINOR", tier: "SPRINT", reviewKind: "MENTOR_FINAL" },
  {
    name: "SEED_MENTOR_FEE_CAPSTONE_CHECKPOINT_MINOR",
    tier: "CAPSTONE",
    reviewKind: "MENTOR_CHECKPOINT",
  },
  { name: "SEED_MENTOR_FEE_CAPSTONE_FINAL_MINOR", tier: "CAPSTONE", reviewKind: "MENTOR_FINAL" },
  { name: "SEED_MENTOR_FEE_CAPSTONE_DEFENSE_MINOR", tier: "CAPSTONE", reviewKind: "DEFENSE" },
  {
    name: "SEED_MENTOR_FEE_FLAGSHIP_CHECKPOINT_MINOR",
    tier: "FLAGSHIP",
    reviewKind: "MENTOR_CHECKPOINT",
  },
  { name: "SEED_MENTOR_FEE_FLAGSHIP_FINAL_MINOR", tier: "FLAGSHIP", reviewKind: "MENTOR_FINAL" },
  { name: "SEED_MENTOR_FEE_FLAGSHIP_DEFENSE_MINOR", tier: "FLAGSHIP", reviewKind: "DEFENSE" },
] as const;

export function readSeedCommercials(
  env: Record<string, string | undefined>,
): SeedCommercialsResult {
  const problems: string[] = [];

  const readBps = (name: string) => {
    const raw = env[name]?.trim();
    if (!raw) problems.push(`${name} is not set`);
    else if (!/^\d{1,5}$/.test(raw) || Number(raw) > 10_000) {
      problems.push(`${name} must be whole basis points from 0 to 10000`);
    } else return Number(raw);
    return 0;
  };
  const readPaise = (name: string) => {
    const raw = env[name]?.trim();
    if (!raw) problems.push(`${name} is not set`);
    // A zero fee would be unpaid work that looks configured.
    else if (!/^[1-9]\d{0,11}$/.test(raw)) {
      problems.push(`${name} must be a whole number of paise above zero`);
    } else return BigInt(raw);
    return 0n;
  };

  const values: SeedCommercials = {
    commissionBps: readBps(BPS_VARIABLES.commissionBps),
    proCommissionBps: readBps(BPS_VARIABLES.proCommissionBps),
    mentorFees: MENTOR_FEE_VARIABLES.map(({ name, tier, reviewKind }) => ({
      tier,
      reviewKind,
      amountMinor: readPaise(name),
    })),
    seller: null,
  };

  // Optional, because the platform may not be registered yet, but never half set.
  const legalName = env.SEED_SELLER_LEGAL_NAME?.trim();
  const gstin = env.SEED_SELLER_GSTIN?.trim();
  if (legalName || gstin) {
    if (!legalName || !gstin) {
      problems.push("SEED_SELLER_LEGAL_NAME and SEED_SELLER_GSTIN are set together or not at all");
    } else if (!/^\d{2}[0-9A-Z]{13}$/.test(gstin)) {
      problems.push("SEED_SELLER_GSTIN must be a 15-character GSTIN");
    } else {
      // The first two digits of a GSTIN are its state.
      values.seller = {
        sellerLegalName: legalName,
        sellerGstin: gstin,
        sellerStateCode: gstin.slice(0, 2),
      };
    }
  }

  if (problems.length > 0) {
    return {
      ok: false,
      reason:
        `${problems.join("; ")}. ` +
        "The values are kept in Notion (Elluminar / Business Model & Pricing); export them before seeding.",
    };
  }
  return { ok: true, values };
}
