import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { buyingStatus } from "@/lib/auth/tenant-access";
import {
  bankAccountFrom,
  bankHoldMessage,
  bankHoldUntil,
  buyerFrom,
  contractDescription,
  proformaBlockers,
  sameBankAccount,
} from "@/lib/commerce/billing-details";
import { effectiveGstRateBps, supplierFrom } from "@/lib/commerce/gst";
import { nextInvoiceNumber } from "@/lib/commerce/ledger";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import type { EmailContent } from "@/lib/email/layout";
import { titleForEmail } from "@/lib/names";
import { owedMinor, takesMoney } from "@/lib/enterprise/contract-state";
import { settledMinor } from "@/lib/enterprise/credit-math";
import { lockLicenses } from "@/lib/enterprise/fanout";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { formatMoney, taxFromInclusive } from "@/lib/money";
import { ActionError } from "@/lib/safe-action";

type Tx = Prisma.TransactionClient;

/**
 * Proformas: a numbered request for payment of a contract, before the money comes. Not an invoice, so nothing
 * here touches the ledger, the turnover or an invoice number (ADR 0025).
 */

const contractInclude = {
  organization: true,
  program: { select: { title: true } },
  payments: {
    where: { status: "CAPTURED" },
    select: { amountMinor: true, taxDeductedMinor: true },
  },
  proformas: { where: { cancelledAt: null }, take: 1 },
} satisfies Prisma.LicenseInclude;

/** The contract as it is under its row lock, with its open proforma. */
export async function lockContract(tx: Tx, licenseId: string) {
  await lockLicenses(tx, [licenseId]);
  const contract = await tx.license.findUnique({
    where: { id: licenseId },
    include: contractInclude,
  });
  if (!contract) throw new ActionError("Contract not found.");
  const { proformas, ...rest } = contract;
  const settled = settledMinor(contract.payments);
  return {
    ...rest,
    openProforma: proformas[0] ?? null,
    settledMinor: settled,
    owedMinor: owedMinor({ ...contract, settledMinor: settled }),
  };
}

/**
 * Issues a proforma for what is left to pay. `replacesId` is the open one that the caller saw, which is
 * cancelled in the same step; it stays readable and names its successor. The caller writes the audit row.
 */
export async function issueProforma(
  tx: Tx,
  input: { licenseId: string; dueAt: Date; replacesId: string | null },
  now = new Date(),
) {
  const contract = await lockContract(tx, input.licenseId);
  const { organization, openProforma } = contract;
  // A suspended college still owes what it owes.
  if (organization.status === "CLOSED" || !["APPROVED", "SUSPENDED"].includes(buyingStatus(organization))) {
    throw new ActionError("Approve the organisation first.");
  }
  if (!takesMoney(contract)) {
    throw new ActionError("Nothing can be asked for this contract: it is over, or a free trial.");
  }
  if (input.dueAt <= now) throw new ActionError("Pick a due date that is not in the past.");
  if ((openProforma?.id ?? null) !== input.replacesId) {
    throw new ActionError("The proforma changed meanwhile. Reload and retry.");
  }

  const settings = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
  const supplier = supplierFrom(settings);
  const bank = bankAccountFrom(settings);
  const buyer = buyerFrom(organization);
  const [blocker] = proformaBlockers({
    valueConfirmed: contract.confirmedValueMinor !== null,
    owedMinor: contract.owedMinor,
    supplierKnown: supplier !== null,
    bankKnown: bank !== null,
    bankHeldUntil: bankHoldUntil(settings, now),
    gstRegistered: settings.gstRegistered,
    buyer,
    legalName: organization.legalName,
  });
  if (blocker || !supplier || !bank || !buyer.address) {
    throw new ActionError(blocker ?? "Something is missing for a proforma.");
  }

  if (openProforma) {
    const replaced = await tx.proforma.updateMany({
      where: { id: openProforma.id, cancelledAt: null },
      data: { cancelledAt: now },
    });
    if (replaced.count !== 1) {
      throw new ActionError("The proforma changed meanwhile. Reload and retry.");
    }
  }
  const { gst, ...seller } = supplier;
  const taxRateBps = effectiveGstRateBps(settings);
  const description = contractDescription(contract);
  return tx.proforma.create({
    data: {
      organizationId: contract.organizationId,
      licenseId: contract.id,
      replacesId: input.replacesId,
      number: await nextInvoiceNumber(tx, "PRO", now),
      issuedAt: now,
      dueAt: input.dueAt,
      currency: contract.currency,
      ...seller,
      sellerGstin: gst?.sellerGstin ?? null,
      ...bank,
      buyerName: buyer.name,
      buyerAddress: buyer.address,
      // A tax number belongs on a document that shows tax.
      buyerGstin: gst ? buyer.gstin : null,
      purchaseOrderRef: contract.purchaseOrderRef,
      description:
        contract.settledMinor > 0n ? `${description} (what is left to pay)` : description,
      taxRateBps,
      taxMinor: taxFromInclusive(contract.owedMinor, taxRateBps).taxMinor,
      totalMinor: contract.owedMinor,
    },
  });
}

/**
 * Withdraws the open proforma of a contract that is not running: one that has not started, or one that is over and
 * whose money staff no longer ask for.
 */
export async function cancelProforma(tx: Tx, proformaId: string, now = new Date()) {
  const found = await tx.proforma.findUnique({
    where: { id: proformaId },
    select: { licenseId: true },
  });
  if (!found) throw new ActionError("Proforma not found.");
  const contract = await lockContract(tx, found.licenseId);
  // A running contract always has a due date, and that date is the proforma's.
  if (contract.status === "ACTIVE") {
    throw new ActionError(
      "This contract is running, so its proforma can't be withdrawn. Issue a new version instead.",
    );
  }
  const { count } = await tx.proforma.updateMany({
    where: { id: proformaId, cancelledAt: null },
    data: { cancelledAt: now },
  });
  if (count !== 1) throw new ActionError("This proforma is already cancelled.");
  return contract;
}

/** Whether the address was corrected after an email went out. The new one has had nothing yet. */
async function billingEmailChangedSince(organizationId: string, since: Date): Promise<boolean> {
  const corrected = await db.auditLogChange.count({
    where: {
      field: "billingEmail",
      auditLog: {
        action: "tenant.billing_details.saved",
        organizationId,
        createdAt: { gt: since },
      },
    },
  });
  return corrected > 0;
}

export type ProformaMail = "document" | "reminder";

/** Resend remembers a key this long, so within it a repeat would be dropped without a word. */
const SEND_AGAIN_AFTER_MS = 24 * 3_600_000;

/** Notes when each kind of email last went out. */
const SENT_COLUMN = { document: "sentAt", reminder: "remindedAt" } as const;

/**
 * Emails the open proforma, or a reminder of it, to the organisation's billing contact. A second click, or a
 * click after an unclear failure, does not send twice: the same message carries the same key.
 */
export async function mailProforma(
  input: { proformaId: string; kind: ProformaMail; actorId: string },
  now = new Date(),
) {
  const { proformaId, kind } = input;
  const column = SENT_COLUMN[kind];
  const proforma = await db.proforma.findUnique({
    where: { id: proformaId },
    include: {
      replaces: { select: { number: true } },
      license: { include: contractInclude },
    },
  });
  if (!proforma) throw new ActionError("Proforma not found.");
  if (proforma.cancelledAt) throw new ActionError("This proforma was cancelled or replaced.");
  const { organization, ...contract } = proforma.license;
  const owed = owedMinor({ ...contract, settledMinor: settledMinor(contract.payments) });
  if (owed === 0n) throw new ActionError("This contract is paid in full.");
  if (!organization.billingEmail) {
    throw new ActionError("Add the billing contact's email under Billing details first.");
  }
  if (kind === "reminder" && !proforma.sentAt) throw new ActionError("Send the proforma first.");
  const settings = await db.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
  const heldUntil = bankHoldUntil(settings, now);
  if (heldUntil) throw new ActionError(bankHoldMessage(heldUntil));
  if (!sameBankAccount(proforma, settings)) {
    throw new ActionError(
      "This proforma shows another bank account than ours today. Issue a new version and send that.",
    );
  }
  const last = proforma[column];
  if (
    last &&
    now.getTime() - last.getTime() < SEND_AGAIN_AFTER_MS &&
    !(await billingEmailChangedSince(organization.id, last))
  ) {
    throw new ActionError(
      `Already sent on ${formatIstDateTime(last)}. You can send it again a day later.`,
    );
  }

  const message = proformaEmail(
    { ...proforma, replacesNumber: proforma.replaces?.number ?? null },
    { kind, owedMinor: owed, organizationName: organization.displayName, now },
  );
  let id: string;
  try {
    ({ id } = await sendEmail(
      { kind: "payment", to: organization.billingEmail, ...message },
      { key: `proforma/${proformaId}/${kind}`, timeoutMs: 10_000 },
    ));
  } catch {
    // `sendEmail` has reported the cause.
    throw new ActionError("The email could not be sent. Try again in a minute.");
  }
  if (id === "held" || id === "logged") {
    throw new ActionError("Email is switched off for this address here, so nothing was sent.");
  }
  await db.$transaction(async (tx) => {
    // Nothing changes when another click has noted the same email first.
    const { count } = await tx.proforma.updateMany({
      where: { id: proformaId, [column]: last },
      data: { [column]: now },
    });
    if (count !== 1) return;
    await writeAudit(tx, {
      actorId: input.actorId,
      actorKind: "ADMIN",
      organizationId: proforma.organizationId,
      action: kind === "document" ? "license.proforma.sent" : "license.proforma.reminded",
      entityType: "Proforma",
      entityId: proformaId,
      changes: [{ field: "number", after: proforma.number }],
    });
  });
}

/** Pure, so its words can be tested. The bank details are only in the document, never in an email. */
export function proformaEmail(
  p: {
    id: string;
    number: string;
    dueAt: Date;
    currency: string;
    description: string;
    totalMinor: bigint;
    purchaseOrderRef: string | null;
    sellerLegalName: string;
    sellerPhone: string;
    replacesNumber: string | null;
  },
  about: { kind: ProformaMail; owedMinor: bigint; organizationName: string; now: Date },
): { subject: string } & EmailContent {
  const organizationName = titleForEmail(about.organizationName);
  const layout = {
    why: `You got this email because you are the billing contact of ${organizationName}.`,
    action: { label: "Open the proforma", url: `${env.NEXT_PUBLIC_APP_URL}/proformas/${p.id}` },
  };
  const due = formatIstDate(p.dueAt);
  const facts = [
    `Proforma invoice: ${p.number}`,
    `For: ${titleForEmail(p.description)}`,
    ...(p.purchaseOrderRef ? [`Your purchase order: ${titleForEmail(p.purchaseOrderRef)}`] : []),
    `Amount: ${formatMoney(p.totalMinor, p.currency)}`,
    ...(about.owedMinor === p.totalMinor
      ? []
      : [`Left to pay: ${formatMoney(about.owedMinor, p.currency)}`]),
    `Please pay by: ${due}`,
  ];
  const open = [
    `Open, print or save it as a PDF: ${env.NEXT_PUBLIC_APP_URL}/proformas/${p.id}`,
    `An owner or administrator of ${organizationName} can open it after signing in. Our bank details are in it.`,
    `We never send new bank details by email. If a message does, call us first: ${p.sellerPhone}.`,
  ];
  if (about.kind === "reminder") {
    const late = p.dueAt < about.now;
    return {
      ...layout,
      subject: `Reminder: proforma invoice ${p.number}, due ${due}`,
      text: [
        "Hello,",
        late
          ? `Our proforma invoice was due on ${due}, and we have not seen the full payment yet. If you have paid in the last few days, thank you, and please ignore this email.`
          : `A friendly reminder that our proforma invoice is due on ${due}. If you have already paid, thank you, and please ignore this email.`,
        facts.join("\n"),
        open.join("\n"),
        "If something is holding the payment up, just reply or call us.",
        p.sellerLegalName,
      ].join("\n\n"),
    };
  }
  return {
    ...layout,
    subject: `Proforma invoice ${p.number} from ${p.sellerLegalName}`,
    text: [
      "Hello,",
      `This is our request for payment for your contract with us.${p.replacesNumber ? ` It replaces ${p.replacesNumber}, which is no longer valid.` : ""}`,
      facts.join("\n"),
      open.join("\n"),
      "It is not a tax invoice. This is not a receipt. We issue the invoice when the payment arrives.",
      p.sellerLegalName,
    ].join("\n\n"),
  };
}
