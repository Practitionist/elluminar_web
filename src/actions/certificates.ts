"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { CERTIFICATE_NOTE_MAX, CERTIFICATE_NOTE_MIN, CERTIFICATE_REASON_CODES } from "@/lib/credentials/certificate-reasons";
import { giveCertificateBack, takeCertificateBack } from "@/lib/credentials/staff-revoke";
import { ActionError, adminActionClient } from "@/lib/safe-action";

/** Staff take somebody's certificate back for cheating. Never their own. */
export const revokeCertificate = adminActionClient
  .inputSchema(
    z.object({
      credentialId: z.uuid(),
      reason: z.enum(CERTIFICATE_REASON_CODES),
      note: z.string().trim().min(CERTIFICATE_NOTE_MIN).max(CERTIFICATE_NOTE_MAX),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const done = await takeCertificateBack({ staffId: ctx.session.user.id, ...parsedInput });
    if (!done) throw new ActionError("This certificate can't be taken back: it is revoked already, or it is your own. Reload the page.");
    revalidatePath("/admin/accounts");
    return done;
  });

/** Staff give back a certificate that staff took. One of a refund comes back only with a new purchase. */
export const restoreCertificate = adminActionClient
  .inputSchema(z.object({ credentialId: z.uuid() }))
  .action(async ({ parsedInput: { credentialId }, ctx }) => {
    const done = await giveCertificateBack({ staffId: ctx.session.user.id, credentialId });
    if (!done) throw new ActionError("This certificate can't be given back: nobody took it for cheating, or it is your own. Reload the page.");
    revalidatePath("/admin/accounts");
    return done;
  });
