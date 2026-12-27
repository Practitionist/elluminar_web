import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "../src/generated/prisma/client";
import { readSeedCommercials, type SeedCommercials } from "./seeds/commercial";
import { seedComplexMockData } from "./seeds/complex-mock";
import { planSeed } from "./seeds/guard";
import {
  daysAgo,
  daysFromNow,
  ensureEnrollment,
  ensureMember,
  ensureOrg,
  ensurePublishedVersion,
  ensureUser,
  INR,
  paise,
  SEED_EMAIL_DOMAIN,
} from "./seeds/helpers";

// Decided before anything connects; see prisma/seeds/guard.ts and prisma/seeds/commercial.ts.
const seedPlan = planSeed(process.env);
if (!seedPlan.ok) {
  console.error(`✗ ${seedPlan.reason}`);
  process.exit(1);
}
const commercials = readSeedCommercials(process.env);
if (!commercials.ok) {
  console.error(`✗ ${commercials.reason}`);
  process.exit(1);
}

const adapter = new PrismaPg({ connectionString: process.env.DIRECT_URL! });
const db = new PrismaClient({ adapter });

async function seedPlatformSettings(c: SeedCommercials) {
  const data = {
    // The public rate. It applies only once gstRegistered is true.
    gstRateBps: 1800,
    defaultCommissionBps: c.commissionBps,
    ...c.seller,
    ...c.gst,
  };
  await db.platformSettings.upsert({ where: { id: 1 }, update: data, create: { id: 1, ...data } });

  for (const { tier, reviewKind, amountMinor } of c.mentorFees) {
    await db.mentorFeeRate.upsert({
      where: { tier_reviewKind: { tier, reviewKind } },
      update: { amountMinor },
      create: { tier, reviewKind, amountMinor },
    });
  }
  console.log(`✓ PlatformSettings + MentorFeeRate (${c.mentorFees.length})`);
}

async function seedCategories() {
  const categories = [
    { slug: "web-development", name: "Web Development" },
    { slug: "data-science-ai", name: "Data Science & AI" },
    { slug: "devops-cloud", name: "DevOps & Cloud" },
    { slug: "mobile-development", name: "Mobile Development" },
    { slug: "programming-languages", name: "Programming Languages" },
    { slug: "system-design", name: "System Design" },
    { slug: "qa-testing", name: "QA & Test Automation" },
    { slug: "cybersecurity", name: "Cybersecurity" },
    { slug: "blockchain", name: "Blockchain & Web3" },
    { slug: "product-design", name: "Product & Design" },
  ];
  for (const [i, c] of categories.entries()) {
    await db.category.upsert({
      where: { slug: c.slug },
      update: { name: c.name, position: i },
      create: { ...c, position: i },
    });
  }
  console.log(`✓ Categories (${categories.length})`);
}

type PlanSeed = {
  code: string;
  audience: "LEARNER";
  name: string;
  tagline: string;
  position: number;
  features: Partial<Parameters<typeof db.subscriptionPlan.create>[0]["data"]>;
  /** Placeholder packaging and round prices, written only with demo data. */
  demo?: {
    features?: Partial<Parameters<typeof db.subscriptionPlan.create>[0]["data"]>;
    prices: Array<{ interval: "MONTHLY" | "ANNUAL"; amount: bigint }>;
  };
};

/**
 * Reference data creates the plans with their access flags and no price, so the pricing page says
 * "launching soon". Demo data adds illustrative prices, discounts and credits: they are not a price
 * list. Real values are kept in Notion (Elluminar / Business Model & Pricing).
 */
async function seedPlans(withDemo: boolean) {
  const plans: PlanSeed[] = [
    {
      code: "FREE",
      audience: "LEARNER",
      name: "Free",
      tagline: "Explore the marketplace",
      position: 0,
      features: {},
    },
    {
      code: "LEARN",
      audience: "LEARNER",
      name: "Learn",
      tagline: "The full self-paced library",
      position: 1,
      features: { libraryAccess: true },
      demo: {
        features: { alaCarteDiscountBps: 1000 },
        prices: [
          { interval: "MONTHLY", amount: paise(100) },
          { interval: "ANNUAL", amount: paise(1000) },
        ],
      },
    },
    {
      code: "MENTOR",
      audience: "LEARNER",
      name: "Mentor",
      tagline: "Guided practice with real mentors",
      position: 2,
      features: { libraryAccess: true },
      demo: {
        features: {
          capstoneDiscountBps: 1000,
          alaCarteDiscountBps: 1000,
          sprintCreditsPerMonth: 1,
        },
        prices: [
          { interval: "MONTHLY", amount: paise(500) },
          { interval: "ANNUAL", amount: paise(5000) },
        ],
      },
    },
    {
      code: "CAREER",
      audience: "LEARNER",
      name: "Career",
      tagline: "For learners who want to go further",
      position: 3,
      features: { libraryAccess: true },
      demo: {
        features: {
          capstoneDiscountBps: 1000,
          alaCarteDiscountBps: 1000,
          sprintCreditsPerMonth: 1,
          flagshipCreditsPerYear: 1,
        },
        prices: [
          { interval: "MONTHLY", amount: paise(1000) },
          { interval: "ANNUAL", amount: paise(10000) },
        ],
      },
    },
  ];

  for (const p of plans) {
    const data = {
      audience: p.audience,
      name: p.name,
      tagline: p.tagline,
      position: p.position,
      active: true,
      ...p.features,
      ...(withDemo ? p.demo?.features : {}),
    };
    const plan = await db.subscriptionPlan.upsert({
      where: { code: p.code },
      update: data,
      create: { code: p.code, ...data },
    });
    for (const price of (withDemo && p.demo?.prices) || []) {
      const existing = await db.price.findFirst({
        where: { planId: plan.id, currency: INR, interval: price.interval, region: null },
      });
      const row = { amountMinor: price.amount, compareAtMinor: null, active: true };
      if (existing) {
        await db.price.update({ where: { id: existing.id }, data: row });
      } else {
        await db.price.create({
          data: {
            itemType: "PLAN",
            planId: plan.id,
            currency: INR,
            interval: price.interval,
            ...row,
          },
        });
      }
    }
  }
  console.log(`✓ SubscriptionPlans (${plans.length})${withDemo ? " + demo prices" : ""}`);
}

async function seedFeatureFlags() {
  const flags = [
    { key: "career-tier", description: "Career tier purchasable", enabled: true },
    {
      key: "career-flagship-credit",
      description: "Career tier grants Flagship credits",
      enabled: false,
    },
    { key: "sprint-tier", description: "Sprint project tier live", enabled: false },
    { key: "flagship-tier", description: "Flagship project tier live", enabled: false },
    { key: "defense-engine", description: "Live defense scheduling", enabled: false },
  ];
  for (const f of flags) {
    await db.featureFlag.upsert({
      where: { key: f.key },
      update: { description: f.description },
      create: f,
    });
  }
  console.log(`✓ FeatureFlags (${flags.length})`);
}

async function seedCertificateTemplate() {
  const existing = await db.certificateTemplate.findFirst({
    where: { organizationId: null, kind: "GENERIC", name: "Default" },
  });
  if (!existing) {
    await db.certificateTemplate.create({
      data: {
        name: "Default",
        kind: "GENERIC",
        layout: "LANDSCAPE_A4",
        heading: "Certificate of Completion",
      },
    });
  }
  console.log("✓ CertificateTemplate (Default)");
}

async function seedPlatformOrg() {
  await ensureOrg(db, {
    slug: "platform",
    displayName: "elluminar",
    type: "STUDIO",
    status: "APPROVED",
    isPlatform: true,
  });
  console.log("✓ Platform organization");
}

/** Staff sign in with seed-domain addresses; the dev-only 2FA bypass keys off this domain. */
async function seedStaff() {
  await ensureUser(db, `admin@${SEED_EMAIL_DOMAIN}`, "Seed Admin", "ADMIN");
  await ensureUser(db, `support@${SEED_EMAIL_DOMAIN}`, "Seed Support", "STAFF");
  console.log("✓ Staff accounts (admin, support)");
}

async function seedDemoContent() {
  const ownerUser = await ensureUser(db, "owner@demo-academy.test", "Demo Academy Owner");
  const org = await ensureOrg(db, {
    slug: "demo-academy",
    displayName: "Demo Academy",
    type: "STUDIO",
    status: "APPROVED",
    about: "Hands-on engineering courses by industry practitioners.",
  });
  await ensureMember(db, org.id, ownerUser.id, "ORG_OWNER");

  const category = await db.category.findUniqueOrThrow({ where: { slug: "web-development" } });

  const course = await db.course.upsert({
    where: { organizationId_slug: { organizationId: org.id, slug: "fullstack-nextjs" } },
    update: {},
    create: {
      organizationId: org.id,
      createdById: ownerUser.id,
      title: "Full-Stack Next.js in Production",
      slug: "fullstack-nextjs",
      subtitle: "Ship a real SaaS with App Router, Postgres, and payments",
      description: "Build and deploy a production SaaS from scratch.",
      outcomes: [
        "Design an App Router architecture",
        "Model data with Prisma",
        "Integrate payments end-to-end",
      ],
      prerequisites: ["JavaScript fundamentals", "Basic React"],
      level: "INTERMEDIATE",
      categoryId: category.id,
      tags: ["nextjs", "react", "prisma", "payments"],
      status: "PUBLISHED",
      liveEnabled: true,
      estimatedMinutes: 24 * 60,
      publishedAt: new Date(),
    },
  });
  // Their name stays off the public page until they agree to it, under Account, Consent.
  await db.courseInstructor.upsert({
    where: { courseId_userId: { courseId: course.id, userId: ownerUser.id } },
    update: {},
    create: { organizationId: org.id, courseId: course.id, userId: ownerUser.id, position: 0 },
  });

  if ((await db.courseSection.count({ where: { courseId: course.id } })) === 0) {
    const base = { organizationId: org.id, courseId: course.id };
    const s1 = await db.courseSection.create({
      data: { ...base, title: "Foundations", position: 0 },
    });
    const s2 = await db.courseSection.create({
      data: { ...base, title: "Data & Auth", position: 1 },
    });
    await db.lesson.createMany({
      data: [
        {
          ...base,
          sectionId: s1.id,
          type: "ARTICLE",
          title: "How this course works",
          position: 0,
          isFreePreview: true,
          body: "Welcome. This course builds one SaaS from an empty repository.",
        },
        {
          ...base,
          sectionId: s1.id,
          type: "VIDEO",
          title: "App Router mental model",
          position: 1,
          isFreePreview: true,
          durationSec: 900,
        },
        {
          ...base,
          sectionId: s1.id,
          type: "CODE_LAB",
          title: "Lab: your first server action",
          position: 2,
        },
        {
          ...base,
          sectionId: s2.id,
          type: "VIDEO",
          title: "Modeling with Prisma",
          position: 0,
          durationSec: 1200,
        },
        {
          ...base,
          sectionId: s2.id,
          type: "QUIZ",
          title: "Checkpoint: data modeling",
          position: 1,
        },
        {
          ...base,
          sectionId: s2.id,
          type: "ASSIGNMENT",
          title: "Assignment: schema design",
          position: 2,
        },
      ],
    });

    const quizLesson = await db.lesson.findFirstOrThrow({
      where: { courseId: course.id, type: "QUIZ" },
    });
    await db.quiz.create({
      data: {
        organizationId: org.id,
        lessonId: quizLesson.id,
        title: "Data modeling checkpoint",
        passBps: 6000,
        maxAttempts: null,
        questions: {
          create: [
            {
              type: "SINGLE_CHOICE",
              prompt: "Which Prisma field type should store money amounts?",
              points: 2,
              explanation: "Integer minor units avoid floating-point drift.",
              position: 0,
              options: {
                create: [
                  { position: 0, label: "Float" },
                  { position: 1, label: "BigInt minor units", isCorrect: true },
                  { position: 2, label: "String" },
                  { position: 3, label: "Decimal always" },
                ],
              },
            },
            {
              type: "TRUE_FALSE",
              prompt: "A bundle order item should have a single enrollment FK.",
              points: 1,
              explanation:
                "Fulfilment links are reverse-only: the enrollment points at the order item.",
              position: 1,
              options: {
                create: [
                  { position: 0, label: "True" },
                  { position: 1, label: "False", isCorrect: true },
                ],
              },
            },
          ],
        },
      },
    });

    const assignmentLesson = await db.lesson.findFirstOrThrow({
      where: { courseId: course.id, type: "ASSIGNMENT" },
    });
    await db.courseAssignment.create({
      data: {
        organizationId: org.id,
        lessonId: assignmentLesson.id,
        title: "Design a schema for a booking app",
        instructions: "Model users, listings, and bookings. Submit a repo link.",
        gradingType: "MANUAL",
        maxPoints: 100,
        submissionKinds: ["REPO_URL", "TEXT"],
      },
    });
  }

  if (
    !(await db.price.findFirst({ where: { courseId: course.id, currency: INR, region: null } }))
  ) {
    await db.price.create({
      data: {
        itemType: "COURSE",
        courseId: course.id,
        currency: INR,
        amountMinor: paise(1000),
      },
    });
  }

  const cohort = await db.cohort.upsert({
    where: { courseId_slug: { courseId: course.id, slug: "upcoming" } },
    update: {},
    create: {
      organizationId: org.id,
      courseId: course.id,
      name: "Upcoming Cohort",
      slug: "upcoming",
      startsAt: daysFromNow(14),
      endsAt: daysFromNow(70),
      enrollmentClosesAt: daysFromNow(12),
      capacity: 60,
      status: "OPEN",
    },
  });
  if (
    !(await db.price.findFirst({ where: { cohortId: cohort.id, currency: INR, region: null } }))
  ) {
    await db.price.create({
      data: {
        itemType: "COHORT_SEAT",
        cohortId: cohort.id,
        currency: INR,
        amountMinor: paise(1000),
      },
    });
  }

  let rubric = await db.rubric.findFirst({
    where: { organizationId: org.id, name: "Capstone rubric" },
  });
  if (!rubric) {
    const criteria = [
      { name: "Correctness", description: "Meets the evaluation", weightBps: 4000 },
      { name: "Code quality", description: "Structure, tests, readability", weightBps: 3000 },
      { name: "Design judgment", description: "Tradeoffs made and justified", weightBps: 3000 },
    ];
    rubric = await db.rubric.create({
      data: {
        organizationId: org.id,
        name: "Capstone rubric",
        version: 1,
        criteria: {
          create: criteria.map((c, position) => ({
            ...c,
            position,
            levels: {
              create: [
                { position: 0, label: "Needs work", scoreBps: 3000 },
                { position: 1, label: "Meets", scoreBps: 7000 },
                { position: 2, label: "Excellent", scoreBps: 10000 },
              ],
            },
          })),
        },
      },
    });
  }

  const project = await db.project.upsert({
    where: { organizationId_slug: { organizationId: org.id, slug: "realtime-collab-editor" } },
    update: {},
    create: {
      organizationId: org.id,
      createdById: ownerUser.id,
      authorId: ownerUser.id,
      title: "Real-Time Collaborative Editor",
      slug: "realtime-collab-editor",
      tier: "CAPSTONE",
      summary:
        "Build a Google-Docs-style collaborative editor with CRDT sync, presence, and offline support.",
      techStack: ["typescript", "websockets", "crdt", "postgres"],
      categoryId: category.id,
      durationWeeksMin: 4,
      durationWeeksMax: 8,
      mentorMinutesBudget: 240,
      defenseRequired: true,
    },
  });
  await ensurePublishedVersion(db, project, {
    brief:
      "Ambiguous, production-scale brief: requirements are deliberately incomplete. Ask, decide, and justify.",
    rubricId: rubric.id,
    steps: [
      {
        title: "Architecture & sync design",
        description: "Document your CRDT/OT choice and data flow",
        position: 0,
        expectedWeek: 1,
        deliverables: ["Design doc", "Sequence diagram"],
      },
      {
        title: "Core editing + sync",
        description: "Two clients converge under concurrent edits",
        position: 1,
        expectedWeek: 3,
        isReviewCheckpoint: true,
        deliverables: ["Working two-client demo"],
      },
      {
        title: "Presence, offline & hardening",
        description: "Presence cursors, offline queue, conflict tests",
        position: 2,
        expectedWeek: 5,
        deliverables: ["Conflict test suite", "Offline demo"],
      },
    ],
  });
  if (
    !(await db.price.findFirst({ where: { projectId: project.id, currency: INR, region: null } }))
  ) {
    await db.price.createMany({
      data: [
        { itemType: "PROJECT", projectId: project.id, currency: INR, amountMinor: paise(100) },
        {
          itemType: "PROJECT",
          projectId: project.id,
          currency: INR,
          amountMinor: paise(500),
          mentorLevel: "SENIOR",
        },
        {
          itemType: "PROJECT",
          projectId: project.id,
          currency: INR,
          amountMinor: paise(1000),
          mentorLevel: "PRINCIPAL",
        },
      ],
    });
  }

  // The one demo project that can be bought: a Sprint needs no live defense. Everything the demo
  // sells or licenses points at it; the capstone above shows as "Coming soon".
  const sprint = await db.project.upsert({
    where: { organizationId_slug: { organizationId: org.id, slug: "rate-limited-api" } },
    update: {},
    create: {
      organizationId: org.id,
      createdById: ownerUser.id,
      title: "Rate-Limited Public API",
      slug: "rate-limited-api",
      tier: "SPRINT",
      summary: "Build a small public API that stays up when one client sends far too many requests.",
      techStack: ["typescript", "postgres", "redis"],
      categoryId: category.id,
      durationWeeksMin: 1,
      durationWeeksMax: 2,
      mentorMinutesBudget: 60,
      defenseRequired: false,
    },
  });
  await ensurePublishedVersion(db, sprint, {
    brief:
      "Design the endpoints, choose a rate-limiting approach and show with a load test that one noisy client cannot slow the others down.",
    rubricId: rubric.id,
    steps: [
      {
        title: "API and limits",
        description: "Endpoints, storage and the rate limiter working together",
        position: 0,
        expectedWeek: 1,
        isReviewCheckpoint: true,
        deliverables: ["Working API"],
      },
      {
        title: "Load test and write-up",
        description: "Results under load and the trade-offs you made",
        position: 1,
        expectedWeek: 2,
        deliverables: ["Load test report"],
      },
    ],
  });
  if (
    !(await db.price.findFirst({ where: { projectId: sprint.id, currency: INR, region: null } }))
  ) {
    await db.price.createMany({
      data: [
        { itemType: "PROJECT", projectId: sprint.id, currency: INR, amountMinor: paise(100) },
        {
          itemType: "PROJECT",
          projectId: sprint.id,
          currency: INR,
          amountMinor: paise(300),
          mentorLevel: "SENIOR",
        },
      ],
    });
  }

  // A free course, and a coupon to try in the cart.
  const freeCourse = await db.course.upsert({
    where: { organizationId_slug: { organizationId: org.id, slug: "git-in-an-afternoon" } },
    update: {},
    create: {
      organizationId: org.id,
      createdById: ownerUser.id,
      title: "Git in an Afternoon",
      slug: "git-in-an-afternoon",
      subtitle: "Commits, branches and pull requests, without fear",
      description: "A short free course for people who have never worked in a shared repository.",
      level: "BEGINNER",
      categoryId: category.id,
      status: "PUBLISHED",
      estimatedMinutes: 90,
      publishedAt: new Date(),
    },
  });
  if ((await db.courseSection.count({ where: { courseId: freeCourse.id } })) === 0) {
    const base = { organizationId: org.id, courseId: freeCourse.id };
    const section = await db.courseSection.create({
      data: { ...base, title: "Start here", position: 0 },
    });
    await db.lesson.createMany({
      data: ["Your first commit", "Branches and pull requests"].map((title, position) => ({
        ...base,
        sectionId: section.id,
        type: "ARTICLE" as const,
        title,
        position,
        body: "Follow along in a new folder on your own computer.",
      })),
    });
  }
  if (
    !(await db.price.findFirst({ where: { courseId: freeCourse.id, currency: INR, region: null } }))
  ) {
    await db.price.create({
      data: { itemType: "COURSE", courseId: freeCourse.id, currency: INR, amountMinor: 0n },
    });
  }
  if (!(await db.coupon.findFirst({ where: { code: "DEMO10" } }))) {
    await db.coupon.create({
      data: { code: "DEMO10", name: "Demo discount", discountType: "PERCENT", percentBps: 1000 },
    });
  }
  console.log(
    "✓ Demo content (Demo Academy: paid and free course, cohort, coupon, capstone and sprint projects)",
  );
}

async function seedEnterpriseDemo() {
  const acme = await ensureOrg(db, {
    slug: "acme",
    displayName: "Acme Corp",
    type: "COMPANY",
    status: "APPROVED",
  });
  const nalanda = await ensureOrg(db, {
    slug: "nalanda",
    displayName: "Nalanda University",
    type: "COLLEGE",
    status: "APPROVED",
  });
  await ensureOrg(db, {
    slug: "vertex-labs",
    displayName: "Vertex Labs",
    type: "COMPANY",
    status: "APPLIED",
  });

  const mkUser = (email: string, name: string) => ensureUser(db, email, name);
  const acmeUsers = {
    owner: await mkUser("priya@acme.test", "Priya Sharma"),
    admin: await mkUser("dev@acme.test", "Dev Patel"),
    m1: await mkUser("arjun@acme.test", "Arjun Rao"),
    m2: await mkUser("sneha@acme.test", "Sneha Gupta"),
    m3: await mkUser("kabir@acme.test", "Kabir Khan"),
  };
  await ensureMember(db, acme.id, acmeUsers.owner.id, "ORG_OWNER");
  await ensureMember(db, acme.id, acmeUsers.admin.id, "ORG_ADMIN");
  for (const u of [acmeUsers.m1, acmeUsers.m2, acmeUsers.m3])
    await ensureMember(db, acme.id, u.id, "ORG_STUDENT");

  const nalandaUsers = {
    owner: await mkUser("registrar@nalanda.test", "Prof. Meenakshi Iyer"),
    admin: await mkUser("office@nalanda.test", "Program Office"),
    s1: await mkUser("aditi@nalanda.test", "Aditi Verma"),
    s2: await mkUser("rahul@nalanda.test", "Rahul Nair"),
    s3: await mkUser("zoya@nalanda.test", "Zoya Ahmed"),
  };
  await ensureMember(db, nalanda.id, nalandaUsers.owner.id, "ORG_OWNER");
  await ensureMember(db, nalanda.id, nalandaUsers.admin.id, "ORG_ADMIN");
  for (const u of [nalandaUsers.s1, nalandaUsers.s2, nalandaUsers.s3])
    await ensureMember(db, nalanda.id, u.id, "ORG_STUDENT");

  const mkTemplate = async (organizationId: string, partner: string) =>
    (await db.certificateTemplate.findFirst({ where: { organizationId, kind: "PROGRAM" } })) ??
    db.certificateTemplate.create({
      data: {
        organizationId,
        kind: "PROGRAM",
        name: `${partner} Co-branded`,
        layout: "LANDSCAPE_A4",
        heading: "Program Certificate",
        coBrandPartnerName: partner,
      },
    });
  await mkTemplate(acme.id, "Acme Corp");
  const nalandaTemplate = await mkTemplate(nalanda.id, "Nalanda University");

  const demo = await db.organization.findUniqueOrThrow({ where: { slug: "demo-academy" } });
  // A contract includes only the platform's own items (src/lib/enterprise/contract-items.ts). What Demo Academy sells
  // is taken from the credit pool.
  const platform = await db.organization.findUniqueOrThrow({ where: { slug: "platform" } });
  const mkPlatformCourse = async (
    data: { slug: string; title: string; subtitle: string },
    lessons: [string, string],
  ) => {
    const course = await db.course.upsert({
      where: { organizationId_slug: { organizationId: platform.id, slug: data.slug } },
      update: {},
      create: { ...data, organizationId: platform.id, status: "PUBLISHED", publishedAt: new Date() },
    });
    if ((await db.courseSection.count({ where: { courseId: course.id } })) === 0) {
      const base = { organizationId: platform.id, courseId: course.id };
      const section = await db.courseSection.create({
        data: { ...base, title: "Foundations", position: 0 },
      });
      await db.lesson.createMany({
        data: lessons.map((title, position) => ({
          ...base,
          sectionId: section.id,
          type: "ARTICLE" as const,
          title,
          position,
        })),
      });
    }
    if (
      !(await db.price.findFirst({ where: { courseId: course.id, currency: INR, region: null } }))
    ) {
      await db.price.create({
        data: { itemType: "COURSE", courseId: course.id, currency: INR, amountMinor: paise(500) },
      });
    }
    return course;
  };
  const apiCourse = await mkPlatformCourse(
    {
      slug: "api-design-essentials",
      title: "API Design Essentials",
      subtitle: "Pragmatic REST and versioning for real teams",
    },
    ["Resources & verbs", "Versioning without tears"],
  );
  const testingCourse = await mkPlatformCourse(
    {
      slug: "testing-backend-services",
      title: "Testing Backend Services",
      subtitle: "Tests that fail for the right reason",
    },
    ["What to test first", "Tests with a real database"],
  );
  // A guide without an organization is the platform's.
  const platformRubric =
    (await db.rubric.findFirst({ where: { organizationId: null, name: "Service rubric" } })) ??
    (await db.rubric.create({
      data: {
        name: "Service rubric",
        criteria: {
          create: ["Correctness", "Code quality"].map((name, position) => ({
            name,
            position,
            weightBps: 5000,
          })),
        },
      },
    }));
  const queueProject = await db.project.upsert({
    where: { organizationId_slug: { organizationId: platform.id, slug: "job-queue-with-retries" } },
    update: {},
    create: {
      organizationId: platform.id,
      title: "Job Queue with Retries",
      slug: "job-queue-with-retries",
      tier: "SPRINT",
      summary: "Build a small job queue that loses nothing when a worker stops halfway.",
      techStack: ["typescript", "postgres"],
      durationWeeksMin: 1,
      durationWeeksMax: 2,
      mentorMinutesBudget: 60,
    },
  });
  await ensurePublishedVersion(db, queueProject, {
    brief: "Design the queue, choose how a failed job is tried again and show that no job is lost.",
    rubricId: platformRubric.id,
    steps: [
      {
        title: "Queue and workers",
        description: "Jobs are stored, taken once and tried again after a failure",
        position: 0,
        expectedWeek: 1,
        isReviewCheckpoint: true,
        deliverables: ["Working queue"],
      },
      {
        title: "Failure test and write-up",
        description: "What happens when a worker stops, and the trade-offs you made",
        position: 1,
        expectedWeek: 2,
        deliverables: ["Test report"],
      },
    ],
  });
  if (
    !(await db.price.findFirst({
      where: { projectId: queueProject.id, currency: INR, region: null },
    }))
  ) {
    await db.price.create({
      data: {
        itemType: "PROJECT",
        projectId: queueProject.id,
        currency: INR,
        amountMinor: paise(100),
      },
    });
  }

  const fullstack = await db.course.findUniqueOrThrow({
    where: { organizationId_slug: { organizationId: demo.id, slug: "fullstack-nextjs" } },
  });
  const sprint = await db.project.findUniqueOrThrow({
    where: { organizationId_slug: { organizationId: demo.id, slug: "rate-limited-api" } },
  });

  type Item = {
    itemType: "COURSE" | "PROJECT";
    courseId?: string;
    projectId?: string;
    required: boolean;
    unlockPrev?: boolean;
  };
  const mkProgram = async (
    organizationId: string,
    slug: string,
    title: string,
    templateId: string | null,
    items: Item[],
  ) => {
    const program = await db.program.upsert({
      where: { organizationId_slug: { organizationId, slug } },
      update: { status: "ACTIVE", certificateTemplateId: templateId },
      create: { organizationId, slug, title, status: "ACTIVE", certificateTemplateId: templateId },
    });
    if ((await db.programItem.count({ where: { programId: program.id } })) === 0) {
      let prevId: string | null = null;
      for (const [i, item] of items.entries()) {
        const created: { id: string } = await db.programItem.create({
          select: { id: true },
          data: {
            organizationId,
            programId: program.id,
            position: i,
            itemType: item.itemType,
            courseId: item.courseId ?? null,
            projectId: item.projectId ?? null,
            required: item.required,
            unlockAfterItemId: item.unlockPrev ? prevId : null,
          },
        });
        prevId = created.id;
      }
    }
    const running =
      (await db.programGroup.findFirst({ where: { programId: program.id, status: "RUNNING" } })) ??
      (await db.programGroup.create({
        data: {
          organizationId,
          programId: program.id,
          name: "Cohort A",
          status: "RUNNING",
          startsAt: daysAgo(30),
          endsAt: daysFromNow(60),
          capacity: 60,
        },
      }));
    if (
      !(await db.programGroup.findFirst({ where: { programId: program.id, status: "DRAFT" } }))
    ) {
      await db.programGroup.create({
        data: {
          organizationId,
          programId: program.id,
          name: "Cohort B",
          status: "DRAFT",
          startsAt: daysFromNow(120),
        },
      });
    }
    return { program, running };
  };

  await mkProgram(acme.id, "backend-accelerator", "Backend Engineering Accelerator", null, [
    { itemType: "COURSE", courseId: apiCourse.id, required: true },
    { itemType: "COURSE", courseId: testingCourse.id, required: true, unlockPrev: true },
    { itemType: "PROJECT", projectId: queueProject.id, required: false, unlockPrev: true },
  ]);
  const nalandaProgram = await mkProgram(
    nalanda.id,
    "applied-se-cert",
    "Applied Software Engineering Certificate",
    nalandaTemplate.id,
    [
      { itemType: "COURSE", courseId: apiCourse.id, required: true },
      { itemType: "PROJECT", projectId: queueProject.id, required: true, unlockPrev: true },
    ],
  );

  type LicenseData = Parameters<typeof db.license.create>[0]["data"];
  const mkLicense = async (
    key: string,
    organizationId: string,
    data: Omit<LicenseData, "organizationId" | "contractRef">,
  ) =>
    (await db.license.findFirst({ where: { organizationId, contractRef: key } })) ??
    db.license.create({ data: { ...data, organizationId, contractRef: key } as LicenseData });

  const window = { startsAt: daysAgo(30), endsAt: daysFromNow(335) };
  const acmeCatalog = await mkLicense("SEED-ACME-CATALOG", acme.id, {
    kind: "CATALOG",
    seats: 25,
    ...window,
    contractValueMinor: paise(10000),
    confirmedValueMinor: paise(10000),
    activatedAt: daysAgo(30),
    status: "ACTIVE",
    scopeItems: { create: [apiCourse, testingCourse].map((c) => ({ courseId: c.id })) },
  });
  const acmePool = await mkLicense("SEED-ACME-POOL", acme.id, {
    kind: "CREDIT_POOL",
    seats: 0,
    ...window,
    contractValueMinor: paise(10000),
    confirmedValueMinor: paise(10000),
    activatedAt: daysAgo(30),
    status: "ACTIVE",
  });
  const nalandaLicense = await mkLicense("SEED-NALANDA-PROGRAM", nalanda.id, {
    kind: "PROGRAM",
    programId: nalandaProgram.program.id,
    seats: 60,
    ...window,
    contractValueMinor: paise(10000),
    confirmedValueMinor: paise(10000),
    activatedAt: daysAgo(30),
    status: "ACTIVE",
  });
  await mkLicense("SEED-ACME-STALE", acme.id, {
    kind: "CATALOG",
    seats: 5,
    startsAt: daysAgo(400),
    endsAt: daysAgo(35),
    contractValueMinor: paise(1000),
    scopeAll: true,
    activatedAt: daysAgo(400),
    status: "ACTIVE", // deliberately stale: the expiry sweep should find it
  });

  const mkManualPayment = async (ref: string, licenseId: string, amountMinor: bigint) => {
    if (await db.payment.findFirst({ where: { provider: "MANUAL", providerPaymentRef: ref } }))
      return;
    await db.payment.create({
      data: {
        provider: "MANUAL",
        providerPaymentRef: ref,
        licenseId,
        method: "BANK_TRANSFER",
        amountMinor,
        currency: INR,
        status: "CAPTURED",
        capturedAt: new Date(),
      },
    });
  };
  await mkManualPayment("manual-acme-catalog", acmeCatalog.id, paise(10000));
  // A pool spends only what was received for it.
  await mkManualPayment("manual-acme-pool", acmePool.id, paise(10000));
  await mkManualPayment("manual-nalanda-program", nalandaLicense.id, paise(10000));

  const mkSeat = async (
    org: { id: string },
    licenseId: string,
    opts: { userId?: string; inviteEmail?: string; status: "ACTIVATED" | "INVITED" | "REVOKED" },
  ) => {
    const existing = opts.userId
      ? await db.licenseSeat.findFirst({ where: { licenseId, userId: opts.userId } })
      : await db.licenseSeat.findFirst({
          where: { licenseId, userId: null, inviteEmail: opts.inviteEmail },
        });
    if (existing) return existing;
    return db.licenseSeat.create({
      data: {
        organizationId: org.id,
        licenseId,
        userId: opts.userId ?? null,
        inviteEmail: opts.inviteEmail ?? null,
        status: opts.status,
        ...(opts.status === "ACTIVATED" ? { activatedAt: new Date() } : {}),
        ...(opts.status === "REVOKED" ? { revokedAt: new Date() } : {}),
      },
    });
  };
  await mkSeat(acme, acmeCatalog.id, { userId: acmeUsers.m1.id, status: "ACTIVATED" });
  await mkSeat(acme, acmeCatalog.id, { userId: acmeUsers.m2.id, status: "ACTIVATED" });
  await mkSeat(acme, acmeCatalog.id, { inviteEmail: "rohan@acme.test", status: "INVITED" });
  await mkSeat(acme, acmeCatalog.id, { inviteEmail: "meera@acme.test", status: "INVITED" });
  await mkSeat(acme, acmeCatalog.id, { userId: acmeUsers.m3.id, status: "REVOKED" });
  const students = [nalandaUsers.s1, nalandaUsers.s2, nalandaUsers.s3];
  const nalandaSeats = [];
  for (const s of students)
    nalandaSeats.push(
      await mkSeat(nalanda, nalandaLicense.id, { userId: s.id, status: "ACTIVATED" }),
    );

  // Program enrollments fan out to course enrollments and project runs in the course's own organization.
  const items = await db.programItem.findMany({
    where: { programId: nalandaProgram.program.id },
    orderBy: { position: "asc" },
  });
  const programEnrollments = [];
  for (const [i, student] of students.entries()) {
    const pe = await db.programEnrollment.upsert({
      where: {
        programGroupId_userId: { programGroupId: nalandaProgram.running.id, userId: student.id },
      },
      update: {},
      create: {
        organizationId: nalanda.id,
        programGroupId: nalandaProgram.running.id,
        userId: student.id,
        licenseSeatId: nalandaSeats[i].id,
        status: "IN_PROGRESS",
      },
    });
    for (const item of items) {
      if (item.itemType === "COURSE" && item.courseId) {
        await ensureEnrollment(db, {
          organizationId: platform.id,
          userId: student.id,
          courseId: item.courseId,
          grant: {
            source: "PROGRAM",
            programEnrollmentId: pe.id,
            licenseId: nalandaLicense.id,
            expiresAt: nalandaLicense.endsAt,
          },
        });
      }
      if (item.itemType === "PROJECT" && item.projectId) {
        if (
          !(await db.projectRun.findFirst({
            where: { userId: student.id, projectId: item.projectId, programEnrollmentId: pe.id },
          }))
        ) {
          const project = await db.project.findUniqueOrThrow({ where: { id: item.projectId } });
          await db.projectRun.create({
            data: {
              // The program's project was put on sale above.
              projectVersionId: project.publishedVersionId!,
              sellerOrganizationId: platform.id,
              projectId: item.projectId,
              userId: student.id,
              source: "PROGRAM",
              programEnrollmentId: pe.id,
              licenseId: nalandaLicense.id,
            },
          });
        }
      }
    }
    programEnrollments.push(pe);
  }

  await db.enrollment.updateMany({
    where: {
      userId: nalandaUsers.s1.id,
      grants: { some: { programEnrollmentId: programEnrollments[0].id } },
    },
    data: { progressBps: 6000 },
  });
  await db.enrollment.updateMany({
    where: {
      userId: nalandaUsers.s2.id,
      grants: { some: { programEnrollmentId: programEnrollments[1].id } },
    },
    data: { progressBps: 10000, completedAt: new Date() },
  });
  await db.projectRun.updateMany({
    where: { userId: nalandaUsers.s2.id, programEnrollmentId: programEnrollments[1].id },
    data: { status: "PASSED", completedAt: new Date(), finalScoreBps: 8800 },
  });
  await db.programEnrollment.update({
    where: { id: programEnrollments[1].id },
    data: { status: "COMPLETED", completedAt: new Date(), finalGrade: "MERIT" },
  });
  if (
    !(await db.credential.findFirst({
      where: { kind: "PROGRAM", programEnrollmentId: programEnrollments[1].id },
    }))
  ) {
    await db.credential.create({
      data: {
        userId: nalandaUsers.s2.id,
        kind: "PROGRAM",
        programEnrollmentId: programEnrollments[1].id,
        templateId: nalandaTemplate.id,
        holderName: nalandaUsers.s2.name,
        title: nalandaProgram.program.title,
        issuerName: nalanda.displayName,
        verificationCode: "NX7K-4MPQ-W2TR",
        coBrandPartnerName: "Nalanda University",
      },
    });
  }

  // Credit-pool draw-downs (Acme). No ledger rows: a licence is paid by a MANUAL contract payment.
  const fullstackPrice = await db.price.findFirstOrThrow({
    where: { courseId: fullstack.id, currency: INR, region: null },
  });
  const sprintPrice = await db.price.findFirstOrThrow({
    where: { projectId: sprint.id, currency: INR, region: null, mentorLevel: null },
  });
  if (
    !(await db.poolRedemption.findFirst({
      where: { licenseId: acmePool.id, userId: acmeUsers.m1.id, courseId: fullstack.id },
    }))
  ) {
    const enrollment = await ensureEnrollment(db, {
      organizationId: demo.id,
      userId: acmeUsers.m1.id,
      courseId: fullstack.id,
      grant: { source: "ORG_LICENSE", licenseId: acmePool.id, expiresAt: acmePool.endsAt },
    });
    await db.poolRedemption.create({
      data: {
        organizationId: acme.id,
        licenseId: acmePool.id,
        userId: acmeUsers.m1.id,
        itemType: "COURSE",
        courseId: fullstack.id,
        amountMinor: fullstackPrice.amountMinor,
        enrollmentId: enrollment.id,
      },
    });
  }
  if (
    !(await db.poolRedemption.findFirst({
      where: { licenseId: acmePool.id, userId: acmeUsers.m2.id, projectId: sprint.id },
    }))
  ) {
    const projectRun = await db.projectRun.create({
      data: {
        projectVersionId: sprint.publishedVersionId!,
        sellerOrganizationId: demo.id,
        projectId: sprint.id,
        userId: acmeUsers.m2.id,
        source: "ORG_LICENSE",
        licenseId: acmePool.id,
      },
    });
    await db.poolRedemption.create({
      data: {
        organizationId: acme.id,
        licenseId: acmePool.id,
        userId: acmeUsers.m2.id,
        itemType: "PROJECT",
        projectId: sprint.id,
        amountMinor: sprintPrice.amountMinor,
        projectRunId: projectRun.id,
      },
    });
  }

  for (const [kind, status] of [
    ["COMPLETION", "READY"],
    ["ENGAGEMENT", "QUEUED"],
  ] as const) {
    if (await db.reportExport.findFirst({ where: { organizationId: acme.id, kind } })) continue;
    await db.reportExport.create({
      data: {
        organizationId: acme.id,
        kind,
        status,
        ...(status === "READY"
          ? { rowCount: 3, inlineCsv: "name,progress\nArjun Rao,60\n", completedAt: new Date() }
          : {}),
      },
    });
  }
  console.log(
    "✓ Enterprise demo (Acme, Nalanda, Vertex: programs, cohorts, licences, seats, fan-out, credential, pool draw-downs)",
  );
}

async function main() {
  if (!seedPlan.ok || !commercials.ok) return;
  console.log(
    `Seeding elluminar (${seedPlan.scope} data) into ${seedPlan.remote ? "REMOTE " : ""}${seedPlan.target}…`,
  );

  // Reference data: what the application needs to run, safe for production.
  await seedPlatformSettings(commercials.values);
  await seedCategories();
  await seedPlans(seedPlan.scope === "demo");
  await seedFeatureFlags();
  await seedCertificateTemplate();
  await seedPlatformOrg();
  if (seedPlan.scope === "reference") {
    console.log("Done (reference data only).");
    return;
  }

  // Demo data: organizations, staff and learners on reserved addresses, courses, programmes, licences.
  // Never for a database that holds real users.
  await seedStaff();
  await seedDemoContent();
  await seedEnterpriseDemo();
  await seedComplexMockData(db, commercials.values);
  console.log("Done.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
