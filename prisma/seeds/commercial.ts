/**
 * Commercial values the seed writes to `PlatformSettings` and `ProjectTierSetting`.
 *
 * They come from the environment, never from git: the numbers live in Notion
 * (Elluminar / Business Model & Pricing). A missing or malformed value stops the
 * seed before it connects. Pure, so it is unit-tested (`tests/unit/seed-guard.test.ts`).
 */

export type SeedCommercials = {
  commissionBps: number;
  proCommissionBps: number;
  mentorPayoutBps: number;
  mentorAttributableBps: number;
};

export type SeedCommercialsResult =
  { ok: true; values: SeedCommercials } | { ok: false; reason: string };

const VARIABLES = {
  commissionBps: "SEED_COMMISSION_BPS",
  proCommissionBps: "SEED_PRO_COMMISSION_BPS",
  mentorPayoutBps: "SEED_MENTOR_PAYOUT_BPS",
  mentorAttributableBps: "SEED_MENTOR_ATTRIBUTABLE_BPS",
} as const satisfies Record<keyof SeedCommercials, string>;

export function readSeedCommercials(
  env: Record<string, string | undefined>,
): SeedCommercialsResult {
  const problems: string[] = [];
  const values: Partial<SeedCommercials> = {};

  for (const [field, name] of Object.entries(VARIABLES) as Array<[keyof SeedCommercials, string]>) {
    const raw = env[name]?.trim();
    if (!raw) {
      problems.push(`${name} is not set`);
    } else if (!/^\d{1,5}$/.test(raw) || Number(raw) > 10_000) {
      problems.push(`${name} must be whole basis points from 0 to 10000`);
    } else {
      values[field] = Number(raw);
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
  return { ok: true, values: values as SeedCommercials };
}
