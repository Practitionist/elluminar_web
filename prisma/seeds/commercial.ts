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

type SellerDetails = {
  sellerLegalName: string;
  sellerAddress: string;
  sellerCin: string;
  sellerEmail: string;
  sellerPhone: string;
  sellerWebsite: string;
};

type GstRegistration = {
  gstRegistered: true;
  sellerGstin: string;
  sellerStateCode: string;
  sellerSacCode: string;
};

export type SeedCommercials = {
  commissionBps: number;
  proCommissionBps: number;
  /** What a mentor earns per completed review, in paise. */
  mentorFees: FeeRate[];
  /** The platform as printed on invoices. Null leaves what the database has; without it no invoice is issued. */
  seller: SellerDetails | null;
  /** Its GST registration, which switches tax on. Null leaves what the database has: a seed never switches it off. */
  gst: GstRegistration | null;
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

const SELLER_VARIABLES = {
  sellerLegalName: "SEED_SELLER_LEGAL_NAME",
  sellerAddress: "SEED_SELLER_ADDRESS",
  sellerCin: "SEED_SELLER_CIN",
  sellerEmail: "SEED_SELLER_EMAIL",
  sellerPhone: "SEED_SELLER_PHONE",
  sellerWebsite: "SEED_SELLER_WEBSITE",
} as const;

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
    gst: null,
  };

  // Optional, so a database can be seeded before the details are agreed, but never half set.
  const seller: SellerDetails = {
    sellerLegalName: "",
    sellerAddress: "",
    sellerCin: "",
    sellerEmail: "",
    sellerPhone: "",
    sellerWebsite: "",
  };
  const missing: string[] = [];
  for (const key of Object.keys(SELLER_VARIABLES) as Array<keyof SellerDetails>) {
    seller[key] = env[SELLER_VARIABLES[key]]?.trim() ?? "";
    if (!seller[key]) missing.push(SELLER_VARIABLES[key]);
  }
  if (missing.length === 0) {
    if (!/^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(seller.sellerCin)) {
      problems.push("SEED_SELLER_CIN must be a 21-character CIN");
    }
    values.seller = seller;
  } else if (missing.length < Object.keys(SELLER_VARIABLES).length) {
    problems.push(`the SEED_SELLER_* details are set together; missing ${missing.join(", ")}`);
  }

  const gstin = env.SEED_SELLER_GSTIN?.trim();
  const sacCode = env.SEED_SELLER_SAC_CODE?.trim();
  if (gstin || sacCode) {
    if (!gstin || !sacCode) {
      problems.push("SEED_SELLER_GSTIN and SEED_SELLER_SAC_CODE are set together or not at all");
    } else if (!values.seller) {
      problems.push("SEED_SELLER_GSTIN needs the other SEED_SELLER_* details");
    } else if (!/^\d{2}[0-9A-Z]{13}$/.test(gstin)) {
      problems.push("SEED_SELLER_GSTIN must be a 15-character GSTIN");
    } else if (!/^99\d{4}$/.test(sacCode)) {
      problems.push("SEED_SELLER_SAC_CODE must be a six-digit service code starting with 99");
    } else {
      values.gst = {
        gstRegistered: true,
        sellerGstin: gstin,
        // The first two digits of a GSTIN are its state.
        sellerStateCode: gstin.slice(0, 2),
        sellerSacCode: sacCode,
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
