import type { Prisma } from "@/generated/prisma/client";

/**
 * What happens to every table when a person is erased, and whether the person gets it in their copy (ADR 0038).
 *
 * `tests/unit/personal-data.test.ts` reads the schema and fails while a table is missing here, or a column that points to a
 * person or holds text is in none of the lists of its table. `tests/integration/privacy-requests.test.ts` erases a person and
 * looks for them in every text column: they may only be found in `mayHold`. So decide here first, then change
 * `src/lib/privacy/erase.ts` and `src/lib/privacy/export.ts`.
 */

type TableRule = {
  /**
   * DELETED: the person's rows go. EMPTIED: the rows stay, and the columns in `emptied` lose what they held. STAYS: nothing
   * changes. NOBODY: no row is about a person.
   */
  rows: "DELETED" | "EMPTIED" | "STAYS" | "NOBODY";
  why: string;
  /** Columns that point to a person. They stay with the row: an id alone, and the account behind it has no name any more. */
  people?: readonly string[];
  emptied?: readonly string[];
  /** Text that stays although a name, an address or words of a person can be in it. `why` says on what ground. */
  mayHold?: readonly string[];
  /** Text that holds nothing about a person: codes, our own words, references. */
  other?: readonly string[];
  /** The part of the person's copy it is in. */
  copy?: string;
  /** Why it is in no copy. One of the two is there for every table with something about a person. */
  notCopied?: string;
};

const STUDIO = "Content of the studio that published it, not of the person who typed it.";
const NOT_ABOUT_THEM = "It is the studio's or the college's, not about the person.";
const STAFF_WORK = "Work of staff or of a studio. It says nothing about the person beyond that they did it.";
const LAW = "Company and tax law: kept for at least 8 financial years.";

export const PERSONAL_DATA = {
  // ── Identity ─────────────────────────────────────────────────────────
  User: {
    rows: "EMPTIED",
    why: "The row holds everything else together. It keeps only its id, its dates and that the person was 18 or older.",
    emptied: ["name", "email", "image", "banReason", "phone"],
    other: ["timezone", "locale"],
    copy: "account",
  },
  Session: {
    rows: "DELETED",
    why: "Every device is signed out in the same step.",
    people: ["userId"],
    other: ["token", "ipAddress", "userAgent", "impersonatedBy"],
    copy: "devices",
  },
  Account: {
    rows: "DELETED",
    why: "Password and Google link.",
    people: ["userId"],
    other: ["accountId", "providerId", "accessToken", "refreshToken", "idToken", "scope", "password"],
    copy: "waysToSignIn",
  },
  Verification: {
    rows: "DELETED",
    why: "Codes and links that were sent and not used. They would run out by themselves.",
    other: ["identifier", "value"],
    notCopied: "Secrets that sign in whoever holds them.",
  },
  TwoFactor: {
    rows: "DELETED",
    why: "Only staff have it, and staff are not erased while they are staff.",
    people: ["userId"],
    other: ["secret", "backupCodes"],
    notCopied: "Secrets that sign in whoever holds them.",
  },

  // ── Organizations ────────────────────────────────────────────────────
  Organization: {
    rows: "EMPTIED",
    why: "It belongs to the organization. Only a contact address that is exactly the person's own is taken out.",
    people: ["approvedById"],
    emptied: ["supportEmail", "billingEmail"],
    mayHold: ["displayName", "about", "legalName", "billingAddress", "slug"],
    other: ["gstin", "stateCode"],
    notCopied: NOT_ABOUT_THEM,
  },
  OrgSocialLink: { rows: "STAYS", why: STUDIO, mayHold: ["url"], notCopied: NOT_ABOUT_THEM },
  Membership: {
    rows: "EMPTIED",
    why:
      "The membership ends. A college or company keeps the name and email of the day the person left, because it is its own " +
      "record of what it paid for; the lawyer decides whether it may (issue #51). A studio keeps neither.",
    people: ["userId"],
    mayHold: ["leftName", "leftEmail"],
    copy: "organisations",
  },
  Invitation: {
    rows: "EMPTIED",
    why: "Open ones are cancelled, so the next owner of the address gets nothing. The answer stays with the organization.",
    people: ["acceptedById", "inviterId", "movedToUserId"],
    emptied: ["email"],
    other: ["tokenHash"],
    copy: "invitations",
  },

  // ── Catalogue: content of studios ────────────────────────────────────
  Category: { rows: "NOBODY", why: "Names of subjects.", other: ["slug", "name", "icon"] },
  Product: {
    rows: "STAYS",
    why: STUDIO,
    people: ["createdById"],
    mayHold: ["title", "slug", "summary", "tags", "thumbnailAlt"],
    copy: "contentMade",
  },
  Course: { rows: "STAYS", why: STUDIO, mayHold: ["description", "outcomes", "prerequisites"], other: ["language"], notCopied: NOT_ABOUT_THEM },
  CourseInstructor: {
    rows: "DELETED",
    why: "The name on the course's page goes with the person.",
    people: ["userId"],
    copy: "contentMade",
  },
  CourseSection: { rows: "STAYS", why: STUDIO, mayHold: ["title", "description"], notCopied: NOT_ABOUT_THEM },
  Lesson: { rows: "STAYS", why: STUDIO, mayHold: ["title", "body"], notCopied: NOT_ABOUT_THEM },
  LessonResource: { rows: "STAYS", why: STUDIO, mayHold: ["title"], notCopied: NOT_ABOUT_THEM },
  Cohort: { rows: "STAYS", why: STUDIO, mayHold: ["name", "slug", "description", "cancelReason"], notCopied: NOT_ABOUT_THEM },
  CohortMove: { rows: "STAYS", why: STUDIO, notCopied: NOT_ABOUT_THEM },

  // ── Learning ─────────────────────────────────────────────────────────
  Enrollment: { rows: "STAYS", why: "Progress without a name.", people: ["userId"], copy: "courses" },
  EnrollmentGrant: { rows: "STAYS", why: "Why a course was open. Final by trigger.", people: ["grantedById"], copy: "courses" },
  LessonProgress: { rows: "STAYS", why: "Progress without a name.", copy: "courses" },
  LiveSession: {
    rows: "EMPTIED",
    why: `${STUDIO} A recording the person is in is hidden at once, because their yes is taken back. Of a call about a project stays when it was and who came; the mentor's own meeting link goes.`,
    people: ["hostId", "outcomeById", "recordingCheckedById"],
    emptied: ["joinUrl"],
    mayHold: ["title", "description"],
    other: ["providerSessionRef"],
    copy: "contentMade",
  },
  Quiz: { rows: "STAYS", why: STUDIO, mayHold: ["title", "instructions"], notCopied: NOT_ABOUT_THEM },
  QuizQuestion: { rows: "STAYS", why: STUDIO, mayHold: ["prompt", "correctText", "explanation", "poolTag"], notCopied: NOT_ABOUT_THEM },
  QuizOption: { rows: "STAYS", why: STUDIO, mayHold: ["label"], notCopied: NOT_ABOUT_THEM },
  QuizAttempt: { rows: "STAYS", why: "Marks without a name.", people: ["userId"], copy: "quizzes" },
  QuizAnswer: { rows: "EMPTIED", why: "What the person typed goes, the marks stay.", emptied: ["textAnswer"], copy: "quizzes" },
  QuizAnswerSelection: { rows: "STAYS", why: "A ticked box, without a name.", copy: "quizzes" },
  CourseAssignment: { rows: "STAYS", why: STUDIO, mayHold: ["title", "instructions"], notCopied: NOT_ABOUT_THEM },
  AssignmentSubmission: {
    rows: "EMPTIED",
    why: "The homework goes and so does what was written about it. The marks stay.",
    people: ["gradedById", "userId"],
    emptied: ["text", "repoUrl", "url", "feedback"],
    copy: "homework",
  },
  SubmissionFile: { rows: "DELETED", why: "Files that were handed in.", copy: "files" },

  // ── Projects ─────────────────────────────────────────────────────────
  Project: {
    rows: "STAYS",
    why: STUDIO,
    people: ["authorId"],
    mayHold: ["techStack", "partnerCompanyName", "prerequisites", "outcomes"],
    copy: "contentMade",
  },
  ProjectVersion: { rows: "STAYS", why: `${STUDIO} Final by trigger once approved.`, mayHold: ["brief"], notCopied: NOT_ABOUT_THEM },
  ProjectStep: { rows: "STAYS", why: `${STUDIO} Final by trigger once approved.`, mayHold: ["title", "description", "deliverables"], notCopied: NOT_ABOUT_THEM },
  ProjectRun: { rows: "EMPTIED", why: "The result stays without a name.", people: ["userId"], emptied: ["repoUrl"], copy: "projects" },
  ProjectDayCredit: { rows: "STAYS", why: "Days added to a due date.", people: ["givenById"], copy: "projects" },
  MentorAssignment: {
    rows: "EMPTIED",
    why: "Who marked what, and the fee agreed for it, belong to the books. The mentor's own meeting link goes.",
    people: ["assignedById", "mentorProfileId"],
    emptied: ["kickoffUrl"],
    other: ["feeCurrency"],
    copy: "mentoring",
  },
  StepSubmission: {
    rows: "EMPTIED",
    why: "What was handed in goes. That something was handed in stays, because the marking names it.",
    emptied: ["notes", "repoUrl", "artifactUrl"],
    copy: "projects",
  },
  Rubric: { rows: "STAYS", why: STUDIO, mayHold: ["name", "description"], notCopied: NOT_ABOUT_THEM },
  RubricCriterion: { rows: "STAYS", why: STUDIO, mayHold: ["name", "description"], notCopied: NOT_ABOUT_THEM },
  RubricLevel: { rows: "STAYS", why: STUDIO, mayHold: ["label", "description"], notCopied: NOT_ABOUT_THEM },
  ProjectReview: {
    rows: "STAYS",
    why:
      "A completed marking is final by trigger, and the certificate rests on it. The mentor's words can name the student; " +
      "ADR 0038 proposes the smallest rule that would let them be emptied.",
    people: ["reviewerId"],
    mayHold: ["summary"],
    copy: "projects",
  },
  ReviewedSubmission: { rows: "STAYS", why: "Which hand-ins a marking looked at. Final by trigger.", copy: "projects" },
  VerdictAppeal: {
    rows: "EMPTIED",
    why: "The student's own words go. The decision is final by trigger, and staff write it without a name.",
    people: ["decidedById"],
    emptied: ["reason"],
    mayHold: ["decisionNote"],
    copy: "projects",
  },
  RubricScore: { rows: "STAYS", why: "As for ProjectReview: final by trigger.", mayHold: ["comment"], copy: "projects" },
  MentorProfile: {
    rows: "EMPTIED",
    why: "The books and the markings point to it. What the mentor wrote about themselves goes.",
    people: ["userId", "vettedById"],
    emptied: ["headline", "bio", "expertiseTags", "decisionReason"],
    copy: "mentoring",
  },

  // ── Commerce and the books ───────────────────────────────────────────
  Price: { rows: "NOBODY", why: "Prices.", other: ["currency", "region"] },
  PricePeriod: { rows: "NOBODY", why: "Prices." },
  Cart: { rows: "DELETED", why: "Nothing was bought with it.", people: ["userId"], other: ["anonymousId", "currency"], copy: "cart" },
  CartItem: { rows: "DELETED", why: "It goes with the cart.", copy: "cart" },
  Coupon: { rows: "STAYS", why: STAFF_WORK, people: ["createdById"], mayHold: ["code", "name", "campaign"], other: ["currency"], notCopied: STAFF_WORK },
  CouponScopeItem: { rows: "NOBODY", why: "What a coupon is for." },
  CouponRedemption: { rows: "STAYS", why: LAW, people: ["userId"], copy: "orders" },
  Order: {
    rows: "STAYS",
    why: LAW,
    people: ["userId"],
    mayHold: [
      "billingName", "billingEmail", "billingPhone", "billingGstin", "billingAddressLine1", "billingAddressLine2",
      "billingCity", "billingPostalCode",
    ],
    other: ["currency", "billingStateCode", "placeOfSupplyStateCode"],
    copy: "orders",
  },
  OrderItem: { rows: "STAYS", why: `${LAW} Final by trigger once paid.`, other: ["title"], copy: "orders" },
  Payment: {
    rows: "STAYS",
    why: LAW,
    people: ["reversedById"],
    mayHold: ["reversalReason"],
    other: ["providerOrderRef", "providerPaymentRef", "currency", "failureCode", "failureMessage"],
    copy: "orders",
  },
  Refund: {
    rows: "EMPTIED",
    why: `${LAW} What the person wrote with the request goes, and the reasons we wrote.`,
    people: ["decidedById", "requestedById"],
    emptied: ["note", "refusalReason"],
    other: ["currency", "providerRefundRef", "failureReason"],
    copy: "orders",
  },
  ExternalRefund: { rows: "STAYS", why: LAW, people: ["recordedById"], other: ["providerRefundRef", "currency"], notCopied: STAFF_WORK },
  PaymentDispute: {
    rows: "STAYS",
    why: `${LAW} Staff write their note without a name.`,
    people: ["staffDecidedById"],
    mayHold: ["staffNote"],
    other: ["providerDisputeRef", "providerPaymentRef", "phase", "reason", "currency", "mandateToCancel"],
    notCopied: "Notes of staff on whether a payment was disputed rightly. The person has them from their bank.",
  },
  SubscriptionPlan: { rows: "NOBODY", why: "What a plan offers.", other: ["tagline", "description"] },
  PlanProviderRef: { rows: "NOBODY", why: "Numbers of plans.", other: ["currency", "providerPlanRef"] },
  Subscription: {
    rows: "STAYS",
    why: `It ends at once. ${LAW}`,
    people: ["userId"],
    mayHold: ["billingGstin"],
    other: ["providerSubRef", "billingStateCode"],
    copy: "memberships",
  },
  SubscriptionCredit: { rows: "STAYS", why: LAW, copy: "memberships" },
  Invoice: {
    rows: "STAYS",
    why: `${LAW} Final by trigger: the invoice keeps the name printed on it.`,
    mayHold: ["buyerName", "buyerAddress", "buyerGstin", "purchaseOrderRef"],
    other: [
      "number", "series", "currency", "sellerLegalName", "sellerAddress", "sellerCin", "sellerEmail", "sellerPhone",
      "sellerWebsite", "sellerGstin", "sellerStateCode", "placeOfSupplyStateCode", "sacCode",
    ],
    copy: "orders",
  },
  InvoiceLine: { rows: "STAYS", why: LAW, other: ["description"], copy: "orders" },
  InvoiceSeries: { rows: "NOBODY", why: "The next number.", other: ["series"] },
  Proforma: {
    rows: "STAYS",
    why: `${LAW} It is about a college or company.`,
    mayHold: ["buyerName", "buyerAddress", "buyerGstin", "purchaseOrderRef", "description"],
    other: [
      "number", "currency", "sellerLegalName", "sellerAddress", "sellerCin", "sellerEmail", "sellerPhone", "sellerWebsite",
      "sellerGstin", "bankAccountName", "bankName", "bankAccountNumber", "bankIfsc",
    ],
    notCopied: NOT_ABOUT_THEM,
  },
  LedgerAccount: { rows: "STAYS", why: LAW, people: ["mentorProfileId", "userId"], other: ["currency"], copy: "mentoring" },
  LedgerTransaction: {
    rows: "STAYS",
    why: `${LAW} Final by trigger, and written without names.`,
    people: ["createdById"],
    mayHold: ["memo"],
    other: ["idempotencyKey", "currency"],
    notCopied: "The books themselves. The person gets their orders and, as a mentor, their payouts.",
  },
  LedgerEntry: { rows: "STAYS", why: LAW, notCopied: "As for LedgerTransaction." },
  Payout: {
    rows: "STAYS",
    why: LAW,
    people: ["approvedById", "initiatedById"],
    mayHold: ["failureReason"],
    other: ["currency", "providerRef"],
    copy: "mentoring",
  },
  PayoutItem: { rows: "STAYS", why: LAW, notCopied: "As for LedgerTransaction." },

  // ── Colleges and companies ───────────────────────────────────────────
  Program: { rows: "STAYS", why: STUDIO, people: ["createdById"], mayHold: ["title", "slug", "description"], notCopied: STAFF_WORK },
  ProgramItem: { rows: "NOBODY", why: "What is in a program." },
  ProgramGroup: { rows: "STAYS", why: STUDIO, mayHold: ["name"], notCopied: NOT_ABOUT_THEM },
  License: {
    rows: "STAYS",
    why: "A contract with a college or company.",
    mayHold: ["contractRef", "purchaseOrderRef", "activationOverrideReason", "notes"],
    other: ["currency"],
    notCopied: NOT_ABOUT_THEM,
  },
  LicenseScopeItem: { rows: "NOBODY", why: "What a contract covers." },
  PoolRedemption: { rows: "STAYS", why: LAW, people: ["userId"], copy: "organisations" },
  LicenseSeat: {
    rows: "EMPTIED",
    why: "The seat ends. One that was only waiting for the address is deleted, so its next owner gets nothing.",
    people: ["userId"],
    emptied: ["inviteEmail"],
    copy: "organisations",
  },
  ProgramEnrollment: { rows: "STAYS", why: "How the person stood in a program, without a name.", people: ["userId"], copy: "organisations" },
  ReportExport: {
    rows: "STAYS",
    why: "A college's own list of what it paid for. The file is deleted after its time (`RETENTION.reportFiles`).",
    people: ["requestedById"],
    mayHold: ["inlineCsv"],
    other: ["error"],
    notCopied: "It holds other people too.",
  },

  // ── Certificates and portfolio ───────────────────────────────────────
  CertificateTemplate: { rows: "NOBODY", why: "How a certificate looks.", other: ["name", "heading", "coBrandPartnerName"] },
  Credential: {
    rows: "EMPTIED",
    why: "It stays valid without the name, so that somebody can still check it. The whole row goes if the person asks for that.",
    people: ["userId"],
    // The reason only when staff took it back: "refunded" names nobody and is needed.
    emptied: ["holderName", "revokeReason"],
    other: ["verificationCode", "title", "issuerName", "description", "grade", "coBrandPartnerName"],
    copy: "certificates",
  },
  PortfolioProfile: { rows: "DELETED", why: "The person's own page.", people: ["hiddenById", "userId"], other: ["slug", "headline", "about"], copy: "portfolio" },
  PortfolioLink: { rows: "DELETED", why: "Goes with the page.", people: ["userId"], other: ["label", "url"], copy: "portfolio" },
  PortfolioItem: { rows: "DELETED", why: "Goes with the page.", people: ["userId"], other: ["workUrl"], copy: "portfolio" },
  PortfolioHeldAddress: {
    rows: "STAYS",
    why:
      "So that nobody else gets the address before its time, the one of the erased page too. Its link to the person is cut, and " +
      "it holds a keyed hash that nobody can read.",
    people: ["userId"],
    other: ["addressHash"],
    copy: "portfolio",
  },

  // ── Conversations ────────────────────────────────────────────────────
  DiscussionThread: {
    rows: "EMPTIED",
    why: "The question goes. The replies of others stay, and say who asked no more.",
    people: ["authorId"],
    emptied: ["title", "body"],
    copy: "discussions",
  },
  DiscussionPost: { rows: "EMPTIED", why: "The words go.", people: ["authorId"], emptied: ["body"], copy: "discussions" },
  ProductReview: {
    rows: "DELETED",
    why:
      "Unless the person chose to keep them: then what everyone can read stays as written, without the name and without " +
      "“Passed”. One that was taken down or deleted before goes either way. What a studio answered stays or goes with it.",
    people: ["answeredById", "takenDownById", "userId"],
    mayHold: ["body", "answer"],
    copy: "reviews",
  },
  ProductReviewVersion: { rows: "DELETED", why: "Earlier texts go, whatever the person chose.", other: ["body"], copy: "reviews" },
  ProductReviewReport: {
    rows: "STAYS",
    why: "Reports about a deleted review go with it. One that the person made about somebody else's review holds no words.",
    people: ["handledById", "reporterId"],
    copy: "reviews",
  },
  ProductInterest: {
    rows: "DELETED",
    why: "By account and by address, with the email that waits for it.",
    people: ["userId"],
    other: ["email"],
    copy: "waitingFor",
  },
  Chat: { rows: "STAYS", why: "The others go on using it.", copy: "chat" },
  ChatMember: { rows: "STAYS", why: "Who was in a chat, by id.", people: ["userId"], copy: "chat" },
  ChatMessage: {
    rows: "EMPTIED",
    why: "The words go here and at the chat service.",
    people: ["authorId"],
    emptied: ["body"],
    other: ["providerRef"],
    copy: "chat",
  },
  ChatReport: {
    rows: "EMPTIED",
    why: "What the person wrote goes. An open one holds the erasure up.",
    people: ["closedById", "reporterId"],
    emptied: ["details"],
    other: ["messageRef"],
    copy: "chat",
  },
  ChatBlock: { rows: "DELETED", why: "Who hid whom.", people: ["blockedId", "blockerId"], notCopied: "It names somebody else." },
  ChatAccount: { rows: "EMPTIED", why: "The account at the chat service is deleted. The row proves it.", people: ["userId"], copy: "chat" },

  // ── Platform ─────────────────────────────────────────────────────────
  MediaAsset: {
    rows: "DELETED",
    why: "Files the person handed in go from storage. A file that a course uses is the studio's and stays.",
    people: ["uploadedById"],
    mayHold: ["filename", "path", "url"],
    other: ["bucket", "mime"],
    copy: "files",
  },
  VideoAsset: {
    rows: "STAYS",
    why: `${STUDIO} The video host never gets the name of a person.`,
    people: ["uploadedById"],
    mayHold: ["title"],
    other: ["providerVideoRef", "playbackUrl"],
    notCopied: NOT_ABOUT_THEM,
  },
  WebhookEvent: {
    rows: "STAYS",
    why: "The text of a payment message is needed while the payment can be disputed. The timer empties it (`RETENTION.paymentMessages`).",
    mayHold: ["rawBody"],
    other: ["eventRef", "eventType", "error"],
    notCopied: "The same as in the orders, in the words of the payment provider.",
  },
  OutboxEmail: {
    rows: "DELETED",
    why: "Emails that were or would be sent to the person.",
    people: ["userId"],
    other: ["kind", "subject", "text", "providerRef", "noticeKey"],
    copy: "emails",
  },
  Notification: { rows: "DELETED", why: "Notices to the person.", people: ["userId"], other: ["title", "body", "actionUrl", "dedupeKey"], copy: "notices" },
  NoticePreference: { rows: "DELETED", why: "Choices about notices.", people: ["userId"], other: ["kind"], copy: "notices" },
  NoticeSettings: { rows: "DELETED", why: "When the person wants no messages.", people: ["userId"], copy: "notices" },
  BrowserSubscription: {
    rows: "DELETED",
    why: "Browsers in which the person allowed messages, with the address and keys to reach them.",
    people: ["userId"],
    other: ["endpoint", "p256dh", "auth"],
    copy: "devices",
  },
  BrowserMessage: {
    rows: "DELETED",
    why: "They go with the browser.",
    other: ["kind", "key", "path", "reminder"],
    copy: "notices",
  },
  ContentDecision: { rows: "STAYS", why: STAFF_WORK, people: ["decidedById"], mayHold: ["reason"], notCopied: STAFF_WORK },
  OrganizationDecision: { rows: "STAYS", why: STAFF_WORK, people: ["decidedById"], mayHold: ["reason"], notCopied: STAFF_WORK },
  ContentChange: { rows: "STAYS", why: STAFF_WORK, people: ["lastChangedById", "seenById"], notCopied: STAFF_WORK },
  Complaint: {
    rows: "EMPTIED",
    why:
      "Name and address go. The text and our answer stay until 2 years after closing, because either side may need them " +
      "before a consumer commission. An open one holds the erasure up.",
    people: ["closedById", "userId"],
    emptied: ["name", "email"],
    mayHold: ["reference", "text", "answer"],
    other: ["number"],
    copy: "complaints",
  },
  PrivacyRequest: {
    rows: "STAYS",
    why: "It proves that we did what was asked, and is the list from which erasures are repeated after a restore.",
    people: ["handledById", "userId"],
    other: ["outcomeNote"],
    copy: "privacyRequests",
  },
  AuditLog: {
    rows: "STAYS",
    why: "Final by trigger. It holds no personal data, only ids.",
    people: ["actorId"],
    other: ["action", "entityType", "entityId"],
    copy: "actions",
  },
  AuditLogChange: {
    rows: "STAYS",
    why: "Final by trigger. Whoever writes one leaves out names, addresses and typed text (`src/lib/audit.ts`).",
    other: ["field", "before", "after"],
    notCopied: "Notes for staff.",
  },
  AuditRequestContext: {
    rows: "STAYS",
    why: "Address and browser behind an action. The timer deletes it (`RETENTION.auditAddresses`).",
    other: ["ip", "userAgent"],
    copy: "actions",
  },
  NoticeVersion: { rows: "NOBODY", why: "The words people were shown.", other: ["language", "body"] },
  ConsentRecord: {
    rows: "STAYS",
    why: "Proof of what was agreed, with an id only. Final by trigger. Every yes that still counts is taken back by a new row.",
    people: ["userId"],
    copy: "consent",
  },
  FeatureFlag: { rows: "STAYS", why: STAFF_WORK, people: ["updatedById"], other: ["key", "description"], notCopied: STAFF_WORK },
  PlatformSettings: {
    rows: "STAYS",
    why: "Our own details, the grievance officer's among them, which the law wants published.",
    mayHold: ["grievanceOfficerName", "grievanceOfficerTitle", "grievanceEmail", "grievancePhone"],
    other: [
      "sellerLegalName", "sellerAddress", "sellerCin", "sellerEmail", "sellerPhone", "sellerWebsite", "sellerGstin",
      "sellerStateCode", "sellerSacCode", "supportLandline", "grievanceLandline", "bankAccountName", "bankName",
      "bankAccountNumber", "bankIfsc",
    ],
    notCopied: NOT_ABOUT_THEM,
  },
  MentorFeeRate: { rows: "NOBODY", why: "What a review pays.", other: ["currency"] },
} as const satisfies Record<Prisma.ModelName, TableRule>;

type Rules = typeof PERSONAL_DATA;
/** The parts of a person's copy that the list above names. */
export type CopyPart = { [M in keyof Rules]: Rules[M] extends { copy: infer Part } ? Part : never }[keyof Rules];

/** The same list, without its exact types. */
export const TABLE_RULES: Record<string, TableRule> = PERSONAL_DATA;
